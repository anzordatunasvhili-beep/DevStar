import { create } from 'zustand'
import { cleanPrefs, DEFAULT_PREFS, type Prefs, type ThemeChoice, type ThemeId } from './shared/api'

/** A copy of the preferences, so the first paint already has the right theme and layout. */
const MIRROR_KEY = 'sonico.browser.prefs'
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

export interface ThemeMeta {
  id: ThemeChoice
  name: string
  description: string
  /** Preview colours: window, side, card, text line, accent. */
  preview: [string, string, string, string, string]
}

export const THEMES: ThemeMeta[] = [
  { id: 'light', name: 'Light', description: 'Bright and quiet: white cards on warm grey.', preview: ['#FAFAF9', '#F4F4F2', '#FFFFFF', '#C9C9C4', '#111111'] },
  { id: 'dark', name: 'Dark', description: 'Graphite, easy on the eyes.', preview: ['#151515', '#121212', '#1B1B1B', '#3A3A38', '#F0F0EE'] },
  { id: 'midnight', name: 'Midnight', description: 'Deep blue for late sessions.', preview: ['#0F1420', '#0C111B', '#141B2A', '#2C3A57', '#8AB4FF'] },
  { id: 'paper', name: 'Paper', description: 'Warm, low-glare light.', preview: ['#F6F2E9', '#EEE8DA', '#FFFDF7', '#DDD3C0', '#2B2620'] }
]

function readMirror(): Prefs {
  try {
    return cleanPrefs(JSON.parse(localStorage.getItem(MIRROR_KEY) ?? 'null'))
  } catch {
    return cleanPrefs(null)
  }
}

interface PrefsState {
  prefs: Prefs
  systemDark: boolean
  set(change: Partial<Prefs>): Promise<void>
  /** Back to the defaults; all of them without keys. */
  reset(keys?: (keyof Prefs)[]): Promise<void>
}

export const usePrefs = create<PrefsState>((set, get) => ({
  prefs: readMirror(),
  systemDark: darkQuery.matches,
  async set(change) {
    // Show it at once; the main process confirms (and cleans) the value.
    set({ prefs: cleanPrefs({ ...get().prefs, ...change }) })
    receive(await window.sonico.prefs.set(change))
  },
  async reset(keys) {
    const all = Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]
    await get().set(Object.fromEntries((keys ?? all).map((k) => [k, DEFAULT_PREFS[k]])) as Partial<Prefs>)
  }
}))

export const getPrefs = (): Prefs => usePrefs.getState().prefs
const resolveTheme = (prefs: Prefs, systemDark: boolean): ThemeId => (prefs.theme === 'system' ? (systemDark ? 'dark' : 'light') : prefs.theme)

function receive(prefs: Prefs): void {
  localStorage.setItem(MIRROR_KEY, JSON.stringify(prefs))
  usePrefs.setState({ prefs })
}

function applyDocument(): void {
  const { prefs, systemDark } = usePrefs.getState()
  const theme = resolveTheme(prefs, systemDark)
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme === 'dark' || theme === 'midnight' ? 'dark' : 'light'
}

// Before React renders: the saved theme, so there is no flash of the light one.
applyDocument()
usePrefs.subscribe(applyDocument)
void window.sonico.prefs.get().then(receive)
window.sonico.prefs.onChanged(receive)
darkQuery.addEventListener('change', (e) => usePrefs.setState({ systemDark: e.matches }))
