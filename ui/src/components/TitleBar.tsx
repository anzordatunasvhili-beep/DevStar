import { useEffect, useState } from 'react'
import { usePrefs } from '../prefs'
import { useActiveTab, useBrowser } from '../store'
import { useUpdates } from '../updates'
import { viewOf } from '../views'
import { useWindow } from '../windowState'
import { AddressField } from './AddressField'
import { DownloadsButton } from './Downloads'
import { VpnButton } from './Vpn'
import { Icon } from './Icon'
import { OfficeButton } from './OfficeLaunch'
import { ProfileButton } from './Profiles'
import { SpaceButton } from './Spaces'
import { TabListButton } from './TabList'
import { TabStrip } from './TabStrip'
import { ToolButtons } from './tools/ToolDock'

/**
 * The top bar. Compact layout: page buttons and the tabs, where the active
 * tab is the address bar. Other layouts: page buttons and an address bar.
 */
export function TitleBar(): React.JSX.Element {
  const layout = usePrefs((s) => s.prefs.tabLayout)
  const tab = useActiveTab()
  const [maximized, setMaximized] = useState(false)
  const update = useUpdates((s) => !!s.found)
  const { wide, atEdge, typing } = useWindow()

  useEffect(() => {
    void window.sonico.window.isMaximized().then(setMaximized)
    return window.sonico.window.onMaximizedChange(setMaximized)
  }, [])

  return (
    <header className={`titlebar titlebar-${layout} ${wide && (atEdge || typing) ? 'shown' : ''}`}>
      <NavControls />
      {layout === 'compact' && <SpaceButton compact />}
      {layout === 'compact' ? <TabStrip variant="titlebar" /> : <AddressField tab={tab} variant="bar" />}

      <div className="titlebar-tools no-drag">
        {layout === 'classic' && <SpaceButton />}
        <VpnButton />
        <DownloadsButton />
        <ToolButtons />
        <OfficeButton />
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
        <button className={`icon-btn ghost ${update ? 'has-dot' : ''}`} aria-label="Settings" title={update ? 'Settings: a new Dev Star is ready' : 'Settings (Ctrl+,)'} onClick={() => useBrowser.getState().openSettings(update ? 'about' : undefined)}>
          <Icon name="settings" size={18} />
        </button>
        {window.sonico.start.private ? (
          <span className="private-chip" title="Keeps no history, cookies or tabs">
            <Icon name="visibility_off" size={15} />
            Private
          </span>
        ) : (
          <ProfileButton />
        )}
      </div>

      <div className="window-controls no-drag">
        <button aria-label="Minimize" onClick={() => window.sonico.window.minimize()}>
          <Icon name="remove" />
        </button>
        <button aria-label={wide ? 'Leave full screen' : maximized ? 'Restore' : 'Maximize'} title={wide ? 'Leave full screen (F11)' : undefined} onClick={() => (wide ? window.sonico.window.toggleFullScreen() : window.sonico.window.toggleMaximize())}>
          <Icon name={wide || maximized ? 'filter_none' : 'crop_square'} size={15} />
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
