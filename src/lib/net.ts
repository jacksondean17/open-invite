/** Talking to relays. Any relay will do; the app treats them as interchangeable dumb storage. */
import { SimplePool } from 'nostr-tools/pool'
import type { Filter } from 'nostr-tools/filter'
import { KIND, type Event, type Invite } from './protocol'

const pool = new SimplePool({ enableReconnect: true, enablePing: true })
pool.trackRelays = true

const norm = (u: string) => u.replace(/\/$/, '')

/** Which of `relays` are connected but have not shown us this event. */
export function relaysMissing(relays: string[], eventId: string): string[] {
  const have = new Set([...(pool.seenOn.get(eventId) ?? [])].map((r) => norm(r.url)))
  const status = pool.listConnectionStatus()
  const up = new Set([...status].filter(([, on]) => on).map(([url]) => norm(url)))
  return relays.filter((r) => up.has(norm(r)) && !have.has(norm(r)))
}

export interface PublishResult {
  ok: string[]
  failed: { url: string; reason: string }[]
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out')), ms)
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    )
  })
}

/** Sends an event to every relay and reports which ones took it. */
export async function publish(relays: string[], event: Event): Promise<PublishResult> {
  const settled = await Promise.allSettled(pool.publish(relays, event).map((p) => timeout(p, 8000)))
  const result: PublishResult = { ok: [], failed: [] }
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') result.ok.push(relays[i])
    else result.failed.push({ url: relays[i], reason: String(s.reason?.message ?? s.reason) })
  })
  return result
}

export interface Watch {
  close(): void
}

/**
 * Streams everything filed under the invite's topic: first what relays already
 * hold, then new events as they arrive. `onReady` fires once the backlog is in.
 */
export function watch(invite: Invite, onEvent: (e: Event) => void, onReady: () => void): Watch {
  let ready = false
  const done = () => {
    if (!ready) {
      ready = true
      onReady()
    }
  }
  // Don't leave people staring at a spinner because one relay is slow.
  const fallback = setTimeout(done, 6000)
  const sub = pool.subscribeMany(
    invite.relays,
    { kinds: [KIND], '#t': [invite.topic] },
    {
      onevent: onEvent,
      oneose: () => {
        clearTimeout(fallback)
        done()
      },
    },
  )
  return {
    close() {
      clearTimeout(fallback)
      sub.close()
    },
  }
}

/** How many of the given relays are connected right now. */
export function connectedCount(relays: string[]): number {
  const status = pool.listConnectionStatus()
  let n = 0
  for (const [url, up] of status) if (up && relays.some((r) => norm(r) === norm(url))) n++
  return n
}

/** Asks the relays once and returns whatever they hold. */
export function query(relays: string[], filter: Filter): Promise<Event[]> {
  return pool.querySync(relays, filter, { maxWait: 5000 })
}

/** Keeps a filter open on the relays until closed. */
export function follow(relays: string[], filter: Filter, onEvent: (e: Event) => void): Watch {
  return pool.subscribeMany(relays, filter, { onevent: onEvent })
}
