import { useMemo, useState } from 'react'
import { usePrefs } from '../prefs'
import { spaceTabs, useBrowser, type Group, type Tab } from '../store'
import { blocksOf, droppedOutside, groupStyle, tabTitle } from '../tabs'
import { Icon } from './Icon'
import { SpaceButton } from './Spaces'
import { TabAudio, TabIcon } from './TabIcon'
import { previewProps } from './TabPreview'
import { openGroupMenu, openTabMenu } from './tabMenus'

/**
 * Vertical tabs: pinned tabs as icons, then tabs and collapsible groups, top to
 * bottom. Collapsed (Ctrl+Shift+B), it is a narrow rail of icons; each icon
 * keeps its place, so the width can animate without anything jumping.
 */
export function TabSidebar(): React.JSX.Element {
  const all = useBrowser((s) => s.tabs)
  const spaceId = useBrowser((s) => s.spaceId)
  const tabs = useMemo(() => spaceTabs({ tabs: all, spaceId }), [all, spaceId])
  const groups = useBrowser((s) => s.groups)
  const activeId = useBrowser((s) => s.activeId)
  const [dragId, setDragId] = useState<string | null>(null)
  const { newTab, toggleGroup, editGroup, addToGroup } = useBrowser.getState()
  const collapsed = usePrefs((s) => s.prefs.sidebarCollapsed)
  const toggle = (): void => void usePrefs.getState().set({ sidebarCollapsed: !collapsed })
  const pinned = tabs.filter((t) => t.pinned)
  const row = (tab: Tab, group?: Group): React.JSX.Element => (
    <TabRow key={tab.id} tab={tab} group={group} active={tab.id === activeId} dragId={dragId} setDragId={setDragId} />
  )

  return (
    <aside className={`sidebar tab-sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Tabs">
      <div className="side-head">
        <button
          className="icon-btn ghost side-toggle"
          aria-label={collapsed ? 'Expand tab bar' : 'Collapse tab bar'}
          aria-expanded={!collapsed}
          title={`${collapsed ? 'Expand' : 'Collapse'} (Ctrl+Shift+B)`}
          onClick={toggle}
        >
          <Icon name={collapsed ? 'left_panel_open' : 'left_panel_close'} size={18} />
        </button>
        <SpaceButton compact={collapsed} />
        <span className="side-head-label">{tabs.length}</span>
        <button className="icon-btn tiny ghost side-head-new" aria-label="New tab" title="New tab (Ctrl+T)" onClick={() => newTab()}>
          <Icon name="add" size={16} />
        </button>
      </div>
      {pinned.length > 0 && (
        <div className="pinned-grid">
          {pinned.map((tab) => (
            <button
              key={tab.id}
              className={`pinned-tile ${tab.id === activeId ? 'active' : ''} ${tab.asleep ? 'asleep' : ''}`}
              aria-label={tabTitle(tab)}
              {...previewProps(tab.id, 'right')}
              draggable
              onDragStart={() => setDragId(tab.id)}
              onDragOver={(e) => dragId && dragId !== tab.id && (e.preventDefault(), useBrowser.getState().moveTabTo(dragId, tab.id))}
              onDragEnd={(e) => (setDragId(null), droppedOutside(e) && void useBrowser.getState().moveToWindow(tab.id, false))}
              onMouseDown={(e) => {
                previewProps(tab.id, 'right').onMouseDown?.(e)
                if (e.button === 0) useBrowser.getState().activate(tab.id)
              }}
              onContextMenu={(e) => openTabMenu(e, tab)}
            >
              <TabIcon tab={tab} size={17} />
            </button>
          ))}
        </div>
      )}
      <div className="tree" role="tablist" aria-orientation="vertical">
        {blocksOf(tabs, groups).map((b) =>
          b.kind === 'tab' ? (
            row(b.tab)
          ) : (
            <div key={b.group.id} className="side-group" style={groupStyle(b.group)}>
              <button
                className="side-group-head"
                onClick={() => toggleGroup(b.group.id)}
                onDoubleClick={(e) => editGroup({ id: b.group.id, x: e.clientX, y: e.clientY })}
                onContextMenu={(e) => openGroupMenu(e, b.group)}
                onDragOver={(e) => dragId && (e.preventDefault(), addToGroup(dragId, b.group.id))}
              >
                <Icon name={b.group.collapsed ? 'chevron_right' : 'expand_more'} size={16} className="muted" />
                <span className="group-dot" title={collapsed ? `${b.group.name || 'Unnamed group'} · ${b.tabs.length} tabs` : undefined} />
                <span className="ellipsis side-group-name">{b.group.name || 'Unnamed group'}</span>
                <span className="side-group-count">{b.tabs.length}</span>
              </button>
              {!b.group.collapsed && <div className="side-group-tabs">{b.tabs.map((t) => row(t, b.group))}</div>}
            </div>
          )
        )}
        <button className="tree-row new-tab-row" title="New tab (Ctrl+T)" onClick={() => newTab()}>
          <Icon name="add" size={16} />
          <span className="tree-name">New tab</span>
        </button>
      </div>
    </aside>
  )
}

interface RowProps {
  tab: Tab
  group?: Group
  active: boolean
  dragId: string | null
  setDragId(id: string | null): void
}

function TabRow({ tab, group, active, dragId, setDragId }: RowProps): React.JSX.Element {
  const { activate, closeTab, moveTabTo } = useBrowser.getState()
  const title = tabTitle(tab)
  return (
    <div
      role="tab"
      aria-selected={active}
      style={groupStyle(group)}
      className={`tree-row side-tab ${active ? 'active' : ''} ${group ? 'in-group' : ''} ${dragId === tab.id ? 'dragging' : ''} ${tab.asleep ? 'asleep' : ''}`}
      {...previewProps(tab.id, 'right')}
      draggable
      onDragStart={() => setDragId(tab.id)}
      onDragOver={(e) => dragId && dragId !== tab.id && (e.preventDefault(), moveTabTo(dragId, tab.id))}
      onDragEnd={(e) => (setDragId(null), droppedOutside(e) && void useBrowser.getState().moveToWindow(tab.id, false))}
      onMouseDown={(e) => {
        previewProps(tab.id, 'right').onMouseDown?.(e)
        if (e.button === 0) activate(tab.id)
      }}
      onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
      onContextMenu={(e) => openTabMenu(e, tab)}
    >
      <TabIcon tab={tab} />
      <span className="tree-name">{title}</span>
      <TabAudio tab={tab} />
      <button className="tab-close" aria-label={`Close ${title}`} title="Close tab (Ctrl+W)" onMouseDown={(e) => e.stopPropagation()} onClick={() => closeTab(tab.id)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  )
}
