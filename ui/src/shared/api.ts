import type { SyncBookmark, SyncData } from './sync'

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
  account: 'account',
  accountChanged: 'account:changed',
  /** The tools panel: requests, cookies, conditions, extensions… */
  tools: 'tools',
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
  /** Dev Star Office's button in the top bar and its apps on the new tab page. */
  showOffice: boolean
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
  /** A language code; empty: the language of Windows. */
  translateTo: string

  // Passwords and forms
  savePasswords: boolean
  autofillForms: boolean

  checkUpdates: boolean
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
  showOffice: true,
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
  translateTo: '',
  savePasswords: true,
  autofillForms: true,
  checkUpdates: true,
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
  if (!/^([a-z]{2,3}(-[A-Z]{2})?)?$/.test(out.translateTo)) out.translateTo = ''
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
  | { type: 'newWindow' }
  | { type: 'privateWindow' }
  | { type: 'fullScreen' }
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
  /** The tools menu, or a tool in the side panel (again: closes it). */
  | { type: 'tools' }
  | { type: 'tool'; id: 'ai' | 'api' | 'inspect' | 'notes' }
  /** Escape in a peek: closes it. */
  | { type: 'escape' }

/** The commands of the office's window; every other key is the office's own (Ctrl+S, Ctrl+F, Ctrl+P…). */
export const OFFICE_COMMANDS: Command['type'][] = ['fullScreen', 'zoomIn', 'zoomOut', 'zoomReset', 'devtools']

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
    if (k === 'n' && !shift) return { type: 'newWindow' }
    if (k === 'p' && shift) return { type: 'privateWindow' }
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
    if (k === 'x' && shift) return { type: 'tools' }
    if (k === 'y' && shift) return { type: 'tool', id: 'ai' }
    if (k === 'u' && shift) return { type: 'tool', id: 'api' }
    if (k === 'e' && shift) return { type: 'tool', id: 'inspect' }
    if (k === 'n' && shift) return { type: 'tool', id: 'notes' }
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
    if (k === 'F11') return { type: 'fullScreen' }
    if (k === 'F12') return { type: 'devtools' }
  }
  return null
}

/** Shown in Settings › Keyboard shortcuts and on the new tab page. */
export const SHORTCUTS: [string, string][] = [
  ['Ctrl K', 'Command palette (Ctrl Shift K inside a page)'],
  ['Ctrl T', 'New tab'],
  ['Ctrl N', 'New window'],
  ['Ctrl Shift P', 'New private window'],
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
  ['F11', 'Full screen'],
  ['Alt ←  Alt →', 'Back, forward'],
  ['Alt Home', 'Home page'],
  ['Shift click a link', 'Peek: preview without a new tab'],
  ['F12', 'Developer tools'],
  ['Ctrl Shift M', 'Device mode'],
  ['Ctrl Shift X', 'Tools'],
  ['Ctrl Shift Y', 'AI chat next to the page'],
  ['Ctrl Shift U', 'API tester'],
  ['Ctrl Shift E', 'Component inspector (Angular, React, Vue)'],
  ['Ctrl Shift N', 'Notepad'],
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
  passwords: boolean
  forms: boolean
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

/** What the app asks of Dev Star's file dialog (BrowserWindow.Pick). */
export interface PickRequest {
  kind: 'open' | 'folder' | 'save'
  title?: string
  /** A file input's accept: "image/*,.pdf". */
  accept?: string
  multiple?: boolean
  /** The site that asks, for a page's file input. */
  site?: string
  /** The folder to start in. */
  start?: string
  /** Save as: the name it suggests. */
  name?: string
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
  | { type: 'saveImage'; url: string }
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

/* ---------------- Tools ---------------- */

/** A fetch/XHR call a page made. */
export interface PageRequest {
  id: number
  method: string
  url: string
  headers: Record<string, string>
  body: string
  started: number
  /** null while it is under way. */
  ms: number | null
  status: number | null
  type: string
  error: string
}

export interface ApiRequest {
  method: string
  url: string
  headers: [string, string][]
  body: string
  /** Send the site's cookies, so it counts as you. */
  cookies: boolean
}

export interface ApiResponse {
  ok: boolean
  status: number
  statusText: string
  ms: number
  size: number
  headers: [string, string][]
  body: string
  /** Why there was no answer, or ''. */
  error: string
}

export interface LinkCheck {
  url: string
  /** 0: no answer. */
  status: number
}

export interface SiteCookie {
  name: string
  value: string
  domain: string
  hostOnly: boolean
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  /** Seconds since 1970; null for this session only. */
  expires: number | null
}

export interface PageConditions {
  network: 'full' | 'fast4g' | 'slow4g' | '3g' | 'offline'
  noCache: boolean
  colorScheme: '' | 'light' | 'dark'
  reducedMotion: boolean
  print: boolean
  timezone: string
}

export interface ExtensionInfo {
  folder: string
  id: string
  name: string
  version: string
  loaded: boolean
  /** From the Chrome Web Store. */
  store: boolean
  /** Pages of the extension, inside it; empty: none. */
  popup: string
  options: string
  /** A data address, or ''. */
  icon: string
}

/* ---------------- Windows, passwords, updates ---------------- */

/** A tab on its way from another window; `token` names its page, if that comes along. */
export interface MovedTab {
  tab: { url: string; title: string; favicon: string | null; pinned: boolean; muted: boolean }
  token: string
}

/** What this window starts with. */
export interface WindowStart {
  number: number
  /** Keeps no history, cookies or tabs. */
  private: boolean
  /** Put here by the setup program, so it can be updated. */
  installed: boolean
  /** The first window: the tabs of last time, if the settings say so. */
  restore: boolean
  urls: string[]
  tabs: MovedTab[]
  /** The name of saved tabs to show. */
  session: string | null
  /** A window of an app of Dev Star's own: "office" (Dev Star Office), without tabs. */
  app: string | null
}

/** A saved sign-in; the password is asked for on its own. */
export interface SavedLogin {
  id: string
  url: string
  user: string
}

export type LoginChange = { do: 'add'; url: string; user: string; password: string } | { do: 'set'; id: string; user: string; password: string } | { do: 'delete'; id: string }

export interface UpdateInfo {
  version: string
  notes: string
  size: number
}

/* ---------------- VPN ---------------- */

export interface VpnServer {
  id: string
  name: string
  endpoint: string
  /** Two letters, known after the first connection. */
  country: string
}

export interface VpnState {
  /** This build has the VPN (devstar-vpn.exe). */
  included: boolean
  /** The pages go through Dev Star's VPN proxy, so it turns on and off at once. */
  ready: boolean
  /** A server was added: Dev Star must start again once before the VPN can be used. */
  restart: boolean
  phase: 'off' | 'connecting' | 'on' | 'error'
  error: string
  /** The chosen server. */
  server: string
  servers: VpnServer[]
  /** Pages wait while the VPN is on but not connected, instead of going out without it. */
  strict: boolean
  /** Sites that never use the VPN. */
  bypass: string[]
  /** Where pages appear to come from, while on. */
  ip: string
  country: string
  rx: number
  tx: number
  /** When it connected (ms). */
  since: number
  /** The server stopped answering. */
  stale: boolean
}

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

/** The Google account this profile of Dev Star is signed in to. */
export interface AccountState {
  /** The app has its Google client file. */
  configured: boolean
  /** Waiting for the person to finish in their browser. */
  signingIn: boolean
  user: { name: string; email: string; picture: string } | null
  sync: boolean
  /** Google ended the sign-in. */
  needsSignIn: boolean
  lastSync: number
}

/* ---------------- API ---------------- */

/** What the preload script gives the window as `window.sonico`. */
export interface SonicoApi {
  start: WindowStart
  window: {
    minimize(): void
    toggleMaximize(): void
    close(): void
    isMaximized(): Promise<boolean>
    onMaximizedChange(cb: (maximized: boolean) => void): () => void
    open(isPrivate: boolean, urls?: string[]): Promise<void>
    /** Opens a window with tabs saved under this name. */
    openSession(name: string): Promise<void>
    /** Moves a tab, with its page, to the window under the mouse or a new one; false: the mouse is still over this one. */
    moveTab(pageId: number, tab: MovedTab['tab'], newWindow: boolean): Promise<boolean>
    /** Ready for links from other programs. */
    ready(): void
    toggleFullScreen(): void
    onFullScreen(cb: (on: boolean) => void): () => void
    /** In full screen: the mouse is at the top edge (or left the bar there). */
    onTopEdge(cb: (at: boolean) => void): () => void
    onTabs(cb: (tabs: MovedTab[]) => void): () => void
    onOpenUrls(cb: (urls: string[]) => void): () => void
    /** 'last': no other window is open; 'restart': Dev Star starts again at once. */
    onClosing(cb: (how: '' | 'last' | 'restart') => void): () => void
    /** The first of the open windows, which syncs and looks for updates. */
    isFirst(): Promise<boolean>
    /** A link in a browser window (the last one used, or a new one); without one, just that window. */
    browse(url?: string): Promise<void>
  }
  files: {
    /** The Files tool's folders and changes to them (app/Files.cs): an operation and its arguments. */
    do<T>(op: string, args: unknown[]): Promise<T>
    /** The app asks for Dev Star's file dialog (a page's file input, Save as, a folder). */
    onPick(cb: (id: number, request: PickRequest) => void): () => void
    /** The paths picked, or null for Cancel. */
    answer(id: number, paths: string[] | null): void
  }
  office: {
    /** Opens Dev Star Office, or brings it forward: at a part of it ("pdf", "sheets", "docs", "pdf/merge"…), with files (whole paths) to open. */
    open(files: string[], part: string | null): Promise<void>
  }
  passwords: {
    /** `waiting`: changes that are done at the next start. */
    list(): Promise<{ list: SavedLogin[]; waiting: number }>
    /** Null when Windows could not confirm it is you. */
    show(id: string): Promise<string | null>
    copy(id: string): Promise<boolean>
    change(changes: LoginChange[]): Promise<void>
    /** The text of a CSV file the person picks, or null. */
    pickFile(): Promise<string | null>
  }
  vpn: {
    state(): Promise<VpnState>
    /** Asks for a .conf file and adds it: null when none was picked, '' when added, else what is wrong. */
    pick(): Promise<string | null>
    /** Adds a pasted configuration: null when added, else what is wrong. */
    add(name: string, text: string): Promise<string | null>
    remove(id: string): Promise<void>
    rename(id: string, name: string): Promise<void>
    connect(id: string): Promise<void>
    disconnect(): Promise<void>
    options(strict: boolean, bypass: string[]): Promise<void>
    /** Asks again where pages appear to come from. */
    where(): Promise<void>
    onChanged(cb: (state: VpnState) => void): () => void
  }
  updates: {
    check(): Promise<UpdateInfo | null>
    get(version: string): Promise<boolean>
    onProgress(cb: (part: number) => void): () => void
    /** Closes Dev Star, installs the version downloaded and starts again. */
    install(): Promise<void>
  }
  prefs: {
    get(): Promise<Prefs>
    set(change: Partial<Prefs>): Promise<Prefs>
    /** Changed in another window. */
    onChanged(cb: (prefs: Prefs) => void): () => void
  }
  app: {
    info(): Promise<AppInfo>
    relaunch(): void
    pickFolder(start: string): Promise<string | null>
    isDefaultBrowser(): Promise<boolean>
    /** Registers Dev Star with Windows and opens its settings for default apps. */
    makeDefaultBrowser(): Promise<void>
    /** Shows the file with problems in its folder; false: there were none. */
    showProblems(): Promise<boolean>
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
    /** Puts this list in place of all bookmarks (sync). */
    replace(list: SyncBookmark[]): Promise<void>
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
  account: {
    state(): Promise<AccountState>
    /** These give an error text, or ''. */
    signIn(): Promise<string>
    chooseClient(): Promise<string>
    cancel(): Promise<void>
    signOut(): Promise<void>
    setSync(on: boolean): Promise<void>
    deleteSynced(): Promise<void>
    pull(): Promise<{ remote: SyncData | null; version: string; base: SyncData | null }>
    /** False when another computer saved in between. */
    push(data: SyncData, version: string, upload: boolean): Promise<boolean>
    /** Asks the window that syncs to do it now. */
    ask(): void
    onAsked(cb: () => void): void
    onChanged(cb: (s: AccountState) => void): () => void
  }
  tools: {
    requests(pageId: number): Promise<PageRequest[]>
    clearRequests(pageId: number): Promise<void>
    send(request: ApiRequest): Promise<ApiResponse>
    checkLinks(urls: string[]): Promise<LinkCheck[]>
    cookies(url: string): Promise<SiteCookie[]>
    /** Adds or changes a cookie; rejects when the browser refuses it. */
    setCookie(url: string, cookie: SiteCookie): Promise<void>
    removeCookie(url: string, name: string): Promise<void>
    /** Deletes a site's cookies and stored data. */
    clearSite(url: string): Promise<void>
    conditions(pageId: number, conditions: PageConditions): Promise<boolean>
    volume(pageId: number, percent: number): Promise<{ boosted: number; skipped: number }>
    extensions(): Promise<ExtensionInfo[]>
    /** Asks for a folder; resolves with a problem to show, or ''. */
    addExtension(): Promise<string>
    removeExtension(folder: string): Promise<void>
    /** Adds one by its Chrome Web Store link or id; resolves with a problem, or ''. */
    addStoreExtension(link: string): Promise<string>
    /** Resolves with the names of those updated. */
    updateExtensions(): Promise<string[]>
    /** Opens an address in Windows' default browser. */
    openOutside(url: string): Promise<void>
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
