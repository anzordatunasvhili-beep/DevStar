import { useEffect, useRef, useState } from 'react'
import { commandFor } from './shared/api'
import { BookmarkEditor, BookmarksBar } from './components/Bookmarks'
import { CommandPalette } from './components/CommandPalette'
import { ContextMenuLayer } from './components/ContextMenu'
import { FilePickerLayer } from './components/FilePicker'
import { Dialog } from './components/Dialog'
import { DownloadsPanel } from './components/Downloads'
import { GroupEditor } from './components/GroupEditor'
import { captureThumb, PageView, type Slot } from './components/PageView'
import { Peek } from './components/Peek'
import { Splash } from './components/Splash'
import { StatusBar } from './components/StatusBar'
import { TabPreview } from './components/TabPreview'
import { TabSidebar } from './components/TabSidebar'
import { TabStrip } from './components/TabStrip'
import { TitleBar } from './components/TitleBar'
import { useDownloads } from './data'
import { openPageMenu } from './pageMenu'
import { getPrefs, usePrefs } from './prefs'
import { useActiveTab, useBrowser } from './store'
import { ToolDock } from './components/tools/ToolDock'
import { tabTitle } from './tabs'
import { useWindow } from './windowState'

export function App(): React.JSX.Element {
  const tabs = useBrowser((s) => s.tabs)
  const activeId = useBrowser((s) => s.activeId)
  const split = useBrowser((s) => s.split)
  const layout = usePrefs((s) => s.prefs.tabLayout)
  const bookmarksBar = usePrefs((s) => s.prefs.showBookmarksBar)
  const active = useActiveTab()
  const wide = useWindow((s) => s.wide)

  useEffect(() => {
    const { run } = useBrowser.getState()
    // Shortcuts pressed in this window; main sends the ones pressed in a page.
    const onKey = (e: KeyboardEvent): void => {
      const command = commandFor({ key: e.key, control: e.ctrlKey, shift: e.shiftKey, alt: e.altKey })
      if (!command) return
      e.preventDefault()
      run(command)
    }
    window.addEventListener('keydown', onKey)
    const offs = [
      window.sonico.browser.onCommand(run),
      // A page asked for a new window: a tab, placed and shown as the settings say; Shift+click: a peek.
      window.sonico.browser.onOpenTab((url, how) => {
        const s = useBrowser.getState()
        if (how === 'peek') return s.openPeek(url)
        const prefs = getPrefs()
        const opener = s.tabs.find((t) => t.id === s.activeId)
        const nextTo = prefs.openTabsNextToCurrent && opener
        s.newTab(url, {
          activate: how === 'foreground' && prefs.switchToNewTabs,
          index: nextTo ? s.tabs.indexOf(opener) + 1 : undefined,
          groupId: nextTo ? opener.groupId : null
        })
      }),
      window.sonico.window.onTabs((list) => useBrowser.getState().receiveTabs(list)),
      window.sonico.window.onOpenUrls((urls) => urls.forEach((url) => useBrowser.getState().newTab(url))),
      window.sonico.browser.onPageMenu(openPageMenu),
      window.sonico.browser.onBlocked((pageId, count) => useBrowser.getState().updatePage(pageId, { blocked: count })),
      window.sonico.permissions.onAsk((request) =>
        useBrowser.setState((s) => ({
          // An empty question means the page took it back.
          prompts: request.kinds.length ? [...s.prompts.filter((p) => p.id !== request.id), request] : s.prompts.filter((p) => p.id !== request.id)
        }))
      ),
      window.sonico.downloads.onChanged((list, started) => {
        useDownloads.setState({ list })
        if (started) useBrowser.setState({ panel: 'downloads' })
      })
    ]
    window.sonico.window.ready()
    // Tabs not looked at for a while go to sleep; the active page's picture stays fresh for previews.
    const sleepTimer = window.setInterval(() => useBrowser.getState().sleepIdle(), 30_000)
    const thumbTimer = window.setInterval(() => {
      const s = useBrowser.getState()
      if (document.visibilityState === 'visible') void captureThumb(s.activeId)
    }, 20_000)
    return () => {
      window.removeEventListener('keydown', onKey)
      for (const off of offs) off()
      window.clearInterval(sleepTimer)
      window.clearInterval(thumbTimer)
    }
  }, [])

  // The page you leave gets its picture taken, for its preview.
  const lastActive = useRef(activeId)
  useEffect(() => {
    const prev = lastActive.current
    lastActive.current = activeId
    if (prev !== activeId) void captureThumb(prev)
  }, [activeId])

  const title = active ? tabTitle(active) : 'New tab'
  // With several profiles the title (and taskbar) says whose window this is.
  const [profile, setProfile] = useState('')
  useEffect(() => {
    void window.sonico.profiles.state().then((s) => s.profiles.length > 1 && setProfile(s.profiles.find((p) => p.id === s.current)?.name ?? ''))
  }, [])
  useEffect(() => {
    const whose = window.sonico.start.private ? 'private' : profile
    document.title = `${title} — Dev Star${whose ? ` (${whose})` : ''}`
  }, [title, profile])

  const splitShown = !!split && (activeId === split.a || activeId === split.b)
  const slotOf = (id: string): Slot => (splitShown && id === split.a ? 'left' : splitShown && id === split.b ? 'right' : id === activeId ? 'full' : 'hidden')

  return (
    <div className={`window layout-${layout} ${wide ? 'wide' : ''}`}>
      <TitleBar />
      {bookmarksBar && !wide && <BookmarksBar />}
      <div className="body">
        {layout === 'vertical' && !wide && <TabSidebar />}
        <main className="main">
          <section className="card browser-card">
            {layout === 'classic' && <TabStrip variant="card" />}
            <div
              className={`pages ${splitShown ? 'split' : ''}`}
              style={splitShown ? ({ '--split': `${split.ratio * 100}%` } as React.CSSProperties) : undefined}
              data-focus={splitShown ? (activeId === split.a ? 'left' : 'right') : undefined}
            >
              {tabs.map((tab) => (
                <PageView key={tab.id} tab={tab} slot={slotOf(tab.id)} />
              ))}
              {splitShown && <SplitDivider />}
            </div>
          </section>
          <ToolDock />
        </main>
      </div>
      {!wide && <StatusBar />}
      <GroupEditor />
      <BookmarkEditor />
      <DownloadsPanel />
      <TabPreview />
      <Peek />
      <CommandPalette />
      <Dialog />
      <ContextMenuLayer />
      <FilePickerLayer />
      <Splash />
    </div>
  )
}

/** The bar between the two pages of a split view: drag to resize, double-click to even out. */
function SplitDivider(): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div
      ref={ref}
      className="split-divider"
      role="separator"
      aria-orientation="vertical"
      title="Drag to resize · double-click to even out"
      onDoubleClick={() => useBrowser.getState().setSplitRatio(0.5)}
      onPointerDown={(e) => {
        const box = ref.current?.parentElement?.getBoundingClientRect()
        if (!box) return
        e.currentTarget.setPointerCapture(e.pointerId)
        document.body.classList.add('resizing')
        const move = (ev: PointerEvent): void => useBrowser.getState().setSplitRatio((ev.clientX - box.left) / box.width)
        const up = (): void => {
          document.body.classList.remove('resizing')
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
    >
      <button className="split-close" title="Close split view" aria-label="Close split view" onClick={() => useBrowser.getState().closeSplit()} onPointerDown={(e) => e.stopPropagation()}>
        ×
      </button>
    </div>
  )
}
