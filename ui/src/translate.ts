import { getPrefs } from './prefs'
import { useBrowser, type Tab } from './store'
import { isWeb } from './url'

/** Languages to translate to, with their own names. */
export const LANGUAGES: [string, string][] = ['en', 'es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'ka', 'tr', 'ar', 'he', 'fa', 'hi', 'bn', 'id', 'vi', 'th', 'ja', 'ko', 'zh-CN', 'zh-TW', 'sv', 'da', 'no', 'fi', 'cs', 'sk', 'hu', 'ro', 'bg', 'el', 'hr', 'sr', 'lt', 'lv', 'et', 'az', 'hy', 'kk'].map((code) => {
  const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
  return [code, name[0].toUpperCase() + name.slice(1)]
})

/** The language chosen in Settings, or that of Windows. */
export function translateTo(): string {
  const chosen = getPrefs().translateTo
  if (chosen) return chosen
  const mine = navigator.language
  return /^zh/i.test(mine) ? (/tw|hk|hant/i.test(mine) ? 'zh-TW' : 'zh-CN') : mine.split('-')[0]
}

export const languageName = (code: string): string => new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code

/** Google can only fetch pages that are on the public web, and not its own translation again. */
export function canTranslate(url: string): boolean {
  if (!isWeb(url)) return false
  const host = new URL(url).hostname
  return host.includes('.') && !/^(127\.|10\.|192\.168\.|\d+\.\d+\.\d+\.\d+$)|\.(local|localhost|internal|test)$|\.translate\.goog$|^translate\.google\./.test(host)
}

/** Opens Google's translation of a tab's page next to it. */
export function translatePage(tab: Tab): void {
  const s = useBrowser.getState()
  const url = `https://translate.google.com/translate?sl=auto&tl=${translateTo()}&u=${encodeURIComponent(tab.url)}`
  s.newTab(url, { index: s.tabs.findIndex((t) => t.id === tab.id) + 1, groupId: tab.groupId })
}

/** Shows Google's translation of some text over the page. */
export const translateText = (text: string): void =>
  useBrowser.getState().openPeek(`https://translate.google.com/?sl=auto&tl=${translateTo()}&text=${encodeURIComponent(text.slice(0, 4000))}&op=translate`)
