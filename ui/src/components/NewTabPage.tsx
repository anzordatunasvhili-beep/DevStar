import { useEffect, useState } from 'react'
import { SHORTCUTS, type DevServer, type PageStat } from '../shared/api'
import { usePrefs } from '../prefs'
import { lastRun, useBrowser } from '../store'
import { groupStyle } from '../tabs'
import { openContextMenu } from './ContextMenu'
import { hostOf } from '../url'
import { Icon } from './Icon'
import { Logo } from './Logo'
import { OfficeCard } from './OfficeLaunch'
import { SiteIcon } from './Popover'

const SHOWN = ['Command palette (Ctrl Shift K inside a page)', 'New tab', 'Reopen closed tab', 'Search tabs', 'Find in page', 'Bookmark this page', 'Reader view', 'Peek: preview without a new tab']
const SHORTCUTS_SHOWN = SHORTCUTS.filter(([, label]) => SHOWN.includes(label))

/** What an empty tab shows: search, most visited sites, local dev servers, recently closed tabs and shortcuts. */
export function NewTabPage({ tabId }: { tabId: string }): React.JSX.Element {
  const [text, setText] = useState('')
  const [top, setTop] = useState<PageStat[]>([])
  const [servers, setServers] = useState<DevServer[]>([])
  const navigate = useBrowser((s) => s.navigate)
  const closed = useBrowser((s) => s.closed)
  const favourites = useBrowser((s) => s.favourites)
  const background = usePrefs((s) => s.prefs.ntpBackground)
  const engine = usePrefs((s) => s.prefs.searchEngine)
  const engineName = usePrefs((s) => {
    const p = s.prefs
    return p.searchEngine === 'custom' ? 'your search engine' : { google: 'Google', bing: 'Bing', duckduckgo: 'DuckDuckGo', brave: 'Brave Search', startpage: 'Startpage', ecosia: 'Ecosia' }[p.searchEngine]
  })

  useEffect(() => {
    let live = true
    const load = (): void => void window.sonico.history.top(8).then((t) => live && setTop(t))
    load()
    void window.sonico.browser.devServers().then((s) => live && setServers(s))
    const off = window.sonico.history.onChanged(load)
    return () => {
      live = false
      off()
    }
  }, [])

  const open = (url: string, inNewTab: boolean): void => {
    const s = useBrowser.getState()
    if (inNewTab) s.newTab(url, { activate: false, index: s.tabs.findIndex((t) => t.id === tabId) + 1 })
    else navigate(tabId, url)
  }
  const recent = [...closed].reverse().slice(0, 5)
  const run = lastRun(closed)

  return (
    <div className={`ntp ntp-bg-${background}`}>
      <div className="ntp-inner">
        <div className="ntp-brand">
          <Logo size={56} />
          <div className="ntp-brand-text">
            <span className="ntp-title">Dev Star</span>
          </div>
        </div>
        <form
          className="ntp-search"
          onSubmit={(e) => {
            e.preventDefault()
            navigate(tabId, text)
          }}
        >
          <Icon name="search" size={20} className="muted" />
          <input
            value={text}
            spellCheck={false}
            placeholder={`Search with ${engineName} or type an address`}
            aria-label="Search or address"
            data-engine={engine}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="icon-btn go" type="submit" aria-label="Go" disabled={!text.trim()}>
            <Icon name="arrow_forward" size={18} />
          </button>
        </form>

        {window.sonico.start.private && (
          <div className="ntp-card card ntp-private">
            <div className="ntp-card-title label-mono">PRIVATE WINDOW</div>
            <p>Dev Star keeps no history, cookies, sign-ins or tabs from this window. They go when you close your last private window.</p>
            <p className="muted">Bookmarks, settings and downloaded files stay. Sites, your internet provider and whoever runs your network can still see your visits.</p>
          </div>
        )}

        {top.length > 0 && !window.sonico.start.private && (
          <div className="ntp-tiles" aria-label="Most visited">
            {top.map((p) => (
              <button key={p.url} className="ntp-tile" title={`${p.title}\n${p.url}`} onClick={(e) => open(p.url, e.ctrlKey)} onAuxClick={(e) => e.button === 1 && open(p.url, true)}>
                <span className="ntp-tile-icon">
                  <SiteIcon favicon={p.favicon} size={22} />
                </span>
                <span className="ellipsis ntp-tile-name">{p.title || hostOf(p.url)}</span>
              </button>
            ))}
          </div>
        )}

        <OfficeCard />

        {servers.length > 0 && (
          <div className="ntp-card card">
            <div className="ntp-card-title label-mono">RUNNING ON THIS COMPUTER</div>
            <div className="ntp-servers">
              {servers.map((d) => (
                <button key={d.port} className="ntp-server" onClick={(e) => open(d.url, e.ctrlKey)} title={d.url}>
                  <span className="dot dot-ready" />
                  <span className="mono">:{d.port}</span>
                  <span className="ellipsis muted">{d.title || 'Web server'}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {favourites.length > 0 && (
          <div className="ntp-card card">
            <div className="ntp-card-title label-mono">FAVOURITE GROUPS</div>
            <div className="ntp-favourites">
              {favourites.map((f) => (
                <button
                  key={f.id}
                  className="ntp-favourite"
                  style={groupStyle(f)}
                  title={f.tabs.map((t) => t.title || t.url).join('\n')}
                  onClick={() => useBrowser.getState().openFavourite(f.id)}
                  onContextMenu={(e) =>
                    openContextMenu(e, [
                      { label: 'Open', icon: 'label', color: `var(--group-${f.color})`, onSelect: () => useBrowser.getState().openFavourite(f.id) },
                      { label: 'Remove from favourite groups', icon: 'heart_minus', danger: true, onSelect: () => useBrowser.getState().removeFavourite(f.id) }
                    ], f.name || 'Unnamed group')
                  }
                >
                  <Icon name="label" size={16} fill />
                  <span>{f.name || 'Unnamed group'}</span>
                  <span className="muted mono small">{f.tabs.length}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {recent.length > 0 && (
          <div className="ntp-card card">
            <div className="ntp-card-title label-mono">
              RECENTLY CLOSED
              {run.length > 1 && (
                <button className="btn-link" onClick={() => useBrowser.getState().reopenAll()} title="Open again the tabs you closed last, in their groups">
                  <Icon name="restore_page" size={15} />
                  Reopen all {run.length}
                </button>
              )}
            </div>
            {recent.map((c, i) => (
              <button
                key={`${c.url}-${i}`}
                className="ntp-reopen"
                title={c.url}
                onClick={() => {
                  const s = useBrowser.getState()
                  // Back to its place and group; this empty tab has done its job.
                  s.reopenTab(c)
                  s.closeTab(tabId)
                }}
              >
                <Icon name="history" size={16} />
                <span className="ellipsis">{c.title || c.url}</span>
                <span className="mono muted small">{hostOf(c.url)}</span>
                {i === 0 && <kbd>Ctrl Shift T</kbd>}
              </button>
            ))}
          </div>
        )}

        <div className="ntp-card card">
          <div className="ntp-card-title label-mono">KEYBOARD</div>
          <div className="ntp-keys">
            {SHORTCUTS_SHOWN.map(([keys, label]) => (
              <div key={keys} className="ntp-key">
                <span>{label.replace(' (Ctrl Shift K inside a page)', '')}</span>
                <kbd>{keys}</kbd>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
