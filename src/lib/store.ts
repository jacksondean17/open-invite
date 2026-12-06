/** What this browser remembers. Nothing here leaves the device. */
import type { Backup, InboxItem } from './identity'
import { bytesToHex, hexToBytes, inviteHash, parseHash, randomBytes, type Event, type Invite } from './protocol'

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
  if (BACKED_UP.includes(key)) changed?.()
}

/** Keys whose contents go into the person's encrypted backup. */
const BACKED_UP = ['events', 'people', 'name', 'removed']
let changed: (() => void) | undefined

/** Calls `fn` whenever something worth backing up changes. */
export function onBackupWorthyChange(fn: () => void): void {
  changed = fn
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

/** Replaces this browser's identity with one brought from another device. */
export function setSeed(seed: Uint8Array): void {
  memorySeed = bytesToHex(seed)
  write('seed', memorySeed)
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
  const gone = read<string[]>('removed', [])
  if (gone.includes(invite.topic)) write('removed', gone.filter((t) => t !== invite.topic))
  return next
}

export function forget(topic: string): void {
  const book = read<Book>('events', {})
  delete book[topic]
  write('events', book)
  write('removed', [...new Set([...read<string[]>('removed', []), topic])].slice(-2000))
  recordParty(topic, [])
  try {
    localStorage.removeItem(PREFIX + 'cache:' + topic)
  } catch {
    /* nothing to remove */
  }
}

/** What this browser remembers of a party, looked up by topic. */
export function entryOf(topic: string): Remembered | undefined {
  return read<Book>('events', {})[topic]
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

// ---------- people ----------

export interface Person {
  name: string
  /** Topics of the parties you were both part of. */
  events: string[]
}

export function people(): Record<string, Person> {
  return read<Record<string, Person>>('people', {})
}

/** Records who was at one party with you. Pass an empty list to say you weren't part of it. */
export function recordParty(topic: string, present: { pub: string; name: string }[]): void {
  const all = people()
  const before = JSON.stringify(all)
  const here = new Map(present.map((p) => [p.pub, p.name]))
  for (const [pub, person] of Object.entries(all)) {
    if (here.has(pub)) continue
    person.events = person.events.filter((t) => t !== topic)
    if (!person.events.length) delete all[pub]
  }
  for (const [pub, name] of here) {
    const person = (all[pub] ??= { name, events: [] })
    person.name = name
    if (!person.events.includes(topic)) person.events.push(topic)
  }
  if (JSON.stringify(all) !== before) write('people', all)
}

/** Whether RSVPs carry the person's lasting identity. On unless they turn it off. */
export function linkedPref(): boolean {
  return read<boolean>('linked', true)
}

export function setLinkedPref(on: boolean): void {
  write('linked', on)
}

// ---------- inbox ----------

export function cachedInbox(): InboxItem[] {
  const list = read<InboxItem[]>('inbox', [])
  return Array.isArray(list) ? list : []
}

export function cacheInbox(items: InboxItem[]): void {
  write('inbox', items.slice(0, 200))
}

export function dismissed(): string[] {
  return read<string[]>('dismissed', [])
}

export function dismiss(id: string): void {
  write('dismissed', [...new Set([...dismissed(), id])].slice(-1000))
}

/** Identities this browser has already sent an invite to, per party. */
export function sentInvites(topic: string): string[] {
  return read<Record<string, string[]>>('sent', {})[topic] ?? []
}

export function markSent(topic: string, pubs: string[]): void {
  const all = read<Record<string, string[]>>('sent', {})
  all[topic] = [...new Set([...(all[topic] ?? []), ...pubs])]
  write('sent', all)
}

// ---------- backup ----------

export function removedTopics(): string[] {
  return read<string[]>('removed', [])
}

export function toBackup(): Backup {
  const book = read<Book>('events', {})
  return {
    name: lastName(),
    events: Object.values(book)
      .sort((a, b) => a.hash.localeCompare(b.hash))
      .map((e) => ({ hash: e.hash, hostKey: e.hostKey, title: e.title, emoji: e.emoji, start: e.start, tz: e.tz, status: e.status })),
    removed: read<string[]>('removed', []),
    people: people(),
  }
}

/** Folds a backup into what this browser already knows. Nothing local is lost. */
export function mergeBackup(b: Backup): void {
  const removed = new Set([...read<string[]>('removed', []), ...b.removed])
  const book = read<Book>('events', {})
  for (const e of b.events) {
    const topic = parseHash(e.hash)?.invite.topic
    if (!topic || removed.has(topic)) continue
    const mine = book[topic]
    book[topic] = { ...e, ...mine, opened: mine?.opened ?? 0, hostKey: mine?.hostKey ?? e.hostKey }
  }
  for (const t of removed) delete book[t]
  const all = people()
  for (const [pub, theirs] of Object.entries(b.people)) {
    const person = (all[pub] ??= { name: theirs.name, events: [] })
    person.events = [...new Set([...person.events, ...theirs.events])].filter((t) => !removed.has(t))
    if (!person.events.length) delete all[pub]
  }
  write('removed', [...removed].slice(-2000))
  write('events', book)
  write('people', all)
  if (!lastName() && b.name) write('name', b.name)
}
