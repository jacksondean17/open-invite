import { useEffect, useReducer, useState } from 'preact/hooks'
import { identityHash } from '../lib/identity'
import { pendingInvites, watchInbox } from '../lib/social'
import { deviceSeed, dismiss, forgetHash, lastName, entryOf, people, remembered, saveName, type Remembered } from '../lib/store'
import { formatWhen } from '../lib/time'
import { APP_THEME, applyTheme } from './themes'
import { Avatar, ConfirmButton, Modal, copy, fullUrl, go } from './util'

export const REPO_URL = 'https://github.com/jacksondean17/open-invite'

function badge(e: Remembered): string {
  if (e.cancelled) return 'Cancelled'
  if (e.hostKey) return 'Hosting'
  if (e.status === 'going') return 'Going'
  if (e.status === 'maybe') return 'Maybe'
  if (e.status === 'no') return "Can't go"
  return 'Invited'
}

const parties = (n: number) => `${n} ${n === 1 ? 'party' : 'parties'} together`

export function Home(props: { version: number }) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const redraw = () => bump(0)
  const [modal, setModal] = useState<null | 'you' | { person: string }>(null)
  const [showStrangers, setShowStrangers] = useState(false)
  useEffect(() => {
    applyTheme(APP_THEME)
    watchInbox(redraw)
  }, [])

  void props.version // a new version means stored data changed underneath us
  const events = remembered()
  const circle = people()
  const invites = pendingInvites()
  const fromFriends = invites.filter((i) => circle[i.from])
  const fromStrangers = invites.filter((i) => !circle[i.from])
  const peopleList = Object.entries(circle).sort((a, b) => b[1].events.length - a[1].events.length || a[1].name.localeCompare(b[1].name))
  const shownInvites = showStrangers ? invites : fromFriends
  const returning = events.length > 0 || peopleList.length > 0

  return (
    <div class="page home">
      <div class="topbar">
        <span class="brand">💌 Open Invite</span>
        <div class="row">
          <button class="btn ghost small" onClick={() => setModal('you')}>
            {lastName() ? `👤 ${lastName()}` : '👤 You'}
          </button>
          <a class="btn ghost small" href={REPO_URL} target="_blank" rel="noopener noreferrer">
            Source
          </a>
        </div>
      </div>

      <header class={'hero' + (returning ? ' compact' : '')}>
        <h1>Throw a party. Skip the platform.</h1>
        {!returning && (
          <p>
            Make an invite page, send one link, collect RSVPs. No accounts, no app, no phone numbers, and no company holding your guest
            list or your friend graph.
          </p>
        )}
        <button class="btn primary big" onClick={() => go('/new')}>
          Create an event
        </button>
      </header>

      {invites.length > 0 && (
        <section>
          <h2 class="section-title">Invites for you</h2>
          <ul class="event-list">
            {shownInvites.map((i) => {
              const when = i.start ? formatWhen(i.start, undefined, i.tz) : null
              const known = circle[i.from]
              return (
                <li class="card event-row" key={i.id}>
                  <a href={'#' + i.hash} class="event-link">
                    <span class="event-emoji">{i.emoji}</span>
                    <span class="event-text">
                      <strong>{i.title}</strong>
                      <small>{when ? `${when.day} · ${when.time}` : 'Open for details'}</small>
                      <small>
                        From {known ? known.name : i.fromName}
                        {known ? ` · ${parties(known.events.length)}` : " · someone you haven't partied with"}
                      </small>
                    </span>
                  </a>
                  <button
                    class="icon-btn"
                    aria-label="Dismiss invite"
                    onClick={() => {
                      dismiss(i.id)
                      redraw()
                    }}
                  >
                    ✕
                  </button>
                </li>
              )
            })}
          </ul>
          {fromStrangers.length > 0 && !showStrangers && (
            <p class="hint">
              <button class="link" onClick={() => setShowStrangers(true)}>
                Show {fromStrangers.length} from people you haven't partied with
              </button>
            </p>
          )}
        </section>
      )}

      {events.length > 0 && (
        <section>
          <h2 class="section-title">Your events</h2>
          <ul class="event-list">
            {events.map((e) => {
              const when = e.start && e.tz ? formatWhen(e.start, undefined, e.tz) : null
              return (
                <li class="card event-row" key={e.hash}>
                  <a href={'#' + e.hash} class="event-link">
                    <span class="event-emoji">{e.emoji ?? '🎉'}</span>
                    <span class="event-text">
                      <strong>{e.title ?? 'Untitled event'}</strong>
                      <small>{when ? `${when.day} · ${when.time}` : 'Open to load details'}</small>
                    </span>
                    <span class={'pill' + (e.hostKey ? ' solid' : '')}>{badge(e)}</span>
                  </a>
                  <ConfirmButton
                    class="icon-btn"
                    label="✕"
                    confirm={e.hostKey ? 'Lose host access?' : 'Remove?'}
                    onConfirm={() => {
                      forgetHash(e.hash)
                      redraw()
                    }}
                  />
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {peopleList.length > 0 && (
        <section>
          <h2 class="section-title">People you've partied with</h2>
          <div class="people">
            {peopleList.map(([pub, p]) => (
              <button class="person" key={pub} onClick={() => setModal({ person: pub })}>
                <Avatar name={p.name} id={pub} />
                <span>
                  <strong>{p.name}</strong>
                  <small>{p.events.length === 1 ? '1 party' : `${p.events.length} parties`}</small>
                </span>
              </button>
            ))}
          </div>
          <p class="hint">
            Built in this browser from the guest lists of events you were part of. No server holds it. Invite any of them from an event's
            page.
          </p>
        </section>
      )}

      <section>
        <h2 class="section-title">How it works</h2>
        <div class="how">
          <div class="card">
            <h3>🔗 The link is the invite</h3>
            <p>
              Each event gets a link with a secret key inside it. Anyone with the link can see the page and RSVP. The key never leaves the
              part of the link that browsers keep to themselves.
            </p>
          </div>
          <div class="card">
            <h3>🔒 Encrypted before it leaves</h3>
            <p>
              Details, names and comments are encrypted in your browser, then stored on public Nostr relays. The relays hold scrambled
              bytes. They can't read your event or tell who is coming.
            </p>
          </div>
          <div class="card">
            <h3>🫂 Your people, without a platform</h3>
            <p>
              When you RSVP, friends on the same invite can recognise you at the next party. Your browser builds a list of people you've
              partied with, shows who you know on each new invite, and lets you invite them to your own.
            </p>
          </div>
          <div class="card">
            <h3>🪶 Nothing to run</h3>
            <p>
              This whole app is one HTML file. There is no backend and no database. If a relay disappears the others still have your
              event, and anyone can host a copy of the page.
            </p>
          </div>
        </div>
      </section>

      <footer class="foot">
        Free and open source. <a href={REPO_URL}>Read the code or host your own copy.</a>
      </footer>

      {modal === 'you' && <YouModal onClose={() => (setModal(null), redraw())} />}
      {modal && typeof modal === 'object' && circle[modal.person] && (
        <Modal title={circle[modal.person].name} onClose={() => setModal(null)}>
          <div class="stack">
            <p class="hint">Parties you were both part of:</p>
            <ul class="guests">
              {circle[modal.person].events.map((topic) => {
                const entry = entryOf(topic)
                return (
                  <li key={topic}>
                    <span class="event-emoji">{entry?.emoji ?? '🎉'}</span>
                    <span class="guest-text">
                      {entry ? <a href={'#' + entry.hash}>{entry.title ?? 'Untitled event'}</a> : 'An event no longer on your list'}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        </Modal>
      )}
    </div>
  )
}

function YouModal(props: { onClose: () => void }) {
  const [name, setName] = useState(lastName())
  const [reveal, setReveal] = useState(false)
  return (
    <Modal title="You" onClose={props.onClose}>
      <div class="stack">
        <label class="field">
          <span>Your name</span>
          <input
            value={name}
            maxLength={60}
            placeholder="What friends call you"
            onInput={(e) => {
              setName(e.currentTarget.value)
              saveName(e.currentTarget.value.trim())
            }}
          />
        </label>
        <p class="hint">
          There is no account. Your identity is a key that lives in this browser. It is what lets friends recognise you from one party to
          the next, and where their invites are delivered.
        </p>
        <h3>Use another device, or keep a backup</h3>
        <p class="hint">
          Open your personal link on another phone or computer to bring your identity, events and people along. Save it somewhere safe
          too: if this browser's data is cleared, it is the only way back.
        </p>
        {reveal ? (
          <>
            <p class="error">Anyone with this link becomes you: they can read your invites and manage events you host. Never share it.</p>
            <button class="btn primary" onClick={() => copy(fullUrl(identityHash(deviceSeed())), 'Personal link copied. Keep it private.')}>
              Copy my personal link
            </button>
          </>
        ) : (
          <button class="btn" onClick={() => setReveal(true)}>
            Get my personal link
          </button>
        )}
      </div>
    </Modal>
  )
}
