/** IPC channels between the main process and the window. */
export const IPC = {
  winMinimize: 'win:minimize',
  winToggleMaximize: 'win:toggle-maximize',
  winClose: 'win:close',
  winIsMaximized: 'win:is-maximized',
  winMaximizedChanged: 'win:maximized-changed',
  prefsGet: 'prefs:get',
  prefsSet: 'prefs:set',
  appInfo: 'app:info',
  appRelaunch: 'app:relaunch',
  pickFolder: 'app:pick-folder',
  clearData: 'browser:clear-data',
  suggest: 'browser:suggest',
  devServers: 'browser:dev-servers',
  history: 'history',
  historyChanged: 'history:changed',
  bookmarks: 'bookmarks',
  bookmarksChanged: 'bookmarks:changed',
  downloads: 'downloads',
  downloadsChanged: 'downloads:changed',
  permissions: 'permissions',
  /** main → window: a page asks for a permission. */
  permissionAsk: 'permissions:ask',
  importer: 'import',
  profiles: 'profiles',
  /** window → main: something done to a tab's page (copy, inspect, emulate…). */
  pageAction: 'page:action',
  /** main → window: a page's right-click. */
  pageMenu: 'page:menu',
  /** main → window: requests blocked on a page so far. */
  adblockCount: 'adblock:count',
  /** main → window: a page asked for a new window; it becomes a tab (or a peek). */
  openTab: 'browser:open-tab',
  /** main → window: a shortcut pressed while a page had the keyboard. */
  command: 'browser:command'
} as const

/** The session every web page runs in: its cookies and storage stay apart from the app's own. */
export const PAGE_PARTITION = 'persist:sonico-browser'

/* ---------------- Preferences ---------------- */

export type ThemeId = 'light' | 'dark' | 'midnight' | 'paper'
export type ThemeChoice = ThemeId | 'system'
/** compact: tabs in the title bar, the active tab is the address bar. vertical: tabs in a side bar. classic: address bar above a tab row. */
export type TabLayout = 'compact' | 'vertical' | 'classic'
export type SearchEngineId = 'google' | 'bing' | 'duckduckgo' | 'brave' | 'startpage' | 'ecosia' | 'custom'
export type PermissionDefault = 'ask' | 'block' | 'allow'
export type PermissionKind = 'camera' | 'microphone' | 'location' | 'notifications'
export type NtpBackground = 'plain' | 'aurora' | 'dots'

export interface Prefs {
  // Appearance
  theme: ThemeChoice
  tabLayout: TabLayout
  showStatusBar: boolean
  showHomeButton: boolean
  showBookmarksBar: boolean
  ntpBackground: NtpBackground
  /** Vertical layout: the side bar shows only icons. */
  sidebarCollapsed: boolean

  // Tabs
  openTabsNextToCurrent: boolean
  switchToNewTabs: boolean
  closeWindowWithLastTab: boolean
  /** Minutes a tab stays in the background before it sleeps; 0 never. */
  sleepAfter: number
  tabPreviews: boolean

  // Search
  searchEngine: SearchEngineId
  /** Used when searchEngine is "custom": an http(s) address with %s where the words go. */
  customSearchUrl: string
  searchSuggestions: boolean

  // Start and home
  startup: 'newTab' | 'restore' | 'pages'
  startupPages: string[]
  /** Empty: the new tab page. */
  homePage: string
  newTabOpens: 'newTabPage' | 'homePage'

  // History
  saveHistory: boolean

  // Downloads
  /** Empty: the Windows Downloads folder. */
  downloadFolder: string
  askWhereToSave: boolean

  // Privacy and security
  adBlock: boolean
  /** Sites (host names) where ads and trackers are not blocked. */
  adBlockAllow: string[]
  httpsOnly: boolean
  doNotTrack: boolean
  blockPopups: boolean

  // Site permissions: what sites without a decision of their own get
  permCamera: PermissionDefault
  permMicrophone: PermissionDefault
  permLocation: PermissionDefault
  permNotifications: PermissionDefault

  // Content
  /** Page zoom in percent, for sites without a zoom of their own. */
  defaultZoom: number
  spellcheck: boolean

  // System (applied on restart)
  hardwareAcceleration: boolean
  smoothScrolling: boolean
}

export const DEFAULT_PREFS: Prefs = {
  theme: 'light',
  tabLayout: 'compact',
  showStatusBar: true,
  showHomeButton: false,
  showBookmarksBar: false,
  ntpBackground: 'aurora',
  sidebarCollapsed: false,
  openTabsNextToCurrent: true,
  switchToNewTabs: true,
  closeWindowWithLastTab: false,
  sleepAfter: 30,
  tabPreviews: true,
  searchEngine: 'google',
  customSearchUrl: '',
  searchSuggestions: true,
  startup: 'newTab',
  startupPages: [],
  homePage: '',
  newTabOpens: 'newTabPage',
  saveHistory: true,
  downloadFolder: '',
  askWhereToSave: false,
  adBlock: true,
  adBlockAllow: [],
  httpsOnly: false,
  doNotTrack: false,
  blockPopups: true,
  permCamera: 'ask',
  permMicrophone: 'ask',
  permLocation: 'ask',
  permNotifications: 'ask',
  defaultZoom: 100,
  spellcheck: true,
  hardwareAcceleration: true,
  smoothScrolling: true
}

export const ZOOM_LEVELS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]
export const SLEEP_CHOICES = [0, 5, 15, 30, 60, 120]

const PERMISSION = ['ask', 'block', 'allow']
const ENUMS: Partial<Record<keyof Prefs, readonly unknown[]>> = {
  theme: ['light', 'dark', 'midnight', 'paper', 'system'],
  tabLayout: ['compact', 'vertical', 'classic'],
  ntpBackground: ['plain', 'aurora', 'dots'],
  searchEngine: ['google', 'bing', 'duckduckgo', 'brave', 'startpage', 'ecosia', 'custom'],
  startup: ['newTab', 'restore', 'pages'],
  newTabOpens: ['newTabPage', 'homePage'],
  permCamera: PERMISSION,
  permMicrophone: PERMISSION,
  permLocation: PERMISSION,
  permNotifications: PERMISSION,
  defaultZoom: ZOOM_LEVELS,
  sleepAfter: SLEEP_CHOICES
}

/** How each list setting checks its items. */
const LISTS: Partial<Record<keyof Prefs, (v: string) => boolean>> = {
  startupPages: (v) => isWebUrl(v),
  adBlockAllow: (v) => /^[a-z0-9.-]+(:\d+)?$/i.test(v)
}

/** Keeps only known keys with values of the right type, so a bad file never breaks the UI. */
export function cleanPrefs(input: unknown): Prefs {
  const out: Prefs = { ...DEFAULT_PREFS, startupPages: [], adBlockAllow: [] }
  if (!input || typeof input !== 'object') return out
  const src = input as Record<string, unknown>
  const target = out as unknown as Record<string, unknown>
  for (const key of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) {
    const value = src[key]
    const check = LISTS[key]
    if (check) {
      if (Array.isArray(value)) target[key] = [...new Set(value.filter((v): v is string => typeof v === 'string' && check(v)))].slice(0, 200)
    } else if (typeof value === typeof DEFAULT_PREFS[key]) {
      const allowed = ENUMS[key]
      if (!allowed || allowed.includes(value)) target[key] = value
    }
  }
  if (out.homePage && !isWebUrl(out.homePage)) out.homePage = ''
  if (out.customSearchUrl && !isSearchTemplate(out.customSearchUrl)) out.customSearchUrl = ''
  return out
}

export const isWebUrl = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\/\S+$/i.test(url)
export const isSearchTemplate = (url: string): boolean => isWebUrl(url) && url.includes('%s')

/** Background colour of the window before its page paints, per theme. */
export const WINDOW_BACKGROUND: Record<ThemeId, string> = {
  light: '#FAFAF9',
  dark: '#151515',
  midnight: '#0F1420',
  paper: '#F6F2E9'
}

/* ---------------- Keyboard ---------------- */

/** Browser commands with a keyboard shortcut. */
export type Command =
  | { type: 'newTab' }
  | { type: 'closeTab' }
  | { type: 'reopenTab' }
  | { type: 'nextTab' }
  | { type: 'prevTab' }
  | { type: 'selectTab'; index: number }
  | { type: 'focusAddress' }
  | { type: 'reload' }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'home' }
  | { type: 'tabList' }
  | { type: 'settings' }
  | { type: 'history' }
  | { type: 'bookmarks' }
  | { type: 'toggleSidebar' }
  | { type: 'palette' }
  | { type: 'find' }
  | { type: 'findNext' }
  | { type: 'findPrev' }
  | { type: 'bookmark' }
  | { type: 'downloads' }
  | { type: 'zoomIn' }
  | { type: 'zoomOut' }
  | { type: 'zoomReset' }
  | { type: 'reader' }
  | { type: 'devtools' }
  | { type: 'devices' }
  /** Escape in a peek: closes it. */
  | { type: 'escape' }

export interface KeyInput {
  key: string
  control: boolean
  shift: boolean
  alt: boolean
}

/**
 * The command for a key press, or null. Used in the window and, through
 * main, while a web page has the keyboard (`inPage`): most shortcuts work in
 * both, but keys web apps often use for themselves (Ctrl+K) are left to the page.
 */
export function commandFor({ key, control, shift, alt }: KeyInput, inPage = false): Command | null {
  const k = key.length === 1 ? key.toLowerCase() : key
  if (control && !alt) {
    if (k === 't') return shift ? { type: 'reopenTab' } : { type: 'newTab' }
    if (k === 'w' && !shift) return { type: 'closeTab' }
    if (k === 'F4' && !shift) return { type: 'closeTab' }
    if (k === 'Tab') return shift ? { type: 'prevTab' } : { type: 'nextTab' }
    if (k === 'PageDown' && !shift) return { type: 'nextTab' }
    if (k === 'PageUp' && !shift) return { type: 'prevTab' }
    if (k === 'l' && !shift) return { type: 'focusAddress' }
    if (k === 'r' && !shift) return { type: 'reload' }
    if (k === 'a' && shift) return { type: 'tabList' }
    if (k === 'b' && shift) return { type: 'toggleSidebar' }
    if (k === 'o' && shift) return { type: 'bookmarks' }
    if (k === 'i' && shift) return { type: 'devtools' }
    if (k === 'm' && shift) return { type: 'devices' }
    if (k === 'k') return shift || !inPage ? { type: 'palette' } : null
    if (k === 'h' && !shift) return { type: 'history' }
    if (k === 'j' && !shift) return { type: 'downloads' }
    if (k === 'f' && !shift) return { type: 'find' }
    if (k === 'd' && !shift) return { type: 'bookmark' }
    if (k === ',' && !shift) return { type: 'settings' }
    if (k === '=' || k === '+') return { type: 'zoomIn' }
    if (k === '-' || k === '_') return { type: 'zoomOut' }
    if (k === '0' && !shift) return { type: 'zoomReset' }
    // Ctrl+1…8 picks that tab, Ctrl+9 the last one.
    if (/^[1-9]$/.test(k) && !shift) return { type: 'selectTab', index: k === '9' ? -1 : Number(k) - 1 }
  }
  if (alt && !control && !shift) {
    if (k === 'ArrowLeft') return { type: 'back' }
    if (k === 'ArrowRight') return { type: 'forward' }
    if (k === 'Home') return { type: 'home' }
    if (k === 'd') return { type: 'focusAddress' }
  }
  if (!control && !alt) {
    if (k === 'F3') return shift ? { type: 'findPrev' } : { type: 'findNext' }
    if (shift) return null
    if (k === 'F5') return { type: 'reload' }
    if (k === 'F6') return { type: 'focusAddress' }
    if (k === 'F9') return { type: 'reader' }
    if (k === 'F12') return { type: 'devtools' }
  }
  return null
}

/** Shown in Settings › Keyboard shortcuts and on the new tab page. */
export const SHORTCUTS: [string, string][] = [
  ['Ctrl K', 'Command palette (Ctrl Shift K inside a page)'],
  ['Ctrl T', 'New tab'],
  ['Ctrl W', 'Close tab'],
  ['Ctrl Shift T', 'Reopen closed tab'],
  ['Ctrl Tab', 'Next tab'],
  ['Ctrl Shift Tab', 'Previous tab'],
  ['Ctrl 1–8', 'Go to tab'],
  ['Ctrl 9', 'Last tab'],
  ['Ctrl Shift A', 'Search tabs'],
  ['Ctrl L', 'Address bar'],
  ['Ctrl F', 'Find in page'],
  ['F3  Shift F3', 'Next, previous match'],
  ['Ctrl D', 'Bookmark this page'],
  ['Ctrl Shift O', 'Bookmarks'],
  ['Ctrl H', 'History'],
  ['Ctrl J', 'Downloads'],
  ['Ctrl +  Ctrl −  Ctrl 0', 'Zoom in, out, reset'],
  ['F9', 'Reader view'],
  ['F5', 'Reload'],
  ['Alt ←  Alt →', 'Back, forward'],
  ['Alt Home', 'Home page'],
  ['Shift click a link', 'Peek: preview without a new tab'],
  ['F12', 'Developer tools'],
  ['Ctrl Shift M', 'Device mode'],
  ['Ctrl Shift B', 'Collapse or expand the tab side bar'],
  ['Ctrl ,', 'Settings']
]

/* ---------------- Data ---------------- */

export interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  downloadsPath: string
  /** Values in effect since start; a different saved value needs a restart. */
  startup: Pick<Prefs, 'hardwareAcceleration' | 'smoothScrolling'>
}

export interface ClearDataOptions {
  cookies: boolean
  cache: boolean
  history: boolean
}

/** One visit to a page. */
export interface HistoryEntry {
  id: number
  url: string
  title: string
  favicon: string | null
  /** When, in ms since 1970. */
  time: number
}

/** A page from history for the address bar or the new tab page, with how often it was visited. */
export interface PageStat {
  url: string
  title: string
  favicon: string | null
  visits: number
  last: number
}

export interface Bookmark {
  id: number
  url: string
  title: string
  favicon: string | null
  /** '' is the bookmarks bar; anything else a folder of that name. */
  folder: string
  added: number
}

export interface Download {
  id: number
  url: string
  filename: string
  /** Where it is saved; empty until known. */
  path: string
  state: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted'
  received: number
  total: number
  started: number
}

export type DownloadAction = 'pause' | 'resume' | 'cancel' | 'open' | 'show' | 'remove' | 'retry'

/** A page asking for camera, microphone, location or notifications. */
export interface PermissionRequest {
  id: number
  /** The page that asks (webContents id), to show the question in its tab. */
  pageId: number
  origin: string
  /** Empty: the question was withdrawn (the page left or closed). */
  kinds: PermissionKind[]
}

/** Decisions remembered per site: origin → kind → allowed. */
export type SitePermissions = Record<string, Partial<Record<PermissionKind, 'allow' | 'block'>>>

export interface ImportSource {
  id: 'chrome' | 'edge' | 'brave'
  name: string
  bookmarks: number
  history: number
}

export interface ImportResult {
  bookmarks: number
  history: number
}

/** A web server running on this computer (dev servers). */
export interface DevServer {
  port: number
  url: string
  title: string
}

/** What a page's right-click is on, as main gets it from Chromium. */
export interface PageMenuInfo {
  pageId: number
  x: number
  y: number
  linkURL: string
  linkText: string
  srcURL: string
  mediaType: 'none' | 'image' | 'audio' | 'video' | 'canvas' | 'file' | 'plugin'
  selectionText: string
  isEditable: boolean
  canUndo: boolean
  canRedo: boolean
  canCut: boolean
  canCopy: boolean
  canPaste: boolean
  misspelledWord: string
  suggestions: string[]
}

/** A device a page can act as (sizes in CSS pixels). */
export interface Emulation {
  width: number
  height: number
  dpr: number
  mobile: boolean
  scale: number
  userAgent: string
}

export type PageAction =
  | { type: 'edit'; command: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll' }
  | { type: 'copyImageAt'; x: number; y: number }
  | { type: 'download'; url: string }
  | { type: 'inspect'; x: number; y: number }
  | { type: 'replaceMisspelling'; word: string }
  | { type: 'addToDictionary'; word: string }
  | { type: 'copyText'; text: string }
  | { type: 'pip'; x?: number; y?: number }
  | { type: 'emulate'; device: Emulation | null }
  | { type: 'capture' }
  /** Escape in this page closes it (it is a peek). */
  | { type: 'peek'; on: boolean }
  | { type: 'devtools' }

/* ---------------- Profiles ---------------- */

/** Avatar colours a profile can have. */
export const PROFILE_COLORS = ['#E8710A', '#2E7D32', '#1A73E8', '#9334E6', '#D01884', '#00897B', '#C5221F', '#5F6368']

/** A person using the browser: their own sign-ins, history, bookmarks and settings. */
export interface Profile {
  id: string
  name: string
  color: string
  /** When its window last opened (ms), 0 if never. */
  lastOpened: number
  /** The first profile: holds the data from before profiles, cannot be deleted. */
  isDefault: boolean
}

export interface ProfilesState {
  profiles: Profile[]
  /** The profile of this window; null in the picker. */
  current: string | null
  /** Show the picker when the browser starts (with two or more profiles). */
  showPicker: boolean
}

/* ---------------- API ---------------- */

/** What the preload script gives the window as `window.sonico`. */
export interface SonicoApi {
  window: {
    minimize(): void
    toggleMaximize(): void
    close(): void
    isMaximized(): Promise<boolean>
    onMaximizedChange(cb: (maximized: boolean) => void): () => void
  }
  prefs: {
    get(): Promise<Prefs>
    set(change: Partial<Prefs>): Promise<Prefs>
  }
  app: {
    info(): Promise<AppInfo>
    relaunch(): void
    pickFolder(start: string): Promise<string | null>
  }
  history: {
    /** Newest first; `query` matches title and address. */
    list(query: string, limit: number): Promise<HistoryEntry[]>
    /** Pages for the address bar: visited often and lately, matching `query`. */
    suggest(query: string, limit: number): Promise<PageStat[]>
    /** The most visited pages of the last weeks. */
    top(limit: number): Promise<PageStat[]>
    remove(ids: number[]): Promise<void>
    clear(): Promise<void>
    onChanged(cb: () => void): () => void
  }
  bookmarks: {
    list(): Promise<Bookmark[]>
    add(b: Pick<Bookmark, 'url' | 'title' | 'favicon' | 'folder'>): Promise<Bookmark>
    update(id: number, patch: Partial<Pick<Bookmark, 'url' | 'title' | 'folder'>>): Promise<void>
    remove(id: number): Promise<void>
    /** Puts a bookmark before another one (or at the end of its folder with null). */
    move(id: number, beforeId: number | null): Promise<void>
    onChanged(cb: (list: Bookmark[]) => void): () => void
  }
  downloads: {
    list(): Promise<Download[]>
    act(id: number, action: DownloadAction): Promise<void>
    clear(): Promise<void>
    onChanged(cb: (list: Download[], started: boolean) => void): () => void
  }
  permissions: {
    answer(id: number, allow: boolean, remember: boolean): void
    sites(): Promise<SitePermissions>
    forget(origin: string, kind?: PermissionKind): Promise<SitePermissions>
    onAsk(cb: (request: PermissionRequest) => void): () => void
  }
  profiles: {
    state(): Promise<ProfilesState>
    /** Opens a profile's window (or brings it forward); the picker then closes. */
    open(id: string): Promise<void>
    /** Adds a profile and opens it. */
    create(name: string, color: string): Promise<void>
    update(id: string, patch: { name?: string; color?: string }): Promise<ProfilesState>
    /** Deletes a profile and its data; `error` says why it could not. */
    remove(id: string): Promise<{ error: string | null; state: ProfilesState }>
    setShowPicker(on: boolean): Promise<ProfilesState>
    /** Opens the "Who's using Dev Star?" window. */
    manage(): Promise<void>
  }
  importer: {
    sources(): Promise<ImportSource[]>
    run(id: ImportSource['id'], what: { bookmarks: boolean; history: boolean }): Promise<ImportResult>
  }
  browser: {
    clearData(options: ClearDataOptions): Promise<void>
    /** Search suggestions from the chosen engine. */
    suggest(query: string): Promise<string[]>
    devServers(): Promise<DevServer[]>
    /** Acts on a tab's page; resolves with what the action gives back (a picture for capture). */
    page(pageId: number, action: PageAction): Promise<unknown>
    onOpenTab(cb: (url: string, how: 'foreground' | 'background' | 'peek') => void): () => void
    onCommand(cb: (command: Command) => void): () => void
    onPageMenu(cb: (info: PageMenuInfo) => void): () => void
    onBlocked(cb: (pageId: number, count: number) => void): () => void
  }
}
