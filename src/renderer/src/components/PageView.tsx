import { useEffect, useRef, useState } from 'react'
import { PAGE_PARTITION } from '../../../shared/api'
import { getPrefs, usePrefs } from '../prefs'
import { useBrowser, type Tab } from '../store'
import { BOOKMARKS_URL, HISTORY_URL, isWeb } from '../url'
import { markReady, registerView, viewOf, type WebviewEl } from '../views'
import { useZoom, zoomFor } from '../zoom'
import { BookmarksPage } from './BookmarksPage'
import { DeviceBar } from './DeviceBar'
import { FindBar } from './FindBar'
import { HistoryPage } from './HistoryPage'
import { Icon } from './Icon'
import { NewTabPage } from './NewTabPage'
import { PermissionBar } from './PermissionBar'
import { ReaderView } from './ReaderView'
import { SettingsPage } from './SettingsPage'

/** Where a tab's page shows: alone, on one side of a split, or not at all. */
export type Slot = 'full' | 'left' | 'right' | 'hidden'

/**
 * One tab's content: the new tab page, a page of the browser (settings), or a
 * web page. Stays mounted while other tabs show, so pages keep their state;
 * a sleeping tab drops its page until it shows again.
 */
export function PageView({ tab, slot }: { tab: Tab; slot: Slot }): React.JSX.Element {
  const visible = slot !== 'hidden'
  return (
    <div className={`page slot-${slot}`}>
      {!tab.url ? (
        <NewTabPage tabId={tab.id} />
      ) : tab.url === HISTORY_URL ? (
        <HistoryPage tabId={tab.id} />
      ) : tab.url === BOOKMARKS_URL ? (
        <BookmarksPage tabId={tab.id} />
      ) : !isWeb(tab.url) ? (
        <SettingsPage />
      ) : (
        <div className="web">
          <PermissionBar tab={tab} />
          <FindBar tab={tab} />
          {tab.device && !tab.asleep && <DeviceBar tab={tab} />}
          <div className="web-stage">
            {!tab.asleep && <WebPage tab={tab} visible={visible} />}
            {tab.reader && !tab.asleep && <ReaderView tab={tab} />}
            {tab.error && <LoadErrorMessage tab={tab} />}
          </div>
        </div>
      )}
    </div>
  )
}

function WebPage({ tab, visible }: { tab: Tab; visible: boolean }): React.JSX.Element {
  const ref = useRef<WebviewEl | null>(null)
  // The first address goes in the src attribute; later ones through loadURL.
  const [initial] = useState(tab.url)
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const [ready, setReady] = useState(false)
  const defaultZoom = usePrefs((s) => s.prefs.defaultZoom)
  const zoom = useZoom((s) => zoomFor(s.sites, tab.url, defaultZoom))

  useEffect(() => {
    const view = ref.current
    if (!view) return
    const id = tab.id
    const { update, setHoverUrl } = useBrowser.getState()
    const unregister = registerView(id, view)
    let audibleTimer = 0
    let thumbTimer = 0
    const sync = (): void => {
      const url = view.getURL()
      update(id, {
        canGoBack: view.canGoBack(),
        canGoForward: view.canGoForward(),
        ...(url && url !== 'about:blank' ? { url } : {})
      })
    }
    const checkAudible = (): void => {
      window.clearTimeout(audibleTimer)
      audibleTimer = window.setTimeout(() => update(id, { audible: view.isCurrentlyAudible() }), 400)
    }
    const capture = (): void => {
      window.clearTimeout(thumbTimer)
      thumbTimer = window.setTimeout(() => void captureThumb(id), 700)
    }
    type Ev<T> = Event & T
    const handlers: [string, (e: Event) => void][] = [
      [
        'dom-ready',
        () => {
          markReady(id)
          setReady(true)
          const tabNow = useBrowser.getState().tabs.find((t) => t.id === id)
          update(id, { pageId: view.getWebContentsId() })
          if (tabNow?.muted) view.setAudioMuted(true)
        }
      ],
      ['did-start-loading', () => update(id, { loading: true, error: null })],
      ['did-stop-loading', () => (update(id, { loading: false }), sync(), visibleRef.current && capture())],
      ['did-navigate', () => (update(id, { favicon: null, reader: false }), sync())],
      ['did-navigate-in-page', (e) => (e as Ev<{ isMainFrame: boolean }>).isMainFrame && sync()],
      ['page-title-updated', (e) => update(id, { title: (e as Ev<{ title: string }>).title })],
      ['page-favicon-updated', (e) => update(id, { favicon: (e as Ev<{ favicons: string[] }>).favicons[0] ?? null })],
      ['update-target-url', (e) => visibleRef.current && setHoverUrl((e as Ev<{ url: string }>).url)],
      ['media-started-playing', () => (update(id, { audible: true }), checkAudible())],
      ['media-paused', checkAudible],
      [
        'found-in-page',
        (e) => {
          const r = (e as Ev<{ result: { activeMatchOrdinal?: number; matches?: number } }>).result
          const s = useBrowser.getState()
          if (s.find?.tabId !== id) return
          useBrowser.setState({ find: { ...s.find, current: r.activeMatchOrdinal ?? s.find.current, total: r.matches ?? s.find.total } })
        }
      ],
      [
        // Clicking into one side of a split view makes it the active tab.
        'focus',
        () => {
          const s = useBrowser.getState()
          if (s.split && (s.split.a === id || s.split.b === id) && s.activeId !== id) s.activate(id)
        }
      ],
      [
        'did-fail-load',
        (e) => {
          const f = e as Ev<{ errorCode: number; errorDescription: string; validatedURL: string; isMainFrame: boolean }>
          // -3 is "aborted": a new navigation replaced this one.
          if (f.isMainFrame && f.errorCode !== -3) update(id, { error: { code: f.errorCode, text: f.errorDescription, url: f.validatedURL }, loading: false })
        }
      ],
      ['render-process-gone', () => update(id, { error: { code: -1, text: 'The page stopped working', url: view.getURL() }, loading: false, pageId: null })]
    ]
    for (const [name, fn] of handlers) view.addEventListener(name, fn)
    return () => {
      window.clearTimeout(audibleTimer)
      window.clearTimeout(thumbTimer)
      for (const [name, fn] of handlers) view.removeEventListener(name, fn)
      unregister()
    }
  }, [tab.id])

  // Zoom of the site the page is on (or the default from Settings).
  useEffect(() => {
    if (ready) ref.current?.setZoomFactor(zoom / 100)
  }, [zoom, ready])

  return (
    // allowpopups: links that open a new window become a new tab (see main).
    <webview ref={ref as React.Ref<HTMLElement>} src={initial} className="page-view" partition={PAGE_PARTITION} {...({ allowpopups: 'true' } as object)} />
  )
}

function LoadErrorMessage({ tab }: { tab: Tab }): React.JSX.Element | null {
  if (!tab.error) return null
  return (
    <div className="page-message">
      <Icon name="cloud_off" size={32} />
      <div className="page-message-title">Can't open this page</div>
      <div className="muted mono small">
        {tab.error.url} · {tab.error.text || `error ${tab.error.code}`}
      </div>
      {/localhost|127\.0\.0\.1/.test(tab.error.url) && <div className="muted">Is the dev server running?</div>}
      <button className="btn" onClick={() => viewOf(tab.id)?.reload()}>
        <Icon name="refresh" size={16} />
        Try again
      </button>
    </div>
  )
}

/** Takes a small picture of a tab's page for hover previews. */
export async function captureThumb(tabId: string): Promise<void> {
  if (!getPrefs().tabPreviews) return
  const tab = useBrowser.getState().tabs.find((t) => t.id === tabId)
  if (!tab?.pageId || tab.reader || tab.device) return
  const thumb = (await window.sonico.browser.page(tab.pageId, { type: 'capture' }).catch(() => null)) as string | null
  if (thumb) useBrowser.getState().update(tabId, { thumb })
}
