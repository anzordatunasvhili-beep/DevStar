import { isSearchTemplate, type Prefs, type SearchEngineId } from '../../shared/api'

export const SEARCH_ENGINES: { id: Exclude<SearchEngineId, 'custom'>; name: string; url: string }[] = [
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=%s' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  { id: 'brave', name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  { id: 'startpage', name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s' },
  { id: 'ecosia', name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' }
]

/** The search address template (with %s) and engine name the settings pick. */
export function searchEngine(prefs: Prefs): { name: string; url: string } {
  if (prefs.searchEngine === 'custom' && isSearchTemplate(prefs.customSearchUrl)) return { name: hostOf(prefs.customSearchUrl), url: prefs.customSearchUrl }
  return SEARCH_ENGINES.find((e) => e.id === prefs.searchEngine) ?? SEARCH_ENGINES[0]
}

/** Pages of the browser itself. */
export const SCHEME = 'devstar://'
export const SETTINGS_URL = `${SCHEME}settings`
export const HISTORY_URL = `${SCHEME}history`
export const BOOKMARKS_URL = `${SCHEME}bookmarks`
export const INTERNAL_PAGES: Record<string, { title: string; icon: string }> = {
  [SETTINGS_URL]: { title: 'Settings', icon: 'settings' },
  [HISTORY_URL]: { title: 'History', icon: 'history' },
  [BOOKMARKS_URL]: { title: 'Bookmarks', icon: 'bookmarks' }
}
/** A web page (not the new tab page or a page of the browser). */
export const isWeb = (url: string): boolean => /^https?:\/\//i.test(url)
export const isInternal = (url: string): boolean => url.startsWith(SCHEME)

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/|$)/i

/**
 * What the address bar makes of typed text:
 * "example.com" → https://example.com, "localhost:5173" → http://localhost:5173,
 * ":3000" → http://localhost:3000, "devstar://settings" (or the old sonico://settings) → that page, anything else is a web search.
 */
export function toUrl(text: string, searchTemplate: string): string | null {
  const t = text.trim()
  if (!t) return null
  if (/^https?:\/\//i.test(t)) return t
  const internal = /^(?:devstar|sonico):\/\/(\w+)\/?$/i.exec(t)
  if (internal && INTERNAL_PAGES[`${SCHEME}${internal[1].toLowerCase()}`]) return `${SCHEME}${internal[1].toLowerCase()}`
  if (/^:\d+/.test(t)) return `http://localhost${t}`
  if (!/\s/.test(t)) {
    if (LOCAL.test(t)) return `http://${t}`
    // A host with a dot ("example.com", "docs.example.com/page"), not some other scheme ("mailto:").
    const scheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t)
    if (!scheme && /^[^/?#]+\.[a-z0-9-]{2,}(:\d+)?([/?#]|$)/i.test(t)) return `https://${t}`
  }
  return searchTemplate.replace('%s', encodeURIComponent(t))
}

/** "https://www.example.com/a" → "example.com", for status text and fallbacks. */
export function hostOf(url: string): string {
  if (INTERNAL_PAGES[url]) return INTERNAL_PAGES[url].title
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}
