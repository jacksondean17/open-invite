import qrcode from 'qrcode-generator'
import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { b64encode, type Cover } from '../lib/protocol'

// ---------- navigation ----------

export function go(hash: string): void {
  location.hash = hash
}

export function fullUrl(hash: string): string {
  return location.href.split('#')[0] + '#' + hash
}

// ---------- toasts ----------

let pushToast: (msg: string) => void = () => undefined

export function toast(msg: string): void {
  pushToast(msg)
}

export function Toasts() {
  const [items, setItems] = useState<{ id: number; msg: string }[]>([])
  useEffect(() => {
    let n = 0
    pushToast = (msg) => {
      const id = ++n
      setItems((list) => [...list, { id, msg }])
      setTimeout(() => setItems((list) => list.filter((i) => i.id !== id)), 4500)
    }
    return () => {
      pushToast = () => undefined
    }
  }, [])
  return (
    <div class="toasts" role="status" aria-live="polite">
      {items.map((i) => (
        <div class="toast" key={i.id}>
          {i.msg}
        </div>
      ))}
    </div>
  )
}

export async function copy(text: string, done = 'Copied'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    // Clipboard access needs a secure page; fall back to the old way.
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    toast(ok ? done : 'Could not copy. Select the text and copy it by hand.')
  }
}

// ---------- modal ----------

export function Modal(props: { title: string; onClose: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose()
    document.addEventListener('keydown', onKey)
    document.body.classList.add('modal-open')
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.classList.remove('modal-open')
    }
  }, [])
  return (
    <div class="scrim" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class="modal" role="dialog" aria-modal="true" aria-label={props.title}>
        <div class="modal-head">
          <h2>{props.title}</h2>
          <button class="icon-btn" onClick={props.onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {props.children}
      </div>
    </div>
  )
}

/** A button that asks once more before doing something that can't be undone. */
export function ConfirmButton(props: { label: string; confirm: string; onConfirm: () => void; class?: string }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 4000)
    return () => clearTimeout(t)
  }, [armed])
  return (
    <button
      type="button"
      class={(props.class ?? 'btn ghost small') + (armed ? ' danger' : '')}
      onClick={() => {
        if (armed) props.onConfirm()
        setArmed(!armed)
      }}
    >
      {armed ? props.confirm : props.label}
    </button>
  )
}

// ---------- QR ----------

export function Qr(props: { text: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(props.text)
  qr.make()
  const n = qr.getModuleCount()
  let path = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + 2} ${r + 2}h1v1h-1z`
  return (
    <svg class="qr" viewBox={`0 0 ${n + 4} ${n + 4}`} role="img" aria-label="QR code for the invite link">
      <rect width="100%" height="100%" fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

// ---------- people ----------

export function Avatar(props: { name: string; id: string }) {
  const hue = parseInt(props.id.slice(0, 6) || '0', 16) % 360
  const first = [...props.name.trim()][0] ?? '?'
  return (
    <span class="avatar" style={{ background: `hsl(${hue} 70% 42%)` }} aria-hidden="true">
      {first.toUpperCase()}
    </span>
  )
}

/** Plain text with web links made clickable. Nothing else is interpreted. */
export function RichText(props: { text: string }) {
  const parts = props.text.split(/(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <a href={p} target="_blank" rel="noopener noreferrer nofollow" key={i}>
            {p}
          </a>
        ) : (
          p
        ),
      )}
    </>
  )
}

// ---------- confetti ----------

export function confetti(emoji: string): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const layer = document.createElement('div')
  layer.className = 'confetti'
  const bits = [emoji, '🎉', '✨', '🎊', emoji, '💫']
  for (let i = 0; i < 36; i++) {
    const s = document.createElement('span')
    s.textContent = bits[i % bits.length]
    s.style.left = Math.random() * 100 + '%'
    s.style.fontSize = 18 + Math.random() * 26 + 'px'
    s.style.animationDelay = Math.random() * 0.5 + 's'
    s.style.animationDuration = 1.8 + Math.random() * 1.4 + 's'
    s.style.setProperty('--drift', Math.random() * 160 - 80 + 'px')
    layer.appendChild(s)
  }
  document.body.appendChild(layer)
  setTimeout(() => layer.remove(), 3800)
}

// ---------- cover images ----------

/** Relays cap event size, so covers are shrunk hard: the largest that fits in this many base64 characters. */
const COVER_BUDGET = 36000

function canvasBytes(canvas: HTMLCanvasElement, mime: string, quality: number): Uint8Array | null {
  const url = canvas.toDataURL(mime, quality)
  // Browsers that can't write the format quietly hand back a PNG instead.
  if (!url.startsWith(`data:${mime};base64,`)) return null
  const bin = atob(url.slice(url.indexOf(',') + 1))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Crops to a square and compresses until it fits. Happens entirely in the browser. */
export async function shrinkImage(file: File): Promise<Cover> {
  const bitmap = await createImageBitmap(file)
  const side = Math.min(bitmap.width, bitmap.height)
  const sx = (bitmap.width - side) / 2
  const sy = (bitmap.height - side) / 2
  for (const size of [640, 512, 400, 320, 240, 160]) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = Math.min(size, side)
    const ctx = canvas.getContext('2d')
    if (!ctx) break
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, canvas.width, canvas.height)
    for (const mime of ['image/webp', 'image/jpeg']) {
      for (const q of [0.8, 0.65, 0.5, 0.38]) {
        const bytes = canvasBytes(canvas, mime, q)
        if (!bytes) break
        const data = b64encode(bytes)
        if (data.length <= COVER_BUDGET) return { mime, data }
      }
    }
  }
  throw new Error('That image could not be made small enough.')
}

export function coverUrl(cover: Cover): string {
  return `data:${cover.mime};base64,${cover.data}`
}

export function download(filename: string, mime: string, text: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: mime }))
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
