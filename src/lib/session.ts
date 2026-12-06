/** One open party: its state, the viewer's identity in it, and the actions they can take. */
import { connectedCount, publish, relaysMissing, watch, type PublishResult, type Watch } from './net'
import { Party, type PartyView } from './party'
import {
  RETENTION_SECONDS,
  buildEvent,
  dTagFor,
  getPublicKey,
  guestKey,
  linkIdentity,
  newPostId,
  type Cover,
  type Event,
  type Info,
  type Invite,
  type Payload,
  type Rsvp,
} from './protocol'
import { identityKey } from './identity'
import { cacheEvents, cachedEvents, deviceSeed, linkedPref, recordParty, remember } from './store'
import { wallToInstant } from './time'

export type SyncState = 'loading' | 'live' | 'offline'

export class Session {
  readonly party: Party
  readonly isHost: boolean
  readonly me: string
  /** The viewer's lasting identity, the same at every party. */
  readonly idKey: Uint8Array
  readonly person: string
  sync: SyncState = 'loading'
  private signer: Uint8Array
  private sub?: Watch
  private listener?: () => void
  private flushTimer?: ReturnType<typeof setTimeout>
  private pollTimer?: ReturnType<typeof setInterval>

  constructor(
    readonly invite: Invite,
    hostKey?: Uint8Array,
  ) {
    this.isHost = !!hostKey
    this.signer = hostKey ?? guestKey(deviceSeed(), invite)
    this.me = getPublicKey(this.signer)
    this.idKey = identityKey(deviceSeed())
    this.person = getPublicKey(this.idKey)
    this.party = new Party(invite)
    for (const ev of cachedEvents(invite.topic)) this.party.add(ev)
  }

  view(): PartyView {
    return this.party.view()
  }

  /** Connects to the relays and calls `onChange` whenever there is something new to draw. */
  start(onChange: () => void): void {
    this.listener = onChange
    this.sub = watch(
      this.invite,
      (ev) => {
        if (this.party.add(ev)) this.changed()
      },
      () => {
        this.sync = connectedCount(this.invite.relays) > 0 ? 'live' : 'offline'
        this.listener?.()
        void this.heal()
      },
    )
    this.pollTimer = setInterval(() => {
      const next: SyncState = connectedCount(this.invite.relays) > 0 ? 'live' : this.sync === 'loading' ? 'loading' : 'offline'
      if (next !== this.sync) {
        this.sync = next
        this.listener?.()
      }
    }, 5000)
  }

  stop(): void {
    this.sub?.close()
    clearInterval(this.pollTimer)
    clearTimeout(this.flushTimer)
    this.flush()
    this.listener = undefined
  }

  connected(): number {
    return connectedCount(this.invite.relays)
  }

  private changed(): void {
    this.listener?.()
    clearTimeout(this.flushTimer)
    this.flushTimer = setTimeout(() => this.flush(), 400)
  }

  /** Writes the current state to this browser so the party opens instantly next time. */
  private flush(): void {
    cacheEvents(this.invite.topic, this.party.allEvents())
    const v = this.party.view()
    const mine = v.guests.find((g) => g.pubkey === this.me)
    if (v.info) {
      remember(this.invite, {
        title: v.info.title,
        emoji: v.info.emoji,
        theme: v.info.theme,
        start: v.info.start,
        tz: v.info.tz,
        cancelled: v.info.cancelled,
        status: mine?.status,
      })
    }
    // "Partied with" means you were both part of it: hosting, going or maybe.
    const imIn = this.isHost || (mine && mine.status !== 'no')
    const present = new Map<string, string>()
    if (imIn && v.info) {
      if (v.hostPerson) present.set(v.hostPerson, v.info.hostName)
      for (const g of v.guests) if (g.person && g.status !== 'no') present.set(g.person, g.name)
      present.delete(this.person)
    }
    recordParty(this.invite.topic, [...present].map(([pub, name]) => ({ pub, name })))
  }

  /** Re-sends this viewer's own events to any relay that seems to have lost them. */
  private async heal(): Promise<void> {
    for (const ev of this.party.ownEvents(this.me)) {
      const missing = relaysMissing(this.invite.relays, ev.id)
      if (missing.length) await publish(missing, ev).catch(() => undefined)
    }
  }

  private expiresAt(info?: Info): number {
    const now = Math.floor(Date.now() / 1000)
    const i = info ?? this.party.view().info
    const when = i ? Math.floor(wallToInstant(i.end ?? i.start, i.tz) / 1000) : now
    return Math.max(now, when) + RETENTION_SECONDS
  }

  private async send(payload: Payload, postId?: string, info?: Info): Promise<PublishResult> {
    const d = dTagFor(payload.type, postId)
    const event: Event = buildEvent(this.invite, this.signer, payload, {
      expiresAt: this.expiresAt(info),
      replaces: this.party.current(this.me, d)?.decoded.at,
      postId,
    })
    // Apply locally first: the page updates at once, and the event is kept for
    // re-sending even if every relay is unreachable right now.
    this.party.add(event, false)
    this.changed()
    this.flush()
    const result = await publish(this.invite.relays, event)
    if (!result.ok.length) throw new PublishError(result)
    return result
  }

  saveInfo(info: Info): Promise<PublishResult> {
    this.requireHost()
    const hostId = linkedPref() ? linkIdentity(this.idKey, this.invite.topic, this.me) : undefined
    const body = { ...info, hostId }
    return this.send({ type: 'info', body }, undefined, body)
  }

  /** Pass null to take the cover image down. */
  saveCover(cover: Cover | null): Promise<PublishResult> {
    this.requireHost()
    return this.send({ type: 'cover', body: cover ?? { mime: 'image/webp', data: '' } })
  }

  /** `recognisable` attaches the viewer's lasting identity, so friends can spot them at other parties. */
  rsvp(rsvp: Rsvp, recognisable: boolean): Promise<PublishResult> {
    const id = recognisable ? linkIdentity(this.idKey, this.invite.topic, this.me) : undefined
    return this.send({ type: 'rsvp', body: { ...rsvp, id } })
  }

  post(name: string, text: string): Promise<PublishResult> {
    return this.send({ type: 'post', body: { name, text } }, newPostId())
  }

  deletePost(d: string): Promise<PublishResult> {
    return this.send({ type: 'post', body: { name: '', text: '', deleted: true } }, d.slice('post:'.length))
  }

  /** Host only: changes some of the details, keeping the rest. */
  patchInfo(patch: (info: Info) => Info): Promise<PublishResult> {
    const info = this.party.view().info
    if (!info) return Promise.reject(new Error('This event has no details yet.'))
    return this.saveInfo(patch(info))
  }

  removeGuest(pubkey: string): Promise<PublishResult> {
    return this.patchInfo((i) => ({ ...i, blocked: [...new Set([...i.blocked, pubkey])] }))
  }

  hidePost(key: string): Promise<PublishResult> {
    return this.patchInfo((i) => ({ ...i, hiddenPosts: [...new Set([...i.hiddenPosts, key])] }))
  }

  private requireHost(): void {
    if (!this.isHost) throw new Error('Only the host can change the event.')
  }
}

export class PublishError extends Error {
  constructor(readonly result: PublishResult) {
    super(
      'Could not reach any relay, so this is saved only on this device for now. It will be sent again the next time you open the page.',
    )
  }
}
