import { create } from 'zustand'
import type { UpdateInfo } from './shared/api'
import { getPrefs } from './prefs'

/** A newer Dev Star: looked for now and then, downloaded and installed when the person says so. */
interface Updates {
  found: UpdateInfo | null
  state: 'idle' | 'checking' | 'current' | 'getting' | 'ready'
  /** How much is downloaded, 0 to 1. */
  part: number
  error: string
  check(quiet?: boolean): Promise<void>
  get(): Promise<void>
}

const api = window.sonico.updates

export const useUpdates = create<Updates>((set, get) => ({
  found: null,
  state: 'idle',
  part: 0,
  error: '',
  async check(quiet = false) {
    if (get().state === 'checking' || get().state === 'getting' || get().state === 'ready') return
    set({ state: 'checking', error: '' })
    try {
      const found = await api.check()
      set({ found, state: found ? 'idle' : 'current' })
    } catch {
      set({ state: 'idle', error: quiet ? '' : 'Could not look for updates. Check the internet connection.' })
    }
  },
  async get() {
    const { found, state } = get()
    if (!found || state === 'getting') return
    set({ state: 'getting', part: 0, error: '' })
    try {
      if (!(await api.get(found.version))) throw new Error('The update could not be downloaded.')
      set({ state: 'ready', part: 1 })
    } catch (e) {
      set({ state: 'idle', error: e instanceof Error ? e.message : String(e) })
    }
  }
}))
api.onProgress((part) => useUpdates.setState({ part }))

const DAY = 86_400_000
const EXTENSIONS_KEY = 'sonico.browser.extensionsChecked'

/** Once a day, from one window: is there a newer Dev Star, or a newer version of an extension? */
export function startUpdates(): void {
  const { installed, private: secret } = window.sonico.start
  if (secret) return
  let last = 0
  const look = async (): Promise<void> => {
    if (!getPrefs().checkUpdates) return
    // Every window shows the dot; asking GitHub once a day per window is little.
    if (installed && Date.now() - last > DAY) {
      last = Date.now()
      void useUpdates.getState().check(true)
    }
    if (Date.now() - Number(localStorage.getItem(EXTENSIONS_KEY) ?? 0) < DAY || !(await window.sonico.window.isFirst())) return
    localStorage.setItem(EXTENSIONS_KEY, String(Date.now()))
    await window.sonico.tools.updateExtensions()
  }
  window.setTimeout(() => void look(), 30_000)
  window.setInterval(() => void look(), 3_600_000)
}
