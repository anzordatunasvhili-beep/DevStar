import { cleanPrefs, commandFor, isWebUrl, OFFICE_COMMANDS, WINDOW_BACKGROUND, type AccountState, type Command, type Download, type PageAction, type PageMenuInfo, type PermissionRequest, type Prefs, type ProfilesState, type SearchEngineId, type SonicoApi, type ThemeId, type WindowStart } from '../shared/api'
import { onShared, share } from './share'
import { Account } from './account'
import { Bookmarks } from './bookmarks'
import { call, on } from './bridge'
import { Downloads } from './downloads'
import { flushAll, readJson, Saver } from './files'
import { History } from './history'
import { importSources, readImport } from './importer'
import { pageById, watchPages } from './page'
import { Permissions } from './permissions'
import { checkLinks, clearSite, emulate, Extensions, listCookies, removeCookie, RequestLog, sendRequest, setConditions, setCookie, setVolume } from './tools'

/**
 * window.sonico, as the interface knows it from the Electron version, answered by the
 * Windows app: the app does what only it can, the rest is here.
 */

export const FILES = ['settings.json', 'bookmarks.json', 'history.json', 'downloads.json', 'permissions.json', 'extensions.json', 'account.json', 'sync.json', 'google-client.json']

/** A list of listeners. */
function signal<A extends unknown[]>(): { add(cb: (...args: A) => void): () => void; fire(...args: A): void } {
  const set = new Set<(...args: A) => void>()
  return {
    add: (cb) => {
      set.add(cb)
      return () => void set.delete(cb)
    },
    fire: (...args) => set.forEach((cb) => cb(...args))
  }
}

const SUGGEST: Partial<Record<SearchEngineId, string>> = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s',
  bing: 'https://api.bing.com/osjson.aspx?query=%s',
  duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=%s',
  brave: 'https://search.brave.com/api/suggest?q=%s',
  ecosia: 'https://ac.ecosia.org/autocomplete?type=list&q=%s'
}

/** Picture-in-picture for the video under the mouse, or the one playing, or the first. */
const PIP = (x?: number, y?: number): string => `(() => {
  if (document.pictureInPictureElement) return document.exitPictureInPicture().then(() => true)
  const at = ${typeof x === 'number' && typeof y === 'number' ? `document.elementFromPoint(${x}, ${y})` : 'null'}
  const all = [...document.querySelectorAll('video')]
  const v = (at && at.closest('video')) || all.find((x) => !x.paused) || all[0]
  if (!v) return false
  v.disablePictureInPicture = false
  return v.requestPictureInPicture().then(() => true, () => false)
})()`

/** Saves a picture the page made (data: or blob:) through a link of the page's own, so it comes as a download. */
const SAVE_PICTURE = (url: string): string => `(() => {
  const url = ${JSON.stringify(url)}
  const kind = /^data:image\\/([a-z+]+)/i.exec(url)?.[1]?.toLowerCase()
  const a = document.createElement('a')
  a.href = url
  a.download = kind ? 'image.' + ({ jpeg: 'jpg', 'svg+xml': 'svg', 'x-icon': 'ico' }[kind] ?? kind) : ''
  a.style.display = 'none'
  document.documentElement.append(a)
  a.click()
  a.remove()
  return true
})()`

/** Keys the app listens for while a page has the keyboard: "modifiers+key code" → command. */
function pageKeys(): Record<string, Command> {
  const codes: Record<string, number> = {
    Tab: 9, PageUp: 33, PageDown: 34, Home: 36, ArrowLeft: 37, ArrowRight: 39, Escape: 27,
    '=': 187, '+': 107, '-': 189, ',': 188,
    ...Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].map((c) => [c.toLowerCase(), c.charCodeAt(0)])),
    ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 112 + i]))
  }
  const out: Record<string, Command> = {}
  for (const [key, code] of Object.entries(codes))
    for (let m = 0; m < 8; m++) {
      const [control, shift, alt] = [!!(m & 1), !!(m & 2), !!(m & 4)]
      const command = commandFor({ key, control, shift, alt }, true)
      if (command) out[`${control ? 'c' : ''}${shift ? 's' : ''}${alt ? 'a' : ''}+${code}`] = command
    }
  return out
}

interface AppMenu extends Omit<PageMenuInfo, 'canUndo' | 'canRedo' | 'canCut' | 'canCopy' | 'canPaste'> {
  /** What the engine's own menu for the spot can do. */
  can: string[]
}

/** The page waits while its menu is open; once ours is gone it has to know. */
function waitForMenu(pageId: number): void {
  const look = (): void => {
    if (document.querySelector('.ctx-menu')) window.setTimeout(look, 100)
    // What was chosen in the menu goes first.
    else window.setTimeout(() => void call('page.do', pageId, 'menuClosed', []), 300)
  }
  window.setTimeout(look, 100)
}

export async function createSonico(): Promise<SonicoApi> {
  const info = await call<{ version: string; engine: string; downloadsPath: string; run: string; number: number; private: boolean; installed: boolean; start: Pick<WindowStart, 'restore' | 'urls' | 'tabs' | 'session' | 'app'> }>('app.info')

  /* ---------------- Settings ---------------- */
  let prefs = cleanPrefs((readJson('settings.json') as { prefs?: unknown } | null)?.prefs)
  const prefsSaver = new Saver('settings.json', () => ({ version: 2, prefs }), 200)
  const dark = window.matchMedia('(prefers-color-scheme: dark)')
  const applyTheme = (): void => {
    const theme: ThemeId = prefs.theme === 'system' ? (dark.matches ? 'dark' : 'light') : prefs.theme
    const scheme = prefs.theme === 'system' ? 'auto' : theme === 'dark' || theme === 'midnight' ? 'dark' : 'light'
    void call('theme', scheme, WINDOW_BACKGROUND[theme])
  }
  applyTheme()
  void call('settings', prefs)
  const prefsChanged = signal<[Prefs]>()
  onShared('settings', (p: Prefs) => {
    prefs = cleanPrefs(p)
    applyTheme()
    prefsChanged.fire(prefs)
  })
  // A new window is about to read the files.
  onShared('flush', () => void flushAll())
  dark.addEventListener('change', applyTheme)
  const startup = { hardwareAcceleration: prefs.hardwareAcceleration, smoothScrolling: prefs.smoothScrolling }

  /* ---------------- Bookmarks and history ---------------- */
  const bookmarksChanged = signal<[ReturnType<Bookmarks['list']>]>()
  // Copies: React compares lists by identity.
  const bookmarks = new Bookmarks('bookmarks.json', (list) => bookmarksChanged.fire([...list]))
  const historyChanged = signal<[]>()
  const history = new History('history.json', info.number, () => historyChanged.fire())

  const downloadsChanged = signal<[Download[], boolean]>()
  const downloads = new Downloads(info.run, downloadsChanged.fire)
  const permissionAsked = signal<[PermissionRequest]>()
  const permissions = new Permissions(() => prefs, permissionAsked.fire)
  const requests = new RequestLog()
  const extensions = new Extensions(info.engine.split(' ')[0])
  const accountChanged = signal<[AccountState]>()
  const account = new Account(accountChanged.fire)
  const profiles = (): Promise<ProfilesState> => call<ProfilesState>('profiles.state')

  const menuOpened = signal<[PageMenuInfo]>()
  on('menu', ({ can, ...m }: AppMenu) => {
    // With spelling suggestions, the engine's menu leaves out undo and redo.
    const also = !!m.misspelledWord
    menuOpened.fire({ ...m, canUndo: also || can.includes('undo'), canRedo: also || can.includes('redo'), canCut: can.includes('cut'), canCopy: can.includes('copy'), canPaste: can.includes('paste') })
    waitForMenu(m.pageId)
  })

  const peeks = new Set<number>()
  const visits = new WeakMap<object, number>()
  watchPages((page, event, d) => {
    if (event === 'did-start-loading') requests.clear(page.pageId)
    if (event === 'closed') requests.drop(page.pageId)
    if ((event === 'did-navigate' || event === 'did-navigate-in-page') && !d.same) {
      const url = page.getURL()
      // Not the pages of Dev Star Office, which is part of the app.
      const keep = !info.private && prefs.saveHistory && isWebUrl(url) && !url.startsWith('https://office.devstar/') && !peeks.has(page.pageId) && !page.closest('.tool-dock, .scrim')
      visits.set(page, keep ? history.add(url, page.getTitle()) : 0)
    }
    const visit = visits.get(page)
    if (!visit) return
    if (event === 'page-title-updated') history.update(visit, { title: String(d.title) })
    if (event === 'page-favicon-updated') history.update(visit, { favicon: (d.favicons as string[])[0] ?? null })
  })

  const closing = signal<['' | 'last' | 'restart']>()
  on('closing', (how: '' | 'last' | 'restart') => {
    closing.fire(how)
    void flushAll().finally(() => call('saved'))
  })
  // The office's window leaves nearly every key to the office.
  void call('keys', info.start.app ? Object.fromEntries(Object.entries(pageKeys()).filter(([, c]) => OFFICE_COMMANDS.includes(c.type))) : pageKeys())

  async function pageAction(id: number, a: PageAction): Promise<unknown> {
    const page = pageById(id)
    if (!page) return null
    const choose = (name: string): Promise<boolean> => call('page.do', id, 'choose', [name])
    switch (a.type) {
      case 'edit':
        if (a.command === 'cut' || a.command === 'copy' || a.command === 'paste') return choose(a.command)
        // Not in the engine's menu: an editing command, as a key would give.
        await call('page.do', id, 'menuClosed', [])
        return call('cdp', id, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', commands: [a.command] })
      case 'copyImageAt':
        return choose('copyImage')
      case 'saveImage':
        // A web picture downloads as any file does; the page itself saves one it made (data:, blob:), as a download too.
        if (isWebUrl(a.url)) return call('download.start', a.url, page.getURL())
        await call('page.do', id, 'menuClosed', [])
        return page.executeJavaScript(SAVE_PICTURE(a.url)).catch(() => false)
      case 'inspect':
        return choose('inspectElement')
      case 'replaceMisspelling':
        // The word is selected: the new one takes its place, and can be undone.
        await call('page.do', id, 'menuClosed', [])
        return call('cdp', id, 'Input.insertText', { text: a.word })
      case 'addToDictionary':
        return call('spelling.learn', a.word)
      case 'download':
        return call('download.start', a.url, page.getURL())
      case 'emulate':
        return emulate(id, a.device)
      case 'capture':
        return page.capture(360)
      case 'devtools':
        return page.openDevTools()
      case 'copyText':
        return call('app.copy', a.text)
      case 'pip':
        return page.executeJavaScript(PIP(a.x, a.y)).catch(() => false)
      case 'peek':
        if (a.on) peeks.add(id)
        else peeks.delete(id)
        return call('page.do', id, 'peek', [a.on])
    }
  }

  return {
    start: { number: info.number, private: info.private, installed: info.installed, ...info.start },
    window: {
      minimize: () => void call('window.minimize'),
      toggleMaximize: () => void call('window.maximize'),
      close: () => void call('window.close'),
      isMaximized: () => call<boolean>('window.isMaximized'),
      onMaximizedChange: (cb) => on('maximized', cb),
      open: (isPrivate, urls = []) => call('window.new', isPrivate, urls),
      openSession: (name) => call('window.session', name),
      moveTab: (pageId, tab, newWindow) => call<boolean>('tab.move', pageId, tab, newWindow),
      ready: () => void call('window.ready'),
      toggleFullScreen: () => void call('window.fullScreen'),
      onFullScreen: (cb) => on('fullScreen', cb),
      onTopEdge: (cb) => on('topEdge', cb),
      onTabs: (cb) => on('tabs', cb),
      onOpenUrls: (cb) => on('openUrls', cb),
      onClosing: closing.add,
      isFirst: () => call<boolean>('window.isFirst'),
      browse: (url) => call('window.browse', url ?? null)
    },
    files: {
      do: <T,>(op: string, args: unknown[]) => call<T>('fs', op, args),
      onPick: (cb) => on('pick', cb),
      answer: (id, paths) => void call('pick.answer', id, paths)
    },
    office: {
      open: (files, part) => call('office.open', files, part ?? null)
    },
    passwords: {
      list: () => call('passwords.list'),
      show: (id) => call<string | null>('passwords.show', id),
      copy: (id) => call<boolean>('passwords.copy', id),
      change: (changes) => call('passwords.change', changes),
      pickFile: () => call<string | null>('app.readFile', 'Passwords saved from another browser', 'CSV|*.csv')
    },
    vpn: {
      state: () => call('vpn.state'),
      pick: () => call<string | null>('vpn.pick'),
      add: (name, text) => call<string | null>('vpn.add', name, text),
      remove: (id) => call('vpn.remove', id),
      rename: (id, name) => call('vpn.rename', id, name),
      connect: (id) => call('vpn.connect', id),
      disconnect: () => call('vpn.disconnect'),
      options: (strict, bypass) => call('vpn.options', strict, bypass),
      where: () => call('vpn.where'),
      onChanged: (cb) => on('vpn', cb)
    },
    updates: {
      check: () => call('update.check'),
      get: (version) => call<boolean>('update.get', version),
      onProgress: (cb) => on('update', cb),
      install: () => call('update.install')
    },
    prefs: {
      get: async () => prefs,
      set: async (change: Partial<Prefs>) => {
        prefs = cleanPrefs({ ...prefs, ...change })
        applyTheme()
        void call('settings', prefs)
        share('settings', prefs)
        prefsSaver.schedule()
        return prefs
      },
      onChanged: prefsChanged.add
    },
    app: {
      info: async () => ({ version: info.version, electron: '', chrome: info.engine, node: '', downloadsPath: info.downloadsPath, startup }),
      relaunch: () => void call('app.relaunch'),
      pickFolder: (start) => call<string | null>('app.pickFolder', start),
      isDefaultBrowser: () => call<boolean>('app.isDefault'),
      makeDefaultBrowser: () => call('app.makeDefault'),
      showProblems: () => call<boolean>('app.crashes')
    },
    history: {
      list: async (q, limit) => history.list(q, limit),
      suggest: async (q, limit) => history.suggest(q, limit),
      top: async (limit) => history.top(limit),
      remove: async (ids) => history.remove(ids),
      clear: async () => history.clear(),
      onChanged: historyChanged.add
    },
    bookmarks: {
      list: async () => [...bookmarks.list()],
      add: async (b) => bookmarks.add(b)!,
      update: async (id, patch) => bookmarks.update(id, patch),
      remove: async (id) => bookmarks.remove(id),
      move: async (id, before) => bookmarks.move(id, before),
      replace: async (list) => bookmarks.replace(list),
      onChanged: bookmarksChanged.add
    },
    downloads: { list: async () => downloads.all(), act: (id, action) => downloads.act(id, action), clear: async () => downloads.clear(), onChanged: downloadsChanged.add },
    permissions: {
      answer: (id, allow, remember) => permissions.answer(id, allow, remember),
      sites: async () => permissions.list(),
      forget: (origin, kind) => permissions.forget(origin, kind),
      onAsk: permissionAsked.add
    },
    profiles: {
      state: profiles,
      open: (id) => call('profiles.open', id),
      create: (name, color) => call('profiles.create', name, color),
      update: async (id, patch) => (await call('profiles.update', id, patch.name ?? null, patch.color ?? null), profiles()),
      remove: async (id) => ({ error: await call<string | null>('profiles.remove', id), state: await profiles() }),
      setShowPicker: async (show) => (await call('profiles.showPicker', show), profiles()),
      manage: () => call('profiles.manage')
    },
    account: {
      state: async () => account.state(),
      signIn: () => account.signIn(),
      chooseClient: () => account.chooseClient(),
      cancel: () => account.cancel(),
      signOut: () => account.signOut(),
      setSync: (on) => account.setSync(on),
      deleteSynced: () => account.deleteSynced(),
      pull: () => account.pull(),
      push: (data, version, upload) => account.push(data, version, upload),
      ask: () => share('sync'),
      onAsked: (cb) => onShared('sync', cb),
      onChanged: accountChanged.add
    },
    tools: {
      requests: async (pageId) => requests.list(pageId),
      clearRequests: async (pageId) => requests.clear(pageId),
      send: sendRequest,
      checkLinks,
      cookies: listCookies,
      setCookie,
      removeCookie,
      clearSite,
      conditions: (pageId, c) => setConditions(pageId, c, requests),
      volume: setVolume,
      extensions: () => extensions.list(),
      addExtension: () => extensions.add(),
      removeExtension: (folder) => extensions.remove(folder),
      addStoreExtension: (link) => extensions.addStore(link),
      updateExtensions: () => extensions.update(),
      openOutside: (url) => call('app.openOutside', url)
    },
    importer: {
      sources: importSources,
      run: async (id, what) => {
        const found = await readImport(id, what)
        return { bookmarks: bookmarks.importMany(found.bookmarks), history: history.importMany(found.history) }
      }
    },
    browser: {
      clearData: async (o) => {
        await call('app.clear', o)
        if (o.history) history.clear()
      },
      suggest: async (query) => {
        const template = prefs.searchSuggestions ? SUGGEST[prefs.searchEngine] : undefined
        const q = query.trim().slice(0, 200)
        if (!template || !q) return []
        try {
          const data = JSON.parse(await call<string>('http.get', template.replace('%s', encodeURIComponent(q)))) as unknown
          const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : []
          return list.filter((s): s is string => typeof s === 'string').slice(0, 8)
        } catch {
          return []
        }
      },
      devServers: () => call('devServers'),
      page: pageAction,
      onOpenTab: (cb) => on('openTab', cb),
      onCommand: (cb) => on('command', cb),
      onPageMenu: menuOpened.add,
      onBlocked: (cb) => on('blocked', cb)
    }
  }
}
