/** What this browser remembers. Nothing here leaves the device. */
import { bytesToHex, hexToBytes, inviteHash, randomBytes, type Event, type Invite } from './protocol'

const PREFIX = 'open-invite:'

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    /* private mode or full disk: the app still works for this visit */
  }
}

let memorySeed: string | undefined

/** The root of this device's guest identities. */
export function deviceSeed(): Uint8Array {
  let hex = read<string>('seed', '') || memorySeed
  if (!hex || !/^[0-9a-f]{64}$/.test(hex)) {
    hex = bytesToHex(randomBytes(32))
    memorySeed = hex
    write('seed', hex)
  }
  return hexToBytes(hex)
}

export interface Remembered {
  /** Invite link fragment, without the "#". */
  hash: string
  /** Hex secret key, present only on the host's devices. */
  hostKey?: string
  title?: string
  emoji?: string
  theme?: string
  start?: string
  tz?: string
  cancelled?: boolean
  /** The viewer's own answer, if any. */
  status?: string
  /** Last time this browser opened it, ms. */
  opened: number
}

type Book = Record<string, Remembered>

export function remembered(): Remembered[] {
  return Object.values(read<Book>('events', {})).sort((a, b) => b.opened - a.opened)
}

export function recall(invite: Invite): Remembered | undefined {
  return read<Book>('events', {})[invite.topic]
}

export function remember(invite: Invite, patch: Partial<Remembered>): Remembered {
  const book = read<Book>('events', {})
  const next: Remembered = { ...book[invite.topic], opened: Date.now(), ...patch, hash: inviteHash(invite) }
  book[invite.topic] = next
  write('events', book)
  return next
}

export function forget(topic: string): void {
  const book = read<Book>('events', {})
  delete book[topic]
  write('events', book)
  try {
    localStorage.removeItem(PREFIX + 'cache:' + topic)
  } catch {
    /* nothing to remove */
  }
}

export function forgetHash(hash: string): void {
  for (const [topic, entry] of Object.entries(read<Book>('events', {}))) if (entry.hash === hash) forget(topic)
}

export function hostKeyFor(invite: Invite): Uint8Array | undefined {
  const hex = recall(invite)?.hostKey
  return hex ? hexToBytes(hex) : undefined
}

/** Last events seen for a party, so it opens instantly and survives a relay outage. */
export function cachedEvents(topic: string): Event[] {
  const list = read<Event[]>('cache:' + topic, [])
  return Array.isArray(list) ? list : []
}

export function cacheEvents(topic: string, events: Event[]): void {
  write('cache:' + topic, events)
}

export function lastName(): string {
  return read<string>('name', '')
}

export function saveName(name: string): void {
  write('name', name)
}
