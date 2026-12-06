/** Turns the pile of events relays hand back into the party people see. */
import { decodeEvent, type Cover, type Decoded, type Event, type Info, type Invite, type Post, type Rsvp } from './protocol'

export interface GuestView extends Rsvp {
  /** Lasting identity, when the guest chose to be recognisable. */
  person?: string
  pubkey: string
  at: number
  isHost: boolean
}

export interface PostView extends Post {
  person?: string
  key: string
  d: string
  pubkey: string
  at: number
  isHost: boolean
}

export interface PartyView {
  info?: Info
  hostPerson?: string
  infoAt: number
  cover?: Cover
  guests: GuestView[]
  posts: PostView[]
  counts: { going: number; maybe: number; no: number; heads: number }
}

export class Party {
  /** Newest accepted version of each (author, d tag) pair. */
  private latest = new Map<string, { decoded: Decoded; event: Event }>()
  private seen = new Set<string>()

  constructor(readonly invite: Invite) {}

  /** Returns true when the event changed what the party looks like. */
  add(event: Event, checkSig = true): boolean {
    if (this.seen.has(event.id)) return false
    this.seen.add(event.id)
    const decoded = decodeEvent(this.invite, event, checkSig)
    if (!decoded) return false
    const slot = `${decoded.pubkey}:${decoded.d}`
    const old = this.latest.get(slot)?.decoded
    // Same rule relays use for replaceable events: newest wins, lowest id breaks ties.
    if (old && (old.at > decoded.at || (old.at === decoded.at && old.id <= decoded.id))) return false
    this.latest.set(slot, { decoded, event })
    return true
  }

  /** The signed event currently standing for this author and d tag. */
  current(pubkey: string, d: string): { decoded: Decoded; event: Event } | undefined {
    return this.latest.get(`${pubkey}:${d}`)
  }

  /** Every current event signed by this key, for re-sending to relays that lost them. */
  ownEvents(pubkey: string): Event[] {
    return [...this.latest.values()].filter((e) => e.decoded.pubkey === pubkey).map((e) => e.event)
  }

  /** Everything current, for the local cache. */
  allEvents(): Event[] {
    return [...this.latest.values()].map((e) => e.event)
  }

  view(): PartyView {
    const host = this.invite.hostPub
    const infoEntry = this.latest.get(`${host}:info`)?.decoded
    const info = infoEntry?.payload.type === 'info' ? infoEntry.payload.body : undefined
    const coverEntry = this.latest.get(`${host}:cover`)?.decoded
    const cover = coverEntry?.payload.type === 'cover' && coverEntry.payload.body.data ? coverEntry.payload.body : undefined
    const blocked = new Set(info?.blocked ?? [])
    const hidden = new Set(info?.hiddenPosts ?? [])

    const guests: GuestView[] = []
    const posts: PostView[] = []
    for (const { decoded: e } of this.latest.values()) {
      if (blocked.has(e.pubkey)) continue
      if (e.payload.type === 'rsvp') {
        guests.push({ ...e.payload.body, person: e.payload.body.id?.pub, pubkey: e.pubkey, at: e.at, isHost: e.isHost })
      } else if (e.payload.type === 'post') {
        const key = `${e.pubkey}:${e.d}`
        if (e.payload.body.deleted || hidden.has(key)) continue
        posts.push({ ...e.payload.body, key, d: e.d, pubkey: e.pubkey, at: e.at, isHost: e.isHost })
      }
    }
    // A post carries no identity of its own: it borrows the one its author answered with.
    const personOf = new Map<string, string>()
    if (info?.hostId) personOf.set(host, info.hostId.pub)
    for (const g of guests) if (g.person) personOf.set(g.pubkey, g.person)
    for (const p of posts) p.person = personOf.get(p.pubkey)
    const maxPlus = info?.maxPlus ?? 0
    for (const g of guests) g.plus = Math.min(g.plus, maxPlus)
    guests.sort((a, b) => a.at - b.at || a.pubkey.localeCompare(b.pubkey))
    posts.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key))

    const counts = { going: 0, maybe: 0, no: 0, heads: 0 }
    for (const g of guests) {
      counts[g.status]++
      if (g.status === 'going') counts.heads += 1 + g.plus
    }
    return { info, hostPerson: info?.hostId?.pub, infoAt: infoEntry?.at ?? 0, cover, guests, posts, counts }
  }
}
