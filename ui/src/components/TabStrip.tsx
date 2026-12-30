import { useEffect, useMemo, useRef, useState } from 'react'
import { spaceTabs, useBrowser, type Group, type Tab } from '../store'
import { blocksOf, droppedOutside, groupStyle, tabTitle } from '../tabs'
import { AddressField } from './AddressField'
import { Icon } from './Icon'
import { TabAudio, TabIcon } from './TabIcon'
import { previewProps } from './TabPreview'
import { openGroupMenu, openTabMenu } from './tabMenus'

/**
 * Tabs in a row. `titlebar` (compact layout): pills in the title bar, and the
 * active tab is the address bar. `card`: the classic row on top of the page.
 * Drag a tab to move it (onto a group to join it); middle-click closes.
 */
export function TabStrip({ variant }: { variant: 'titlebar' | 'card' }): React.JSX.Element {
  const all = useBrowser((s) => s.tabs)
  const spaceId = useBrowser((s) => s.spaceId)
  const tabs = useMemo(() => spaceTabs({ tabs: all, spaceId }), [all, spaceId])
  const groups = useBrowser((s) => s.groups)
  const activeId = useBrowser((s) => s.activeId)
  const [dragId, setDragId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Keep the active tab in view when there are more tabs than room.
  useEffect(() => {
    scrollRef.current?.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, tabs.length])

  const pinned = tabs.filter((t) => t.pinned)
  const blocks = blocksOf(tabs, groups)
  const drag = { dragId, setDragId }

  return (
    <div className={`tabstrip tabstrip-${variant}`}>
      <div
        ref={scrollRef}
        className="tabs"
        role="tablist"
        onDoubleClick={(e) => e.target === e.currentTarget && useBrowser.getState().newTab()}
        onWheel={(e) => {
          if (e.deltaY && scrollRef.current) scrollRef.current.scrollLeft += e.deltaY
        }}
      >
        {pinned.map((tab) => (
          <TabItem key={tab.id} tab={tab} active={tab.id === activeId} variant={variant} drag={drag} />
        ))}
        {blocks.map((b) =>
          b.kind === 'tab' ? (
            <TabItem key={b.tab.id} tab={b.tab} active={b.tab.id === activeId} variant={variant} drag={drag} />
          ) : (
            <div key={b.group.id} className={`tab-group ${b.group.collapsed ? 'collapsed' : ''}`} style={groupStyle(b.group)}>
              <GroupChip group={b.group} count={b.tabs.length} dragId={dragId} />
              {!b.group.collapsed &&
                b.tabs.map((tab) => <TabItem key={tab.id} tab={tab} group={b.group} active={tab.id === activeId} variant={variant} drag={drag} />)}
            </div>
          )
        )}
        <button className="icon-btn small ghost tab-new no-drag" aria-label="New tab" title="New tab (Ctrl+T)" onClick={() => useBrowser.getState().newTab()}>
          <Icon name="add" size={18} />
        </button>
      </div>
    </div>
  )
}

interface DragState {
  dragId: string | null
  setDragId(id: string | null): void
}

function TabItem({ tab, group, active, variant, drag }: { tab: Tab; group?: Group; active: boolean; variant: 'titlebar' | 'card'; drag: DragState }): React.JSX.Element {
  const { activate, closeTab, moveTabTo } = useBrowser.getState()
  // In the compact layout the active tab holds the address field.
  const asAddress = variant === 'titlebar' && active && !tab.pinned
  const title = tabTitle(tab)
  return (
    <div
      role="tab"
      aria-selected={active}
      className={`tab no-drag ${active ? 'active' : ''} ${tab.pinned ? 'pinned' : ''} ${group ? 'in-group' : ''} ${asAddress ? 'as-address' : ''} ${drag.dragId === tab.id ? 'dragging' : ''} ${tab.asleep ? 'asleep' : ''}`}
      style={groupStyle(group)}
      {...(asAddress ? {} : previewProps(tab.id, 'below'))}
      draggable={!asAddress}
      onDragStart={(e) => {
        drag.setDragId(tab.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={(e) => {
        if (!drag.dragId || drag.dragId === tab.id) return
        e.preventDefault()
        moveTabTo(drag.dragId, tab.id)
      }}
      onDragEnd={(e) => (drag.setDragId(null), droppedOutside(e) && void useBrowser.getState().moveToWindow(tab.id, false))}
      onMouseDown={(e) => {
        if (!asAddress) previewProps(tab.id, 'below').onMouseDown?.(e)
        if (e.button === 0) activate(tab.id)
      }}
      onAuxClick={(e) => e.button === 1 && closeTab(tab.id)}
      onContextMenu={(e) => openTabMenu(e, tab)}
    >
      <span className="tab-label">
        <TabIcon tab={tab} />
        {asAddress ? <AddressField tab={tab} variant="inline" /> : !tab.pinned && <span className="tab-title">{title}</span>}
        {!asAddress && <TabAudio tab={tab} />}
      </span>
      {!tab.pinned && (
        <button
          className="tab-close"
          aria-label={`Close ${title}`}
          title="Close tab (Ctrl+W)"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => closeTab(tab.id)}
        >
          <Icon name="close" size={15} />
        </button>
      )}
    </div>
  )
}

/** A group's label: click to collapse or expand, right-click for more, drop a tab on it to add it. */
function GroupChip({ group, count, dragId }: { group: Group; count: number; dragId: string | null }): React.JSX.Element {
  const { toggleGroup, editGroup, addToGroup } = useBrowser.getState()
  return (
    <button
      className={`group-chip no-drag ${group.name ? '' : 'unnamed'}`}
      title={`${group.name || 'Unnamed group'} · ${count} tab${count === 1 ? '' : 's'}\nClick to ${group.collapsed ? 'expand' : 'collapse'}, double-click to rename`}
      onClick={() => toggleGroup(group.id)}
      onDoubleClick={(e) => editGroup({ id: group.id, x: e.clientX, y: e.clientY })}
      onContextMenu={(e) => openGroupMenu(e, group)}
      onDragOver={(e) => {
        if (!dragId) return
        e.preventDefault()
        addToGroup(dragId, group.id)
      }}
    >
      {group.name || <span className="group-dot" />}
      {group.collapsed && <span className="group-count">{count}</span>}
    </button>
  )
}
