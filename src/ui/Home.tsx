import { useEffect, useState } from 'preact/hooks'
import { forgetHash, remembered, type Remembered } from '../lib/store'
import { formatWhen } from '../lib/time'
import { APP_THEME, applyTheme } from './themes'
import { ConfirmButton, go } from './util'

export const REPO_URL = 'https://github.com/jacksondean17/open-invite'

function badge(e: Remembered): string {
  if (e.cancelled) return 'Cancelled'
  if (e.hostKey) return 'Hosting'
  if (e.status === 'going') return 'Going'
  if (e.status === 'maybe') return 'Maybe'
  if (e.status === 'no') return "Can't go"
  return 'Invited'
}

export function Home() {
  const [events, setEvents] = useState(remembered)
  useEffect(() => applyTheme(APP_THEME), [])

  return (
    <div class="page home">
      <div class="topbar">
        <span class="brand">💌 Open Invite</span>
        <a class="btn ghost small" href={REPO_URL} target="_blank" rel="noopener noreferrer">
          Source
        </a>
      </div>

      <header class="hero">
        <h1>Throw a party. Skip the platform.</h1>
        <p>
          Make an invite page, send one link, collect RSVPs. No accounts, no app, no phone numbers, and no company holding your guest list.
        </p>
        <button class="btn primary big" onClick={() => go('/new')}>
          Create an event
        </button>
      </header>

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
                      setEvents(remembered())
                    }}
                  />
                </li>
              )
            })}
          </ul>
          <p class="hint">This list is kept in this browser only. Clearing site data empties it.</p>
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
    </div>
  )
}
