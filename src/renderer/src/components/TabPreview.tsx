import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { usePrefs } from '../prefs'
import { useBrowser } from '../store'
import { tabTitle } from '../tabs'
import { hostOf, isWeb } from '../url'

/** The tab under the pointer and where its preview goes. */
const usePreview = create<{ tabId: string | null; x: number; y: number; side: 'below' | 'right' }>(() => ({ tabId: null, x: 0, y: 0, side: 'below' }))

let timer = 0

/** Props for a tab element: after a moment of hovering, its preview shows. */
export function previewProps(tabId: string, side: 'below' | 'right'): Pick<React.HTMLAttributes<HTMLElement>, 'onMouseEnter' | 'onMouseLeave' | 'onMouseDown'> {
  return {
    onMouseEnter: (e) => {
      const r = e.currentTarget.getBoundingClientRect()
      window.clearTimeout(timer)
      const show = (): void => usePreview.setState({ tabId, x: side === 'below' ? r.left : r.right + 8, y: side === 'below' ? r.bottom + 6 : r.top, side })
      // Moving from one tab to the next shows the next at once.
      if (usePreview.getState().tabId) show()
      else timer = window.setTimeout(show, 550)
    },
    onMouseLeave: () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => usePreview.setState({ tabId: null }), 80)
    },
    onMouseDown: () => {
      window.clearTimeout(timer)
      usePreview.setState({ tabId: null })
    }
  }
}

/** A card with a tab's title and address, and a picture of its page (taken while it showed) when previews are on. */
export function TabPreview(): React.JSX.Element | null {
  const { tabId, x, y } = usePreview()
  const tab = useBrowser((s) => s.tabs.find((t) => t.id === tabId))
  const activeId = useBrowser((s) => s.activeId)
  const enabled = usePrefs((s) => s.prefs.tabPreviews)
  const [width] = useState(260)

  useEffect(() => {
    if (tabId && !tab) usePreview.setState({ tabId: null })
  }, [tabId, tab])

  if (!tab || tab.id === activeId || !tab.url) return null
  const left = Math.min(x, window.innerWidth - width - 8)
  return (
    <div className="tab-preview" style={{ left, top: y, width }} aria-hidden="true">
      {enabled && tab.thumb && isWeb(tab.url) && <img src={tab.thumb} alt="" />}
      <div className="tab-preview-text">
        <div className="ellipsis tab-preview-title">{tabTitle(tab)}</div>
        <div className="ellipsis mono muted small">
          {hostOf(tab.url)}
          {tab.asleep && ' · asleep'}
          {tab.audible && ' · playing'}
        </div>
      </div>
    </div>
  )
}
