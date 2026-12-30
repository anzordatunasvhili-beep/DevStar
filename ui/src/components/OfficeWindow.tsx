import { useEffect, useState } from 'react'
import { commandFor, OFFICE_COMMANDS } from '../shared/api'
import { useDownloads } from '../data'
import { openOfficeMenu } from '../pageMenu'
import { usePrefs } from '../prefs'
import { useBrowser } from '../store'
import { viewOf } from '../views'
import { useWindow } from '../windowState'
import { ContextMenuLayer } from './ContextMenu'
import { FilePickerLayer } from './FilePicker'
import { Dialog } from './Dialog'
import { DownloadsButton, DownloadsPanel } from './Downloads'
import { Icon } from './Icon'
import { Logo } from './Logo'
import { OfficeLogo } from './OfficeLogos'
import { PageView } from './PageView'

/**
 * The window of Dev Star Office: a slim title bar over the office's one page. The office picks
 * its app (PDF, Sheets, Docs) in its own side bar; links in it open in a browser window.
 */
export function OfficeWindow(): React.JSX.Element {
  const tab = useBrowser((s) => s.tabs.find((t) => t.id === s.activeId) ?? s.tabs[0])
  const wide = useWindow((s) => s.wide)
  const theme = usePrefs((s) => (s.prefs.theme === 'system' ? (s.systemDark ? 'dark' : 'light') : s.prefs.theme))

  useEffect(() => {
    const { run } = useBrowser.getState()
    const onKey = (e: KeyboardEvent): void => {
      const command = commandFor({ key: e.key, control: e.ctrlKey, shift: e.shiftKey, alt: e.altKey })
      if (!command || !OFFICE_COMMANDS.includes(command.type)) return
      e.preventDefault()
      run(command)
    }
    window.addEventListener('keydown', onKey)
    const offs = [
      window.sonico.browser.onCommand((c) => OFFICE_COMMANDS.includes(c.type) && run(c)),
      window.sonico.browser.onPageMenu(openOfficeMenu),
      window.sonico.permissions.onAsk((request) =>
        useBrowser.setState((s) => ({
          prompts: request.kinds.length ? [...s.prompts.filter((p) => p.id !== request.id), request] : s.prompts.filter((p) => p.id !== request.id)
        }))
      ),
      window.sonico.downloads.onChanged((list, started) => {
        useDownloads.setState({ list })
        if (started) useBrowser.setState({ panel: 'downloads' })
      })
    ]
    window.sonico.window.ready()
    return () => {
      window.removeEventListener('keydown', onKey)
      for (const off of offs) off()
    }
  }, [])

  // The office follows the browser's theme, also after its page loads again.
  const loading = !!tab?.loading
  useEffect(() => {
    if (!tab || loading) return
    void viewOf(tab.id)
      ?.executeJavaScript(`window.devstarTheme && devstarTheme(${JSON.stringify(theme)})`)
      .catch(() => undefined)
  }, [theme, loading, tab?.id])

  const title = tab?.title && !tab.title.startsWith('https://') ? tab.title : 'Dev Star Office'
  useEffect(() => {
    document.title = title
  }, [title])

  return (
    <div className={`window office-window ${wide ? 'wide' : ''}`}>
      <OfficeTitleBar title={title} />
      <div className="body">
        <main className="main">
          <section className="card browser-card">
            <div className="pages">{tab && <PageView key={tab.id} tab={tab} slot="full" />}</div>
          </section>
        </main>
      </div>
      <DownloadsPanel />
      <Dialog />
      <ContextMenuLayer />
      <FilePickerLayer />
    </div>
  )
}

function OfficeTitleBar({ title }: { title: string }): React.JSX.Element {
  const [maximized, setMaximized] = useState(false)
  const { wide, atEdge, typing } = useWindow()

  useEffect(() => {
    void window.sonico.window.isMaximized().then(setMaximized)
    return window.sonico.window.onMaximizedChange(setMaximized)
  }, [])

  return (
    <header className={`titlebar office-titlebar ${wide && (atEdge || typing) ? 'shown' : ''}`}>
      <div className="office-title">
        <OfficeLogo size={20} />
        <span className="ellipsis">{title}</span>
      </div>
      <div className="spacer" />
      <div className="titlebar-tools no-drag">
        <DownloadsButton />
        <button className="icon-btn ghost" aria-label="Dev Star browser" title="Go to the browser" onClick={() => void window.sonico.window.browse()}>
          <Logo size={17} />
        </button>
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
