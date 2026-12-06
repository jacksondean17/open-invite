export interface Theme {
  id: string
  name: string
  vars: Record<string, string>
}

const condensed = {
  '--title-font': 'Impact, Haettenschweiler, "Franklin Gothic Bold", "Arial Narrow Bold", sans-serif',
  '--title-weight': '400',
  '--title-style': 'normal',
  '--title-case': 'uppercase',
  '--title-track': '0.01em',
}
const rounded = {
  '--title-font': 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", "Arial Rounded MT Bold", Nunito, system-ui, sans-serif',
  '--title-weight': '800',
  '--title-style': 'normal',
  '--title-case': 'none',
  '--title-track': '-0.02em',
}
const serif = {
  '--title-font': '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif',
  '--title-weight': '600',
  '--title-style': 'italic',
  '--title-case': 'none',
  '--title-track': '-0.01em',
}
const mono = {
  '--title-font': 'ui-monospace, "SF Mono", "Cascadia Mono", Consolas, "Liberation Mono", monospace',
  '--title-weight': '700',
  '--title-style': 'normal',
  '--title-case': 'none',
  '--title-track': '-0.04em',
}

export const THEMES: Theme[] = [
  {
    id: 'disco',
    name: 'Disco',
    vars: {
      ...condensed,
      '--bg':
        'radial-gradient(900px 520px at 0% 0%, #ff2fb3aa, transparent 70%), radial-gradient(800px 600px at 100% 10%, #4b4bffaa, transparent 70%), radial-gradient(700px 500px at 50% 110%, #00d1ff55, transparent 70%), #16042f',
      '--bg-flat': '#16042f',
      '--ink': '#ffffff',
      '--muted': '#d3c2f5',
      '--card': 'rgba(255,255,255,0.09)',
      '--line': 'rgba(255,255,255,0.2)',
      '--accent': '#ffe53b',
      '--on-accent': '#1d0838',
    },
  },
  {
    id: 'sunset',
    name: 'Sunset',
    vars: {
      ...rounded,
      '--bg': 'linear-gradient(165deg, #ff8a4c 0%, #ff3d77 50%, #7a2cff 100%)',
      '--bg-flat': '#ff3d77',
      '--ink': '#ffffff',
      '--muted': '#ffe1e6',
      '--card': 'rgba(255,255,255,0.16)',
      '--line': 'rgba(255,255,255,0.32)',
      '--accent': '#fff4c9',
      '--on-accent': '#8a1740',
    },
  },
  {
    id: 'midnight',
    name: 'Midnight',
    vars: {
      ...serif,
      '--bg': 'radial-gradient(900px 500px at 80% -10%, #2a3a8a88, transparent 70%), linear-gradient(180deg, #0b1026, #05060f)',
      '--bg-flat': '#080b1a',
      '--ink': '#eef1ff',
      '--muted': '#a3acd1',
      '--card': 'rgba(255,255,255,0.06)',
      '--line': 'rgba(255,255,255,0.15)',
      '--accent': '#9dbcff',
      '--on-accent': '#07102b',
    },
  },
  {
    id: 'garden',
    name: 'Garden',
    vars: {
      ...serif,
      '--bg': 'radial-gradient(800px 500px at 100% 0%, #cfe6b1, transparent 70%), radial-gradient(700px 500px at 0% 100%, #f7e3b5, transparent 70%), #f1f5e6',
      '--bg-flat': '#f1f5e6',
      '--ink': '#1c3521',
      '--muted': '#52695a',
      '--card': 'rgba(255,255,255,0.7)',
      '--line': 'rgba(28,53,33,0.18)',
      '--accent': '#2c6a38',
      '--on-accent': '#ffffff',
    },
  },
  {
    id: 'ocean',
    name: 'Ocean',
    vars: {
      ...rounded,
      '--bg': 'linear-gradient(180deg, #0b4fa8 0%, #0a86b5 55%, #19b7a4 100%)',
      '--bg-flat': '#0a86b5',
      '--ink': '#ffffff',
      '--muted': '#d2ecf5',
      '--card': 'rgba(255,255,255,0.14)',
      '--line': 'rgba(255,255,255,0.3)',
      '--accent': '#ffffff',
      '--on-accent': '#0b4a80',
    },
  },
  {
    id: 'cherry',
    name: 'Cherry',
    vars: {
      ...serif,
      '--bg': 'radial-gradient(700px 480px at 100% 0%, #ffb3c4, transparent 70%), #ffe9ee',
      '--bg-flat': '#ffe9ee',
      '--ink': '#5a0a22',
      '--muted': '#8d4458',
      '--card': 'rgba(255,255,255,0.72)',
      '--line': 'rgba(90,10,34,0.18)',
      '--accent': '#d90f3c',
      '--on-accent': '#ffffff',
    },
  },
  {
    id: 'lemon',
    name: 'Lemon',
    vars: {
      ...condensed,
      '--bg': '#ffe84a',
      '--bg-flat': '#ffe84a',
      '--ink': '#141204',
      '--muted': '#5c5412',
      '--card': 'rgba(255,255,255,0.5)',
      '--line': 'rgba(20,18,4,0.25)',
      '--accent': '#141204',
      '--on-accent': '#ffe84a',
    },
  },
  {
    id: 'paper',
    name: 'Paper',
    vars: {
      ...mono,
      '--bg': '#f6f2e9',
      '--bg-flat': '#f6f2e9',
      '--ink': '#17140f',
      '--muted': '#6a6358',
      '--card': '#fffdf7',
      '--line': 'rgba(23,20,15,0.2)',
      '--accent': '#17140f',
      '--on-accent': '#f6f2e9',
    },
  },
]

export const DEFAULT_THEME = 'disco'
/** What the home page and other non-party screens wear. */
export const APP_THEME = 'midnight'

export function themeById(id: string | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]
}

/** Paints the whole document, so the background runs edge to edge. */
export function applyTheme(id: string | undefined): void {
  const theme = themeById(id)
  const root = document.documentElement
  for (const [k, v] of Object.entries(theme.vars)) root.style.setProperty(k, v)
  root.dataset.theme = theme.id
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.content = theme.vars['--bg-flat']
}

export const EMOJI = [
  '🎉', '🥳', '🎂', '🍾', '🪩', '🍕', '🌮', '🍷', '🍻', '🔥', '🏡', '🎃',
  '🎄', '💃', '🎤', '🎲', '🏖️', '⛺', '🏀', '🎬', '📚', '💍', '👶', '🌈',
]
