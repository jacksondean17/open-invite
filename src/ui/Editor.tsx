import { useEffect, useRef, useState } from 'preact/hooks'
import { DEFAULT_RELAYS, bytesToHex, cleanRelays, createEvent, inviteHash, type Cover, type Info } from '../lib/protocol'
import { Session } from '../lib/session'
import { lastName, remember, saveName } from '../lib/store'
import { localZone, nextSaturdayEvening } from '../lib/time'
import { DEFAULT_THEME, EMOJI, THEMES, applyTheme } from './themes'
import { ConfirmButton, coverUrl, go, shrinkImage, toast } from './util'

/** Set when an event has just been made, so its page opens with the share sheet up. */
export const JUST_CREATED = 'open-invite:just-created'

export function Editor(props: { session?: Session; info?: Info; cover?: Cover }) {
  const old = props.info
  const editing = !!props.session
  const [title, setTitle] = useState(old?.title ?? '')
  const [emoji, setEmoji] = useState(old?.emoji ?? '🎉')
  const [theme, setTheme] = useState(old?.theme ?? DEFAULT_THEME)
  const [hostName, setHostName] = useState(old?.hostName ?? lastName())
  const [start, setStart] = useState(old?.start ?? nextSaturdayEvening())
  const [end, setEnd] = useState(old?.end ?? '')
  const [place, setPlace] = useState(old?.location ?? '')
  const [description, setDescription] = useState(old?.description ?? '')
  const [maxPlus, setMaxPlus] = useState(old?.maxPlus ?? 1)
  const [passOn, setPassOn] = useState(old?.passOn ?? true)
  const [capacity, setCapacity] = useState(old?.capacity ? String(old.capacity) : '')
  const [cover, setCover] = useState<Cover | undefined>(props.cover)
  const [coverChanged, setCoverChanged] = useState(false)
  const [relays, setRelays] = useState(DEFAULT_RELAYS.join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const tz = old?.tz ?? localZone()

  useEffect(() => applyTheme(theme), [theme])

  async function pickImage(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    try {
      setCover(await shrinkImage(file))
      setCoverChanged(true)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'That file is not an image this browser can read.')
    }
    if (fileInput.current) fileInput.current.value = ''
  }

  function collect(): Info | null {
    if (!title.trim()) return setError('Give your event a name.'), null
    if (!start) return setError('Pick a date and time.'), null
    if (end && end <= start) return setError('The end has to come after the start.'), null
    if (!hostName.trim()) return setError('Add your name so guests know who is inviting them.'), null
    const cap = parseInt(capacity, 10)
    return {
      title: title.trim(),
      start,
      end: end || undefined,
      tz,
      location: place.trim() || undefined,
      description: description.trim() || undefined,
      hostName: hostName.trim(),
      theme,
      emoji,
      maxPlus,
      capacity: cap > 0 ? cap : undefined,
      cancelled: old?.cancelled,
      passOn,
      blocked: old?.blocked ?? [],
      hiddenPosts: old?.hiddenPosts ?? [],
    }
  }

  async function save(e: Event) {
    e.preventDefault()
    if (busy) return
    const info = collect()
    if (!info) return
    setError('')
    setBusy(true)
    saveName(info.hostName)
    let session = props.session
    if (!session) {
      const relayList = cleanRelays(relays.split(/[\s,]+/))
      if (!relayList.length) {
        setBusy(false)
        return setError('List at least one relay, or restore the defaults.')
      }
      const made = createEvent(relayList)
      // Store the host key before anything else: it is the only proof of ownership.
      remember(made.invite, { hostKey: bytesToHex(made.hostKey), title: info.title, emoji: info.emoji, start: info.start, tz })
      session = new Session(made.invite, made.hostKey)
      try {
        sessionStorage.setItem(JUST_CREATED, made.invite.topic)
      } catch {
        /* only skips the share sheet */
      }
    }
    try {
      await session.saveInfo(info)
      if (coverChanged || (!editing && cover)) await session.saveCover(cover ?? null)
      if (editing) toast('Saved')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Something went wrong while saving.')
    }
    if (!editing) session.stop()
    go(inviteHash(session.invite))
  }

  async function setCancelled(cancelled: boolean) {
    if (!props.session) return
    try {
      await props.session.patchInfo((i) => ({ ...i, cancelled: cancelled || undefined }))
      toast(cancelled ? 'Event cancelled' : 'Event is back on')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save.')
    }
    go(inviteHash(props.session.invite))
  }

  return (
    <form class="page editor" onSubmit={save}>
      <div class="topbar">
        <button type="button" class="btn ghost small" onClick={() => go(props.session ? inviteHash(props.session.invite) : '/')}>
          ← Back
        </button>
        <span class="brand">{editing ? 'Edit event' : 'New event'}</span>
      </div>

      <div class={'poster' + (cover ? ' has-image' : '')}>
        {cover ? <img src={coverUrl(cover)} alt="" /> : <span class="poster-emoji">{emoji}</span>}
        <div class="poster-tools">
          <button type="button" class="btn small" onClick={() => fileInput.current?.click()}>
            {cover ? 'Change image' : 'Add image'}
          </button>
          {cover && (
            <button
              type="button"
              class="btn small"
              onClick={() => {
                setCover(undefined)
                setCoverChanged(true)
              }}
            >
              Remove
            </button>
          )}
        </div>
        <input ref={fileInput} type="file" accept="image/*" hidden onChange={pickImage} />
      </div>

      <textarea
        class="title-input"
        value={title}
        onInput={(e) => setTitle(e.currentTarget.value.replace(/\s*\n\s*/g, ' '))}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        placeholder="Name your event"
        rows={1}
        maxLength={140}
        aria-label="Event name"
        autofocus={!editing}
      />

      <fieldset class="field">
        <legend>Emoji</legend>
        <div class="emoji-grid">
          {EMOJI.map((em) => (
            <button type="button" class={'emoji-btn' + (em === emoji ? ' on' : '')} onClick={() => setEmoji(em)} key={em} aria-pressed={em === emoji}>
              {em}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset class="field">
        <legend>Look</legend>
        <div class="theme-row">
          {THEMES.map((t) => (
            <button
              type="button"
              key={t.id}
              class={'swatch' + (t.id === theme ? ' on' : '')}
              style={{ background: t.vars['--bg'], color: t.vars['--ink'], fontFamily: t.vars['--title-font'] }}
              onClick={() => setTheme(t.id)}
              aria-pressed={t.id === theme}
            >
              {t.name}
            </button>
          ))}
        </div>
      </fieldset>

      <div class="card form-card">
        <label class="field">
          <span>Hosted by</span>
          <input value={hostName} onInput={(e) => setHostName(e.currentTarget.value)} placeholder="Your name" maxLength={60} />
        </label>
        <div class="two">
          <label class="field">
            <span>Starts</span>
            <input type="datetime-local" value={start} onInput={(e) => setStart(e.currentTarget.value.slice(0, 16))} required />
          </label>
          <label class="field">
            <span>Ends (optional)</span>
            <input type="datetime-local" value={end} min={start} onInput={(e) => setEnd(e.currentTarget.value.slice(0, 16))} />
          </label>
        </div>
        <p class="hint">Times are in {tz.replace(/_/g, ' ')}.</p>
        <label class="field">
          <span>Where</span>
          <input value={place} onInput={(e) => setPlace(e.currentTarget.value)} placeholder="Address, place or link" maxLength={300} />
        </label>
        <label class="field">
          <span>Details</span>
          <textarea
            value={description}
            onInput={(e) => setDescription(e.currentTarget.value)}
            placeholder="What should people know? What to bring, where to park, the dress code…"
            rows={5}
            maxLength={5000}
          />
        </label>
        <div class="two">
          <label class="field">
            <span>Plus-ones per guest</span>
            <select value={String(maxPlus)} onChange={(e) => setMaxPlus(Number(e.currentTarget.value))}>
              <option value="0">None</option>
              <option value="1">Up to 1</option>
              <option value="2">Up to 2</option>
              <option value="3">Up to 3</option>
              <option value="5">Up to 5</option>
            </select>
          </label>
          <label class="field">
            <span>Guest limit (optional)</span>
            <input type="number" min="1" inputMode="numeric" value={capacity} onInput={(e) => setCapacity(e.currentTarget.value)} placeholder="No limit" />
          </label>
        </div>
        <label class="check">
          <input type="checkbox" checked={passOn} onChange={(e) => setPassOn(e.currentTarget.checked)} />
          <span>
            Guests can invite people they know
            <small>Adds an "invite friends" button for guests. Anyone with the link can share it either way.</small>
          </span>
        </label>
      </div>

      {!editing && (
        <details class="card advanced">
          <summary>Advanced: where the data lives</summary>
          <p class="hint">
            The encrypted event is stored on these Nostr relays, one per line. The defaults are free public relays. To depend on nobody,
            list a relay you run yourself. The list is fixed once the event is created because it is part of the invite link.
          </p>
          <textarea value={relays} onInput={(e) => setRelays(e.currentTarget.value)} rows={5} spellcheck={false} aria-label="Relays" />
          <button type="button" class="btn ghost small" onClick={() => setRelays(DEFAULT_RELAYS.join('\n'))}>
            Restore defaults
          </button>
        </details>
      )}

      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}

      <button class="btn primary big" disabled={busy}>
        {busy ? 'Saving…' : editing ? 'Save changes' : 'Create event'}
      </button>

      {editing && (
        <div class="danger-zone">
          {old?.cancelled ? (
            <button type="button" class="btn ghost small" onClick={() => setCancelled(false)}>
              Un-cancel this event
            </button>
          ) : (
            <ConfirmButton label="Cancel this event" confirm="Tap again to cancel it for everyone" onConfirm={() => setCancelled(true)} />
          )}
        </div>
      )}
    </form>
  )
}
