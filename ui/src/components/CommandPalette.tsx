import { useEffect, useMemo, useRef, useState } from 'react'
import type { Command, DevServer, PageStat } from '../shared/api'
import { useBookmarks } from '../data'
import { getPrefs, usePrefs } from '../prefs'
import { openOffice, PDF_TOOLS } from '../office'
import { lastRun, spaceTabs, useBrowser } from '../store'
import { toggleVpn, useVpn } from '../vpn'
import { tabTitle } from '../tabs'
import { LINKS, TOOLS, useTools } from '../tools'
import { canTranslate, translatePage } from '../translate'
import { hostOf, isWeb, searchEngine, toUrl } from '../url'
import { Icon } from './Icon'
import { SiteIcon } from './Popover'
import { SECTIONS } from './SettingsPage'
import { newSpace, saveSnapshotDialog } from './Spaces'

interface Item {
  key: string
  kind: string
  label: string
  detail?: string
  icon?: string
  favicon?: string | null
  keys?: string
  run(newTab: boolean): void
}

const command =
  (c: Command) =>
  (): void =>
    useBrowser.getState().run(c)

/** What the palette can do, besides opening pages. */
function vpnActions(): { label: string; icon: string; run(): void }[] {
  const v = useVpn.getState().state
  if (!v?.included) return []
  if (!v.servers.length) return [{ label: 'VPN: add a server', icon: 'vpn_lock', run: () => useBrowser.getState().openSettings('vpn') }]
  const on = v.phase === 'on' || v.phase === 'connecting'
  return [
    { label: on ? 'Turn VPN off' : 'Turn VPN on', icon: 'vpn_lock', run: toggleVpn },
    ...v.servers.filter((s) => s.id !== v.server || !on).map((s) => ({ label: `VPN: connect to ${s.name}`, icon: 'vpn_lock', run: () => void window.sonico.vpn.connect(s.id) }))
  ]
}

function actions(): Item[] {
  const s = useBrowser.getState()
  const active = s.tabs.find((t) => t.id === s.activeId)
  const web = !!active && isWeb(active.url)
  const page = (type: 'pip'): void => void (active?.pageId && window.sonico.browser.page(active.pageId, { type }))
  const list: (Omit<Item, 'key' | 'kind' | 'run'> & { run(): void; when?: boolean })[] = [
    { label: 'New tab', icon: 'add', keys: 'Ctrl T', run: command({ type: 'newTab' }) },
    { label: 'New window', icon: 'open_in_new', keys: 'Ctrl N', run: command({ type: 'newWindow' }) },
    { label: 'New private window', icon: 'visibility_off', keys: 'Ctrl Shift P', run: command({ type: 'privateWindow' }) },
    { label: 'Move tab to new window', icon: 'open_in_new', run: () => void s.moveToWindow(s.activeId, true), when: s.tabs.length > 1 },
    { label: 'Full screen', icon: 'fullscreen', keys: 'F11', run: command({ type: 'fullScreen' }) },
    ...vpnActions(),
    { label: 'Translate page with Google', icon: 'translate', run: () => active && translatePage(active), when: !!active && canTranslate(active.url) },
    { label: 'Reopen closed tab', icon: 'history', keys: 'Ctrl Shift T', run: command({ type: 'reopenTab' }), when: s.closed.length > 0 },
    { label: `Reopen all closed tabs (${lastRun(s.closed).length})`, icon: 'restore_page', run: () => s.reopenAll(), when: lastRun(s.closed).length > 1 },
    ...s.favourites.map((f) => ({ label: `Open favourite group: ${f.name || 'Unnamed group'}`, detail: `${f.tabs.length} tabs`, icon: 'label', run: () => s.openFavourite(f.id) })),
    { label: 'Close tab', icon: 'close', keys: 'Ctrl W', run: command({ type: 'closeTab' }) },
    { label: 'Duplicate tab', icon: 'content_copy', run: () => s.duplicate(s.activeId), when: !!active?.url },
    { label: active?.pinned ? 'Unpin tab' : 'Pin tab', icon: 'keep', run: () => s.togglePin(s.activeId) },
    { label: active?.muted ? 'Unmute tab' : 'Mute tab', icon: active?.muted ? 'volume_up' : 'volume_off', run: () => s.toggleMute(s.activeId), when: web },
    { label: 'Bookmark this page', icon: 'star', keys: 'Ctrl D', run: command({ type: 'bookmark' }), when: web },
    { label: 'Find in page', icon: 'search', keys: 'Ctrl F', run: command({ type: 'find' }), when: web },
    { label: 'Reader view', icon: 'chrome_reader_mode', keys: 'F9', run: command({ type: 'reader' }), when: web },
    { label: 'Picture in picture', icon: 'picture_in_picture_alt', run: () => page('pip'), when: web },
    { label: 'Zoom in', icon: 'zoom_in', keys: 'Ctrl +', run: command({ type: 'zoomIn' }), when: web },
    { label: 'Zoom out', icon: 'zoom_out', keys: 'Ctrl −', run: command({ type: 'zoomOut' }), when: web },
    { label: 'Reset zoom', icon: 'fit_screen', keys: 'Ctrl 0', run: command({ type: 'zoomReset' }), when: web },
    { label: 'Developer tools', icon: 'code', keys: 'F12', run: command({ type: 'devtools' }), when: web },
    { label: 'Device mode', icon: 'devices', keys: 'Ctrl Shift M', run: command({ type: 'devices' }), when: web },
    { label: s.split ? 'Close split view' : 'Split view with the next tab', icon: 'vertical_split', run: () => splitWithNext(), when: !!s.split || spaceTabs(s).length > 1 },
    { label: 'Search tabs', icon: 'tab', keys: 'Ctrl Shift A', run: command({ type: 'tabList' }) },
    { label: 'History', icon: 'history', keys: 'Ctrl H', run: command({ type: 'history' }) },
    { label: 'Bookmarks', icon: 'bookmarks', keys: 'Ctrl Shift O', run: command({ type: 'bookmarks' }) },
    { label: 'Downloads', icon: 'download', keys: 'Ctrl J', run: command({ type: 'downloads' }) },
    ...TOOLS.map((t) => ({ label: `Tool: ${t.name}`, detail: t.hint, icon: t.icon, keys: t.keys, run: () => useTools.setState({ open: t.id }) })),
    // Dev Star Office opens in its own window (of the normal profile, so not from a private one).
    ...(window.sonico.start.private
      ? []
      : [
          { label: 'Dev Star Office', detail: 'PDF tools, Sheets and Docs', icon: 'home_storage', run: () => openOffice() },
          { label: 'Office: PDF tools', icon: 'picture_as_pdf', run: () => openOffice('pdf') },
          { label: 'Office: Sheets', detail: 'Spreadsheets; opens Excel and CSV', icon: 'table_chart', run: () => openOffice('sheets') },
          { label: 'Office: Docs', detail: 'Documents; opens and saves Word', icon: 'description', run: () => openOffice('docs') },
          ...PDF_TOOLS.map(([id, name]) => ({ label: `PDF: ${name}`, detail: 'Dev Star Office', icon: 'picture_as_pdf', run: () => openOffice(`pdf/${id}`) }))
        ]),
    ...[...useTools.getState().myLinks, ...LINKS].map((l) => ({ label: `Shortcut: ${l.name}`, icon: 'apps', run: () => void s.newTab(l.url) })),
    { label: 'New space', icon: 'add_box', run: newSpace },
    ...s.spaces.filter((sp) => sp.id !== s.spaceId).map((sp) => ({ label: `Switch to space: ${sp.name}`, icon: 'workspaces', run: () => s.switchSpace(sp.id) })),
    { label: 'Save snapshot of this space', icon: 'photo_camera', run: saveSnapshotDialog },
    ...s.snapshots.map((snap) => ({ label: `Restore snapshot: ${snap.name}`, icon: 'restore', run: () => s.restoreSnapshot(snap.id) })),
    {
      label: 'Toggle dark theme',
      icon: 'dark_mode',
      run: () => {
        const p = usePrefs.getState()
        const dark = p.prefs.theme === 'dark' || p.prefs.theme === 'midnight' || (p.prefs.theme === 'system' && p.systemDark)
        void p.set({ theme: dark ? 'light' : 'dark' })
      }
    },
    ...SECTIONS.map((sec) => ({ label: `Settings: ${sec.label}`, icon: sec.icon, run: () => s.openSettings(sec.id) }))
  ]
  return list.filter((a) => a.when !== false).map((a, i) => ({ ...a, key: `action-${i}`, kind: 'Action', run: () => a.run() }))
}

function splitWithNext(): void {
  const s = useBrowser.getState()
  if (s.split) return s.closeSplit()
  const tabs = spaceTabs(s)
  const i = tabs.findIndex((t) => t.id === s.activeId)
  const other = tabs[i + 1] ?? tabs[i - 1]
  if (other) s.openSplit(s.activeId, other.id)
}

const matches = (text: string, words: string[]): boolean => {
  const t = text.toLowerCase()
  return words.every((w) => t.includes(w))
}

/** Ctrl+K: one box for tabs, bookmarks, history, actions, settings and dev servers. */
export function CommandPalette(): React.JSX.Element | null {
  const open = useBrowser((s) => s.palette)
  if (!open) return null
  return <Palette />
}

function Palette(): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [history, setHistory] = useState<PageStat[]>([])
  const [servers, setServers] = useState<DevServer[]>([])
  const tabs = useBrowser((s) => s.tabs)
  const spaces = useBrowser((s) => s.spaces)
  const bookmarks = useBookmarks((s) => s.list)
  const listRef = useRef<HTMLDivElement>(null)
  const close = (): void => useBrowser.setState({ palette: false })

  useEffect(() => void window.sonico.browser.devServers().then(setServers), [])
  useEffect(() => {
    let live = true
    if (!query.trim()) return setHistory([])
    void window.sonico.history.suggest(query, 8).then((h) => live && setHistory(h))
    return () => {
      live = false
    }
  }, [query])

  const items = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const out: Item[] = []
    const s = useBrowser.getState()
    const seen = new Set<string>()
    const engine = searchEngine(getPrefs())
    if (query.trim()) {
      const url = toUrl(query, engine.url)
      if (url) {
        const search = url.startsWith(engine.url.split('%s')[0])
        out.push({
          key: 'go',
          kind: search ? 'Search' : 'Open',
          label: search ? `Search ${engine.name} for “${query.trim()}”` : url,
          icon: search ? 'search' : 'arrow_outward',
          run: (newTab) => (newTab ? s.newTab(url) : s.navigate(s.activeId, url))
        })
      }
    }
    for (const t of tabs) {
      if (t.id === s.activeId) continue
      const title = tabTitle(t)
      if (words.length && !matches(`${title} ${t.url}`, words)) continue
      if (!words.length && out.length > 8) break
      seen.add(t.url)
      const space = spaces.length > 1 && t.spaceId !== s.spaceId ? spaces.find((sp) => sp.id === t.spaceId)?.name : ''
      out.push({ key: `tab-${t.id}`, kind: 'Tab', label: title, detail: `${space ? `${space} · ` : ''}${t.url ? hostOf(t.url) : ''}`, favicon: t.favicon, icon: t.url ? undefined : 'add_circle', run: () => s.activate(t.id) })
    }
    if (words.length) {
      for (const b of bookmarks) {
        if (seen.has(b.url) || !matches(`${b.title} ${b.url} ${b.folder}`, words)) continue
        seen.add(b.url)
        out.push({ key: `bm-${b.id}`, kind: 'Bookmark', label: b.title || hostOf(b.url), detail: hostOf(b.url), favicon: b.favicon, run: (nt) => (nt ? s.newTab(b.url) : s.navigate(s.activeId, b.url)) })
        if (out.length > 20) break
      }
      for (const h of history) {
        if (seen.has(h.url)) continue
        seen.add(h.url)
        out.push({ key: `h-${h.url}`, kind: 'History', label: h.title || hostOf(h.url), detail: hostOf(h.url), favicon: h.favicon, run: (nt) => (nt ? s.newTab(h.url) : s.navigate(s.activeId, h.url)) })
      }
    }
    for (const d of servers) {
      if (words.length && !matches(`${d.title} localhost ${d.port} dev server`, words)) continue
      out.push({ key: `dev-${d.port}`, kind: 'Dev server', label: d.title || `localhost:${d.port}`, detail: `localhost:${d.port}`, icon: 'terminal', run: (nt) => (nt ? s.newTab(d.url) : s.navigate(s.activeId, d.url)) })
    }
    out.push(...actions().filter((a) => !words.length || matches(`${a.label} ${a.detail ?? ''} ${a.kind}`, words)))
    return out.slice(0, 60)
  }, [query, tabs, spaces, bookmarks, history, servers])

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('.palette-item.on')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  const choose = (item: Item | undefined, newTab: boolean): void => {
    if (!item) return
    close()
    item.run(newTab)
  }

  return (
    <div className="scrim palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette card" role="dialog" aria-label="Command palette">
        <div className="palette-input">
          <Icon name="bolt" size={18} className="muted" />
          <input
            autoFocus
            value={query}
            placeholder="Search tabs, bookmarks, history and actions, or type an address"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setIndex((i) => Math.min(items.length - 1, i + 1))
              else if (e.key === 'ArrowUp') setIndex((i) => Math.max(0, i - 1))
              else if (e.key === 'Enter') choose(items[index], e.ctrlKey || e.altKey)
              else if (e.key === 'Escape') close()
              else return
              e.preventDefault()
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list" ref={listRef} role="listbox">
          {!items.length && <div className="muted small palette-empty">Nothing matches.</div>}
          {items.map((it, i) => (
            <button
              key={it.key}
              role="option"
              aria-selected={i === index}
              className={`palette-item ${i === index ? 'on' : ''}`}
              onMouseMove={() => i !== index && setIndex(i)}
              onClick={(e) => choose(it, e.ctrlKey)}
            >
              {it.icon ? <Icon name={it.icon} size={17} className="muted" /> : <SiteIcon favicon={it.favicon} />}
              <span className="ellipsis palette-label">{it.label}</span>
              {it.detail && <span className="ellipsis palette-detail mono">{it.detail}</span>}
              <span className="spacer" />
              {it.keys ? <kbd>{it.keys}</kbd> : <span className="palette-kind">{it.kind}</span>}
            </button>
          ))}
        </div>
        <div className="palette-foot muted small">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>Enter</kbd> to open
          </span>
          <span>
            <kbd>Ctrl Enter</kbd> in a new tab
          </span>
        </div>
      </div>
    </div>
  )
}
