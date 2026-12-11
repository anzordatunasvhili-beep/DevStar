import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, session, webContents as allContents, type WebContents } from 'electron'
import { existsSync, renameSync } from 'node:fs'
import { launch, Profiles } from './profiles'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AdBlock } from './adblock'
import { Bookmarks } from './bookmarks'
import { Downloads } from './downloads'
import { cleanEmulation, emulate } from './emulation'
import { History } from './history'
import { importSources, readImport } from './importer'
import { readJson, Saver } from './jsonFile'
import { findDevServers, searchSuggestions } from './network'
import { Permissions } from './permissions'
import {
  cleanPrefs,
  commandFor,
  IPC,
  isWebUrl,
  PAGE_PARTITION,
  WINDOW_BACKGROUND,
  type AppInfo,
  type Bookmark,
  type ClearDataOptions,
  type DownloadAction,
  type ImportResult,
  type ImportSource,
  type PageAction,
  type PageMenuInfo,
  type PermissionKind,
  type Prefs,
  type ProfilesState
} from '../shared/api'

const ICON = join(__dirname, '../../resources/icon.ico')
// Development checks can run in a separate profile (and so beside a running browser).
if (!app.isPackaged && process.env.SONICO_SMOKE_TEST && process.env.SONICO_USER_DATA) app.setPath('userData', process.env.SONICO_USER_DATA)
else moveOldProfile()

/**
 * The browser was called Sonico Browser before Dev Star: move its data folder
 * (history, bookmarks, settings, sign-ins) to the new name. If the move fails, for
 * example while the old version is still running, keep using the old folder; the
 * next launch tries again.
 */
function moveOldProfile(): void {
  const current = app.getPath('userData')
  const old = join(app.getPath('appData'), 'Sonico Browser')
  if (existsSync(current) || !existsSync(old)) return
  try {
    renameSync(old, current)
  } catch {
    app.setPath('userData', old)
  }
}
const profiles = new Profiles(app.getPath('userData'))

/**
 * What this process shows: one profile's browser, or the "Who's using Dev Star?"
 * picker. `--profile=<id>` opens a profile, `--profile-picker` the picker; without
 * either, the picker shows when there are several profiles (unless turned off),
 * otherwise the profile used last opens.
 */
const LAUNCH = ((): { picker: boolean; profile: string } => {
  const wanted = process.argv.find((a) => a.startsWith('--profile='))?.slice('--profile='.length)
  if (wanted && profiles.has(wanted)) return { picker: false, profile: wanted }
  const start = profiles.startup()
  if (process.argv.includes('--profile-picker')) return { picker: true, profile: start.id }
  return { picker: start.picker, profile: start.id }
})()
// Each profile (and the picker) has its own data folder, so its own single-instance lock too.
const DATA = LAUNCH.picker ? profiles.pickerDir : profiles.dir(LAUNCH.profile)
app.setPath('userData', DATA)
// The picker borrows the last profile's settings (read only) for its theme.
const SETTINGS_FILE = join(profiles.dir(LAUNCH.profile), 'settings.json')

/**
 * Sites see a plain Chrome. With "Electron" in it, Google refuses to sign in
 * ("This browser or app may not be secure") and some sites treat the browser as a bot.
 */
const USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`
app.userAgentFallback = USER_AGENT
const PARTITION = PAGE_PARTITION

let mainWindow: BrowserWindow | null = null

/** Window title: with several profiles, says whose window it is (also in the taskbar). */
function profileTitle(): string {
  const { profiles: list } = profiles.state(LAUNCH.profile)
  const me = list.find((p) => p.id === LAUNCH.profile)
  return list.length > 1 && me ? `Dev Star — ${me.name}` : 'Dev Star'
}
const toWindow = (channel: string, ...args: unknown[]): void => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args)
}

/** Settings file format: 2 added "ask" for site permissions. */
const SETTINGS_VERSION = 2
let prefs: Prefs = loadPrefs()
const prefsSaver = new Saver(SETTINGS_FILE, () => ({ version: SETTINGS_VERSION, prefs }), 0)

function loadPrefs(): Prefs {
  const file = readJson(SETTINGS_FILE) as { version?: number; prefs?: Record<string, unknown> } | null
  const saved = { ...(file?.prefs ?? {}) }
  // Before "ask" existed, every permission defaulted to "block": those become questions.
  if (file && (file.version ?? 1) < 2) {
    for (const key of ['permCamera', 'permMicrophone', 'permLocation', 'permNotifications']) if (saved[key] === 'block') saved[key] = 'ask'
  }
  return cleanPrefs(saved)
}
/** Settings that only apply when the app starts. */
const startupPrefs = { hardwareAcceleration: prefs.hardwareAcceleration, smoothScrolling: prefs.smoothScrolling }

const browserSession = (): Electron.Session => session.fromPartition(PARTITION)
const history = new History(join(DATA, 'history.json'), () => toWindow(IPC.historyChanged))
const bookmarks = new Bookmarks(join(DATA, 'bookmarks.json'), (list) => toWindow(IPC.bookmarksChanged, list))
const downloads = new Downloads(
  join(DATA, 'downloads.json'),
  browserSession,
  () => (prefs.askWhereToSave ? null : prefs.downloadFolder || app.getPath('downloads')),
  (list, started) => toWindow(IPC.downloadsChanged, list, started)
)
const permissions = new Permissions(join(DATA, 'permissions.json'), () => prefs)
const adblock = new AdBlock(join(DATA, 'adblock-engine.bin'), () => prefs.adBlock, () => prefs.adBlockAllow)
/** Pages shown as a peek: Escape closes them. */
const peeks = new Set<number>()

if (!prefs.hardwareAcceleration) app.disableHardwareAcceleration()
if (!prefs.smoothScrolling) app.commandLine.appendSwitch('disable-smooth-scrolling')

/** Chromium's own light/dark mode follows the theme: scrollbars, menus and prefers-color-scheme in pages. */
function syncNativeTheme(): void {
  nativeTheme.themeSource = prefs.theme === 'system' ? 'system' : prefs.theme === 'dark' || prefs.theme === 'midnight' ? 'dark' : 'light'
}

function windowBackground(): string {
  const theme = prefs.theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : prefs.theme
  return WINDOW_BACKGROUND[theme]
}

/** Settings that act on the page session right away. */
function applyPrefs(): void {
  syncNativeTheme()
  mainWindow?.setBackgroundColor(windowBackground())
  browserSession().setSpellCheckerEnabled(prefs.spellcheck)
  if (prefs.adBlock) void adblock.load()
}

/** The browser window, or with `picker` the "Who's using Dev Star?" window. */
function createWindow(picker = false): void {
  const win = new BrowserWindow({
    width: picker ? 900 : 1360,
    height: picker ? 640 : 860,
    minWidth: picker ? 560 : 720,
    minHeight: 480,
    title: picker ? 'Dev Star' : profileTitle(),
    show: false,
    frame: false,
    backgroundColor: windowBackground(),
    icon: existsSync(ICON) ? ICON : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Each tab is a <webview>; every one is locked down in will-attach-webview below.
      webviewTag: true
    }
  })
  mainWindow = win
  win.once('ready-to-show', () => win.show())
  win.on('maximize', () => win.webContents.send(IPC.winMaximizedChanged, true))
  win.on('unmaximize', () => win.webContents.send(IPC.winMaximizedChanged, false))
  win.on('closed', () => (mainWindow = null))
  // The app's own page never opens windows or leaves itself.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  if (!app.isPackaged) {
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') console.log(`[renderer:${e.level}] ${e.message}`)
    })
    win.webContents.on('render-process-gone', (_e, details) => console.log('[renderer gone]', details))
  }

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL + (picker ? '#picker' : ''))
  else void win.loadFile(join(__dirname, '../renderer/index.html'), picker ? { hash: 'picker' } : undefined)

  smokeTest(win)
}

/**
 * Development check: SONICO_SMOKE_TEST=1 loads, runs SONICO_SMOKE_JS in the
 * page (if set), saves a screenshot to SONICO_SMOKE_SHOT (if set) and quits.
 */
function smokeTest(win: BrowserWindow): void {
  if (app.isPackaged || !process.env.SONICO_SMOKE_TEST) return
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      const ok = await win.webContents.executeJavaScript(`Boolean(document.querySelector('.titlebar') && window.sonico)`)
      console.log(`[smoke] ui rendered: ${ok}`)
      if (process.env.SONICO_SMOKE_JS) {
        try {
          console.log('[smoke] script:', await win.webContents.executeJavaScript(process.env.SONICO_SMOKE_JS))
        } catch (err) {
          console.log('[smoke] script failed:', (err as Error).message)
        }
        await new Promise((r) => setTimeout(r, Number(process.env.SONICO_SMOKE_WAIT ?? 3000)))
      }
      if (process.env.SONICO_SMOKE_JS2) {
        try {
          console.log('[smoke] script 2:', await win.webContents.executeJavaScript(process.env.SONICO_SMOKE_JS2))
        } catch (err) {
          console.log('[smoke] script 2 failed:', (err as Error).message)
        }
        await new Promise((r) => setTimeout(r, 1200))
      }
      if (process.env.SONICO_SMOKE_SHOT) await writeFile(process.env.SONICO_SMOKE_SHOT, (await win.webContents.capturePage()).toPNG())
      app.quit()
    }, 2500)
  })
}

/** A tab's page, if it belongs to the window asking. */
function pageOf(sender: WebContents, pageId: unknown): WebContents | null {
  const page = typeof pageId === 'number' ? allContents.fromId(pageId) : undefined
  return page && !page.isDestroyed() && page.getType() === 'webview' && page.hostWebContents === sender ? page : null
}

/** Picture-in-picture for the video under the mouse, or the one playing, or the first. */
const PIP_SCRIPT = (x?: number, y?: number): string => `(() => {
  if (document.pictureInPictureElement) return document.exitPictureInPicture().then(() => true)
  const at = ${typeof x === 'number' && typeof y === 'number' ? `document.elementFromPoint(${x}, ${y})` : 'null'}
  const videos = [...document.querySelectorAll('video')]
  const v = (at && at.closest && at.closest('video')) || videos.find((v) => !v.paused) || videos[0]
  if (!v) return false
  v.disablePictureInPicture = false
  return v.requestPictureInPicture().then(() => true, () => false)
})()`

async function pageAction(page: WebContents, action: PageAction): Promise<unknown> {
  switch (action?.type) {
    case 'edit': {
      const run = { undo: () => page.undo(), redo: () => page.redo(), cut: () => page.cut(), copy: () => page.copy(), paste: () => page.paste(), selectAll: () => page.selectAll() }[action.command]
      run?.()
      return null
    }
    case 'copyImageAt':
      page.copyImageAt(Math.round(action.x), Math.round(action.y))
      return null
    case 'download':
      if (isWebUrl(action.url)) page.downloadURL(action.url)
      return null
    case 'inspect':
      page.inspectElement(Math.round(action.x), Math.round(action.y))
      return null
    case 'devtools':
      if (page.isDevToolsOpened()) page.closeDevTools()
      else page.openDevTools({ mode: 'detach' })
      return null
    case 'replaceMisspelling':
      page.replaceMisspelling(String(action.word))
      return null
    case 'addToDictionary':
      browserSession().addWordToSpellCheckerDictionary(String(action.word))
      return null
    case 'copyText':
      clipboard.writeText(String(action.text).slice(0, 100_000))
      return null
    case 'pip':
      return page.executeJavaScript(PIP_SCRIPT(action.x, action.y), true).catch(() => false)
    case 'emulate': {
      const reload = await emulate(page, action.device ? cleanEmulation(action.device) : null)
      if (reload) page.reload()
      return null
    }
    case 'capture': {
      if (page.isCrashed() || page.isLoading()) return null
      // A page that is not on screen has nothing to capture.
      const image = await page.capturePage().catch(() => null)
      if (!image || image.isEmpty()) return null
      return `data:image/jpeg;base64,${image.resize({ width: 360, quality: 'good' }).toJPEG(72).toString('base64')}`
    }
    case 'peek':
      if (action.on) peeks.add(page.id)
      else peeks.delete(page.id)
      return null
  }
  return null
}

function registerIpc(): void {
  const senderWindow = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): BrowserWindow | null => BrowserWindow.fromWebContents(e.sender)
  ipcMain.on(IPC.winMinimize, (e) => senderWindow(e)?.minimize())
  ipcMain.on(IPC.winToggleMaximize, (e) => {
    const win = senderWindow(e)
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on(IPC.winClose, (e) => senderWindow(e)?.close())
  ipcMain.handle(IPC.winIsMaximized, (e) => senderWindow(e)?.isMaximized() ?? false)

  ipcMain.handle(IPC.prefsGet, () => prefs)
  ipcMain.handle(IPC.prefsSet, async (_e, change: Partial<Prefs>) => {
    // The picker only reads a profile's settings.
    if (LAUNCH.picker) return prefs
    prefs = cleanPrefs({ ...prefs, ...change })
    applyPrefs()
    await prefsSaver.flush()
    return prefs
  })

  ipcMain.handle(
    IPC.appInfo,
    (): AppInfo => ({
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      downloadsPath: app.getPath('downloads'),
      startup: startupPrefs
    })
  )
  ipcMain.on(IPC.appRelaunch, () => {
    app.relaunch()
    // quit, not exit: quitting saves history and bookmarks first.
    app.quit()
  })
  ipcMain.handle(IPC.pickFolder, async (e, start: string) => {
    const win = senderWindow(e)
    const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'], defaultPath: typeof start === 'string' && start ? start : undefined }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.clearData, async (_e, options: ClearDataOptions) => {
    const s = browserSession()
    if (options?.cookies) await s.clearStorageData()
    if (options?.cache) await s.clearCache()
    if (options?.history) history.clear()
  })
  ipcMain.handle(IPC.suggest, (_e, query: string) => (prefs.searchSuggestions ? searchSuggestions(prefs.searchEngine, query) : []))
  ipcMain.handle(IPC.devServers, () => {
    // The app's own development server is not one of the person's.
    const own = Number(/:(\d+)/.exec(process.env.ELECTRON_RENDERER_URL ?? '')?.[1] ?? 0)
    return findDevServers(own ? [own] : [])
  })

  const on = (name: string, fn: (...args: never[]) => unknown, base: string): void => {
    ipcMain.handle(`${base}:${name}`, (_e, ...args) => fn(...(args as never[])))
  }
  on('list', (q: string, limit: number) => history.list(q, limit), IPC.history)
  on('suggest', (q: string, limit: number) => history.suggest(q, limit), IPC.history)
  on('top', (limit: number) => history.top(limit), IPC.history)
  on('remove', (ids: number[]) => history.remove(ids), IPC.history)
  on('clear', () => history.clear(), IPC.history)

  on('list', () => bookmarks.list(), IPC.bookmarks)
  on('add', (b: Partial<Bookmark>) => bookmarks.add(b), IPC.bookmarks)
  on('update', (id: number, patch: Partial<Bookmark>) => bookmarks.update(id, patch), IPC.bookmarks)
  on('remove', (id: number) => bookmarks.remove(id), IPC.bookmarks)
  on('move', (id: number, before: number | null) => bookmarks.move(id, before), IPC.bookmarks)

  on('list', () => downloads.all(), IPC.downloads)
  on('act', (id: number, action: DownloadAction) => downloads.act(id, action), IPC.downloads)
  on('clear', () => downloads.clear(), IPC.downloads)

  ipcMain.on(`${IPC.permissions}:answer`, (_e, id: number, allow: boolean, remember: boolean) => permissions.answer(id, allow === true, remember === true))
  on('sites', () => permissions.list(), IPC.permissions)
  on('forget', (origin: string, kind?: PermissionKind) => permissions.forget(String(origin), kind), IPC.permissions)

  on('sources', () => importSources(), IPC.importer)
  on(
    'run',
    async (id: ImportSource['id'], what: { bookmarks: boolean; history: boolean }): Promise<ImportResult> => {
      const data = await readImport(id, { bookmarks: what?.bookmarks === true, history: what?.history === true })
      return { bookmarks: bookmarks.importMany(data.bookmarks), history: history.importMany(data.history) }
    },
    IPC.importer
  )

  const current = LAUNCH.picker ? null : LAUNCH.profile
  const state = (): ProfilesState => profiles.state(current)
  /** After the picker opens a profile it has done its job. */
  const pickerDone = (): void => {
    if (LAUNCH.picker) setTimeout(() => app.quit(), 300)
  }
  on('state', () => state(), IPC.profiles)
  on(
    'open',
    (id: string) => {
      if (!profiles.has(String(id))) return
      if (id === current) mainWindow?.focus()
      else launch(`--profile=${id}`)
      pickerDone()
    },
    IPC.profiles
  )
  on(
    'create',
    (name: string, color: string) => {
      launch(`--profile=${profiles.create(String(name ?? ''), String(color ?? ''))}`)
      pickerDone()
    },
    IPC.profiles
  )
  on(
    'update',
    (id: string, patch: { name?: string; color?: string }) => {
      profiles.update(String(id), { name: patch?.name, color: patch?.color })
      return state()
    },
    IPC.profiles
  )
  on(
    'remove',
    (id: string) => {
      const error = id === current ? 'This is the profile you are using.' : profiles.remove(String(id))
      return { error, state: state() }
    },
    IPC.profiles
  )
  on(
    'showPicker',
    (on: boolean) => {
      profiles.setShowPicker(on === true)
      return state()
    },
    IPC.profiles
  )
  on('manage', () => launch('--profile-picker'), IPC.profiles)

  ipcMain.handle(IPC.pageAction, (e, pageId: number, action: PageAction) => {
    const page = pageOf(e.sender, pageId)
    return page ? pageAction(page, action) : null
  })
}

/**
 * What a page's request for a new window becomes. Links for a new window become a
 * tab; Shift+click becomes a peek. Pop-ups (window.open with a size) open as real
 * windows that keep their link to the page: sign-in pop-ups ("Continue with Google",
 * Microsoft, GitHub…) report back through it, so as tabs they would never finish.
 * With "Block pop-ups" on, only sign-in pop-ups open.
 */
function handleWindowOpen(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url, disposition, features }) => {
    if (disposition === 'new-window' && features) {
      if (prefs.blockPopups && !isSignInUrl(url)) return { action: 'deny' }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          backgroundColor: windowBackground(),
          icon: existsSync(ICON) ? ICON : undefined,
          webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false }
        }
      }
    }
    if (disposition === 'new-window') openTab(contents, url, 'peek')
    else openTab(contents, url, disposition === 'background-tab' ? 'background' : 'foreground')
    return { action: 'deny' }
  })
  contents.on('did-create-window', (popup) => {
    popup.setMenu(null)
    handleWindowOpen(popup.webContents)
    popup.webContents.on('will-navigate', (event, url) => {
      if (!isWebUrl(url) && url !== 'about:blank') event.preventDefault()
    })
    popup.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.control && input.key.toLowerCase() === 'w') {
        event.preventDefault()
        popup.close()
      }
    })
  })
}

/** Sign-in services, and addresses that look like a sign-in page (/oauth, /authorize, /login…). */
const SIGN_IN_HOST =
  /(^|\.)(accounts\.google\.com|login\.microsoftonline\.com|login\.microsoft\.com|login\.live\.com|appleid\.apple\.com|github\.com|gitlab\.com|bitbucket\.org|facebook\.com|x\.com|twitter\.com|linkedin\.com|discord\.com|slack\.com|auth0\.com|okta\.com|firebaseapp\.com|clerk\.com)$/i
const SIGN_IN_PATH = /(^|[/._-])(o?auth2?|authorize|login|log-in|signin|sign-in|sso)([/._-]|$)/i
function isSignInUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return /^https?:$/.test(u.protocol) && (SIGN_IN_HOST.test(u.hostname) || SIGN_IN_PATH.test(u.pathname))
  } catch {
    return false
  }
}

/** Sends a page's request for a new window to the browser window, as a tab or a peek. */
function openTab(page: WebContents, url: string, how: 'foreground' | 'background' | 'peek'): void {
  // A pop-up window has no host: its links go to the browser window.
  const host = page.hostWebContents ?? mainWindow?.webContents
  if (isWebUrl(url) && host && !host.isDestroyed()) host.send(IPC.openTab, url, how)
}

const isLocalHost = (host: string): boolean => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/i.test(host) || host.endsWith('.localhost')

/** The page session: permissions, HTTPS-only, ad blocking, Do Not Track and downloads, all read from the current settings. */
function configureSession(): void {
  const s = browserSession()
  s.setUserAgent(USER_AGENT)
  permissions.attach(s)

  // Electron takes one listener per event: HTTPS-only and ad blocking share this one.
  s.webRequest.onBeforeRequest((details, callback) => {
    if (prefs.httpsOnly && details.resourceType === 'mainFrame' && details.url.startsWith('http:')) {
      const url = new URL(details.url)
      // This computer stays on http.
      if (!isLocalHost(url.hostname)) {
        url.protocol = 'https:'
        return callback({ redirectURL: url.toString() })
      }
    }
    callback(adblock.check(details) ?? {})
  })

  s.webRequest.onBeforeSendHeaders((details, callback) => {
    if (prefs.doNotTrack) {
      details.requestHeaders['DNT'] = '1'
      details.requestHeaders['Sec-GPC'] = '1'
    }
    callback({ requestHeaders: details.requestHeaders })
  })

  s.on('will-download', (_e, item) => downloads.track(item))
}

/**
 * Tabs show web pages in <webview>s. Pages get no Node, no preload and no
 * access to the app; they run in their own session and can only show
 * http(s) pages.
 */
function secureWebviews(): void {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload
      webPreferences.nodeIntegration = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      // The partition must be in the web preferences: params alone leave the page in the default session.
      params.partition = PARTITION
      webPreferences.partition = PARTITION
      if (!isWebUrl(params.src) && params.src !== 'about:blank') event.preventDefault()
    })
    if (contents.getType() !== 'webview') return
    handleWindowOpen(contents)
    recordHistory(contents)
    contents.on('will-navigate', (event, url) => {
      if (!isWebUrl(url) && url !== 'about:blank') event.preventDefault()
    })
    // A page with the keyboard still lets the browser's shortcuts through.
    contents.on('before-input-event', (event, input) => {
      const host = contents.hostWebContents
      if (input.type !== 'keyDown' || !host) return
      if (input.key === 'Escape' && peeks.has(contents.id)) {
        event.preventDefault()
        return host.send(IPC.command, { type: 'escape' })
      }
      const command = commandFor({ key: input.key, control: input.control, shift: input.shift, alt: input.alt }, true)
      if (!command) return
      event.preventDefault()
      host.send(IPC.command, command)
    })
    // Ctrl+wheel zooms the tab, as the zoom shortcuts do.
    contents.on('zoom-changed', (_e, direction) => contents.hostWebContents?.send(IPC.command, { type: direction === 'in' ? 'zoomIn' : 'zoomOut' }))
    contents.on('context-menu', (_e, p) => {
      const info: PageMenuInfo = {
        pageId: contents.id,
        x: p.x,
        y: p.y,
        linkURL: p.linkURL,
        linkText: p.linkText,
        srcURL: p.srcURL,
        mediaType: p.mediaType,
        selectionText: p.selectionText,
        isEditable: p.isEditable,
        canUndo: p.editFlags.canUndo,
        canRedo: p.editFlags.canRedo,
        canCut: p.editFlags.canCut,
        canCopy: p.editFlags.canCopy,
        canPaste: p.editFlags.canPaste,
        misspelledWord: p.misspelledWord,
        suggestions: p.dictionarySuggestions.slice(0, 5)
      }
      contents.hostWebContents?.send(IPC.pageMenu, info)
    })
    contents.once('destroyed', () => peeks.delete(contents.id))
  })
}

/** Records the pages a tab shows in the history, with their titles and icons as they arrive. */
function recordHistory(contents: WebContents): void {
  let visit = 0
  const add = (url: string): void => {
    visit = prefs.saveHistory && isWebUrl(url) && !peeks.has(contents.id) ? history.add(url, contents.getTitle()) : 0
  }
  contents.on('did-navigate', (_e, url) => add(url))
  contents.on('did-navigate-in-page', (_e, url, isMainFrame) => isMainFrame && add(url))
  contents.on('page-title-updated', (_e, title) => visit && history.update(visit, { title }))
  contents.on('page-favicon-updated', (_e, favicons) => visit && history.update(visit, { favicon: favicons[0] ?? null }))
}

// One browser at a time: two would overwrite each other's history and bookmarks.
// Starting it again brings the open window forward.
if (!app.requestSingleInstanceLock()) app.exit(0)
app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

app.whenReady().then(() => {
  // No app menu: its Ctrl+R and Ctrl+W would act on the window, not the tab.
  Menu.setApplicationMenu(null)
  if (LAUNCH.picker) {
    registerIpc()
    syncNativeTheme()
    createWindow(true)
    return
  }
  profiles.opened(LAUNCH.profile)
  configureSession()
  secureWebviews()
  registerIpc()
  applyPrefs()
  createWindow()
})

app.on('window-all-closed', () => app.quit())
// The app may exit as soon as this returns, so the stores write synchronously here.
app.on('before-quit', () => {
  for (const store of [history, bookmarks, downloads, permissions]) {
    try {
      store.flushSync()
    } catch (err) {
      console.log('[quit] could not save:', (err as Error).message)
    }
  }
})
