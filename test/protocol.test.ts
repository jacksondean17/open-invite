import { describe, expect, it } from 'vitest'
import { Party } from '../src/lib/party'
import {
  DEFAULT_RELAYS,
  buildEvent,
  createEvent,
  decodeEvent,
  getPublicKey,
  guestKey,
  hostHash,
  inviteHash,
  makeInvite,
  open,
  parseHash,
  randomBytes,
  seal,
  type Info,
} from '../src/lib/protocol'
import { buildIcs, wallToInstant } from '../src/lib/time'

const info: Info = {
  title: 'Housewarming',
  start: '2027-01-09T19:00',
  tz: 'America/Chicago',
  hostName: 'Sam',
  theme: 'disco',
  emoji: '🏡',
  maxPlus: 2,
  passOn: true,
  blocked: [],
  hiddenPosts: [],
}
const far = Math.floor(Date.now() / 1000) + 86400

describe('invite links', () => {
  it('round-trips a guest link', () => {
    const { invite } = createEvent()
    const hash = inviteHash(invite)
    expect(hash).toMatch(/^\/e\/[A-Za-z0-9_-]{66}$/)
    const back = parseHash('#' + hash)!
    expect(back.invite.hostPub).toBe(invite.hostPub)
    expect(back.invite.topic).toBe(invite.topic)
    expect(back.invite.key).toEqual(invite.key)
    expect(back.invite.relays).toEqual(DEFAULT_RELAYS)
    expect(back.hostKey).toBeUndefined()
  })

  it('round-trips a host link and custom relays', () => {
    const { invite, hostKey } = createEvent(['wss://relay.example.com', 'wss://other.example.org/path'])
    const back = parseHash('#' + hostHash(invite, hostKey))!
    expect(back.hostKey).toEqual(hostKey)
    expect(back.invite.topic).toBe(invite.topic)
    expect(back.invite.relays).toEqual(['wss://relay.example.com', 'wss://other.example.org/path'])
    const edit = parseHash('#' + inviteHash(invite, 'edit'))!
    expect(edit.rest).toBe('edit')
    expect(edit.invite.relays).toEqual(invite.relays)
    expect(parseHash('#' + inviteHash(createEvent().invite, 'edit'))!.rest).toBe('edit')
  })

  it('rejects junk', () => {
    for (const bad of ['', '#/e/abc', '#/x/' + 'A'.repeat(66), '#/e/' + 'A'.repeat(66), '#/e/!!!']) expect(parseHash(bad)).toBeNull()
  })

  it('gives each event an unrelated guest key', () => {
    const seed = randomBytes(32)
    const a = createEvent().invite
    const b = createEvent().invite
    expect(guestKey(seed, a)).toEqual(guestKey(seed, a))
    expect(guestKey(seed, a)).not.toEqual(guestKey(seed, b))
  })
})

describe('encryption', () => {
  it('opens what it sealed and nothing else', () => {
    const key = randomBytes(32)
    const box = seal(key, 'rsvp', 'héllo 🎉')
    expect(open(key, 'rsvp', box)).toBe('héllo 🎉')
    expect(() => open(key, 'info', box)).toThrow()
    expect(() => open(randomBytes(32), 'rsvp', box)).toThrow()
  })

  it('leaves no plaintext in the stored event', () => {
    const { invite, hostKey } = createEvent()
    const ev = buildEvent(invite, hostKey, { type: 'info', body: info }, { expiresAt: far })
    const wire = JSON.stringify(ev)
    expect(wire).not.toContain('Housewarming')
    expect(wire).not.toContain('Sam')
    expect(ev.tags.find((t) => t[0] === 'expiration')?.[1]).toBe(String(far))
  })
})

describe('party state', () => {
  it('accepts details from the host only', () => {
    const { invite, hostKey } = createEvent()
    const stranger = randomBytes(32)
    const party = new Party(invite)
    const forged = buildEvent(invite, stranger, { type: 'info', body: { ...info, title: 'Hijacked' } }, { expiresAt: far })
    expect(decodeEvent(invite, forged)).toBeNull()
    expect(party.add(forged)).toBe(false)
    expect(party.add(buildEvent(invite, hostKey, { type: 'info', body: info }, { expiresAt: far }))).toBe(true)
    expect(party.view().info?.title).toBe('Housewarming')
  })

  it('ignores events from another party or with a broken signature', () => {
    const a = createEvent()
    const b = createEvent()
    const ev = buildEvent(a.invite, a.hostKey, { type: 'info', body: info }, { expiresAt: far })
    expect(decodeEvent(b.invite, ev)).toBeNull()
    expect(decodeEvent(a.invite, { ...JSON.parse(JSON.stringify(ev)), sig: ev.sig.replace(/^../, ev.sig.startsWith('00') ? '11' : '00') })).toBeNull()
    // Same link secret but a different host key is a different party.
    const twin = makeInvite(getPublicKey(randomBytes(32)), a.invite.secret)
    expect(decodeEvent(twin, ev)).toBeNull()
  })

  it('keeps the newest answer per guest and counts heads', () => {
    const { invite, hostKey } = createEvent()
    const party = new Party(invite)
    party.add(buildEvent(invite, hostKey, { type: 'info', body: info }, { expiresAt: far, now: 100 }))
    const ann = randomBytes(32)
    const bo = randomBytes(32)
    const first = buildEvent(invite, ann, { type: 'rsvp', body: { name: 'Ann', status: 'maybe', plus: 0 } }, { expiresAt: far, now: 200 })
    const second = buildEvent(invite, ann, { type: 'rsvp', body: { name: 'Ann', status: 'going', plus: 9 } }, { expiresAt: far, now: 150, replaces: 200 })
    expect(second.created_at).toBe(201)
    party.add(second)
    expect(party.add(first)).toBe(false) // an older copy arriving late changes nothing
    party.add(buildEvent(invite, bo, { type: 'rsvp', body: { name: 'Bo', status: 'no', plus: 0 } }, { expiresAt: far, now: 210 }))
    const v = party.view()
    expect(v.guests.map((g) => g.name)).toEqual(['Ann', 'Bo'])
    expect(v.guests[0].plus).toBe(2) // capped at the host's limit
    expect(v.counts).toEqual({ going: 1, maybe: 0, no: 1, heads: 3 })
  })

  it('lets the host remove guests and hide posts, and authors delete their own', () => {
    const { invite, hostKey } = createEvent()
    const party = new Party(invite)
    const troll = randomBytes(32)
    const ann = randomBytes(32)
    party.add(buildEvent(invite, hostKey, { type: 'info', body: info }, { expiresAt: far, now: 100 }))
    party.add(buildEvent(invite, troll, { type: 'rsvp', body: { name: 'Troll', status: 'going', plus: 0 } }, { expiresAt: far, now: 110 }))
    party.add(buildEvent(invite, troll, { type: 'post', body: { name: 'Troll', text: 'spam' } }, { expiresAt: far, now: 111, postId: 'aaaaaaaaaaaaaaaa' }))
    party.add(buildEvent(invite, ann, { type: 'post', body: { name: 'Ann', text: 'hi' } }, { expiresAt: far, now: 112, postId: 'bbbbbbbbbbbbbbbb' }))
    party.add(buildEvent(invite, ann, { type: 'post', body: { name: 'Ann', text: 'oops' } }, { expiresAt: far, now: 113, postId: 'cccccccccccccccc' }))
    expect(party.view().posts.map((p) => p.text)).toEqual(['oops', 'hi', 'spam'])

    party.add(buildEvent(invite, ann, { type: 'post', body: { name: '', text: '', deleted: true } }, { expiresAt: far, now: 120, postId: 'cccccccccccccccc' }))
    const annPub = getPublicKey(ann)
    party.add(
      buildEvent(
        invite,
        hostKey,
        { type: 'info', body: { ...info, blocked: [getPublicKey(troll)], hiddenPosts: [`${annPub}:post:bbbbbbbbbbbbbbbb`] } },
        { expiresAt: far, now: 130 },
      ),
    )
    const v = party.view()
    expect(v.guests).toEqual([])
    expect(v.posts).toEqual([])
  })

  it('drops malformed payloads', () => {
    const { invite, hostKey } = createEvent()
    const bad = buildEvent(invite, hostKey, { type: 'info', body: { ...info, start: 'tomorrow' } }, { expiresAt: far })
    expect(decodeEvent(invite, bad)).toBeNull()
    const noName = buildEvent(invite, hostKey, { type: 'rsvp', body: { name: '  ', status: 'going', plus: 0 } }, { expiresAt: far })
    expect(decodeEvent(invite, noName)).toBeNull()
  })
})

describe('time', () => {
  it('converts wall-clock time in a zone to an instant', () => {
    expect(new Date(wallToInstant('2027-01-09T19:00', 'America/Chicago')).toISOString()).toBe('2027-01-10T01:00:00.000Z')
    expect(new Date(wallToInstant('2027-07-09T19:00', 'America/Chicago')).toISOString()).toBe('2027-07-10T00:00:00.000Z')
    expect(new Date(wallToInstant('2027-07-09T19:00', 'Asia/Kolkata')).toISOString()).toBe('2027-07-09T13:30:00.000Z')
    expect(new Date(wallToInstant('2027-07-09T19:00', 'Not/AZone')).toISOString()).toBe('2027-07-09T19:00:00.000Z')
  })

  it('writes a calendar file', () => {
    const ics = buildIcs({ uid: 'abc', title: 'Dinner, drinks; more', start: '2027-01-09T19:00', tz: 'America/Chicago', url: 'https://example.com/#/e/x' })
    expect(ics).toContain('DTSTART:20270110T010000Z')
    expect(ics).toContain('DTEND:20270110T040000Z')
    expect(ics).toContain('SUMMARY:Dinner\\, drinks' + String.fromCharCode(92) + '; more')
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true)
  })
})
