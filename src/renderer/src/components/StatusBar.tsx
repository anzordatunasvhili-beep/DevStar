import { usePrefs } from '../prefs'
import { useActiveTab, useBrowser } from '../store'
import { hostOf, INTERNAL_PAGES, isInternal } from '../url'
import { useZoom, zoomFor } from '../zoom'

export function StatusBar(): React.JSX.Element | null {
  const tab = useActiveTab()
  const hoverUrl = useBrowser((s) => s.hoverUrl)
  const count = useBrowser((s) => s.tabs.filter((t) => t.spaceId === s.spaceId).length)
  const asleep = useBrowser((s) => s.tabs.filter((t) => t.asleep).length)
  const groups = useBrowser((s) => s.groups.length)
  const space = useBrowser((s) => (s.spaces.length > 1 ? s.spaces.find((sp) => sp.id === s.spaceId)?.name : ''))
  const shown = usePrefs((s) => s.prefs.showStatusBar)
  const defaultZoom = usePrefs((s) => s.prefs.defaultZoom)
  const zoom = useZoom((s) => zoomFor(s.sites, tab?.url ?? '', defaultZoom))
  if (!shown) return null

  const web = !!tab?.url && !isInternal(tab.url)
  const state = !web ? 'idle' : tab.error ? 'error' : tab.loading ? 'loading' : 'ready'
  const text = !tab?.url ? 'New tab' : !web ? (INTERNAL_PAGES[tab.url]?.title ?? '') : tab.error ? `Failed · ${hostOf(tab.url)}` : tab.loading ? `Loading ${hostOf(tab.url)}…` : hostOf(tab.url)

  return (
    <footer className="statusbar mono">
      <span className="status">
        <span className={`dot dot-${state}`} />
        {text}
      </span>
      <span className="status-link ellipsis">{hoverUrl}</span>
      <div className="spacer" />
      {web && tab.device && <span>Device mode</span>}
      {web && zoom !== 100 && <span>Zoom {zoom}%</span>}
      {asleep > 0 && <span title="Tabs unloaded to save memory">{asleep} asleep</span>}
      <span>
        {space && `${space} · `}
        {count} tab{count === 1 ? '' : 's'}
        {groups > 0 && ` · ${groups} group${groups === 1 ? '' : 's'}`}
      </span>
    </footer>
  )
}
