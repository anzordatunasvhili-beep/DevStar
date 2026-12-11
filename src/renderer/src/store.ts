import { create } from 'zustand'
import type { Command, PermissionRequest } from '../../shared/api'
import { loadDeviceState, type DeviceState } from './devices'
import { getPrefs, usePrefs } from './prefs'
import { BOOKMARKS_URL, HISTORY_URL, isInternal, isWeb, SCHEME, searchEngine, SETTINGS_URL, toUrl } from './url'
import { loadInView, viewOf } from './views'
import { stepZoom } from './zoom'

export interface LoadError {
  code: number
  text: string
  url: string
}

export const GROUP_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan'] as const
export type GroupColor = (typeof GROUP_COLORS)[number]

export interface Group {
  id: string
  name: string
  color: GroupColor
  collapsed: boolean
}

/** A set of tabs of its own (work, home…); one shows at a time. */
export interface Space {
  id: string
  name: string
  color: GroupColor
}

export interface Tab {
  id: string
  /** The page's address; empty for a new tab page, devstar://… for the browser's own pages. */
  url: string
  title: string
  favicon: string | null
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: LoadError | null
  groupId: string | null
  /** Pinned tabs come first, show only their icon and are never in a group. */
  pinned: boolean
  spaceId: string
  /** The page's webContents id in main, once it has one (for page actions). */
  pageId: number | null
  /** Asleep: the page is unloaded to save memory; it loads again when shown. */
  asleep: boolean
  /** When the tab was last shown (ms). */
  lastActive: number
  audible: boolean
  muted: boolean
  /** Ads and trackers blocked on the page. */
  blocked: number
  /** A small picture of the page, for hover previews. */
  thumb: string | null
  /** Reader view shows instead of the page. */
  reader: boolean
  /** Device mode: the page acts as a phone, tablet… */
  device: DeviceState | null
}

interface ClosedTab {
  url: string
  title: string
  index: number
  groupId: string | null
  spaceId: string
}

export interface Snapshot {
  id: string
  name: string
  time: number
  tabs: SavedTab[]
  groups: Group[]
}

interface SavedTab {
  url: string
  title: string
  groupId: string | null
  pinned: boolean
  spaceId?: string
}

/** A question for a name (new space, snapshot…). */
export interface Dialog {
  title: string
  label: string
  value: string
  action: string
  onSubmit(value: string): void
}

interface BrowserState {
  /** In order: pinned tabs first; the tabs of a group are always next to each other. All spaces. */
  tabs: Tab[]
  groups: Group[]
  spaces: Space[]
  spaceId: string
  /** The tab each space showed last. */
  spaceActive: Record<string, string>
  activeId: string
  /** Recently closed tabs, newest last (Ctrl+Shift+T brings them back). */
  closed: ClosedTab[]
  /** The link under the pointer in the active page, for the status bar. */
  hoverUrl: string
  /** Bumped to put the keyboard in the address bar. */
  focusAddress: number
  tabListOpen: boolean
  /** The group whose name and colour are being edited, and where the editor shows. */
  groupEditor: { id: string; x: number; y: number } | null
  /** Two tabs side by side; shows while one of them is the active tab. */
  split: { a: string; b: string; ratio: number } | null
  /** A page shown over the current one without a tab (Shift+click a link). */
  peek: string | null
  find: { tabId: string; query: string; current: number; total: number; focus: number } | null
  /** Pages asking for permissions. */
  prompts: PermissionRequest[]
  palette: boolean
  panel: 'downloads' | null
  bookmarkEditor: { url: string; x: number; y: number } | null
  dialog: Dialog | null
  snapshots: Snapshot[]
  /** The section Settings shows. */
  settingsSection: string

  newTab(url?: string, options?: { activate?: boolean; title?: string; index?: number; groupId?: string | null; spaceId?: string; asleep?: boolean }): string
  closeTabs(ids: string[]): void
  closeTab(id: string): void
  reopenTab(): void
  duplicate(id: string): void
  activate(id: string): void
  cycle(delta: number): void
  /** Moves a dragged tab to where another tab is; it joins that tab's group (or pinned row). */
  moveTabTo(id: string, targetId: string): void
  update(id: string, patch: Partial<Tab>): void
  /** Applies a change to the tab showing page `pageId`. */
  updatePage(pageId: number, patch: Partial<Tab>): void
  togglePin(id: string): void
  toggleMute(id: string): void

  addToNewGroup(id: string): string
  addToGroup(id: string, groupId: string): void
  removeFromGroup(id: string): void
  updateGroup(id: string, patch: Partial<Omit<Group, 'id'>>): void
  toggleGroup(id: string): void
  ungroup(id: string): void
  closeGroup(id: string): void
  editGroup(editor: BrowserState['groupEditor']): void

  addSpace(name: string, tabs?: SavedTab[], groups?: Group[]): string
  switchSpace(id: string): void
  renameSpace(id: string, name: string): void
  recolorSpace(id: string, color: GroupColor): void
  removeSpace(id: string): void
  moveToSpace(tabId: string, spaceId: string): void
  saveSnapshot(name: string): void
  restoreSnapshot(id: string): void
  removeSnapshot(id: string): void

  openSplit(a: string, b: string): void
  closeSplit(): void
  setSplitRatio(ratio: number): void
  openPeek(url: string | null): void

  openFind(): void
  closeFind(): void
  findStep(forward: boolean): void
  setFindQuery(query: string): void

  /** Opens typed text (an address or a search) in a tab. */
  navigate(id: string, text: string): void
  openSettings(section?: string): void
  /** Shows a page of the browser (settings, history): its open tab, the empty active tab, or a new tab. */
  openInternal(url: string): void
  goHome(): void
  setHoverUrl(url: string): void
  setTabListOpen(open: boolean): void
  clearClosed(): void
  /** Puts tabs not shown for a while to sleep. */
  sleepIdle(): void
  setDialog(dialog: Dialog | null): void
  run(command: Command): void
}

let counter = 0
export const nextId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${++counter}`

function makeTab(url: string, title: string, spaceId: string, extra: Partial<Tab> = {}): Tab {
  return {
    id: nextId('tab'),
    url,
    title,
    favicon: null,
    loading: isWeb(url) && !extra.asleep,
    canGoBack: false,
    canGoForward: false,
    error: null,
    groupId: null,
    pinned: false,
    spaceId,
    pageId: null,
    asleep: false,
    lastActive: Date.now(),
    audible: false,
    muted: false,
    blocked: 0,
    thumb: null,
    reader: false,
    device: null,
    ...extra
  }
}

/** Resets what belongs to the page shown (not the tab) when the tab shows another page or sleeps. */
const PAGE_RESET: Partial<Tab> = { pageId: null, audible: false, blocked: 0, reader: false, device: null }

/** What a new tab shows: the new tab page, or the home page when the settings say so. */
function newTabUrl(): string {
  const p = getPrefs()
  return p.newTabOpens === 'homePage' && p.homePage ? p.homePage : ''
}

/** Pinned tabs first; groups without tabs go away. */
function tidy(tabs: Tab[], groups: Group[]): { tabs: Tab[]; groups: Group[] } {
  const sorted = [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)]
  const used = new Set(sorted.map((t) => t.groupId))
  return { tabs: sorted, groups: groups.filter((g) => used.has(g.id)) }
}

/** An insert position that does not split a group (or the pinned row). */
function safeIndex(tabs: Tab[], index: number): number {
  let i = Math.max(tabs.filter((t) => t.pinned).length, Math.min(index, tabs.length))
  while (i > 0 && i < tabs.length && tabs[i - 1].groupId && tabs[i - 1].groupId === tabs[i].groupId) i++
  return i
}

const lastIndexOfGroup = (tabs: Tab[], groupId: string): number => tabs.map((t) => t.groupId).lastIndexOf(groupId)

/** The tabs of the space on show, in order. */
export const spaceTabs = (s: Pick<BrowserState, 'tabs' | 'spaceId'>): Tab[] => s.tabs.filter((t) => t.spaceId === s.spaceId)

/* ---------------- Session: saved as you go, restored on start when the settings say so ---------------- */

const SESSION_KEY = 'sonico.browser.session'
const SNAPSHOT_KEY = 'sonico.browser.snapshots'
/** Tabs saved before the rename to Dev Star still point at sonico:// pages. */
const upgradeUrls = (json: string): string => json.split('sonico://').join(SCHEME)
const DEFAULT_SPACE: Space = { id: 'space-main', name: 'Personal', color: 'blue' }

interface SavedSession {
  tabs: SavedTab[]
  groups: Group[]
  spaces?: Space[]
  spaceId?: string
  active: number
}

const validGroups = (groups: unknown): Group[] =>
  Array.isArray(groups) ? groups.filter((g: Group) => g && typeof g.id === 'string' && GROUP_COLORS.includes(g.color)) : []

/** Tabs from a saved list; all asleep (they load when shown). */
function restoreTabs(saved: SavedTab[], groups: Group[], spaceOf: (t: SavedTab) => string): Tab[] {
  return saved
    .filter((t) => t && typeof t.url === 'string')
    .map((t) =>
      makeTab(t.url, String(t.title ?? ''), spaceOf(t), {
        pinned: !!t.pinned,
        groupId: groups.some((g) => g.id === t.groupId) ? t.groupId : null,
        asleep: isWeb(t.url)
      })
    )
}

function initialState(): Pick<BrowserState, 'tabs' | 'groups' | 'activeId' | 'spaces' | 'spaceId' | 'spaceActive'> {
  const prefs = getPrefs()
  // Spaces stay even when tabs start fresh.
  let spaces: Space[] = [DEFAULT_SPACE]
  let spaceId = DEFAULT_SPACE.id
  let saved: SavedSession | null = null
  try {
    saved = JSON.parse(upgradeUrls(localStorage.getItem(SESSION_KEY) ?? 'null')) as SavedSession | null
    const list = (saved?.spaces ?? []).filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && GROUP_COLORS.includes(s.color))
    if (list.length) spaces = list
    spaceId = spaces.some((s) => s.id === saved?.spaceId) ? saved!.spaceId! : spaces[0].id
  } catch {
    saved = null
  }
  const known = (id: string | undefined): string => (id && spaces.some((s) => s.id === id) ? id : spaceId)

  if (prefs.startup === 'restore' && saved?.tabs?.length) {
    const groups = validGroups(saved.groups)
    const tabs = restoreTabs(saved.tabs, groups, (t) => known(t.spaceId))
    const tidied = tidy(tabs, groups)
    const active = tabs[saved.active] ?? tabs.find((t) => t.spaceId === spaceId) ?? tabs[0]
    active.asleep = false
    active.loading = isWeb(active.url)
    // Every space needs a tab.
    for (const sp of spaces) if (!tidied.tabs.some((t) => t.spaceId === sp.id)) tidied.tabs.push(makeTab('', '', sp.id))
    return { ...tidied, activeId: active.id, spaces, spaceId: active.spaceId, spaceActive: {} }
  }
  const pages = prefs.startup === 'pages' ? prefs.startupPages : []
  const tabs = pages.length ? pages.map((url) => makeTab(url, '', spaceId)) : [makeTab(newTabUrl(), '', spaceId)]
  for (const sp of spaces) if (sp.id !== spaceId) tabs.push(makeTab('', '', sp.id))
  return { tabs, groups: [], activeId: tabs[0].id, spaces, spaceId, spaceActive: {} }
}

function loadSnapshots(): Snapshot[] {
  try {
    const list = JSON.parse(upgradeUrls(localStorage.getItem(SNAPSHOT_KEY) ?? '[]')) as Snapshot[]
    return Array.isArray(list) ? list.filter((s) => s && typeof s.id === 'string' && Array.isArray(s.tabs)) : []
  } catch {
    return []
  }
}

const saveSnapshots = (list: Snapshot[]): void => localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(list))

/* ---------------- Store ---------------- */

export const useBrowser = create<BrowserState>((set, get) => ({
  ...initialState(),
  closed: [],
  hoverUrl: '',
  focusAddress: 1,
  tabListOpen: false,
  groupEditor: null,
  split: null,
  peek: null,
  find: null,
  prompts: [],
  palette: false,
  panel: null,
  bookmarkEditor: null,
  dialog: null,
  snapshots: loadSnapshots(),
  settingsSection: 'appearance',

  newTab(url = newTabUrl(), { activate = true, title = '', index, groupId = null, spaceId, asleep = false } = {}) {
    const space = spaceId ?? get().spaceId
    const tab = makeTab(url, title, space, { groupId, asleep: asleep && isWeb(url) })
    set((s) => {
      const tabs = [...s.tabs]
      const at = groupId
        ? Math.max(Math.min(index ?? Infinity, lastIndexOfGroup(tabs, groupId) + 1), tabs.findIndex((t) => t.groupId === groupId))
        : safeIndex(tabs, index ?? tabs.length)
      tabs.splice(at, 0, tab)
      return { tabs }
    })
    if (activate) {
      get().activate(tab.id)
      if (!url) set((s) => ({ focusAddress: s.focusAddress + 1 }))
    }
    return tab.id
  },

  closeTabs(ids) {
    const { tabs, groups, activeId, closed, spaceId, split, find } = get()
    const gone = new Set(ids)
    const remember = [...closed]
    tabs.forEach((t, index) => gone.has(t.id) && t.url && remember.push({ url: t.url, title: t.title, index, groupId: t.groupId, spaceId: t.spaceId }))
    let rest = tabs.filter((t) => !gone.has(t.id))
    if (!rest.length && getPrefs().closeWindowWithLastTab) return window.sonico.window.close()
    // A space never ends up empty.
    let nextActive = activeId
    if (!rest.some((t) => t.spaceId === spaceId)) {
      const fresh = makeTab(newTabUrl(), '', spaceId)
      rest = [...rest, fresh]
      nextActive = fresh.id
      set((s) => ({ focusAddress: s.focusAddress + 1 }))
    } else if (gone.has(activeId)) {
      // The tab that slides into the closed one's place, else the one before.
      const inSpace = tabs.filter((t) => t.spaceId === spaceId)
      const at = inSpace.findIndex((t) => t.id === activeId)
      nextActive = (inSpace.slice(at).find((t) => !gone.has(t.id)) ?? [...inSpace].reverse().find((t) => !gone.has(t.id)))!.id
    }
    const tidied = tidy(rest, groups)
    // A tab coming forward out of a collapsed group opens the group.
    const nextGroup = tidied.tabs.find((t) => t.id === nextActive)?.groupId
    set({
      ...tidied,
      groups: tidied.groups.map((g) => (g.id === nextGroup ? { ...g, collapsed: false } : g)),
      tabs: tidied.tabs.map((t) => (t.id === nextActive && t.asleep ? { ...t, asleep: false, loading: isWeb(t.url) } : t)),
      activeId: nextActive,
      closed: remember.slice(-25),
      hoverUrl: '',
      split: split && (gone.has(split.a) || gone.has(split.b)) ? null : split,
      find: find && gone.has(find.tabId) ? null : find
    })
  },

  closeTab(id) {
    get().closeTabs([id])
  },

  reopenTab() {
    const closed = [...get().closed]
    const last = closed.pop()
    if (!last) return
    set({ closed })
    const s = get()
    const groupId = s.groups.some((g) => g.id === last.groupId) ? last.groupId : null
    const spaceId = s.spaces.some((sp) => sp.id === last.spaceId) ? last.spaceId : s.spaceId
    s.newTab(last.url, { title: last.title, index: last.index, groupId, spaceId })
  },

  duplicate(id) {
    const { tabs } = get()
    const i = tabs.findIndex((t) => t.id === id)
    const tab = tabs[i]
    if (tab) get().newTab(tab.url, { title: tab.title, index: i + 1, groupId: tab.groupId })
  },

  activate(id) {
    const s = get()
    const tab = s.tabs.find((t) => t.id === id)
    if (!tab) return
    const now = Date.now()
    set({
      activeId: id,
      spaceId: tab.spaceId,
      spaceActive: { ...s.spaceActive, [tab.spaceId]: id },
      hoverUrl: '',
      tabs: s.tabs.map((t) =>
        t.id === id ? { ...t, lastActive: now, asleep: false, loading: t.asleep ? isWeb(t.url) : t.loading } : t.id === s.activeId ? { ...t, lastActive: now } : t
      ),
      groups: tab.groupId ? s.groups.map((g) => (g.id === tab.groupId && g.collapsed ? { ...g, collapsed: false } : g)) : s.groups,
      find: s.find && s.find.tabId !== id ? null : s.find
    })
  },

  cycle(delta) {
    const s = get()
    const tabs = spaceTabs(s)
    const i = tabs.findIndex((t) => t.id === s.activeId)
    s.activate(tabs[(i + delta + tabs.length) % tabs.length].id)
  },

  moveTabTo(id, targetId) {
    if (id === targetId) return
    set((s) => {
      const from = s.tabs.findIndex((t) => t.id === id)
      const to = s.tabs.findIndex((t) => t.id === targetId)
      if (from < 0 || to < 0) return s
      const target = s.tabs[to]
      const tabs = [...s.tabs]
      const [tab] = tabs.splice(from, 1)
      tabs.splice(to, 0, { ...tab, groupId: target.pinned ? null : target.groupId, pinned: target.pinned, spaceId: target.spaceId })
      return tidy(tabs, s.groups)
    })
  },

  update(id, patch) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }))
  },

  updatePage(pageId, patch) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.pageId === pageId ? { ...t, ...patch } : t)) }))
  },

  togglePin(id) {
    set((s) => {
      const tab = s.tabs.find((t) => t.id === id)
      if (!tab) return s
      const rest = s.tabs.filter((t) => t.id !== id)
      const pinnedCount = rest.filter((t) => t.pinned).length
      // Pinning puts the tab at the end of the pinned row; unpinning right after it.
      rest.splice(pinnedCount, 0, { ...tab, pinned: !tab.pinned, groupId: null })
      return tidy(rest, s.groups)
    })
  },

  toggleMute(id) {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    viewOf(id)?.setAudioMuted(!tab.muted)
    get().update(id, { muted: !tab.muted })
  },

  addToNewGroup(id) {
    const { groups } = get()
    const color = GROUP_COLORS.find((c) => !groups.some((g) => g.color === c)) ?? GROUP_COLORS[groups.length % GROUP_COLORS.length]
    const group: Group = { id: nextId('group'), name: '', color, collapsed: false }
    set((s) => ({ groups: [...s.groups, group] }))
    get().addToGroup(id, group.id)
    return group.id
  },

  addToGroup(id, groupId) {
    set((s) => {
      const tab = s.tabs.find((t) => t.id === id)
      if (!tab || tab.groupId === groupId) return s
      const from = s.tabs.indexOf(tab)
      const rest = s.tabs.filter((t) => t.id !== id)
      const last = lastIndexOfGroup(rest, groupId)
      const at = last >= 0 ? last + 1 : safeIndex(rest, from)
      rest.splice(at, 0, { ...tab, groupId, pinned: false })
      return tidy(rest, s.groups)
    })
  },

  removeFromGroup(id) {
    set((s) => {
      const tab = s.tabs.find((t) => t.id === id)
      if (!tab?.groupId) return s
      const rest = s.tabs.filter((t) => t.id !== id)
      rest.splice(lastIndexOfGroup(rest, tab.groupId) + 1 || s.tabs.indexOf(tab), 0, { ...tab, groupId: null })
      return tidy(rest, s.groups)
    })
  },

  updateGroup(id, patch) {
    set((s) => ({ groups: s.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }))
  },

  toggleGroup(id) {
    const s = get()
    const group = s.groups.find((g) => g.id === id)
    if (!group) return
    if (!group.collapsed && s.tabs.find((t) => t.id === s.activeId)?.groupId === id) {
      // The page you are on cannot hide: show the nearest tab outside the group.
      const tabs = spaceTabs(s)
      const at = tabs.findIndex((t) => t.id === s.activeId)
      const next = tabs.slice(at).find((t) => t.groupId !== id) ?? [...tabs.slice(0, at)].reverse().find((t) => t.groupId !== id)
      if (!next) return
      s.activate(next.id)
    }
    get().updateGroup(id, { collapsed: !group.collapsed })
  },

  ungroup(id) {
    set((s) => tidy(s.tabs.map((t) => (t.groupId === id ? { ...t, groupId: null } : t)), s.groups))
  },

  closeGroup(id) {
    get().closeTabs(get().tabs.filter((t) => t.groupId === id).map((t) => t.id))
  },

  editGroup(editor) {
    set({ groupEditor: editor })
  },

  /* ----- Spaces ----- */

  addSpace(name, saved, savedGroups = []) {
    const s = get()
    const color = GROUP_COLORS.find((c) => !s.spaces.some((sp) => sp.color === c)) ?? 'grey'
    const space: Space = { id: nextId('space'), name: name.trim().slice(0, 40) || `Space ${s.spaces.length + 1}`, color }
    // Groups from a snapshot get new ids, so restoring twice does not mix them.
    const ids = new Map(savedGroups.map((g) => [g.id, nextId('group')]))
    const groups = savedGroups.map((g) => ({ ...g, id: ids.get(g.id)! }))
    const tabs = saved?.length
      ? restoreTabs(
          saved.map((t) => ({ ...t, groupId: t.groupId ? (ids.get(t.groupId) ?? null) : null })),
          groups,
          () => space.id
        )
      : [makeTab(newTabUrl(), '', space.id)]
    const tidied = tidy(tabs, groups)
    set({ spaces: [...s.spaces, space], tabs: [...s.tabs, ...tidied.tabs], groups: [...s.groups, ...tidied.groups] })
    get().switchSpace(space.id)
    return space.id
  },

  switchSpace(id) {
    const s = get()
    if (!s.spaces.some((sp) => sp.id === id)) return
    const tabs = s.tabs.filter((t) => t.spaceId === id)
    const target = tabs.find((t) => t.id === s.spaceActive[id]) ?? tabs[0]
    if (target) s.activate(target.id)
    else s.newTab(undefined, { spaceId: id })
  },

  renameSpace(id, name) {
    set((s) => ({ spaces: s.spaces.map((sp) => (sp.id === id ? { ...sp, name: name.trim().slice(0, 40) || sp.name } : sp)) }))
  },

  recolorSpace(id, color) {
    set((s) => ({ spaces: s.spaces.map((sp) => (sp.id === id ? { ...sp, color } : sp)) }))
  },

  removeSpace(id) {
    const s = get()
    if (s.spaces.length < 2) return
    const other = s.spaces.find((sp) => sp.id !== id)!
    if (s.spaceId === id) s.switchSpace(other.id)
    const gone = new Set(get().tabs.filter((t) => t.spaceId === id).map((t) => t.id))
    set((st) => ({
      ...tidy(
        st.tabs.filter((t) => !gone.has(t.id)),
        st.groups
      ),
      spaces: st.spaces.filter((sp) => sp.id !== id),
      split: st.split && (gone.has(st.split.a) || gone.has(st.split.b)) ? null : st.split
    }))
  },

  moveToSpace(tabId, spaceId) {
    const s = get()
    const tab = s.tabs.find((t) => t.id === tabId)
    if (!tab || tab.spaceId === spaceId) return
    if (tab.id === s.activeId) {
      // Show another tab of this space (or a new one) in its place.
      const others = spaceTabs(s).filter((t) => t.id !== tabId)
      if (others.length) s.activate(others[0].id)
      else s.newTab()
    }
    set((st) => ({
      ...tidy(
        st.tabs.map((t) => (t.id === tabId ? { ...t, spaceId, groupId: null } : t)),
        st.groups
      ),
      split: st.split && (st.split.a === tabId || st.split.b === tabId) ? null : st.split
    }))
  },

  saveSnapshot(name) {
    const s = get()
    const tabs = spaceTabs(s).filter((t) => t.url)
    if (!tabs.length) return
    const used = new Set(tabs.map((t) => t.groupId))
    const snap: Snapshot = {
      id: nextId('snap'),
      name: name.trim().slice(0, 60) || s.spaces.find((sp) => sp.id === s.spaceId)?.name || 'Snapshot',
      time: Date.now(),
      tabs: tabs.map((t) => ({ url: t.url, title: t.title, groupId: t.groupId, pinned: t.pinned })),
      groups: s.groups.filter((g) => used.has(g.id))
    }
    const snapshots = [snap, ...s.snapshots].slice(0, 50)
    saveSnapshots(snapshots)
    set({ snapshots })
  },

  restoreSnapshot(id) {
    const snap = get().snapshots.find((x) => x.id === id)
    if (snap) get().addSpace(snap.name, snap.tabs, validGroups(snap.groups))
  },

  removeSnapshot(id) {
    const snapshots = get().snapshots.filter((x) => x.id !== id)
    saveSnapshots(snapshots)
    set({ snapshots })
  },

  /* ----- Split view and peek ----- */

  openSplit(a, b) {
    if (a === b) return
    set({ split: { a, b, ratio: 0.5 } })
    get().activate(b)
  },

  closeSplit() {
    set({ split: null })
  },

  setSplitRatio(ratio) {
    set((s) => (s.split ? { split: { ...s.split, ratio: Math.min(0.8, Math.max(0.2, ratio)) } } : s))
  },

  openPeek(url) {
    set({ peek: url })
  },

  /* ----- Find in page ----- */

  openFind() {
    const s = get()
    const tab = s.tabs.find((t) => t.id === s.activeId)
    if (!tab || !isWeb(tab.url) || tab.reader) return
    set({ find: { tabId: tab.id, query: s.find?.query ?? '', current: 0, total: 0, focus: (s.find?.focus ?? 0) + 1 } })
  },

  closeFind() {
    const f = get().find
    if (f) viewOf(f.tabId)?.stopFindInPage('clearSelection')
    set({ find: null })
  },

  findStep(forward) {
    const f = get().find
    if (!f?.query) return get().openFind()
    viewOf(f.tabId)?.findInPage(f.query, { forward, findNext: true })
  },

  setFindQuery(query) {
    const f = get().find
    if (!f) return
    set({ find: { ...f, query, ...(query ? {} : { current: 0, total: 0 }) } })
    const view = viewOf(f.tabId)
    if (query) view?.findInPage(query)
    else view?.stopFindInPage('clearSelection')
  },

  /* ----- Pages ----- */

  navigate(id, text) {
    const url = toUrl(text, searchEngine(getPrefs()).url)
    if (!url) return
    if (isInternal(url)) {
      get().update(id, { ...PAGE_RESET, url, title: '', favicon: null, loading: false, error: null, canGoBack: false, canGoForward: false })
      return
    }
    get().update(id, { url, error: null, loading: true, reader: false, asleep: false })
    loadInView(id, url)
    viewOf(id)?.focus()
  },

  openSettings(section) {
    if (section) set({ settingsSection: section })
    get().openInternal(SETTINGS_URL)
  },

  openInternal(url) {
    const s = get()
    const open = spaceTabs(s).find((t) => t.url === url)
    if (open) return s.activate(open.id)
    const active = s.tabs.find((t) => t.id === s.activeId)
    if (active && !active.url) return s.navigate(active.id, url)
    s.newTab(url, { index: s.tabs.findIndex((t) => t.id === s.activeId) + 1 })
  },

  goHome() {
    const s = get()
    const home = getPrefs().homePage
    if (home) s.navigate(s.activeId, home)
    else s.update(s.activeId, { ...PAGE_RESET, url: '', title: '', favicon: null, loading: false, error: null, canGoBack: false, canGoForward: false })
  },

  setHoverUrl(url) {
    if (get().hoverUrl !== url) set({ hoverUrl: url })
  },

  setTabListOpen(open) {
    set({ tabListOpen: open })
  },

  clearClosed() {
    set({ closed: [] })
  },

  sleepIdle() {
    const minutes = getPrefs().sleepAfter
    if (!minutes) return
    const s = get()
    const limit = Date.now() - minutes * 60_000
    const keep = new Set([s.activeId, s.split?.a, s.split?.b])
    let changed = false
    const tabs = s.tabs.map((t) => {
      if (t.asleep || keep.has(t.id) || !isWeb(t.url) || t.audible || t.lastActive > limit) return t
      changed = true
      return { ...t, ...PAGE_RESET, asleep: true, loading: false }
    })
    if (changed) set({ tabs })
  },

  setDialog(dialog) {
    set({ dialog })
  },

  run(command) {
    const s = get()
    const view = viewOf(s.activeId)
    const active = s.tabs.find((t) => t.id === s.activeId)
    const web = !!active && isWeb(active.url)
    switch (command.type) {
      case 'newTab':
        s.newTab()
        break
      case 'closeTab':
        s.closeTab(s.activeId)
        break
      case 'reopenTab':
        s.reopenTab()
        break
      case 'nextTab':
        s.cycle(1)
        break
      case 'prevTab':
        s.cycle(-1)
        break
      case 'selectTab': {
        const tabs = spaceTabs(s)
        const tab = command.index < 0 ? tabs[tabs.length - 1] : tabs[command.index]
        if (tab) s.activate(tab.id)
        break
      }
      case 'focusAddress':
        set({ focusAddress: s.focusAddress + 1 })
        break
      case 'reload':
        if (active?.url) view?.reload()
        break
      case 'back':
        if (view?.canGoBack()) view.goBack()
        break
      case 'forward':
        if (view?.canGoForward()) view.goForward()
        break
      case 'home':
        s.goHome()
        break
      case 'tabList':
        s.setTabListOpen(!s.tabListOpen)
        break
      case 'settings':
        s.openSettings()
        break
      case 'history':
        s.openInternal(HISTORY_URL)
        break
      case 'bookmarks':
        s.openInternal(BOOKMARKS_URL)
        break
      case 'toggleSidebar': {
        const prefs = usePrefs.getState()
        if (prefs.prefs.tabLayout === 'vertical') void prefs.set({ sidebarCollapsed: !prefs.prefs.sidebarCollapsed })
        break
      }
      case 'palette':
        set({ palette: !s.palette })
        break
      case 'find':
        s.openFind()
        break
      case 'findNext':
        s.findStep(true)
        break
      case 'findPrev':
        s.findStep(false)
        break
      case 'bookmark': {
        if (!web) break
        const star = document.querySelector('.address-star')?.getBoundingClientRect()
        set({ bookmarkEditor: { url: active.url, x: star ? star.left + star.width / 2 : window.innerWidth / 2, y: star ? star.bottom + 6 : 60 } })
        break
      }
      case 'downloads':
        set({ panel: s.panel === 'downloads' ? null : 'downloads' })
        break
      case 'zoomIn':
      case 'zoomOut':
      case 'zoomReset':
        if (web) stepZoom(active.url, command.type === 'zoomIn' ? 1 : command.type === 'zoomOut' ? -1 : 0)
        break
      case 'reader':
        if (web) s.update(active.id, { reader: !active.reader })
        if (s.find) s.closeFind()
        break
      case 'devtools':
        if (web && active.pageId) void window.sonico.browser.page(active.pageId, { type: 'devtools' })
        break
      case 'devices':
        if (web) s.update(active.id, { device: active.device ? null : { ...loadDeviceState(), on: true } })
        break
      case 'escape':
        if (s.peek) s.openPeek(null)
        break
    }
  }
}))

export const useActiveTab = (): Tab | undefined => useBrowser((s) => s.tabs.find((t) => t.id === s.activeId))

// Save the open tabs as they change, for "Continue where you left off".
let saveTimer = 0
function saveSession(): void {
  window.clearTimeout(saveTimer)
  const { tabs, groups, activeId, spaces, spaceId } = useBrowser.getState()
  const saved: SavedSession = {
    tabs: tabs.map((t) => ({ url: t.url, title: t.title, groupId: t.groupId, pinned: t.pinned, spaceId: t.spaceId })),
    groups,
    spaces,
    spaceId,
    active: tabs.findIndex((t) => t.id === activeId)
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(saved))
}
useBrowser.subscribe((s, prev) => {
  if (s.tabs === prev.tabs && s.groups === prev.groups && s.activeId === prev.activeId && s.spaces === prev.spaces) return
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(saveSession, 400)
})
window.addEventListener('beforeunload', saveSession)
