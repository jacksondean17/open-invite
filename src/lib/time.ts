/** Party times are wall-clock times in the party's own zone ("2026-12-31T21:00" in "America/Chicago"). */

export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function safeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return 'UTC'
  }
}

/** Reads a wall-clock string as if it were UTC. */
function wallAsUtc(wall: string): number {
  const [date, time] = wall.split('T')
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  return Date.UTC(y, mo - 1, d, h, mi)
}

/** What the clocks in `tz` show at instant `ms`, read as if it were UTC. */
function zoneClock(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(ms))
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'))
}

/** The instant (ms since epoch) at which clocks in `tz` show `wall`. */
export function wallToInstant(wall: string, tz: string): number {
  const zone = safeZone(tz)
  const target = wallAsUtc(wall)
  let guess = target
  // Two rounds settle it even across a daylight-saving change.
  for (let i = 0; i < 2; i++) guess -= zoneClock(guess, zone) - target
  return guess
}

export function formatWhen(start: string, end: string | undefined, tz: string): { day: string; time: string; zone: string } {
  const zone = safeZone(tz)
  const s = new Date(wallToInstant(start, zone))
  const dayFmt = new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const timeFmt = new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: 'numeric', minute: '2-digit' })
  let time = timeFmt.format(s)
  if (end) {
    const e = new Date(wallToInstant(end, zone))
    const sameDay = dayFmt.format(s) === dayFmt.format(e)
    const endDay = new Intl.DateTimeFormat(undefined, { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' })
    time += ' – ' + (sameDay ? timeFmt.format(e) : `${endDay.format(e)}, ${timeFmt.format(e)}`)
  }
  let zoneLabel = ''
  if (zone !== localZone()) {
    const part = new Intl.DateTimeFormat(undefined, { timeZone: zone, timeZoneName: 'short' })
      .formatToParts(s)
      .find((p) => p.type === 'timeZoneName')
    zoneLabel = part?.value ?? zone
  }
  return { day: dayFmt.format(s), time, zone: zoneLabel }
}

export function ago(unixSeconds: number, now = Date.now()): string {
  const s = Math.max(0, Math.floor(now / 1000) - unixSeconds)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`
  return new Date(unixSeconds * 1000).toLocaleDateString()
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1')

/** Lines longer than 75 bytes must be folded in an .ics file. */
function fold(line: string): string {
  const enc = new TextEncoder()
  const out: string[] = []
  let cur = ''
  let size = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    if (size + n > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      size = 0
    }
    cur += ch
    size += n
  }
  out.push(cur)
  return out.join('\r\n ')
}

export interface CalendarEntry {
  uid: string
  title: string
  start: string
  end?: string
  tz: string
  location?: string
  description?: string
  url: string
}

function span(e: CalendarEntry): [number, number] {
  const start = wallToInstant(e.start, e.tz)
  return [start, e.end ? wallToInstant(e.end, e.tz) : start + 3 * 3600 * 1000]
}

export function buildIcs(e: CalendarEntry): string {
  const [start, end] = span(e)
  const notes = [e.description, e.url].filter(Boolean).join('\n\n')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Open Invite//EN',
    'BEGIN:VEVENT',
    `UID:${e.uid}@open-invite`,
    `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${icsText(e.title)}`,
    e.location ? `LOCATION:${icsText(e.location)}` : '',
    `DESCRIPTION:${icsText(notes)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .map(fold)
    .join('\r\n')
}

export function googleCalendarUrl(e: CalendarEntry): string {
  const [start, end] = span(e)
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.title,
    dates: `${stamp(start)}/${stamp(end)}`,
    details: [e.description, e.url].filter(Boolean).join('\n\n'),
  })
  if (e.location) q.set('location', e.location)
  return 'https://calendar.google.com/calendar/render?' + q.toString()
}

/** A sensible default for a new party: next Saturday at 7pm, as a wall-clock string. */
export function nextSaturdayEvening(now = new Date()): string {
  const d = new Date(now)
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7))
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T19:00`
}
