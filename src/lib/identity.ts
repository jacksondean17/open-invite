/**
 * A person's lasting identity: one key pair, made in the browser, with no
 * account behind it. Everything here derives from a single 32-byte seed, so
 * moving the seed to another device moves the whole identity.
 *
 * Three things hang off it:
 *  - recognition: a proof inside each encrypted RSVP (see linkIdentity)
 *  - an inbox: invites other people encrypt to this identity
 *  - a backup: this person's own event list, encrypted to themselves
 */
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { finalizeEvent } from 'nostr-tools/pure'
import {
  KIND,
  VERSION,
  b64urlDecode,
  b64urlEncode,
  bytesToHex,
  checkProof,
  concatBytes,
  getPublicKey,
  hexToBytes,
  open,
  parseHash,
  randomBytes,
  seal,
  signProof,
  utf8ToBytes,
  type Event,
} from './protocol'

const label = (s: string) => utf8ToBytes(`open-invite/v${VERSION}/${s}`)
const fromSeed = (seed: Uint8Array, what: string) => hkdf(sha256, seed, undefined, label(what), 32)

export const identityKey = (seed: Uint8Array) => fromSeed(seed, 'identity')

// ---------- moving to another device ----------

/** The link fragment that carries a whole identity. Treat it like a password. */
export function identityHash(seed: Uint8Array): string {
  return `/i/${b64urlEncode(concatBytes(new Uint8Array([VERSION]), seed))}`
}

export function parseIdentityHash(hash: string): Uint8Array | null {
  const m = /^#?\/i\/([A-Za-z0-9_-]+)$/.exec(hash)
  if (!m) return null
  try {
    const body = b64urlDecode(m[1])
    return body.length === 33 && body[0] === VERSION ? body.slice(1) : null
  } catch {
    return null
  }
}

// ---------- inbox ----------

/** Where invites for this identity are filed. Opaque to anyone who doesn't already know the identity. */
export function inboxTopic(idPub: string): string {
  return bytesToHex(sha256(concatBytes(label('inbox'), hexToBytes(idPub))))
}

function sharedKey(secret: Uint8Array, otherPub: string, wrapPub: string): Uint8Array {
  const point = secp256k1.getSharedSecret(secret, hexToBytes('02' + otherPub))
  return hkdf(sha256, point.subarray(1, 33), label('inbox-key'), hexToBytes(wrapPub), 32)
}

export interface InviteCard {
  /** Invite link fragment for the event. */
  hash: string
  title: string
  emoji: string
  start: string
  tz: string
  hostName: string
}

export interface InboxItem extends InviteCard {
  id: string
  topic: string
  from: string
  fromName: string
  at: number
}

/**
 * Wraps an invite for one person. It is signed with a one-time key, so relays
 * can't tell who sent it; the sender's real identity is proven inside.
 */
export function sealInvite(senderKey: Uint8Array, senderName: string, toPub: string, card: InviteCard, expiresAt: number): Event {
  const wrapKey = randomBytes(32)
  const wrapPub = getPublicKey(wrapKey)
  const d = bytesToHex(randomBytes(8))
  const body = { v: VERSION, ...card, name: senderName, from: signProof(senderKey, 'invite', [toPub, card.hash]) }
  return finalizeEvent(
    {
      kind: KIND,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['d', d],
        ['t', inboxTopic(toPub)],
        ['expiration', String(expiresAt)],
      ],
      content: seal(sharedKey(wrapKey, toPub, wrapPub), d, JSON.stringify(body)),
    },
    wrapKey,
  )
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

export function openInvite(idKey: Uint8Array, ev: Event): InboxItem | null {
  try {
    const me = getPublicKey(idKey)
    const d = ev.tags.find((t) => t[0] === 'd')?.[1]
    if (ev.kind !== KIND || !d) return null
    const o = JSON.parse(open(sharedKey(idKey, ev.pubkey, ev.pubkey), d, ev.content))
    if (!o || o.v !== VERSION) return null
    const hash = text(o.hash, 600)
    const parsed = parseHash(hash)
    // Only ever a guest link: an invite must not be able to hand over host keys.
    if (!parsed || parsed.hostKey || parsed.rest) return null
    const from = checkProof(o.from, 'invite', [me, hash])
    const title = text(o.title, 140).trim()
    if (!from || !title) return null
    return {
      id: ev.id,
      topic: parsed.invite.topic,
      hash,
      title,
      emoji: text(o.emoji, 16) || '🎉',
      start: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(o.start) ? o.start : '',
      tz: text(o.tz, 64) || 'UTC',
      hostName: text(o.hostName, 60),
      from: from.pub,
      fromName: text(o.name, 60).trim() || 'Someone',
      at: ev.created_at,
    }
  } catch {
    return null
  }
}

// ---------- backup ----------

export interface BackupEvent {
  hash: string
  hostKey?: string
  title?: string
  emoji?: string
  start?: string
  tz?: string
  status?: string
}

export interface Backup {
  name: string
  events: BackupEvent[]
  /** Topics the person removed, so a restore doesn't bring them back. */
  removed: string[]
  people: Record<string, { name: string; events: string[] }>
}

const BACKUP_D = 'book'

/** The backup is signed by its own key, so relays can't tie it to the inbox or to any party. */
export function backupAuthor(seed: Uint8Array): string {
  return getPublicKey(fromSeed(seed, 'backup-signer'))
}

export function buildBackup(seed: Uint8Array, backup: Backup): Event {
  const now = Math.floor(Date.now() / 1000)
  return finalizeEvent(
    {
      kind: KIND,
      created_at: now,
      tags: [
        ['d', BACKUP_D],
        ['expiration', String(now + 2 * 365 * 86400)],
      ],
      content: seal(fromSeed(seed, 'backup-key'), BACKUP_D, JSON.stringify({ v: VERSION, ...backup })),
    },
    fromSeed(seed, 'backup-signer'),
  )
}

export function openBackup(seed: Uint8Array, ev: Event): Backup | null {
  try {
    if (ev.pubkey !== backupAuthor(seed)) return null
    const o = JSON.parse(open(fromSeed(seed, 'backup-key'), BACKUP_D, ev.content))
    if (!o || o.v !== VERSION) return null
    const events: BackupEvent[] = []
    for (const e of Array.isArray(o.events) ? o.events.slice(0, 1000) : []) {
      if (!e || typeof e.hash !== 'string' || !parseHash(e.hash)) continue
      events.push({
        hash: e.hash,
        hostKey: typeof e.hostKey === 'string' && /^[0-9a-f]{64}$/.test(e.hostKey) ? e.hostKey : undefined,
        title: text(e.title, 140) || undefined,
        emoji: text(e.emoji, 16) || undefined,
        start: text(e.start, 16) || undefined,
        tz: text(e.tz, 64) || undefined,
        status: text(e.status, 8) || undefined,
      })
    }
    const people: Backup['people'] = {}
    for (const [pub, p] of Object.entries((o.people ?? {}) as Record<string, { name?: unknown; events?: unknown }>)) {
      if (!/^[0-9a-f]{64}$/.test(pub) || !p || !Array.isArray(p.events)) continue
      people[pub] = { name: text(p.name, 60) || 'Someone', events: p.events.filter((t) => typeof t === 'string' && /^[0-9a-f]{64}$/.test(t)) }
    }
    return {
      name: text(o.name, 60),
      events,
      removed: Array.isArray(o.removed) ? o.removed.filter((t: unknown) => typeof t === 'string').slice(0, 2000) : [],
      people,
    }
  } catch {
    return null
  }
}
