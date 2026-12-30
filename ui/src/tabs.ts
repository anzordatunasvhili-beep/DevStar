import type { Group, Tab } from './store'
import { hostOf, INTERNAL_PAGES } from './url'

export const tabTitle = (tab: Tab): string => (INTERNAL_PAGES[tab.url] ? INTERNAL_PAGES[tab.url].title : tab.title || (tab.url ? hostOf(tab.url) : 'New tab'))

/** A tab let go outside the window goes to the window there, or to one of its own. */
export const droppedOutside = (e: React.DragEvent): boolean => e.dataTransfer.dropEffect === 'none' && (e.clientX < 0 || e.clientY < 0 || e.clientX > window.innerWidth || e.clientY > window.innerHeight)

export type Block = { kind: 'tab'; tab: Tab } | { kind: 'group'; group: Group; tabs: Tab[] }

/** Unpinned tabs as they show: lone tabs, and groups with their tabs. */
export function blocksOf(tabs: Tab[], groups: Group[]): Block[] {
  const out: Block[] = []
  for (const tab of tabs) {
    if (tab.pinned) continue
    const group = tab.groupId ? groups.find((g) => g.id === tab.groupId) : undefined
    const last = out[out.length - 1]
    if (!group) out.push({ kind: 'tab', tab })
    else if (last?.kind === 'group' && last.group.id === group.id) last.tabs.push(tab)
    else out.push({ kind: 'group', group, tabs: [tab] })
  }
  return out
}

export const groupStyle = (group: Pick<Group, 'color'> | undefined): React.CSSProperties | undefined =>
  group ? ({ '--g': `var(--group-${group.color})` } as React.CSSProperties) : undefined
