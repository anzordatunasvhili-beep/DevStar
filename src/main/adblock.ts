import { ElectronBlocker, fromElectronDetails } from '@ghostery/adblocker-electron'
import { net, webContents as allContents, type WebContents } from 'electron'
import { statSync, unlinkSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { IPC } from '../shared/api'

/** The filter lists are fetched again after this long. */
const MAX_AGE = 7 * 86_400_000

/**
 * Blocks ads and trackers by their addresses (EasyList, EasyPrivacy and
 * friends, prebuilt by Ghostery). Only network requests are blocked; page
 * styles are left alone, so no script is added to pages.
 *
 * Electron allows one onBeforeRequest listener per session, so this does not
 * install its own: main's listener asks `check`.
 */
export class AdBlock {
  private blocker: ElectronBlocker | null = null
  private loading: Promise<void> | null = null
  private readonly counts = new Map<number, number>()
  private readonly timers = new Map<number, NodeJS.Timeout>()
  private readonly watched = new Set<number>()

  constructor(
    private readonly cacheFile: string,
    private readonly enabled: () => boolean,
    private readonly allowed: () => string[]
  ) {}

  /** Loads the lists (from the cache when fresh). Safe to call again. */
  load(): Promise<void> {
    if (this.blocker) return Promise.resolve()
    this.loading ??= (async () => {
      try {
        if (Date.now() - statSync(this.cacheFile).mtimeMs > MAX_AGE) unlinkSync(this.cacheFile)
      } catch {
        // No cache yet.
      }
      this.blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking((url) => net.fetch(url), {
        path: this.cacheFile,
        read: async (p) => new Uint8Array(await readFile(p)),
        write: (p, data) => writeFile(p, data)
      })
    })().catch((err: Error) => {
      console.log('[adblock] lists not loaded:', err.message)
      this.loading = null
    })
    return this.loading ?? Promise.resolve()
  }

  get ready(): boolean {
    return this.blocker !== null
  }

  /** What to do with a request: nothing, cancel it, or answer it with a harmless stand-in. */
  check(details: Electron.OnBeforeRequestListenerDetails): Electron.CallbackResponse | null {
    if (!this.blocker || !this.enabled() || details.resourceType === 'mainFrame') return null
    if (!/^(https?|wss?):/i.test(details.url)) return null
    const page = details.webContents ?? (details.webContentsId ? allContents.fromId(details.webContentsId) : undefined)
    if (page && this.isAllowed(page.getURL())) return null
    const { match, redirect } = this.blocker.match(fromElectronDetails(details))
    if (!match && !redirect) return null
    if (page) this.count(page)
    return redirect ? { redirectURL: redirect.dataUrl } : { cancel: true }
  }

  /** Requests blocked on the page a tab shows now. */
  countFor(pageId: number): number {
    return this.counts.get(pageId) ?? 0
  }

  private isAllowed(url: string): boolean {
    let host: string
    try {
      host = new URL(url).hostname.replace(/^www\./, '')
    } catch {
      return false
    }
    return this.allowed().some((a) => host === a || host.endsWith(`.${a}`))
  }

  private count(page: WebContents): void {
    const id = page.id
    this.watch(page)
    this.counts.set(id, (this.counts.get(id) ?? 0) + 1)
    if (!this.timers.has(id)) this.timers.set(id, setTimeout(() => this.report(id), 300))
  }

  private report(id: number): void {
    this.timers.delete(id)
    const host = allContents.fromId(id)?.hostWebContents
    if (host && !host.isDestroyed()) host.send(IPC.adblockCount, id, this.counts.get(id) ?? 0)
  }

  /** The count starts again with each new page. */
  private watch(page: WebContents): void {
    if (this.watched.has(page.id)) return
    const id = page.id
    this.watched.add(id)
    page.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return
      this.counts.set(id, 0)
      this.report(id)
    })
    page.once('destroyed', () => {
      this.watched.delete(id)
      this.counts.delete(id)
      clearTimeout(this.timers.get(id))
      this.timers.delete(id)
    })
  }
}
