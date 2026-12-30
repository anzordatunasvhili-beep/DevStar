import { lastRun, useBrowser, type Group, type Tab } from '../store'
import { viewOf } from '../views'
import { openContextMenu, type ContextEntry } from './ContextMenu'

type PointerLike = { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }

const groupLabel = (g: Group): string => g.name || 'Unnamed group'
const groupColor = (g: { color: string }): string => `var(--group-${g.color})`

/** The right-click menu of a tab. */
export function openTabMenu(e: PointerLike, tab: Tab): void {
  const s = useBrowser.getState()
  const index = s.tabs.findIndex((t) => t.id === tab.id)
  const inSpace = s.tabs.filter((t) => t.spaceId === tab.spaceId)
  const others = inSpace.filter((t) => t.id !== tab.id && !t.pinned)
  const right = inSpace.slice(inSpace.indexOf(tab) + 1).filter((t) => !t.pinned)
  const otherGroups = s.groups.filter((g) => g.id !== tab.groupId)
  const entries: ContextEntry[] = [
    { label: 'New tab to the right', icon: 'add', onSelect: () => s.newTab(undefined, { index: index + 1, groupId: tab.groupId }) },
    null,
    { label: 'Reload', icon: 'refresh', keys: 'F5', disabled: !viewOf(tab.id), onSelect: () => viewOf(tab.id)?.reload() },
    { label: 'Duplicate', icon: 'content_copy', disabled: !tab.url, onSelect: () => s.duplicate(tab.id) },
    { label: tab.pinned ? 'Unpin' : 'Pin', icon: tab.pinned ? 'keep_off' : 'keep', onSelect: () => s.togglePin(tab.id) },
    (tab.audible || tab.muted) && { label: tab.muted ? 'Unmute' : 'Mute', icon: tab.muted ? 'volume_up' : 'volume_off', onSelect: () => s.toggleMute(tab.id) },
    tab.id !== s.activeId && { label: 'Open in split view with current tab', icon: 'vertical_split', onSelect: () => s.openSplit(s.activeId, tab.id) },
    s.split && (s.split.a === tab.id || s.split.b === tab.id) && { label: 'Close split view', icon: 'splitscreen_right', onSelect: () => s.closeSplit() },
    tab.asleep === false && tab.url.startsWith('http') && tab.id !== s.activeId && { label: 'Put to sleep', icon: 'bedtime', onSelect: () => s.update(tab.id, { asleep: true, loading: false, pageId: null, audible: false, blocked: 0, reader: false, device: null }) },
    null,
    !tab.pinned && {
      label: 'Add to new group',
      icon: 'add_box',
      onSelect: () => {
        const id = s.addToNewGroup(tab.id)
        s.editGroup({ id, x: e.clientX, y: e.clientY })
      }
    },
    ...(!tab.pinned
      ? otherGroups.map((g) => ({ label: `Add to ${groupLabel(g)}`, icon: 'label', color: groupColor(g), onSelect: () => s.addToGroup(tab.id, g.id) }))
      : []),
    tab.groupId !== null && { label: 'Remove from group', icon: 'label_off', onSelect: () => s.removeFromGroup(tab.id) },
    null,
    ...s.spaces.filter((sp) => sp.id !== tab.spaceId).map((sp) => ({ label: `Move to space ${sp.name}`, icon: 'workspaces', onSelect: () => s.moveToSpace(tab.id, sp.id) })),
    { label: 'Move to new window', icon: 'open_in_new', disabled: s.tabs.length < 2, onSelect: () => void s.moveToWindow(tab.id, true) },
    { label: 'Move to new space…', icon: 'add_box', onSelect: () => s.setDialog({ title: 'Move to a new space', label: 'Name', value: `Space ${s.spaces.length + 1}`, action: 'Create', onSubmit: (name) => moveToNewSpace(tab.id, name) }) },
    null,
    { label: 'Close', icon: 'close', keys: 'Ctrl+W', onSelect: () => s.closeTab(tab.id) },
    { label: 'Close other tabs', icon: 'tab_close', disabled: !others.length, onSelect: () => s.closeTabs(others.map((t) => t.id)) },
    { label: 'Close tabs to the right', icon: 'tab_close_right', disabled: !right.length, onSelect: () => s.closeTabs(right.map((t) => t.id)) },
    null,
    { label: 'Reopen closed tab', icon: 'history', keys: 'Ctrl+Shift+T', disabled: !s.closed.length, onSelect: () => s.reopenTab() },
    lastRun(s.closed).length > 1 && { label: `Reopen all closed tabs (${lastRun(s.closed).length})`, icon: 'restore_page', onSelect: () => s.reopenAll() }
  ]
  openContextMenu(e, entries, tab.title || tab.url || 'New tab')
}

/** The right-click menu of a group's label. */
export function openGroupMenu(e: PointerLike, group: Group): void {
  const s = useBrowser.getState()
  const tabs = s.tabs.filter((t) => t.groupId === group.id)
  openContextMenu(
    e,
    [
      { label: 'Name and colour…', icon: 'label', color: groupColor(group), onSelect: () => s.editGroup({ id: group.id, x: e.clientX, y: e.clientY }) },
      { label: 'New tab in group', icon: 'add', onSelect: () => s.newTab(undefined, { groupId: group.id }) },
      s.favourites.some((f) => f.id === group.id)
        ? { label: 'Remove from favourite groups', icon: 'heart_minus', onSelect: () => s.toggleFavourite(group.id) }
        : { label: 'Add to favourite groups', icon: 'favorite', disabled: !tabs.some((t) => t.url), onSelect: () => s.toggleFavourite(group.id) },
      { label: group.collapsed ? 'Expand' : 'Collapse', icon: group.collapsed ? 'unfold_more' : 'unfold_less', onSelect: () => s.toggleGroup(group.id) },
      null,
      { label: 'Ungroup', icon: 'label_off', onSelect: () => s.ungroup(group.id) },
      { label: `Close group (${tabs.length} tab${tabs.length === 1 ? '' : 's'})`, icon: 'close', danger: true, onSelect: () => s.closeGroup(group.id) }
    ],
    groupLabel(group)
  )
}

/** A new space with this tab in it (instead of the blank tab a new space starts with). */
function moveToNewSpace(tabId: string, name: string): void {
  const s = useBrowser.getState()
  const id = s.addSpace(name)
  const blank = useBrowser.getState().tabs.find((t) => t.spaceId === id)
  s.moveToSpace(tabId, id)
  s.activate(tabId)
  if (blank && !blank.url) s.closeTab(blank.id)
}
