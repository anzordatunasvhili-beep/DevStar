import type { PageAction, PageMenuInfo } from '../../shared/api'
import { openContextMenu, type ContextEntry } from './components/ContextMenu'
import { getPrefs } from './prefs'
import { useBrowser } from './store'
import { isWeb, searchEngine, toUrl } from './url'
import { viewOf } from './views'

const act = (pageId: number, action: PageAction): void => void window.sonico.browser.page(pageId, action)
const short = (s: string, n = 28): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Opens a link from a page in a new tab next to it. */
function openLink(url: string, background: boolean, fromTab: string): string {
  const s = useBrowser.getState()
  const from = s.tabs.find((t) => t.id === fromTab)
  return s.newTab(url, {
    activate: !background,
    index: from ? s.tabs.indexOf(from) + 1 : undefined,
    groupId: from?.groupId ?? null
  })
}

/** The right-click menu of a web page, from what main reports about the spot clicked. */
export function openPageMenu(info: PageMenuInfo): void {
  const s = useBrowser.getState()
  const tab = s.tabs.find((t) => t.pageId === info.pageId)
  if (!tab) return
  const view = viewOf(tab.id)
  const box = view?.getBoundingClientRect()
  if (!box) return
  const id = info.pageId
  const engine = searchEngine(getPrefs())
  const link = info.linkURL && isWeb(info.linkURL) ? info.linkURL : ''
  const src = info.srcURL && isWeb(info.srcURL) ? info.srcURL : ''
  const selection = info.selectionText.trim()
  const selectionUrl = selection && !/\s/.test(selection) ? toUrl(selection, '') : null

  const entries: ContextEntry[] = []
  if (info.misspelledWord) {
    entries.push(
      ...info.suggestions.map((w) => ({ label: w, icon: 'spellcheck', onSelect: () => act(id, { type: 'replaceMisspelling', word: w }) })),
      !info.suggestions.length && { label: 'No suggestions', disabled: true, onSelect: () => undefined },
      { label: `Add “${short(info.misspelledWord, 20)}” to dictionary`, icon: 'library_add', onSelect: () => act(id, { type: 'addToDictionary', word: info.misspelledWord }) },
      null
    )
  }
  if (link) {
    entries.push(
      { label: 'Open link in new tab', icon: 'open_in_new', onSelect: () => openLink(link, false, tab.id) },
      { label: 'Open link in background tab', icon: 'tab', onSelect: () => openLink(link, true, tab.id) },
      { label: 'Open link in split view', icon: 'vertical_split', onSelect: () => s.openSplit(tab.id, openLink(link, true, tab.id)) },
      { label: 'Peek at link', icon: 'preview', keys: 'Shift+Click', onSelect: () => s.openPeek(link) },
      { label: 'Copy link address', icon: 'link', onSelect: () => act(id, { type: 'copyText', text: link }) },
      { label: 'Save link as…', icon: 'download', onSelect: () => act(id, { type: 'download', url: link }) },
      null
    )
  }
  if (info.mediaType === 'image' && src) {
    entries.push(
      { label: 'Open image in new tab', icon: 'image', onSelect: () => openLink(src, false, tab.id) },
      { label: 'Save image as…', icon: 'download', onSelect: () => act(id, { type: 'download', url: src }) },
      { label: 'Copy image', icon: 'content_copy', onSelect: () => act(id, { type: 'copyImageAt', x: info.x, y: info.y }) },
      { label: 'Copy image address', icon: 'link', onSelect: () => act(id, { type: 'copyText', text: src }) },
      null
    )
  }
  if (info.mediaType === 'video') {
    entries.push(
      { label: 'Picture in picture', icon: 'picture_in_picture_alt', onSelect: () => act(id, { type: 'pip', x: info.x, y: info.y }) },
      !!src && { label: 'Open video in new tab', icon: 'movie', onSelect: () => openLink(src, false, tab.id) },
      !!src && { label: 'Copy video address', icon: 'link', onSelect: () => act(id, { type: 'copyText', text: src }) },
      null
    )
  }
  if (info.isEditable) {
    entries.push(
      { label: 'Undo', icon: 'undo', keys: 'Ctrl+Z', disabled: !info.canUndo, onSelect: () => act(id, { type: 'edit', command: 'undo' }) },
      { label: 'Redo', icon: 'redo', keys: 'Ctrl+Y', disabled: !info.canRedo, onSelect: () => act(id, { type: 'edit', command: 'redo' }) },
      null,
      { label: 'Cut', icon: 'content_cut', keys: 'Ctrl+X', disabled: !info.canCut, onSelect: () => act(id, { type: 'edit', command: 'cut' }) },
      { label: 'Copy', icon: 'content_copy', keys: 'Ctrl+C', disabled: !info.canCopy, onSelect: () => act(id, { type: 'edit', command: 'copy' }) },
      { label: 'Paste', icon: 'content_paste', keys: 'Ctrl+V', disabled: !info.canPaste, onSelect: () => act(id, { type: 'edit', command: 'paste' }) },
      { label: 'Select all', icon: 'select_all', keys: 'Ctrl+A', onSelect: () => act(id, { type: 'edit', command: 'selectAll' }) },
      null
    )
  } else if (selection) {
    entries.push(
      { label: 'Copy', icon: 'content_copy', keys: 'Ctrl+C', onSelect: () => act(id, { type: 'edit', command: 'copy' }) },
      selectionUrl && isWeb(selectionUrl)
        ? { label: `Go to ${short(selection)}`, icon: 'arrow_outward', onSelect: () => openLink(selectionUrl, false, tab.id) }
        : { label: `Search ${engine.name} for “${short(selection)}”`, icon: 'search', onSelect: () => openLink(engine.url.replace('%s', encodeURIComponent(selection)), false, tab.id) },
      null
    )
  }
  if (!link && !selection && !info.isEditable && info.mediaType === 'none') {
    entries.push(
      { label: 'Back', icon: 'arrow_back', keys: 'Alt+←', disabled: !tab.canGoBack, onSelect: () => view?.goBack() },
      { label: 'Forward', icon: 'arrow_forward', keys: 'Alt+→', disabled: !tab.canGoForward, onSelect: () => view?.goForward() },
      { label: 'Reload', icon: 'refresh', keys: 'F5', onSelect: () => view?.reload() },
      null,
      { label: 'Bookmark this page…', icon: 'star', keys: 'Ctrl+D', onSelect: () => s.run({ type: 'bookmark' }) },
      { label: 'Find in page…', icon: 'search', keys: 'Ctrl+F', onSelect: () => s.run({ type: 'find' }) },
      { label: 'Reader view', icon: 'chrome_reader_mode', keys: 'F9', onSelect: () => s.run({ type: 'reader' }) },
      { label: 'Picture in picture', icon: 'picture_in_picture_alt', onSelect: () => act(id, { type: 'pip' }) },
      { label: 'Copy page address', icon: 'link', onSelect: () => act(id, { type: 'copyText', text: tab.url }) },
      { label: 'Select all', icon: 'select_all', keys: 'Ctrl+A', onSelect: () => act(id, { type: 'edit', command: 'selectAll' }) },
      null,
      { label: tab.device ? 'Leave device mode' : 'Device mode', icon: 'devices', keys: 'Ctrl+Shift+M', onSelect: () => s.run({ type: 'devices' }) }
    )
  }
  entries.push({ label: 'Inspect', icon: 'code', keys: 'Ctrl+Shift+I', onSelect: () => act(id, { type: 'inspect', x: info.x, y: info.y }) })

  // Main gives the spot in the page; the menu goes at that spot in the window.
  openContextMenu({ clientX: box.left + info.x, clientY: box.top + info.y, preventDefault: () => undefined, stopPropagation: () => undefined }, entries)
}
