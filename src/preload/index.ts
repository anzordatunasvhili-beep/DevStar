import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type Bookmark, type Command, type Download, type PageMenuInfo, type PermissionRequest, type SonicoApi } from '../shared/api'

function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const call =
  (base: string, name: string) =>
  (...args: unknown[]): Promise<never> =>
    ipcRenderer.invoke(`${base}:${name}`, ...args) as Promise<never>

const api: SonicoApi = {
  window: {
    minimize: () => ipcRenderer.send(IPC.winMinimize),
    toggleMaximize: () => ipcRenderer.send(IPC.winToggleMaximize),
    close: () => ipcRenderer.send(IPC.winClose),
    isMaximized: () => ipcRenderer.invoke(IPC.winIsMaximized),
    onMaximizedChange: (cb) => subscribe<[boolean]>(IPC.winMaximizedChanged, cb)
  },
  prefs: {
    get: () => ipcRenderer.invoke(IPC.prefsGet),
    set: (change) => ipcRenderer.invoke(IPC.prefsSet, change)
  },
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    relaunch: () => ipcRenderer.send(IPC.appRelaunch),
    pickFolder: (start) => ipcRenderer.invoke(IPC.pickFolder, start)
  },
  history: {
    list: call(IPC.history, 'list'),
    suggest: call(IPC.history, 'suggest'),
    top: call(IPC.history, 'top'),
    remove: call(IPC.history, 'remove'),
    clear: call(IPC.history, 'clear'),
    onChanged: (cb) => subscribe<[]>(IPC.historyChanged, cb)
  },
  bookmarks: {
    list: call(IPC.bookmarks, 'list'),
    add: call(IPC.bookmarks, 'add'),
    update: call(IPC.bookmarks, 'update'),
    remove: call(IPC.bookmarks, 'remove'),
    move: call(IPC.bookmarks, 'move'),
    onChanged: (cb) => subscribe<[Bookmark[]]>(IPC.bookmarksChanged, cb)
  },
  downloads: {
    list: call(IPC.downloads, 'list'),
    act: call(IPC.downloads, 'act'),
    clear: call(IPC.downloads, 'clear'),
    onChanged: (cb) => subscribe<[Download[], boolean]>(IPC.downloadsChanged, cb)
  },
  permissions: {
    answer: (id, allow, remember) => ipcRenderer.send(`${IPC.permissions}:answer`, id, allow, remember),
    sites: call(IPC.permissions, 'sites'),
    forget: call(IPC.permissions, 'forget'),
    onAsk: (cb) => subscribe<[PermissionRequest]>(IPC.permissionAsk, cb)
  },
  profiles: {
    state: call(IPC.profiles, 'state'),
    open: call(IPC.profiles, 'open'),
    create: call(IPC.profiles, 'create'),
    update: call(IPC.profiles, 'update'),
    remove: call(IPC.profiles, 'remove'),
    setShowPicker: call(IPC.profiles, 'showPicker'),
    manage: call(IPC.profiles, 'manage')
  },
  importer: {
    sources: call(IPC.importer, 'sources'),
    run: call(IPC.importer, 'run')
  },
  browser: {
    clearData: (options) => ipcRenderer.invoke(IPC.clearData, options),
    suggest: (query) => ipcRenderer.invoke(IPC.suggest, query),
    devServers: () => ipcRenderer.invoke(IPC.devServers),
    page: (pageId, action) => ipcRenderer.invoke(IPC.pageAction, pageId, action),
    onOpenTab: (cb) => subscribe<[string, 'foreground' | 'background' | 'peek']>(IPC.openTab, cb),
    onCommand: (cb) => subscribe<[Command]>(IPC.command, cb),
    onPageMenu: (cb) => subscribe<[PageMenuInfo]>(IPC.pageMenu, cb),
    onBlocked: (cb) => subscribe<[number, number]>(IPC.adblockCount, cb)
  }
}

contextBridge.exposeInMainWorld('sonico', api)
