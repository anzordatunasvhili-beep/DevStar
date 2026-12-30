import { create } from 'zustand'
import { ZOOM_LEVELS } from './shared/api'
import { getPrefs } from './prefs'

/** Zoom per site (host → percent). Sites not listed use the default zoom from Settings. */
const KEY = 'sonico.browser.zoom'

function load(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => ZOOM_LEVELS.includes(e[1] as number)))
  } catch {
    return {}
  }
}

export const useZoom = create<{ sites: Record<string, number> }>(() => ({ sites: load() }))

window.addEventListener('storage', (e) => e.key === KEY && useZoom.setState({ sites: load() }))

export function siteOf(url: string): string {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.host : ''
  } catch {
    return ''
  }
}

export const zoomFor = (sites: Record<string, number>, url: string, fallback = getPrefs().defaultZoom): number => sites[siteOf(url)] ?? fallback

/** Zooms a site one step in (1), out (-1) or back to the default (0). Returns the new zoom. */
export function stepZoom(url: string, step: -1 | 0 | 1): number {
  const site = siteOf(url)
  const fallback = getPrefs().defaultZoom
  if (!site) return fallback
  const sites = { ...useZoom.getState().sites }
  const now = sites[site] ?? fallback
  const i = ZOOM_LEVELS.indexOf(now)
  const next = step === 0 ? fallback : (ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, (i < 0 ? ZOOM_LEVELS.indexOf(100) : i) + step))] ?? 100)
  if (next === fallback) delete sites[site]
  else sites[site] = next
  localStorage.setItem(KEY, JSON.stringify(sites))
  useZoom.setState({ sites })
  return next
}

export function forgetZoom(site?: string): void {
  const sites = site ? { ...useZoom.getState().sites } : {}
  if (site) delete sites[site]
  localStorage.setItem(KEY, JSON.stringify(sites))
  useZoom.setState({ sites })
}
