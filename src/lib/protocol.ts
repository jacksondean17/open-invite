/**
 * Open Invite wire protocol, version 1.
 *
 * Everything an event needs lives in its invite link:
 *
 *   https://<any host>/#/e/<base64url( 0x01 | hostPubkey[32] | secret[16] )>
 *
 * - hostPubkey: a secp256k1 key made for this one event. Only the matching
 *   secret key (kept in the host's browser) can publish or change the details.
 * - secret: a random value shared by everyone holding the link. It derives the
 *   encryption key and the topic that data is filed under on relays.
 *
 * Data is stored on ordinary Nostr relays as kind 30078 (NIP-78) events. Relays
 * see ciphertext, an opaque topic and throwaway public keys, nothing else.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { finalizeEvent, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure'

export const VERSION = 1
export const KIND = 30078
/** Stored data outlives the party by this long, then asks relays to drop it (NIP-40). */
export const RETENTION_SECONDS = 60 * 24 * 3600

/**
 * Free public relays that, when surveyed with scripts/probe-relays.mjs, stored
 * and served these events for brand-new keys with no sign-up. Nothing about
 * them is special: any relay that passes the probe can stand in.
 */
export const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://purplerelay.com',
  'wss://relay.damus.io',
  'wss://relay.coinos.io',
]

export type Status = 'going' | 'maybe' | 'no'

export interface Info {
  title: string
  /** Wall-clock time where the party is, "YYYY-MM-DDTHH:mm". */
  start: string
  end?: string
  /** IANA zone the wall-clock times are in. */
  tz: string
  location?: string
  description?: string
  hostName: string
  theme: string
  emoji: string
  /** Largest number of extra guests one person may bring. */
  maxPlus: number
  capacity?: number
  cancelled?: boolean
  /** Public keys of guests the host removed. */
  blocked: string[]
  /** Posts the host hid, as "<pubkey>:<d tag>". */
  hiddenPosts: string[]
}

export interface Cover {
  mime: string
  /** base64 image bytes */
  data: string
}

export interface Rsvp {
  name: string
  status: Status
  plus: number
  note?: string
}

export interface Post {
  name: string
  text: string
  deleted?: boolean
}

export type Payload =
  | { type: 'info'; body: Info }
  | { type: 'cover'; body: Cover }
  | { type: 'rsvp'; body: Rsvp }
  | { type: 'post'; body: Post }

/** What a link holder knows about an event. */
export interface Invite {
  hostPub: string
  secret: Uint8Array
  topic: string
  key: Uint8Array
  relays: string[]
}

// ---------- encoding ----------

export function b64encode(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function b64decode(text: string): Uint8Array {
  const s = atob(text)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

const toUrl = (b: Uint8Array) => b64encode(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromUrl = (s: string) => b64decode(s.replace(/-/g, '+').replace(/_/g, '/'))

// ---------- invites ----------

function derive(secret: Uint8Array, hostPub: string, label: string): Uint8Array {
  return hkdf(sha256, secret, hexToBytes(hostPub), utf8ToBytes(`open-invite/v${VERSION}/${label}`), 32)
}

export function makeInvite(hostPub: string, secret: Uint8Array, relays: string[] = DEFAULT_RELAYS): Invite {
  return {
    hostPub,
    secret,
    topic: bytesToHex(derive(secret, hostPub, 'topic')),
    key: derive(secret, hostPub, 'key'),
    relays: relays.length ? relays : DEFAULT_RELAYS,
  }
}

/** Starts a new event: a fresh host key and a fresh shared secret. */
export function createEvent(relays: string[] = DEFAULT_RELAYS): { invite: Invite; hostKey: Uint8Array } {
  const hostKey = randomBytes(32)
  return { invite: makeInvite(getPublicKey(hostKey), randomBytes(16), relays), hostKey }
}

function relaySuffix(relays: string[]): string {
  const same = relays.length === DEFAULT_RELAYS.length && relays.every((r, i) => r === DEFAULT_RELAYS[i])
  return same ? '' : '?r=' + relays.map(encodeURIComponent).join(',')
}

/** The part of the link after "#": safe to hand to guests. */
export function inviteHash(invite: Invite, rest = ''): string {
  const body = concatBytes(new Uint8Array([VERSION]), hexToBytes(invite.hostPub), invite.secret)
  return `/e/${toUrl(body)}${rest ? '/' + rest : ''}${relaySuffix(invite.relays)}`
}

/** Like inviteHash but carries the host's secret key. Whoever opens it can edit the event. */
export function hostHash(invite: Invite, hostKey: Uint8Array): string {
  const body = concatBytes(new Uint8Array([VERSION]), hostKey, invite.secret)
  return `/h/${toUrl(body)}${relaySuffix(invite.relays)}`
}

export interface ParsedHash {
  invite: Invite
  hostKey?: Uint8Array
  /** Anything after the code, e.g. "edit". */
  rest: string
}

export function cleanRelays(list: string[]): string[] {
  const out: string[] = []
  for (const raw of list) {
    let r = raw.trim()
    if (!r) continue
    if (!/^wss?:\/\//i.test(r)) r = 'wss://' + r
    try {
      const u = new URL(r)
      if (u.protocol !== 'wss:' && u.protocol !== 'ws:') continue
      const norm = u.toString().replace(/\/$/, '')
      if (!out.includes(norm)) out.push(norm)
    } catch {
      /* skip what isn't a URL */
    }
  }
  return out.slice(0, 8)
}

/** Reads "/e/<code>[/rest][?r=...]" or "/h/<code>...". Returns null for anything else. */
export function parseHash(hash: string): ParsedHash | null {
  const m = /^#?\/([eh])\/([A-Za-z0-9_-]+)(?:\/([a-z]*))?(?:\?(.*))?$/.exec(hash)
  if (!m) return null
  let body: Uint8Array
  try {
    body = fromUrl(m[2])
  } catch {
    return null
  }
  if (body.length !== 49 || body[0] !== VERSION) return null
  const relayParam = new URLSearchParams(m[4] ?? '').get('r')
  const relays = relayParam ? cleanRelays(relayParam.split(',')) : DEFAULT_RELAYS
  const secret = body.slice(33)
  try {
    if (m[1] === 'h') {
      const hostKey = body.slice(1, 33)
      return { invite: makeInvite(getPublicKey(hostKey), secret, relays), hostKey, rest: m[3] ?? '' }
    }
    return { invite: makeInvite(bytesToHex(body.slice(1, 33)), secret, relays), rest: m[3] ?? '' }
  } catch {
    return null
  }
}

/** A guest's key for one event. Different events get unrelated keys, so relays can't link them. */
export function guestKey(deviceSeed: Uint8Array, invite: Invite): Uint8Array {
  return hkdf(sha256, deviceSeed, hexToBytes(invite.topic), utf8ToBytes(`open-invite/v${VERSION}/guest`), 32)
}

// ---------- encryption ----------

export function seal(key: Uint8Array, dTag: string, plaintext: string): string {
  const nonce = randomBytes(24)
  const box = xchacha20poly1305(key, nonce, utf8ToBytes(dTag)).encrypt(utf8ToBytes(plaintext))
  return b64encode(concatBytes(nonce, box))
}

export function open(key: Uint8Array, dTag: string, content: string): string {
  const raw = b64decode(content)
  const plain = xchacha20poly1305(key, raw.subarray(0, 24), utf8ToBytes(dTag)).decrypt(raw.subarray(24))
  return new TextDecoder('utf-8', { fatal: true }).decode(plain)
}

// ---------- building events ----------

export function dTagFor(type: Payload['type'], postId?: string): string {
  return type === 'post' ? `post:${postId}` : type
}

export function newPostId(): string {
  return bytesToHex(randomBytes(8))
}

export interface BuildOptions {
  /** Unix seconds after which relays may delete the event. */
  expiresAt: number
  /** created_at of the version being replaced, so the new one always wins. */
  replaces?: number
  postId?: string
  now?: number
}

export function buildEvent(invite: Invite, signer: Uint8Array, payload: Payload, opts: BuildOptions): Event {
  const d = dTagFor(payload.type, opts.postId)
  const now = opts.now ?? Math.floor(Date.now() / 1000)
  return finalizeEvent(
    {
      kind: KIND,
      created_at: Math.max(now, (opts.replaces ?? 0) + 1),
      tags: [
        ['d', d],
        ['t', invite.topic],
        ['expiration', String(opts.expiresAt)],
      ],
      content: seal(invite.key, d, JSON.stringify({ v: VERSION, ...payload.body })),
    },
    signer,
  )
}

// ---------- reading events ----------

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const int = (v: unknown, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : min
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const HEX64 = /^[0-9a-f]{64}$/

function cleanInfo(o: Record<string, unknown>): Info | null {
  const title = str(o.title, 140).trim()
  const start = str(o.start, 16)
  if (!title || !WALL.test(start)) return null
  const end = str(o.end, 16)
  const capacity = int(o.capacity, 0, 100000)
  return {
    title,
    start,
    end: WALL.test(end) && end > start ? end : undefined,
    tz: str(o.tz, 64) || 'UTC',
    location: str(o.location, 300).trim() || undefined,
    description: str(o.description, 5000).trim() || undefined,
    hostName: str(o.hostName, 60).trim() || 'Your host',
    theme: str(o.theme, 24) || 'disco',
    emoji: str(o.emoji, 16) || '🎉',
    maxPlus: int(o.maxPlus, 0, 20),
    capacity: capacity || undefined,
    cancelled: o.cancelled === true || undefined,
    blocked: Array.isArray(o.blocked) ? o.blocked.filter((p) => typeof p === 'string' && HEX64.test(p)).slice(0, 500) : [],
    hiddenPosts: Array.isArray(o.hiddenPosts)
      ? o.hiddenPosts.filter((p) => typeof p === 'string' && p.length < 100).slice(0, 500)
      : [],
  }
}

function cleanCover(o: Record<string, unknown>): Cover | null {
  const mime = str(o.mime, 20)
  if (!/^image\/(webp|jpeg|png)$/.test(mime) || typeof o.data !== 'string') return null
  if (o.data.length > 120000 || !/^[A-Za-z0-9+/]*=*$/.test(o.data)) return null
  return { mime, data: o.data }
}

function cleanRsvp(o: Record<string, unknown>): Rsvp | null {
  const name = str(o.name, 60).trim()
  if (!name || (o.status !== 'going' && o.status !== 'maybe' && o.status !== 'no')) return null
  return { name, status: o.status, plus: int(o.plus, 0, 20), note: str(o.note, 280).trim() || undefined }
}

function cleanPost(o: Record<string, unknown>): Post | null {
  const deleted = o.deleted === true
  const text = str(o.text, 2000).trim()
  if (!text && !deleted) return null
  return { name: str(o.name, 60).trim() || 'Someone', text, deleted: deleted || undefined }
}

export interface Decoded {
  payload: Payload
  d: string
  pubkey: string
  at: number
  id: string
  isHost: boolean
}

/**
 * Checks and decrypts an event from a relay. Returns null for anything that is
 * not a well-formed part of this party, including details not signed by the host.
 */
export function decodeEvent(invite: Invite, ev: Event, checkSig = true): Decoded | null {
  try {
    if (ev.kind !== KIND) return null
    if (!ev.tags.some((t) => t[0] === 't' && t[1] === invite.topic)) return null
    const d = ev.tags.find((t) => t[0] === 'd')?.[1]
    if (!d) return null
    if (checkSig && !verifyEvent(ev)) return null
    const isHost = ev.pubkey === invite.hostPub
    const obj = JSON.parse(open(invite.key, d, ev.content))
    if (!obj || typeof obj !== 'object' || obj.v !== VERSION) return null
    let payload: Payload | null = null
    if (d === 'info') {
      const body = isHost ? cleanInfo(obj) : null
      payload = body && { type: 'info', body }
    } else if (d === 'cover') {
      const body = isHost ? cleanCover(obj) : null
      payload = body && { type: 'cover', body }
    } else if (d === 'rsvp') {
      const body = cleanRsvp(obj)
      payload = body && { type: 'rsvp', body }
    } else if (/^post:[0-9a-f]{16}$/.test(d)) {
      const body = cleanPost(obj)
      payload = body && { type: 'post', body }
    }
    if (!payload) return null
    return { payload, d, pubkey: ev.pubkey, at: ev.created_at, id: ev.id, isHost }
  } catch {
    return null
  }
}

export { bytesToHex, hexToBytes, randomBytes, getPublicKey }
export type { Event }
