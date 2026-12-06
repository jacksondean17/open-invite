import { describe, expect, it } from 'vitest'
import {
  backupAuthor,
  buildBackup,
  identityHash,
  identityKey,
  inboxTopic,
  openBackup,
  openInvite,
  parseIdentityHash,
  sealInvite,
  type InviteCard,
} from '../src/lib/identity'
import { Party } from '../src/lib/party'
import { buildEvent, bytesToHex, createEvent, getPublicKey, guestKey, inviteHash, hostHash, linkIdentity, randomBytes, type Info } from '../src/lib/protocol'

const far = Math.floor(Date.now() / 1000) + 86400
const info: Info = {
  title: 'Game night',
  start: '2027-02-01T19:00',
  tz: 'UTC',
  hostName: 'Sam',
  theme: 'disco',
  emoji: '🎲',
  maxPlus: 0,
  passOn: true,
  blocked: [],
  hiddenPosts: [],
}

describe('recognising people across parties', () => {
  it('shows the same person at two parties, and nothing on the wire links them', () => {
    const annSeed = randomBytes(32)
    const ann = identityKey(annSeed)
    const persons: (string | undefined)[] = []
    const wire: string[] = []
    for (let i = 0; i < 2; i++) {
      const { invite, hostKey } = createEvent()
      const key = guestKey(annSeed, invite)
      const id = linkIdentity(ann, invite.topic, getPublicKey(key))
      const ev = buildEvent(invite, key, { type: 'rsvp', body: { name: 'Ann', status: 'going', plus: 0, id } }, { expiresAt: far })
      wire.push(JSON.stringify(ev))
      const party = new Party(invite)
      party.add(buildEvent(invite, hostKey, { type: 'info', body: info }, { expiresAt: far }))
      party.add(ev)
      persons.push(party.view().guests[0].person)
    }
    expect(persons[0]).toBe(getPublicKey(ann))
    expect(persons[1]).toBe(getPublicKey(ann))
    for (const w of wire) expect(w).not.toContain(getPublicKey(ann))
    expect(JSON.parse(wire[0]).pubkey).not.toBe(JSON.parse(wire[1]).pubkey)
  })

  it("won't let someone claim an identity that isn't theirs", () => {
    const { invite, hostKey } = createEvent()
    const ann = identityKey(randomBytes(32))
    const annKey = randomBytes(32)
    const proof = linkIdentity(ann, invite.topic, getPublicKey(annKey))
    const mallory = randomBytes(32)
    const party = new Party(invite)
    party.add(buildEvent(invite, hostKey, { type: 'info', body: info }, { expiresAt: far }))
    // Replaying Ann's proof under another key, or at another party, proves nothing.
    party.add(buildEvent(invite, mallory, { type: 'rsvp', body: { name: 'Ann', status: 'going', plus: 0, id: proof } }, { expiresAt: far }))
    expect(party.view().guests[0].person).toBeUndefined()
    const other = createEvent()
    const elsewhere = new Party(other.invite)
    elsewhere.add(buildEvent(other.invite, annKey, { type: 'rsvp', body: { name: 'Ann', status: 'going', plus: 0, id: proof } }, { expiresAt: far }))
    expect(elsewhere.view().guests[0].person).toBeUndefined()
  })

  it('carries the host identity and lends it to posts', () => {
    const { invite, hostKey } = createEvent()
    const sam = identityKey(randomBytes(32))
    const party = new Party(invite)
    const hostId = linkIdentity(sam, invite.topic, invite.hostPub)
    party.add(buildEvent(invite, hostKey, { type: 'info', body: { ...info, hostId } }, { expiresAt: far }))
    party.add(buildEvent(invite, hostKey, { type: 'post', body: { name: 'Sam', text: 'hi' } }, { expiresAt: far, postId: 'aaaaaaaaaaaaaaaa' }))
    const v = party.view()
    expect(v.hostPerson).toBe(getPublicKey(sam))
    expect(v.posts[0].person).toBe(getPublicKey(sam))
  })
})

describe('inbox', () => {
  const { invite, hostKey } = createEvent()
  const card: InviteCard = { hash: inviteHash(invite), title: 'Game night', emoji: '🎲', start: '2027-02-01T19:00', tz: 'UTC', hostName: 'Sam' }

  it('delivers an invite only its recipient can read', () => {
    const sam = identityKey(randomBytes(32))
    const ann = identityKey(randomBytes(32))
    const ev = sealInvite(sam, 'Sam', getPublicKey(ann), card, far)
    expect(ev.tags).toContainEqual(['t', inboxTopic(getPublicKey(ann))])
    const wire = JSON.stringify(ev)
    for (const secret of ['Game night', getPublicKey(sam), getPublicKey(ann), card.hash]) expect(wire).not.toContain(secret)
    const item = openInvite(ann, ev)!
    expect(item.title).toBe('Game night')
    expect(item.from).toBe(getPublicKey(sam))
    expect(item.topic).toBe(invite.topic)
    expect(openInvite(identityKey(randomBytes(32)), ev)).toBeNull()
  })

  it('refuses an invite that would hand over host keys', () => {
    const sam = identityKey(randomBytes(32))
    const ann = identityKey(randomBytes(32))
    const ev = sealInvite(sam, 'Sam', getPublicKey(ann), { ...card, hash: hostHash(invite, hostKey) }, far)
    expect(openInvite(ann, ev)).toBeNull()
  })
})

describe('personal link and backup', () => {
  it('round-trips the personal link', () => {
    const seed = randomBytes(32)
    expect(parseIdentityHash('#' + identityHash(seed))).toEqual(seed)
    expect(parseIdentityHash('#/i/abc')).toBeNull()
  })

  it('restores a backup with the same seed and no other', () => {
    const seed = randomBytes(32)
    const { invite, hostKey } = createEvent()
    const backup = {
      name: 'Ann',
      events: [{ hash: inviteHash(invite), hostKey: bytesToHex(hostKey), title: 'Game night' }],
      removed: [],
      people: { ['ab'.repeat(32)]: { name: 'Bo', events: [invite.topic] } },
    }
    const ev = buildBackup(seed, backup)
    expect(ev.pubkey).toBe(backupAuthor(seed))
    expect(ev.pubkey).not.toBe(getPublicKey(identityKey(seed)))
    expect(JSON.stringify(ev)).not.toContain('Game night')
    const back = openBackup(seed, ev)!
    expect(back.name).toBe('Ann')
    expect(back.events[0].hostKey).toBe(backup.events[0].hostKey)
    expect(back.people['ab'.repeat(32)].events).toEqual([invite.topic])
    expect(openBackup(randomBytes(32), ev)).toBeNull()
  })
})
