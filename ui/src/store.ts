import { create } from 'zustand'
import type { Command, MovedTab, PermissionRequest } from './shared/api'
import { loadDeviceState, type DeviceState } from './devices'
import { withTheme } from './office'
import { getPrefs, usePrefs } from './prefs'
import { useTools } from './tools'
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
  /** The name of its page, when that comes from another window. */
  adopt: string | null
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
  id: string
  url: string
  title: string
  index: number
  pinned: boolean
  /** The group it was in, as it was then, with the ids of that group's tabs in order. */
  group: Group | null
  members: string[]
  spaceId: string
  /** The same for all tabs closed together (a whole group, "Close other tabs"…). */
  batch: string | null
  /** When it was closed. */
  time: number
  favicon?: string | null
}

/** A group kept to open again any time, also after the browser was closed. Same in every window. */
export interface FavouriteGroup {
  /** The id of the group it opens as (and follows while open). */
  id: string
  name: string
  color: GroupColor
  tabs: { url: string; title: string; favicon?: string | null }[]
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
  favicon?: string | null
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
  favourites: FavouriteGroup[]
  /** The section Settings shows. */
  settingsSection: string

  newTab(url?: string, options?: { activate?: boolean; title?: string; index?: number; groupId?: string | null; spaceId?: string; asleep?: boolean }): string
  /** `moved`: they go on in another window, so they cannot be reopened here. */
  closeTabs(ids: string[], moved?: boolean): void
  closeTab(id: string): void
  /** Brings back the tab (or whole group) closed last, or the given one, to its place and group. */
  reopenTab(entry?: ClosedTab): void
  /** Brings back all tabs of the last run of closing (closed one after the other, or together). */
  reopenAll(): void
  duplicate(id: string): void
  /** Moves a tab with its page to a new window, or to the window under the mouse. */
  moveToWindow(id: string, newWindow: boolean): Promise<void>
  /** Takes tabs that come from another window. */
  receiveTabs(list: MovedTab[]): void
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
  toggleFavourite(groupId: string): void
  /** Shows a favourite group: its open tabs, else it opens again in this space. */
  openFavourite(id: string): void
  removeFavourite(id: string): void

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
    adopt: null,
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
const PAGE_RESET: Partial<Tab> = { pageId: null, adopt: null, audible: false, blocked: 0, reader: false, device: null }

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

/** Where a closed tab goes back: between the tabs of its group it was between, else at its old place. */
function reopenIndex(tabs: Tab[], c: ClosedTab): number {
  if (c.group) {
    const at = c.members.indexOf(c.id)
    const placeOf = (id: string): number => tabs.findIndex((t) => t.id === id && t.groupId === c.group!.id)
    const before = c.members.slice(0, at).reverse().map(placeOf).find((i) => i >= 0)
    if (before !== undefined) return before + 1
    const after = c.members.slice(at + 1).map(placeOf).find((i) => i >= 0)
    if (after !== undefined) return after
    const last = lastIndexOfGroup(tabs, c.group.id)
    if (last >= 0) return last + 1
  }
  return c.pinned ? Math.min(c.index, tabs.filter((t) => t.pinned).length) : safeIndex(tabs, c.index)
}

const lastIndexOfGroup = (tabs: Tab[], groupId: string): number => tabs.map((t) => t.groupId).lastIndexOf(groupId)

/** The tabs of the space on show, in order. */
export const spaceTabs = (s: Pick<BrowserState, 'tabs' | 'spaceId'>): Tab[] => s.tabs.filter((t) => t.spaceId === s.spaceId)

/* ---------------- Session: saved as you go, restored on start when the settings say so ---------------- */

const START = window.sonico.start
/** Written when the last window closes; while Dev Star runs, each window saves under its own name. */
const SESSION_KEY = 'sonico.browser.session'
const OWN_KEY = `${SESSION_KEY}.${START.number}`
/** Set when Dev Star starts again by itself: then all windows come back. */
const RESTART_KEY = 'sonico.browser.restart'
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
        favicon: typeof t.favicon === 'string' ? t.favicon : null,
        groupId: groups.some((g) => g.id === t.groupId) ? t.groupId : null,
        asleep: isWeb(t.url)
      })
    )
}

function readSession(key: string): SavedSession | null {
  try {
    const s = JSON.parse(upgradeUrls(localStorage.getItem(key) ?? 'null')) as SavedSession | null
    return s && Array.isArray(s.tabs) ? s : null
  } catch {
    return null
  }
}

/** A session with the spaces of another one added, which it does not have itself. */
function addSpaces(to: SavedSession, from: SavedSession | null): SavedSession {
  const have = new Set((to.spaces ?? [DEFAULT_SPACE]).map((s) => s.id))
  const more = (from?.spaces ?? []).filter((s) => s && !have.has(s.id))
  if (!from || !more.length) return to
  const tabs = from.tabs.filter((t) => more.some((s) => s.id === t.spaceId))
  return { ...to, spaces: [...(to.spaces ?? [DEFAULT_SPACE]), ...more], tabs: [...to.tabs, ...tabs], groups: [...validGroups(to.groups), ...validGroups(from.groups).filter((g) => tabs.some((t) => t.groupId === g.id))] }
}

/** Tabs of other windows that did not come back, for "Recently closed". */
let lost: { tab: SavedTab; group: Group | null }[] = []

/** The tabs this window was started for. At the first start this also sees to windows that were cut off (a restart, a crash, Windows shutting down). */
function savedSession(): { saved: SavedSession | null; restore: boolean } {
  if (START.private || START.app) return { saved: null, restore: false }
  if (START.session) {
    const saved = readSession(START.session)
    localStorage.removeItem(START.session)
    return { saved, restore: true }
  }
  if (!START.restore) return { saved: null, restore: false }
  const restart = localStorage.getItem(RESTART_KEY) !== null
  localStorage.removeItem(RESTART_KEY)
  const restore = restart || getPrefs().startup === 'restore'
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(`${SESSION_KEY}.`)).sort()
  const cut = keys.map(readSession).filter((s) => s !== null)
  for (const k of keys) localStorage.removeItem(k)
  const main = readSession(SESSION_KEY)
  const saved = cut.length ? addSpaces(cut[0], main) : main
  if (saved) {
    // Under this window's name from now on, so a crash right away loses nothing.
    localStorage.setItem(OWN_KEY, JSON.stringify(saved))
    localStorage.removeItem(SESSION_KEY)
  }
  // Tabs that do not come back can be reopened (all at once) from Recently closed.
  if (!restore) lost = [...cut, ...(main ? [main] : [])].flatMap((s) => s.tabs.map((tab) => ({ tab, group: validGroups(s.groups).find((g) => g.id === tab?.groupId) ?? null })))
  else
    cut.slice(1).forEach((s, i) => {
      const key = `${SESSION_KEY}.old-${i}`
      localStorage.setItem(key, JSON.stringify(s))
      void window.sonico.window.openSession(key)
    })
  return { saved, restore }
}

const movedTab = ({ tab, token }: MovedTab, spaceId: string): Tab =>
  makeTab(tab.url, tab.title, spaceId, { favicon: tab.favicon, pinned: tab.pinned, muted: tab.muted, adopt: token || null, loading: !token && isWeb(tab.url) })

function initialState(): Pick<BrowserState, 'tabs' | 'groups' | 'activeId' | 'spaces' | 'spaceId' | 'spaceActive'> {
  const prefs = getPrefs()
  // Spaces stay even when tabs start fresh.
  let spaces: Space[] = [DEFAULT_SPACE]
  let spaceId = DEFAULT_SPACE.id
  const { saved, restore } = savedSession()
  {
    const list = (saved?.spaces ?? []).filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string' && GROUP_COLORS.includes(s.color))
    if (list.length) spaces = list
    spaceId = spaces.some((s) => s.id === saved?.spaceId) ? saved!.spaceId! : spaces[0].id
  }
  const known = (id: string | undefined): string => (id && spaces.some((s) => s.id === id) ? id : spaceId)

  if (restore && saved?.tabs.length) {
    const groups = validGroups(saved.groups)
    const tabs = restoreTabs(saved.tabs, groups, (t) => known(t.spaceId))
    const tidied = tidy(tabs, groups)
    const active = tabs[saved.active] ?? tabs.find((t) => t.spaceId === spaceId) ?? tabs[0]
    active.asleep = false
    active.loading = isWeb(active.url)
    // Every space needs a tab.
    for (const sp of spaces) if (!tidied.tabs.some((t) => t.spaceId === sp.id)) tidied.tabs.push(makeTab('', '', sp.id))
    // Links that were opened with the start come on top.
    const links = START.urls.map((url) => makeTab(url, '', active.spaceId))
    if (links.length) Object.assign(active, { asleep: isWeb(active.url), loading: false })
    return { tabs: [...tidied.tabs, ...links], groups: tidied.groups, activeId: (links[0] ?? active).id, spaces, spaceId: active.spaceId, spaceActive: {} }
  }
  const pages = START.urls.length ? START.urls : START.restore && prefs.startup === 'pages' ? prefs.startupPages : []
  const tabs = START.tabs.length
    ? tidy(START.tabs.map((t) => movedTab(t, spaceId)), []).tabs
    : pages.length ? pages.map((url) => makeTab(withTheme(url), '', spaceId)) : [makeTab(newTabUrl(), '', spaceId)]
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

/** Tabs of windows that were cut off and did not come back. */
const lostTabs = (): ClosedTab[] =>
  lost
    .filter(({ tab: t }, i, all) => t && typeof t.url === 'string' && t.url && all.findIndex((x) => x.tab?.url === t.url) === i)
    .slice(-60)
    .map(({ tab: t, group }) => ({ id: nextId('tab'), url: t.url, title: String(t.title ?? ''), index: Infinity, pinned: !!t.pinned, group, members: [], spaceId: '', batch: 'lost', time: Date.now(), favicon: typeof t.favicon === 'string' ? t.favicon : null }))

const saveSnapshots = (list: Snapshot[]): void => localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(list))

/** A favicon worth saving: a link, or a small picture. */
const smallIcon = (icon: string | null): string | null => (icon && icon.length < 4096 ? icon : null)

/** The last run of closing: tabs closed together or one after the other, each within two minutes of the next. */
export function lastRun(closed: ClosedTab[]): ClosedTab[] {
  let at = closed.length - 1
  while (at > 0 && (closed[at - 1].batch !== null && closed[at - 1].batch === closed[at].batch || closed[at].time - closed[at - 1].time < 120_000)) at--
  return at < 0 ? [] : closed.slice(at)
}

/** Reopens closed tabs at their places and in their groups; the newest shows. */
function bringBack(back: ClosedTab[]): void {
  if (!back.length) return
  const s = useBrowser.getState()
  let tabs = [...s.tabs]
  const groups = [...s.groups]
  // Undo in reverse: the tabs closed last go back first; tabs closed together in their order.
  const units: ClosedTab[][] = []
  for (const c of back) {
    const unit = units[units.length - 1]
    if (unit && c.batch !== null && unit[0].batch === c.batch) unit.push(c)
    else units.push([c])
  }
  for (const unit of units.reverse())
    for (const c of unit) {
      const spaceId = s.spaces.some((sp) => sp.id === c.spaceId) ? c.spaceId : s.spaceId
      // Closing a group's last tab removes the group: make it again, same name and colour.
      if (c.group && !groups.some((g) => g.id === c.group!.id)) groups.push({ ...c.group, collapsed: false })
      const tab = makeTab(c.url, c.title, spaceId, { id: c.id, groupId: c.group?.id ?? null, pinned: c.pinned, favicon: c.favicon ?? null, asleep: isWeb(c.url) })
      tabs.splice(reopenIndex(tabs, c), 0, tab)
    }
  // The empty tab left after closing everything goes.
  const blank = tabs.find((t) => t.id === s.activeId)
  if (blank && !blank.url && !blank.pinned && back.length > 1) tabs = tabs.filter((t) => t !== blank)
  const gone = new Set(back)
  useBrowser.setState({ ...tidy(tabs, groups), closed: s.closed.filter((c) => !gone.has(c)) })
  useBrowser.getState().activate(back[back.length - 1].id)
}

const FAVOURITES_KEY = 'sonico.browser.favouriteGroups'

function loadFavourites(): FavouriteGroup[] {
  try {
    const list = JSON.parse(localStorage.getItem(FAVOURITES_KEY) ?? '[]') as FavouriteGroup[]
    return Array.isArray(list) ? list.filter((f) => f && typeof f.id === 'string' && GROUP_COLORS.includes(f.color) && Array.isArray(f.tabs)) : []
  } catch {
    return []
  }
}

function saveFavourites(list: FavouriteGroup[]): void {
  localStorage.setItem(FAVOURITES_KEY, JSON.stringify(list))
  useBrowser.setState({ favourites: list })
}

/** A group as it is now, to keep. */
function favouriteOf(s: Pick<BrowserState, 'tabs' | 'groups'>, groupId: string): FavouriteGroup | null {
  const group = s.groups.find((g) => g.id === groupId)
  const tabs = s.tabs.filter((t) => t.groupId === groupId && t.url)
  if (!group || !tabs.length) return null
  return { id: group.id, name: group.name, color: group.color, tabs: tabs.map((t) => ({ url: t.url, title: t.title, favicon: smallIcon(t.favicon) })) }
}

/* ---------------- Store ---------------- */

export const useBrowser = create<BrowserState>((set, get) => ({
  ...initialState(),
  closed: lostTabs(),
  favourites: loadFavourites(),
  hoverUrl: '',
  // A window opened for a page gives the page the keyboard.
  focusAddress: START.tabs.length || START.urls.length ? 0 : 1,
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

  closeTabs(ids, moved = false) {
    const { tabs, groups, activeId, closed, spaceId, split, find } = get()
    const gone = new Set(ids)
    const remember = [...closed]
    // Tabs closed together come back together.
    const batch = tabs.filter((t) => gone.has(t.id) && t.url).length > 1 ? nextId('batch') : null
    const time = Date.now()
    tabs.forEach((t, index) => {
      if (!gone.has(t.id) || !t.url || moved) return
      const group = groups.find((g) => g.id === t.groupId) ?? null
      const members = group ? tabs.filter((x) => x.groupId === group.id).map((x) => x.id) : []
      remember.push({ id: t.id, url: t.url, title: t.title, index, pinned: t.pinned, group, members, spaceId: t.spaceId, batch, time, favicon: t.favicon })
    })
    let rest = tabs.filter((t) => !gone.has(t.id))
    if (!rest.length && (moved || getPrefs().closeWindowWithLastTab)) return window.sonico.window.close()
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
      closed: remember.slice(-60),
      hoverUrl: '',
      split: split && (gone.has(split.a) || gone.has(split.b)) ? null : split,
      find: find && gone.has(find.tabId) ? null : find
    })
  },

  closeTab(id) {
    get().closeTabs([id])
  },

  reopenTab(entry) {
    const closed = get().closed
    const last = entry ?? closed[closed.length - 1]
    if (!last) return
    // Tabs closed together (a whole group…) come back together.
    const back = entry || !last.batch ? [last] : closed.filter((c) => c.batch === last.batch)
    bringBack(back)
  },

  reopenAll() {
    bringBack(lastRun(get().closed))
  },

  duplicate(id) {
    const { tabs } = get()
    const i = tabs.findIndex((t) => t.id === id)
    const tab = tabs[i]
    if (tab) get().newTab(tab.url, { title: tab.title, index: i + 1, groupId: tab.groupId })
  },

  async moveToWindow(id, newWindow) {
    const s = get()
    const tab = s.tabs.find((t) => t.id === id)
    // The only tab in a window of its own already.
    if (!tab || (newWindow && s.tabs.length === 1)) return
    const { url, title, favicon, pinned, muted } = tab
    if (await window.sonico.window.moveTab(tab.pageId ?? 0, { url, title, favicon, pinned, muted }, newWindow)) get().closeTabs([id], true)
  },

  receiveTabs(list) {
    const s = get()
    const tabs = list.map((t) => movedTab(t, s.spaceId))
    if (!tabs.length) return
    set(tidy([...s.tabs, ...tabs], s.groups))
    get().activate(tabs[0].id)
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

  toggleFavourite(groupId) {
    const s = get()
    if (s.favourites.some((f) => f.id === groupId)) return s.removeFavourite(groupId)
    const fav = favouriteOf(s, groupId)
    if (fav) saveFavourites([fav, ...s.favourites])
  },

  openFavourite(id) {
    const s = get()
    const fav = s.favourites.find((f) => f.id === id)
    if (!fav) return
    const open = s.tabs.find((t) => t.groupId === id)
    if (open) {
      s.updateGroup(id, { collapsed: false })
      return s.activate(open.id)
    }
    if (!fav.tabs.length) return
    const group: Group = { id, name: fav.name, color: fav.color, collapsed: false }
    const tabs = fav.tabs.map((t) => makeTab(t.url, t.title, s.spaceId, { groupId: id, favicon: t.favicon ?? null, asleep: isWeb(t.url) }))
    // The empty tab it was opened from has done its job.
    const active = s.tabs.find((t) => t.id === s.activeId)
    const rest = active && !active.url && !active.pinned ? s.tabs.filter((t) => t !== active) : s.tabs
    set(tidy([...rest, ...tabs], [...s.groups, group]))
    get().activate(tabs[0].id)
  },

  removeFavourite(id) {
    saveFavourites(get().favourites.filter((f) => f.id !== id))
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
      case 'newWindow':
        void window.sonico.window.open(START.private)
        break
      case 'privateWindow':
        void window.sonico.window.open(true)
        break
      case 'fullScreen':
        window.sonico.window.toggleFullScreen()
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
      case 'tools':
        useTools.setState((t) => ({ menu: !t.menu }))
        break
      case 'tool':
        useTools.getState().toggle(command.id)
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
/** The window closes: what it leaves is written. */
let ended = false
function session(): SavedSession {
  const { tabs, groups, activeId, spaces, spaceId } = useBrowser.getState()
  return {
    tabs: tabs.map((t) => ({ url: t.url, title: t.title, favicon: smallIcon(t.favicon), groupId: t.groupId, pinned: t.pinned, spaceId: t.spaceId })),
    groups,
    spaces,
    spaceId,
    active: tabs.findIndex((t) => t.id === activeId)
  }
}
function saveSession(): void {
  window.clearTimeout(saveTimer)
  // The office's window has no tabs to keep.
  if (!START.private && !START.app && !ended) localStorage.setItem(OWN_KEY, JSON.stringify(session()))
}
useBrowser.subscribe((s, prev) => {
  if (s.tabs === prev.tabs && s.groups === prev.groups && s.activeId === prev.activeId && s.spaces === prev.spaces) return
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(saveSession, 400)
})
window.addEventListener('beforeunload', saveSession)
window.sonico.window.onClosing((how) => {
  if (START.private || START.app) return
  saveSession()
  ended = true
  if (how === 'restart') return localStorage.setItem(RESTART_KEY, '1')
  const main = readSession(SESSION_KEY)
  // The last window's tabs come back next time. A window closed before it leaves only its spaces.
  if (how === 'last') localStorage.setItem(SESSION_KEY, JSON.stringify(addSpaces(session(), main)))
  else if (useBrowser.getState().spaces.length > 1) localStorage.setItem(SESSION_KEY, JSON.stringify(addSpaces(main ?? { tabs: [], groups: [], active: 0 }, session())))
  localStorage.removeItem(OWN_KEY)
})
// Snapshots are the same in every window.
window.addEventListener('storage', (e) => e.key === SNAPSHOT_KEY && useBrowser.setState({ snapshots: loadSnapshots() }))
// So are favourite groups; an open one follows its group (tabs added, closed, renamed).
window.addEventListener('storage', (e) => e.key === FAVOURITES_KEY && useBrowser.setState({ favourites: loadFavourites() }))
let favouriteTimer = 0
useBrowser.subscribe((s, prev) => {
  if ((s.tabs === prev.tabs && s.groups === prev.groups) || !s.favourites.length) return
  window.clearTimeout(favouriteTimer)
  favouriteTimer = window.setTimeout(() => {
    const now = useBrowser.getState()
    let changed = false
    const list = now.favourites.map((f) => {
      const fresh = favouriteOf(now, f.id)
      if (!fresh || JSON.stringify(fresh) === JSON.stringify(f)) return f
      changed = true
      return fresh
    })
    if (changed) saveFavourites(list)
  }, 600)
})
