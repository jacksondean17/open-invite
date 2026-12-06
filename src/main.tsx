import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { parseIdentityHash } from './lib/identity'
import { identityChanged, startBackup } from './lib/social'
import { bytesToHex, inviteHash, parseHash } from './lib/protocol'
import { remember, setSeed } from './lib/store'
import './styles.css'
import { Editor } from './ui/Editor'
import { Home } from './ui/Home'
import { PartyPage } from './ui/PartyPage'
import { APP_THEME, applyTheme } from './ui/themes'
import { Toasts, go, toast } from './ui/util'

function useHash(): string {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => {
      setHash(location.hash)
      window.scrollTo(0, 0)
    }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return hash
}

/** Shown when someone opens their personal link on a new device. */
function AdoptIdentity(props: { seed: Uint8Array }) {
  const [busy, setBusy] = useState(false)
  useEffect(() => applyTheme(APP_THEME), [])
  async function accept() {
    setBusy(true)
    setSeed(props.seed)
    const found = await identityChanged()
    // Replace, so the secret doesn't sit in this tab's history.
    location.replace('#/')
    setTimeout(() => toast(found ? 'Welcome back. Your events and people are here.' : 'This device is now you.'), 300)
  }
  return (
    <div class="page center">
      <h1 class="title">Bring yourself to this device?</h1>
      <p>
        This is a personal link. Using it makes this browser you: your events, the people you've partied with and your invites will show
        up here. Only continue if the link is your own.
      </p>
      <div class="row">
        <button class="btn primary" disabled={busy} onClick={accept}>
          {busy ? 'Restoring…' : "Yes, it's mine"}
        </button>
        <button class="btn ghost" onClick={() => location.replace('#/')}>
          Cancel
        </button>
      </div>
    </div>
  )
}

function Screen() {
  const hash = useHash()
  const path = hash.replace(/^#/, '')
  const [version, setVersion] = useState(0)
  useEffect(() => startBackup(() => setVersion((v) => v + 1)), [])

  if (path === '' || path === '/') return <Home version={version} />
  const seed = parseIdentityHash(hash)
  if (seed) return <AdoptIdentity seed={seed} />
  if (path === '/new') return <Editor key="new" />

  const parsed = parseHash(hash)
  if (parsed?.hostKey) {
    // A host link: keep the key in this browser, then get it out of the address bar.
    remember(parsed.invite, { hostKey: bytesToHex(parsed.hostKey) })
    location.replace('#' + inviteHash(parsed.invite))
    setTimeout(() => toast('This device can now manage the event.'), 300)
    return null
  }
  if (parsed) return <PartyPage key={parsed.invite.topic} invite={parsed.invite} rest={parsed.rest} />

  applyTheme(APP_THEME)
  return (
    <div class="page center">
      <h1 class="title">That link doesn't look right</h1>
      <p>Part of it may have been cut off. Ask whoever sent it to share it again.</p>
      <button class="btn primary" onClick={() => go('/')}>
        Home
      </button>
    </div>
  )
}

render(
  <>
    <Screen />
    <Toasts />
  </>,
  document.getElementById('app')!,
)
