/** The parts that reach beyond one party: your inbox of invites, and the backup of your own list. */
import { backupAuthor, buildBackup, identityKey, inboxTopic, openBackup, openInvite, sealInvite, type InboxItem, type InviteCard } from './identity'
import { follow, publish, query, type Watch } from './net'
import { DEFAULT_RELAYS, KIND, RETENTION_SECONDS, getPublicKey, inviteHash, type Info, type Invite } from './protocol'
import {
  cacheInbox,
  cachedInbox,
  deviceSeed,
  dismissed,
  lastName,
  markSent,
  mergeBackup,
  onBackupWorthyChange,
  remembered,
  removedTopics,
  toBackup,
} from './store'
import { wallToInstant } from './time'

/**
 * Inboxes and backups live on the default relays: a sender has to know where
 * to leave an invite without asking the recipient first.
 */
const HOME_RELAYS = DEFAULT_RELAYS

export function myIdentity(): string {
  return getPublicKey(identityKey(deviceSeed()))
}

// ---------- inbox ----------

let inbox: InboxItem[] = cachedInbox()
let inboxWatch: Watch | undefined
let inboxListener: (() => void) | undefined

/** Invites waiting for an answer: not dismissed, and not for a party already on your list. */
export function pendingInvites(): InboxItem[] {
  const gone = new Set(dismissed())
  const known = new Set(remembered().map((e) => e.hash))
  const removed = new Set(removedTopics())
  const seen = new Set<string>()
  return inbox
    .filter((i) => !gone.has(i.id) && !known.has(i.hash) && !removed.has(i.topic))
    .sort((a, b) => b.at - a.at)
    .filter((i) => (seen.has(i.topic) ? false : (seen.add(i.topic), true)))
}

/** Starts listening for invites. Safe to call more than once. */
export function watchInbox(onChange: () => void): void {
  inboxListener = onChange
  if (inboxWatch) return
  const idKey = identityKey(deviceSeed())
  inboxWatch = follow(HOME_RELAYS, { kinds: [KIND], '#t': [inboxTopic(getPublicKey(idKey))] }, (ev) => {
    if (inbox.some((i) => i.id === ev.id)) return
    const item = openInvite(idKey, ev)
    if (!item) return
    inbox = [...inbox, item]
    cacheInbox(inbox)
    inboxListener?.()
  })
}

function restartInbox(): void {
  inboxWatch?.close()
  inboxWatch = undefined
  inbox = []
  cacheInbox(inbox)
  if (inboxListener) watchInbox(inboxListener)
}

/** Sends the party to people you know. Returns how many invites at least one relay accepted. */
export async function sendInvites(invite: Invite, info: Info, to: string[]): Promise<number> {
  const idKey = identityKey(deviceSeed())
  const card: InviteCard = {
    hash: inviteHash(invite),
    title: info.title,
    emoji: info.emoji,
    start: info.start,
    tz: info.tz,
    hostName: info.hostName,
  }
  const now = Math.floor(Date.now() / 1000)
  const expiresAt = Math.max(now, Math.floor(wallToInstant(info.end ?? info.start, info.tz) / 1000)) + RETENTION_SECONDS
  const name = lastName() || 'A friend'
  const delivered: string[] = []
  for (const pub of to) {
    const res = await publish(HOME_RELAYS, sealInvite(idKey, name, pub, card, expiresAt))
    if (res.ok.length) delivered.push(pub)
  }
  markSent(invite.topic, delivered)
  return delivered.length
}

// ---------- backup ----------

let backupTimer: ReturnType<typeof setTimeout> | undefined
let lastSent = ''
let restored: Promise<boolean> | undefined

/** Fetches this identity's backup from the relays and merges it in. Resolves true if one was found. */
export function restoreBackup(): Promise<boolean> {
  return (restored ??= (async () => {
    const seed = deviceSeed()
    try {
      const found = await query(HOME_RELAYS, { kinds: [KIND], authors: [backupAuthor(seed)], '#d': ['book'] })
      const newest = found.sort((a, b) => b.created_at - a.created_at)[0]
      const backup = newest && openBackup(seed, newest)
      if (!backup) return false
      mergeBackup(backup)
      return true
    } catch {
      return false
    }
  })())
}

function scheduleBackup(): void {
  clearTimeout(backupTimer)
  backupTimer = setTimeout(async () => {
    // Never overwrite a backup this browser hasn't read yet.
    await restoreBackup()
    const backup = toBackup()
    if (!backup.events.length && !Object.keys(backup.people).length) return
    const digest = JSON.stringify(backup)
    if (digest === lastSent) return
    lastSent = digest
    await publish(HOME_RELAYS, buildBackup(deviceSeed(), backup)).catch(() => undefined)
  }, 4000)
}

/** Call once at startup: pulls the backup, then keeps it current. */
export function startBackup(onRestored: () => void): void {
  onBackupWorthyChange(scheduleBackup)
  void restoreBackup().then((found) => {
    if (found) onRestored()
    lastSent = JSON.stringify(toBackup())
  })
}

/** After bringing an identity over from another device: reload everything that hangs off it. */
export async function identityChanged(): Promise<boolean> {
  restored = undefined
  lastSent = ''
  restartInbox()
  const found = await restoreBackup()
  if (found) lastSent = JSON.stringify(toBackup())
  return found
}

/** How many parties on your list a person shares with you, not counting `exceptTopic`. */
export function sharedCount(events: string[], exceptTopic?: string): number {
  return events.filter((t) => t !== exceptTopic).length
}
