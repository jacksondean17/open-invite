import { useEffect, useMemo, useReducer, useState } from 'preact/hooks'
import type { GuestView, PartyView } from '../lib/party'
import { hostHash, inviteHash, type Info, type Invite, type Status } from '../lib/protocol'
import { Session } from '../lib/session'
import { sendInvites } from '../lib/social'
import { hostKeyFor, lastName, linkedPref, people, remember, saveName, sentInvites, setLinkedPref } from '../lib/store'
import { ago, buildIcs, formatWhen, googleCalendarUrl, wallToInstant, type CalendarEntry } from '../lib/time'
import { Editor, JUST_CREATED } from './Editor'
import { APP_THEME, applyTheme } from './themes'
import { Avatar, ConfirmButton, Modal, Qr, RichText, confetti, copy, coverUrl, download, fullUrl, go, toast } from './util'

const STATUS: { id: Status; emoji: string; label: string; done: string }[] = [
  { id: 'going', emoji: '👍', label: 'Going', done: "You're going" },
  { id: 'maybe', emoji: '🤔', label: 'Maybe', done: "You're a maybe" },
  { id: 'no', emoji: '😢', label: "Can't go", done: "You can't go" },
]

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.')

export function PartyPage(props: { invite: Invite; rest: string }) {
  const { invite } = props
  const session = useMemo(() => new Session(invite, hostKeyFor(invite)), [invite.topic])
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const redraw = () => bump(0)
  const [modal, setModal] = useState<null | 'share' | 'host' | 'calendar' | 'invite' | { rsvp: Status }>(null)

  useEffect(() => {
    remember(invite, { opened: Date.now() })
    session.start(redraw)
    try {
      if (sessionStorage.getItem(JUST_CREATED) === invite.topic) {
        sessionStorage.removeItem(JUST_CREATED)
        setModal('share')
      }
    } catch {
      /* no session storage, no share sheet */
    }
    return () => session.stop()
  }, [session])

  const view = session.view()
  const info = view.info
  useEffect(() => {
    applyTheme(info ? info.theme : APP_THEME)
    document.title = info ? `${info.emoji} ${info.title}` : 'Open Invite'
    return () => {
      document.title = 'Open Invite'
    }
  }, [info?.theme, info?.title, info?.emoji])

  if (!info) {
    return (
      <div class="page center">
        {session.sync === 'loading' ? (
          <>
            <div class="spinner" aria-hidden="true" />
            <p>Finding your invite…</p>
          </>
        ) : (
          <>
            <h1 class="title">Nothing here yet</h1>
            <p>
              {session.sync === 'offline'
                ? "Couldn't reach any of this event's relays. Check your connection and try again."
                : 'No event was found for this link. It may be mistyped, or the event may have expired and been cleared away.'}
            </p>
            <div class="row">
              <button class="btn primary" onClick={() => location.reload()}>
                Try again
              </button>
              <button class="btn ghost" onClick={() => go('/')}>
                Home
              </button>
            </div>
          </>
        )}
      </div>
    )
  }

  if (props.rest === 'edit' && session.isHost) return <Editor session={session} info={info} cover={view.cover} />

  const url = fullUrl(inviteHash(invite))
  const when = formatWhen(info.start, info.end, info.tz)
  const mine = view.guests.find((g) => g.pubkey === session.me)
  const spotsLeft = info.capacity ? Math.max(0, info.capacity - view.counts.heads) : undefined
  const full = spotsLeft === 0 && mine?.status !== 'going'
  const over = wallToInstant(info.end ?? info.start, info.tz) + (info.end ? 0 : 6 * 3600 * 1000) < Date.now()
  // People here that you've been at other parties with.
  const circle = people()
  const sharedWith = (person?: string) =>
    person && person !== session.person ? (circle[person]?.events.filter((t) => t !== invite.topic).length ?? 0) : 0
  const familiar = new Map<string, string>()
  if (sharedWith(view.hostPerson)) familiar.set(view.hostPerson!, info.hostName)
  for (const g of view.guests) if (g.status !== 'no' && sharedWith(g.person)) familiar.set(g.person!, g.name)
  const familiarNames = [...familiar.values()]
  const here = new Set([view.hostPerson, ...view.guests.map((g) => g.person)])
  const invitable = Object.entries(circle).filter(([pub]) => !here.has(pub))
  const canInvite = (session.isHost || info.passOn) && !info.cancelled && invitable.length > 0
  const entry: CalendarEntry = {
    uid: invite.topic.slice(0, 32),
    title: info.title,
    start: info.start,
    end: info.end,
    tz: info.tz,
    location: info.location,
    description: info.description,
    url,
  }

  return (
    <div class="page party">
      <div class="topbar">
        <a class="brand" href="#/">
          💌 Open Invite
        </a>
        <div class="row">
          {session.isHost && (
            <button class="btn ghost small" onClick={() => go(inviteHash(invite, 'edit'))}>
              Edit
            </button>
          )}
          <button class="btn small" onClick={() => setModal('share')}>
            Share
          </button>
        </div>
      </div>

      {info.cancelled && <div class="banner">This event has been cancelled.</div>}

      <div class={'poster' + (view.cover ? ' has-image' : '')}>
        {view.cover ? <img src={coverUrl(view.cover)} alt="" /> : <span class="poster-emoji">{info.emoji}</span>}
      </div>

      <h1 class="title">{info.title}</h1>
      <p class="hosted">
        Hosted by <strong>{info.hostName}</strong>
        {session.isHost && <span class="pill solid">You're the host</span>}
      </p>

      <div class="facts">
        <button class="fact" onClick={() => setModal('calendar')} title="Add to calendar">
          <span class="fact-icon">🗓️</span>
          <span>
            <strong>{when.day}</strong>
            <small>
              {when.time}
              {when.zone && ` (${when.zone})`}
            </small>
          </span>
        </button>
        {info.location && (
          <div class="fact">
            <span class="fact-icon">📍</span>
            <span>
              <strong>
                <RichText text={info.location} />
              </strong>
              {!/^https?:\/\//.test(info.location) && (
                <small>
                  <a
                    href={'https://www.openstreetmap.org/search?query=' + encodeURIComponent(info.location)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open in a map
                  </a>
                </small>
              )}
            </span>
          </div>
        )}
      </div>

      {familiarNames.length > 0 && (
        <p class="familiar">
          <span class="familiar-faces">
            {[...familiar].slice(0, 4).map(([pub, name]) => (
              <Avatar name={name} id={pub} key={pub} />
            ))}
          </span>
          <span>
            You've partied with <strong>{listNames(familiarNames)}</strong>
          </span>
        </p>
      )}

      {!info.cancelled && (
        <section class="card rsvp-card">
          <h2>{mine ? STATUS.find((s) => s.id === mine.status)?.done : over ? 'This one has happened' : 'Can you make it?'}</h2>
          <div class="rsvp-row">
            {STATUS.map((s) => (
              <button
                key={s.id}
                class={'rsvp-btn' + (mine?.status === s.id ? ' on' : '')}
                disabled={s.id === 'going' && full}
                onClick={() => setModal({ rsvp: s.id })}
              >
                <span class="rsvp-emoji">{s.emoji}</span>
                {s.id === 'going' && full ? 'Full' : s.label}
              </button>
            ))}
          </div>
          {spotsLeft !== undefined && (
            <p class="hint">{spotsLeft === 0 ? 'Every spot is taken.' : `${spotsLeft} ${spotsLeft === 1 ? 'spot' : 'spots'} left`}</p>
          )}
          {mine && (
            <p class="hint">
              {mine.plus > 0 && `Bringing ${mine.plus} more. `}
              <button class="link" onClick={() => setModal({ rsvp: mine.status })}>
                Change your answer
              </button>
            </p>
          )}
        </section>
      )}

      {info.description && (
        <section class="card">
          <p class="description">
            <RichText text={info.description} />
          </p>
        </section>
      )}

      <Guests view={view} session={session} shared={sharedWith} />
      {canInvite && (
        <button class="btn" onClick={() => setModal('invite')}>
          👋 Invite people you've partied with
        </button>
      )}
      <Wall view={view} session={session} myName={mine?.name ?? (session.isHost ? info.hostName : '')} />

      <footer class="foot">
        <span class={'dot ' + session.sync} />
        {session.sync === 'loading'
          ? 'Connecting…'
          : session.sync === 'offline'
            ? 'Offline. Showing the last copy saved on this device.'
            : `Live on ${session.connected()} of ${invite.relays.length} relays`}
        {' · '}End-to-end encrypted · <a href="#/">What is this?</a>
        {session.isHost && (
          <>
            {' · '}
            <button class="link" onClick={() => setModal('host')}>
              Host on another device
            </button>
          </>
        )}
      </footer>

      {modal === 'share' && (
        <ShareModal url={url} info={info} isHost={session.isHost} onClose={() => setModal(null)} onInvite={canInvite ? () => setModal('invite') : undefined} />
      )}
      {modal === 'invite' && <InvitePeopleModal invite={invite} info={info} candidates={invitable} onClose={() => setModal(null)} />}
      {modal === 'calendar' && (
        <Modal title="Add to calendar" onClose={() => setModal(null)}>
          <div class="stack">
            <button
              class="btn primary"
              onClick={() => download(info.title.replace(/[^\w -]+/g, '').trim().slice(0, 40) + '.ics', 'text/calendar', buildIcs(entry))}
            >
              Download calendar file
            </button>
            <a class="btn" href={googleCalendarUrl(entry)} target="_blank" rel="noopener noreferrer">
              Open in Google Calendar
            </a>
            <p class="hint">The calendar file works with Apple Calendar, Outlook and most others.</p>
          </div>
        </Modal>
      )}
      {modal === 'host' && (
        <Modal title="Host on another device" onClose={() => setModal(null)}>
          <div class="stack">
            <p>
              Your host key lives only in this browser. Open the link below on another device to manage the event from there too, and keep
              a copy somewhere safe: if this browser's data is cleared, it is the only way back in.
            </p>
            <p class="error">Anyone who has this link can change or cancel the event. Don't send it to guests.</p>
            <button
              class="btn primary"
              onClick={() => copy(fullUrl(hostHash(invite, hostKeyFor(invite)!)), 'Host link copied. Keep it private.')}
            >
              Copy host link
            </button>
          </div>
        </Modal>
      )}
      {modal && typeof modal === 'object' && (
        <RsvpModal session={session} info={info} mine={mine} status={modal.rsvp} onClose={() => setModal(null)} />
      )}
    </div>
  )
}

function listNames(names: string[]): string {
  if (names.length <= 3) return names.join(', ').replace(/, ([^,]*)$/, ' and $1')
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} others`
}

function InvitePeopleModal(props: { invite: Invite; info: Info; candidates: [string, { name: string; events: string[] }][]; onClose: () => void }) {
  const already = new Set(sentInvites(props.invite.topic))
  const list = [...props.candidates].sort((a, b) => b[1].events.length - a[1].events.length || a[1].name.localeCompare(b[1].name))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const toggle = (pub: string) => {
    const next = new Set(picked)
    if (!next.delete(pub)) next.add(pub)
    setPicked(next)
  }
  const fresh = list.filter(([pub]) => !already.has(pub))

  async function send() {
    setBusy(true)
    const n = await sendInvites(props.invite, props.info, [...picked]).catch(() => 0)
    toast(n === picked.size ? `Invited ${n} ${n === 1 ? 'person' : 'people'}` : `Sent ${n} of ${picked.size}. The rest couldn't be delivered; try again later.`)
    props.onClose()
  }

  return (
    <Modal title="Invite people you know" onClose={props.onClose}>
      <div class="stack">
        <p class="hint">
          These are people you've been at parties with who aren't on this guest list yet. The invite shows up in their Open Invite the next
          time they open it. It isn't a text or an email, so nudge anyone who needs to see it soon.
        </p>
        {fresh.length > 1 && (
          <button class="link" onClick={() => setPicked(picked.size === fresh.length ? new Set() : new Set(fresh.map(([pub]) => pub)))}>
            {picked.size === fresh.length ? 'Clear all' : 'Select everyone'}
          </button>
        )}
        <ul class="guests pick-list">
          {list.map(([pub, person]) => (
            <li key={pub}>
              <label class="pick">
                <input type="checkbox" checked={picked.has(pub)} disabled={already.has(pub)} onChange={() => toggle(pub)} />
                <Avatar name={person.name} id={pub} />
                <span class="guest-text">
                  <strong>{person.name}</strong>
                  <small>{already.has(pub) ? 'Already invited' : `${person.events.length} ${person.events.length === 1 ? 'party' : 'parties'} together`}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button class="btn primary big" disabled={busy || picked.size === 0} onClick={send}>
          {busy ? 'Sending…' : picked.size ? `Invite ${picked.size}` : 'Pick people to invite'}
        </button>
      </div>
    </Modal>
  )
}

function ShareModal(props: { url: string; info: Info; isHost: boolean; onClose: () => void; onInvite?: () => void }) {
  const canShare = typeof navigator.share === 'function'
  return (
    <Modal title={props.isHost ? 'Invite people' : 'Share this event'} onClose={props.onClose}>
      <div class="stack">
        <p>Send this link however you like: text, group chat, email. Anyone who has it can see the event and RSVP.</p>
        <input class="link-box" readOnly value={props.url} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" />
        <div class="row">
          <button class="btn primary grow" onClick={() => copy(props.url, 'Invite link copied')}>
            Copy link
          </button>
          {canShare && (
            <button
              class="btn grow"
              onClick={() => navigator.share({ title: props.info.title, text: `${props.info.emoji} ${props.info.title}`, url: props.url }).catch(() => undefined)}
            >
              Share…
            </button>
          )}
        </div>
        {props.onInvite && (
          <button class="btn" onClick={props.onInvite}>
            👋 Invite people you've partied with
          </button>
        )}
        <Qr text={props.url} />
        <p class="hint">Or let people scan this at the door.</p>
      </div>
    </Modal>
  )
}

function RsvpModal(props: { session: Session; info: Info; mine?: GuestView; status: Status; onClose: () => void }) {
  const { info, mine } = props
  const [status, setStatus] = useState<Status>(props.status)
  const [name, setName] = useState(mine?.name ?? (props.session.isHost ? info.hostName : lastName()))
  const [plus, setPlus] = useState(mine?.plus ?? 0)
  const [note, setNote] = useState(mine?.note ?? '')
  const [recognisable, setRecognisable] = useState(mine ? !!mine.person : linkedPref())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: Event) {
    e.preventDefault()
    if (!name.trim()) return setError('Add your name so the host knows who you are.')
    setBusy(true)
    saveName(name.trim())
    try {
      setLinkedPref(recognisable)
      await props.session.rsvp({ name: name.trim(), status, plus: status === 'going' ? plus : 0, note: note.trim() || undefined }, recognisable)
      if (status === 'going') confetti(info.emoji)
      toast(status === 'going' ? "You're on the list!" : 'Answer saved')
    } catch (err) {
      toast(errText(err))
    }
    props.onClose()
  }

  return (
    <Modal title="Your answer" onClose={props.onClose}>
      <form class="stack" onSubmit={submit}>
        <div class="rsvp-row">
          {STATUS.map((s) => (
            <button type="button" key={s.id} class={'rsvp-btn' + (status === s.id ? ' on' : '')} onClick={() => setStatus(s.id)} aria-pressed={status === s.id}>
              <span class="rsvp-emoji">{s.emoji}</span>
              {s.label}
            </button>
          ))}
        </div>
        <label class="field">
          <span>Your name</span>
          <input value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={60} placeholder="What should we call you?" autofocus />
        </label>
        {status === 'going' && info.maxPlus > 0 && (
          <div class="field">
            <span>Bringing anyone?</span>
            <div class="stepper">
              <button type="button" class="btn" onClick={() => setPlus(Math.max(0, plus - 1))} disabled={plus === 0} aria-label="One fewer">
                −
              </button>
              <strong>{plus === 0 ? 'Just me' : `+${plus}`}</strong>
              <button type="button" class="btn" onClick={() => setPlus(Math.min(info.maxPlus, plus + 1))} disabled={plus >= info.maxPlus} aria-label="One more">
                +
              </button>
            </div>
          </div>
        )}
        <label class="field">
          <span>Note (optional)</span>
          <input value={note} onInput={(e) => setNote(e.currentTarget.value)} maxLength={280} placeholder="Can't wait! / Running late / I'll bring chips" />
        </label>
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        <button class="btn primary big" disabled={busy}>
          {busy ? 'Saving…' : 'Send answer'}
        </button>
        <label class="check">
          <input type="checkbox" checked={recognisable} onChange={(e) => setRecognisable(e.currentTarget.checked)} />
          <span>
            Let friends recognise me at other parties
            <small>
              People on this invite will see it's the same you elsewhere, and can invite you to their own events. Untick to answer as a
              one-off guest.
            </small>
          </span>
        </label>
        <p class="hint">Everyone with the invite link can see your name and answer. Nobody else can.</p>
      </form>
    </Modal>
  )
}

function Guests(props: { view: PartyView; session: Session; shared: (person?: string) => number }) {
  const { view, session } = props
  const [tab, setTab] = useState<Status>('going')
  const list = view.guests.filter((g) => g.status === tab)
  if (!view.guests.length) {
    return (
      <section class="card">
        <h2>Guest list</h2>
        <p class="hint">Nobody has answered yet. Be the first.</p>
      </section>
    )
  }
  return (
    <section class="card">
      <h2>Guest list</h2>
      <div class="tabs" role="tablist">
        {STATUS.map((s) => (
          <button key={s.id} role="tab" aria-selected={tab === s.id} class={'tab' + (tab === s.id ? ' on' : '')} onClick={() => setTab(s.id)}>
            {s.label} <b>{s.id === 'going' ? view.counts.heads : view.counts[s.id]}</b>
          </button>
        ))}
      </div>
      {list.length === 0 && <p class="hint">Nobody here.</p>}
      <ul class="guests">
        {list.map((g) => (
          <li key={g.pubkey}>
            <Avatar name={g.name} id={g.pubkey} />
            <span class="guest-text">
              <strong>
                {g.name}
                {g.plus > 0 && tab === 'going' && <span class="plus"> +{g.plus}</span>}
                {g.isHost && <span class="pill">Host</span>}
                {g.pubkey === session.me && !g.isHost && <span class="pill">You</span>}
              </strong>
              {g.note && <small>{g.note}</small>}
              {props.shared(g.person) > 0 && (
                <small class="together">
                  🫂 {props.shared(g.person)} {props.shared(g.person) === 1 ? 'party' : 'parties'} together
                </small>
              )}
            </span>
            {session.isHost && !g.isHost && (
              <ConfirmButton
                class="icon-btn"
                label="✕"
                confirm="Remove?"
                onConfirm={() => session.removeGuest(g.pubkey).then(() => toast(`${g.name} was removed`), (e) => toast(errText(e)))}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Wall(props: { view: PartyView; session: Session; myName: string }) {
  const { view, session } = props
  const [text, setText] = useState('')
  const [name, setName] = useState(props.myName || lastName())
  const [busy, setBusy] = useState(false)
  const needName = !props.myName

  async function submit(e: Event) {
    e.preventDefault()
    const who = (props.myName || name).trim()
    if (!text.trim() || !who || busy) return
    setBusy(true)
    saveName(who)
    try {
      await session.post(who, text.trim())
      setText('')
    } catch (err) {
      setText('')
      toast(errText(err))
    }
    setBusy(false)
  }

  return (
    <section class="card">
      <h2>Chatter</h2>
      <form class="composer" onSubmit={submit}>
        {needName && (
          <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="Your name" maxLength={60} aria-label="Your name" />
        )}
        <textarea
          value={text}
          onInput={(e) => setText(e.currentTarget.value)}
          placeholder={session.isHost ? 'Post an update for your guests…' : 'Say something to the group…'}
          rows={2}
          maxLength={2000}
          aria-label="Message"
        />
        <button class="btn primary small" disabled={busy || !text.trim() || !(props.myName || name).trim()}>
          Post
        </button>
      </form>
      <ul class="posts">
        {view.posts.map((p) => (
          <li key={p.key}>
            <Avatar name={p.name} id={p.pubkey} />
            <div class="post-body">
              <div class="post-head">
                <strong>{p.name}</strong>
                {p.isHost && <span class="pill solid">Host</span>}
                <small>{ago(p.at)}</small>
                {p.pubkey === session.me ? (
                  <ConfirmButton class="link" label="Delete" confirm="Really delete?" onConfirm={() => session.deletePost(p.d).catch((e) => toast(errText(e)))} />
                ) : (
                  session.isHost && (
                    <ConfirmButton class="link" label="Hide" confirm="Hide for everyone?" onConfirm={() => session.hidePost(p.key).catch((e) => toast(errText(e)))} />
                  )
                )}
              </div>
              <p>
                <RichText text={p.text} />
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
