/**
 * End-to-end check against the real default relays: a host publishes an event,
 * a guest answers, and a third reader who knows only the link sees it all.
 * Everything sent is throwaway test data that expires within the hour.
 */
import { expect, it } from 'vitest'
import { publish, watch } from '../src/lib/net'
import { Party } from '../src/lib/party'
import { DEFAULT_RELAYS, b64encode, buildEvent, createEvent, inviteHash, parseHash, randomBytes, type Info } from '../src/lib/protocol'

const info: Info = {
  title: 'Relay check',
  start: '2030-01-01T19:00',
  tz: 'UTC',
  hostName: 'Test host',
  theme: 'disco',
  emoji: '🧪',
  maxPlus: 1,
  passOn: true,
  blocked: [],
  hiddenPosts: [],
}

it('stores and serves a whole party on the default relays', async () => {
  const { invite, hostKey } = createEvent()
  const guest = randomBytes(32)
  const expiresAt = Math.floor(Date.now() / 1000) + 3600
  const cover = { mime: 'image/webp', data: b64encode(randomBytes(27000)) }

  const sent = [
    buildEvent(invite, hostKey, { type: 'info', body: info }, { expiresAt }),
    buildEvent(invite, hostKey, { type: 'cover', body: cover }, { expiresAt }),
    buildEvent(invite, guest, { type: 'rsvp', body: { name: 'Test guest', status: 'going', plus: 1 } }, { expiresAt }),
    buildEvent(invite, guest, { type: 'post', body: { name: 'Test guest', text: 'hello' } }, { expiresAt, postId: 'abcdef0123456789' }),
  ]
  const accepted: Record<string, number> = Object.fromEntries(DEFAULT_RELAYS.map((r) => [r, 0]))
  for (const ev of sent) {
    const res = await publish(invite.relays, ev)
    for (const url of res.ok) accepted[url]++
    for (const f of res.failed) console.log(`  rejected by ${f.url}: ${f.reason}`)
    expect(res.ok.length, 'at least one relay must accept each event').toBeGreaterThan(0)
  }
  console.log('accepted per relay (of 4 events):', accepted)

  // A reader starts from nothing but the link text.
  const reader = parseHash('#' + inviteHash(invite))!.invite
  const party = new Party(reader)
  await new Promise<void>((resolve) => {
    const w = watch(reader, (ev) => party.add(ev), () => {
      w.close()
      resolve()
    })
  })
  const v = party.view()
  expect(v.info?.title).toBe('Relay check')
  expect(v.cover?.data).toBe(cover.data)
  expect(v.guests.map((g) => [g.name, g.status, g.plus])).toEqual([['Test guest', 'going', 1]])
  expect(v.posts.map((p) => p.text)).toEqual(['hello'])
  expect(Object.values(accepted).filter((n) => n === 4).length, 'most relays should take everything').toBeGreaterThanOrEqual(3)
})

it('delivers an inbox invite and stores a personal backup', async () => {
  const { identityKey, sealInvite, openInvite, inboxTopic, buildBackup, openBackup, backupAuthor } = await import('../src/lib/identity')
  const { query } = await import('../src/lib/net')
  const { KIND, getPublicKey } = await import('../src/lib/protocol')
  const { invite } = createEvent()
  const sam = identityKey(randomBytes(32))
  const annSeed = randomBytes(32)
  const ann = identityKey(annSeed)
  const expiresAt = Math.floor(Date.now() / 1000) + 3600
  const card = { hash: inviteHash(invite), title: 'Relay check', emoji: '🧪', start: '2030-01-01T19:00', tz: 'UTC', hostName: 'Test host' }
  const sent = await publish(DEFAULT_RELAYS, sealInvite(sam, 'Test host', getPublicKey(ann), card, expiresAt))
  expect(sent.ok.length).toBeGreaterThan(0)
  const got = await query(DEFAULT_RELAYS, { kinds: [KIND], '#t': [inboxTopic(getPublicKey(ann))] })
  expect(got.map((ev) => openInvite(ann, ev)?.title)).toEqual(['Relay check'])

  const backup = { name: 'Test', events: [{ hash: inviteHash(invite), title: 'Relay check' }], removed: [], people: {} }
  const saved = await publish(DEFAULT_RELAYS, buildBackup(annSeed, backup))
  expect(saved.ok.length).toBeGreaterThan(0)
  const found = await query(DEFAULT_RELAYS, { kinds: [KIND], authors: [backupAuthor(annSeed)], '#d': ['book'] })
  expect(openBackup(annSeed, found[0])?.events[0].title).toBe('Relay check')
})
