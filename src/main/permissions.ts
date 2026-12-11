import { webContents as allContents, type Session, type WebContents } from 'electron'
import { IPC, type PermissionDefault, type PermissionKind, type PermissionRequest, type Prefs, type SitePermissions } from '../shared/api'
import { readJson, Saver } from './jsonFile'

const KINDS: PermissionKind[] = ['camera', 'microphone', 'location', 'notifications']
const PREF: Record<PermissionKind, keyof Prefs> = {
  camera: 'permCamera',
  microphone: 'permMicrophone',
  location: 'permLocation',
  notifications: 'permNotifications'
}
/** Always fine: going full screen, copying to the clipboard, locking the mouse (games). */
const ALWAYS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock'])

interface Pending extends PermissionRequest {
  done: (allow: boolean) => void
}

/**
 * Site permissions. A site's own decision wins; without one the default from
 * Settings applies, and "ask" shows a question in the page's tab.
 */
export class Permissions {
  private sites: SitePermissions = {}
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  private readonly saver: Saver
  private readonly watched = new Set<number>()

  constructor(
    file: string,
    private readonly prefs: () => Prefs
  ) {
    const data = readJson(file) as { sites?: unknown } | null
    if (data?.sites && typeof data.sites === 'object') this.sites = cleanSites(data.sites)
    this.saver = new Saver(file, () => ({ sites: this.sites }))
  }

  attach(s: Session): void {
    s.setPermissionRequestHandler((wc, permission, callback, details) => {
      const media = (details as { mediaTypes?: string[] }).mediaTypes ?? []
      this.request(wc, permission, media, (details as { requestingUrl?: string }).requestingUrl ?? wc.getURL(), callback)
    })
    s.setPermissionCheckHandler((_wc, permission, origin, details) => {
      if (ALWAYS.has(permission)) return true
      const type = (details as { mediaType?: string }).mediaType
      const kinds = kindsFor(permission, type && type !== 'unknown' ? [type] : [])
      return kinds.length > 0 && kinds.every((k) => this.decision(originOf(origin), k) === 'allow')
    })
  }

  answer(id: number, allow: boolean, remember: boolean): void {
    const p = this.pending.get(id)
    if (!p) return
    this.pending.delete(id)
    if (remember) {
      const site = (this.sites[p.origin] ??= {})
      for (const k of p.kinds) site[k] = allow ? 'allow' : 'block'
      this.saver.schedule()
    }
    p.done(allow)
  }

  list(): SitePermissions {
    return this.sites
  }

  forget(origin: string, kind?: PermissionKind): SitePermissions {
    if (kind && this.sites[origin]) {
      delete this.sites[origin][kind]
      if (!Object.keys(this.sites[origin]).length) delete this.sites[origin]
    } else delete this.sites[origin]
    this.saver.schedule()
    return this.sites
  }

  flush(): Promise<void> {
    return this.saver.flush()
  }

  /** Writes now (on quit). */
  flushSync(): void {
    this.saver.flushSync()
  }

  private decision(origin: string, kind: PermissionKind): PermissionDefault {
    return this.sites[origin]?.[kind] ?? (this.prefs()[PREF[kind]] as PermissionDefault)
  }

  private request(wc: WebContents, permission: string, media: string[], url: string, callback: (allow: boolean) => void): void {
    if (ALWAYS.has(permission)) return callback(true)
    const kinds = kindsFor(permission, media)
    const origin = originOf(url)
    if (!kinds.length || !origin) return callback(false)
    const decisions = kinds.map((k) => this.decision(origin, k))
    if (decisions.includes('block')) return callback(false)
    const ask = kinds.filter((_k, i) => decisions[i] === 'ask')
    if (!ask.length) return callback(true)
    const host = wc.hostWebContents
    if (!host || host.isDestroyed()) return callback(false)

    const p: Pending = { id: this.nextId++, pageId: wc.id, origin, kinds: ask, done: callback }
    this.pending.set(p.id, p)
    this.watch(wc)
    host.send(IPC.permissionAsk, { id: p.id, pageId: p.pageId, origin, kinds: ask } satisfies PermissionRequest)
  }

  /** A page that leaves or closes takes its questions with it. */
  private watch(wc: WebContents): void {
    if (this.watched.has(wc.id)) return
    this.watched.add(wc.id)
    const id = wc.id
    const withdraw = (): void => {
      for (const p of [...this.pending.values()]) {
        if (p.pageId !== id) continue
        this.pending.delete(p.id)
        p.done(false)
        const host = allContents.fromId(id)?.hostWebContents
        if (host && !host.isDestroyed()) host.send(IPC.permissionAsk, { id: p.id, pageId: id, origin: p.origin, kinds: [] } satisfies PermissionRequest)
      }
    }
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) withdraw()
    })
    wc.once('destroyed', () => {
      withdraw()
      this.watched.delete(id)
    })
  }
}

function kindsFor(permission: string, media: string[]): PermissionKind[] {
  if (permission === 'media') {
    const kinds = media.map((t) => (t === 'video' ? 'camera' : t === 'audio' ? 'microphone' : null))
    return kinds.includes(null) ? [] : [...new Set(kinds as PermissionKind[])]
  }
  if (permission === 'geolocation') return ['location']
  if (permission === 'notifications') return ['notifications']
  return []
}

function originOf(url: string): string {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : ''
  } catch {
    return ''
  }
}

function cleanSites(input: object): SitePermissions {
  const out: SitePermissions = {}
  for (const [origin, value] of Object.entries(input)) {
    if (!originOf(origin) || !value || typeof value !== 'object') continue
    const site: SitePermissions[string] = {}
    for (const k of KINDS) {
      const v = (value as Record<string, unknown>)[k]
      if (v === 'allow' || v === 'block') site[k] = v
    }
    if (Object.keys(site).length) out[origin] = site
  }
  return out
}
