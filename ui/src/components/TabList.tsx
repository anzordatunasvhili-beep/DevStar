import { useEffect, useMemo, useRef, useState } from 'react'
import { lastRun, useBrowser, type Tab } from '../store'
import { blocksOf, groupStyle, tabTitle } from '../tabs'
import { hostOf } from '../url'
import { Icon } from './Icon'
import { TabIcon } from './TabIcon'

/** The tab list button and its panel: every tab, by group, with a search box (Ctrl+Shift+A). */
export function TabListButton(): React.JSX.Element {
  const open = useBrowser((s) => s.tabListOpen)
  const count = useBrowser((s) => s.tabs.filter((t) => t.spaceId === s.spaceId).length)
  const setOpen = useBrowser((s) => s.setTabListOpen)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const close = (): void => setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('blur', close)
    }
  }, [open, setOpen])

  return (
    <div className="menu-wrap no-drag" ref={ref}>
      <button className={`icon-btn tab-count-btn ${open ? 'on' : ''}`} aria-label="Search tabs" title="Search tabs (Ctrl+Shift+A)" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="tab-count">{count > 99 ? '99+' : count}</span>
      </button>
      {open && <TabListPanel onClose={() => setOpen(false)} />}
    </div>
  )
}

interface Row {
  tab: Tab
}

function TabListPanel({ onClose }: { onClose(): void }): React.JSX.Element {
  const tabs = useBrowser((s) => s.tabs)
  const groups = useBrowser((s) => s.groups)
  const activeId = useBrowser((s) => s.activeId)
  const closed = useBrowser((s) => s.closed)
  const spaces = useBrowser((s) => s.spaces)
  const spaceName = (t: Tab): string => (spaces.length > 1 ? `${spaces.find((sp) => sp.id === t.spaceId)?.name ?? ''} · ` : '')
  const { activate, closeTab } = useBrowser.getState()
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)

  const q = query.trim().toLowerCase()
  const matches = (t: Tab): boolean => !q || tabTitle(t).toLowerCase().includes(q) || t.url.toLowerCase().includes(q)

  // Sections in tab order: pinned, each group, other tabs.
  const sections = useMemo(() => {
    const out: { key: string; title: string; style?: React.CSSProperties; rows: Row[] }[] = []
    const pinned = tabs.filter((t) => t.pinned && matches(t))
    if (pinned.length) out.push({ key: 'pinned', title: 'Pinned', rows: pinned.map((tab) => ({ tab })) })
    const loose: Row[] = []
    for (const b of blocksOf(tabs, groups)) {
      if (b.kind === 'tab') {
        if (matches(b.tab)) loose.push({ tab: b.tab })
        continue
      }
      const rows = b.tabs.filter(matches).map((tab) => ({ tab }))
      if (rows.length) out.push({ key: b.group.id, title: b.group.name || 'Unnamed group', style: groupStyle(b.group), rows })
    }
    if (loose.length) out.push({ key: 'tabs', title: out.length ? 'Other tabs' : 'Open tabs', rows: loose })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs, groups, q])

  const flat = sections.flatMap((s) => s.rows)
  const recent = [...closed].reverse().filter((c) => !q || c.title.toLowerCase().includes(q) || c.url.toLowerCase().includes(q)).slice(0, 5)

  useEffect(() => setCursor(0), [q])

  const pick = (tab: Tab): void => {
    activate(tab.id)
    onClose()
  }

  return (
    <div className="menu right tab-list" role="dialog" aria-label="Search tabs">
      <div className="tab-list-search">
        <Icon name="search" size={16} className="muted" />
        <input
          autoFocus
          value={query}
          placeholder="Search tabs"
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'ArrowDown') setCursor((c) => Math.min(flat.length - 1, c + 1))
            else if (e.key === 'ArrowUp') setCursor((c) => Math.max(0, c - 1))
            else if (e.key === 'Enter' && flat[cursor]) pick(flat[cursor].tab)
            else return
            e.preventDefault()
          }}
        />
        <span className="menu-hint">{tabs.length} open</span>
      </div>
      <div className="tab-list-body">
        {sections.map((s) => (
          <div key={s.key} className="menu-section">
            <div className="menu-title tab-list-title" style={s.style}>
              {s.style && <span className="group-dot" />}
              {s.title}
            </div>
            {s.rows.map(({ tab }) => {
              const i = flat.findIndex((r) => r.tab.id === tab.id)
              return (
                <div
                  key={tab.id}
                  className={`tab-list-row ${tab.id === activeId ? 'current' : ''} ${i === cursor ? 'cursor' : ''}`}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => pick(tab)}
                >
                  <TabIcon tab={tab} />
                  <span className="tab-list-text">
                    <span className="ellipsis">{tabTitle(tab)}</span>
                    {(tab.url || spaces.length > 1) && <span className="ellipsis muted mono small">{spaceName(tab)}{tab.url ? hostOf(tab.url) : 'New tab'}</span>}
                  </span>
                  <button
                    className="tab-close"
                    aria-label={`Close ${tabTitle(tab)}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      closeTab(tab.id)
                    }}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              )
            })}
          </div>
        ))}
        {!flat.length && <div className="tab-list-empty muted">No open tab matches “{query}”.</div>}
        {recent.length > 0 && (
          <div className="menu-section">
            <div className="menu-title">Recently closed</div>
            {!q && lastRun(closed).length > 1 && (
              <div
                className="tab-list-row"
                onClick={() => {
                  useBrowser.getState().reopenAll()
                  onClose()
                }}
              >
                <Icon name="restore_page" size={15} className="tab-icon" />
                <span className="tab-list-text">
                  <span className="ellipsis">Reopen all {lastRun(closed).length} tabs closed last</span>
                </span>
              </div>
            )}
            {recent.map((c, i) => (
              <div
                key={`${c.url}-${i}`}
                className="tab-list-row"
                onClick={() => {
                  useBrowser.getState().reopenTab(c)
                  onClose()
                }}
              >
                <Icon name="history" size={15} className="tab-icon muted" />
                <span className="tab-list-text">
                  <span className="ellipsis">{c.title || hostOf(c.url)}</span>
                  <span className="ellipsis muted mono small">{hostOf(c.url)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
