import { useEffect, useState } from 'react'
import { usePrefs } from '../prefs'
import { useActiveTab, useBrowser } from '../store'
import { viewOf } from '../views'
import { AddressField } from './AddressField'
import { DownloadsButton } from './Downloads'
import { Icon } from './Icon'
import { ProfileButton } from './Profiles'
import { SpaceButton } from './Spaces'
import { TabListButton } from './TabList'
import { TabStrip } from './TabStrip'

/**
 * The top bar. Compact layout: page buttons and the tabs, where the active
 * tab is the address bar. Other layouts: page buttons and an address bar.
 */
export function TitleBar(): React.JSX.Element {
  const layout = usePrefs((s) => s.prefs.tabLayout)
  const tab = useActiveTab()
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    void window.sonico.window.isMaximized().then(setMaximized)
    return window.sonico.window.onMaximizedChange(setMaximized)
  }, [])

  return (
    <header className={`titlebar titlebar-${layout}`} onDoubleClick={(e) => e.target === e.currentTarget && window.sonico.window.toggleMaximize()}>
      <NavControls />
      {layout === 'compact' && <SpaceButton compact />}
      {layout === 'compact' ? <TabStrip variant="titlebar" /> : <AddressField tab={tab} variant="bar" />}

      <div className="titlebar-tools no-drag">
        {layout === 'classic' && <SpaceButton />}
        <DownloadsButton />
        <TabListButton />
        <button className="icon-btn ghost" aria-label="Command palette" title="Command palette (Ctrl+K)" onClick={() => useBrowser.getState().run({ type: 'palette' })}>
          <Icon name="bolt" size={18} />
        </button>
        <button className="icon-btn ghost" aria-label="Bookmarks" title="Bookmarks (Ctrl+Shift+O)" onClick={() => useBrowser.getState().run({ type: 'bookmarks' })}>
          <Icon name="bookmarks" size={18} />
        </button>
        <button className="icon-btn ghost" aria-label="History" title="History (Ctrl+H)" onClick={() => useBrowser.getState().run({ type: 'history' })}>
          <Icon name="history" size={18} />
        </button>
        <button className="icon-btn ghost" aria-label="Settings" title="Settings (Ctrl+,)" onClick={() => useBrowser.getState().openSettings()}>
          <Icon name="settings" size={18} />
        </button>
        <ProfileButton />
      </div>

      <div className="window-controls no-drag">
        <button aria-label="Minimize" onClick={() => window.sonico.window.minimize()}>
          <Icon name="remove" />
        </button>
        <button aria-label={maximized ? 'Restore' : 'Maximize'} onClick={() => window.sonico.window.toggleMaximize()}>
          <Icon name={maximized ? 'filter_none' : 'crop_square'} size={15} />
        </button>
        <button className="close" aria-label="Close" onClick={() => window.sonico.window.close()}>
          <Icon name="close" />
        </button>
      </div>
    </header>
  )
}

function NavControls(): React.JSX.Element {
  const tab = useActiveTab()
  const showHome = usePrefs((s) => s.prefs.showHomeButton)
  const view = (): ReturnType<typeof viewOf> => (tab ? viewOf(tab.id) : null)
  return (
    <div className="nav-controls no-drag">
      <button className="icon-btn ghost" aria-label="Back" title="Back (Alt+Left)" disabled={!tab?.canGoBack} onClick={() => view()?.goBack()}>
        <Icon name="arrow_back" />
      </button>
      <button className="icon-btn ghost" aria-label="Forward" title="Forward (Alt+Right)" disabled={!tab?.canGoForward} onClick={() => view()?.goForward()}>
        <Icon name="arrow_forward" />
      </button>
      <button
        className="icon-btn ghost"
        aria-label={tab?.loading ? 'Stop' : 'Reload'}
        title={tab?.loading ? 'Stop' : 'Reload (F5)'}
        disabled={!view()}
        onClick={() => (tab?.loading ? view()?.stop() : view()?.reload())}
      >
        <Icon name={tab?.loading ? 'close' : 'refresh'} />
      </button>
      {showHome && (
        <button className="icon-btn ghost" aria-label="Home" title="Home (Alt+Home)" onClick={() => useBrowser.getState().goHome()}>
          <Icon name="home" />
        </button>
      )}
    </div>
  )
}
