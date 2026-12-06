import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { bytesToHex, inviteHash, parseHash } from './lib/protocol'
import { remember } from './lib/store'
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

function Screen() {
  const hash = useHash()
  const path = hash.replace(/^#/, '')

  if (path === '' || path === '/') return <Home />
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
