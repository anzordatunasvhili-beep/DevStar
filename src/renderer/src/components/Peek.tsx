import { useEffect, useRef, useState } from 'react'
import { PAGE_PARTITION } from '../../../shared/api'
import { useBrowser } from '../store'
import { hostOf } from '../url'
import type { WebviewEl } from '../views'
import { Icon } from './Icon'
import { SiteIcon } from './Popover'

/**
 * Peek (Shift+click a link): the page in a floating card over the current
 * one, without a tab. Open it as a tab to keep it; Esc or a click outside closes it.
 */
export function Peek(): React.JSX.Element | null {
  const url = useBrowser((s) => s.peek)
  if (!url) return null
  return <PeekCard key={url} url={url} />
}

function PeekCard({ url }: { url: string }): React.JSX.Element {
  const ref = useRef<WebviewEl | null>(null)
  const [page, setPage] = useState({ url, title: '', favicon: null as string | null, loading: true })
  const close = (): void => useBrowser.getState().openPeek(null)

  useEffect(() => {
    const view = ref.current
    if (!view) return
    type Ev<T> = Event & T
    const on: [string, (e: Event) => void][] = [
      // Escape inside the page closes the peek too (main sends it).
      ['dom-ready', () => void window.sonico.browser.page(view.getWebContentsId(), { type: 'peek', on: true })],
      ['did-start-loading', () => setPage((p) => ({ ...p, loading: true }))],
      ['did-stop-loading', () => setPage((p) => ({ ...p, loading: false, url: view.getURL() || p.url }))],
      ['page-title-updated', (e) => setPage((p) => ({ ...p, title: (e as Ev<{ title: string }>).title }))],
      ['page-favicon-updated', (e) => setPage((p) => ({ ...p, favicon: (e as Ev<{ favicons: string[] }>).favicons[0] ?? null }))]
    ]
    for (const [n, f] of on) view.addEventListener(n, f)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      for (const [n, f] of on) view.removeEventListener(n, f)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  const keep = (split: boolean): void => {
    const s = useBrowser.getState()
    const id = s.newTab(page.url, { title: page.title, activate: !split, index: s.tabs.findIndex((t) => t.id === s.activeId) + 1 })
    if (split) s.openSplit(s.activeId, id)
    close()
  }

  return (
    <div className="scrim peek-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="peek card" role="dialog" aria-label="Peek">
        <div className="peek-head">
          {page.loading ? <Icon name="progress_activity" size={15} className="spin" /> : <SiteIcon favicon={page.favicon} size={15} />}
          <span className="ellipsis peek-title">{page.title || hostOf(page.url)}</span>
          <span className="ellipsis mono muted small">{hostOf(page.url)}</span>
          <div className="spacer" />
          <button className="btn small-btn" onClick={() => keep(true)} title="Open next to this page">
            <Icon name="vertical_split" size={15} />
            Split
          </button>
          <button className="btn small-btn" onClick={() => keep(false)}>
            <Icon name="open_in_new" size={15} />
            Open as tab
          </button>
          <button className="icon-btn tiny ghost" aria-label="Close peek" title="Close (Esc)" onClick={close}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <webview ref={ref as React.Ref<HTMLElement>} src={url} className="page-view" partition={PAGE_PARTITION} {...({ allowpopups: 'true' } as object)} />
      </div>
    </div>
  )
}
