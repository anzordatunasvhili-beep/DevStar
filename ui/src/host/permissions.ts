import type { PermissionDefault, PermissionKind, PermissionRequest, Prefs, SitePermissions } from '../shared/api'
import { call, on } from './bridge'
import { readJson, Saver } from './files'
import { onShared, share } from './share'

const KINDS: PermissionKind[] = ['camera', 'microphone', 'location', 'notifications']
const PREF: Record<PermissionKind, keyof Prefs> = {
  camera: 'permCamera',
  microphone: 'permMicrophone',
  location: 'permLocation',
  notifications: 'permNotifications'
}

/**
 * Site permissions. A site's own decision wins; without one the default from
 * Settings applies, and "ask" shows a question in the page's tab.
 */
export class Permissions {
  private sites: SitePermissions
  private readonly pending = new Map<number, PermissionRequest>()
  private readonly saver: Saver

  constructor(prefs: () => Prefs, onAsk: (r: PermissionRequest) => void) {
    this.sites = cleanSites((readJson('permissions.json') as { sites?: unknown } | null)?.sites)
    this.saver = new Saver('permissions.json', () => ({ sites: this.sites }))
    onShared('permissions', (sites: SitePermissions) => (this.sites = sites))
    on('permission', (q: { id: number; pageId: number; origin: string; kind: PermissionKind | '' }) => {
      // The page left: the question goes.
      if (!q.kind) {
        if (this.pending.delete(q.id)) onAsk({ id: q.id, pageId: q.pageId, origin: q.origin, kinds: [] })
        return
      }
      const own = this.sites[q.origin]?.[q.kind]
      const decision = own ?? (prefs()[PREF[q.kind]] as PermissionDefault)
      if (decision !== 'ask') return void call('permission.answer', q.id, decision === 'allow', !!own)
      const request: PermissionRequest = { id: q.id, pageId: q.pageId, origin: q.origin, kinds: [q.kind] }
      this.pending.set(q.id, request)
      onAsk(request)
    })
  }

  answer(id: number, allow: boolean, remember: boolean): void {
    const p = this.pending.get(id)
    if (!p) return
    this.pending.delete(id)
    if (remember) {
      this.sites = { ...this.sites, [p.origin]: { ...this.sites[p.origin], ...Object.fromEntries(p.kinds.map((k) => [k, allow ? 'allow' : 'block'])) } }
      this.changed()
    }
    void call('permission.answer', id, allow, remember)
  }

  private changed(): void {
    this.saver.schedule()
    share('permissions', this.sites)
  }

  list(): SitePermissions {
    return this.sites
  }

  async forget(origin: string, kind?: PermissionKind): Promise<SitePermissions> {
    const { [origin]: site, ...rest } = this.sites
    const left = Object.entries(site ?? {}).filter(([k]) => kind && k !== kind)
    this.sites = left.length ? { ...rest, [origin]: Object.fromEntries(left) } : rest
    this.changed()
    // The engine keeps remembered answers too.
    for (const k of kind ? [kind] : KINDS) await call('permission.forget', origin, k)
    return this.sites
  }
}

function cleanSites(input: unknown): SitePermissions {
  const out: SitePermissions = {}
  for (const [origin, value] of Object.entries(input && typeof input === 'object' ? input : {})) {
    if (!/^https?:\/\//.test(origin) || !value || typeof value !== 'object') continue
    const site: SitePermissions[string] = {}
    for (const k of KINDS) {
      const v = (value as Record<string, unknown>)[k]
      if (v === 'allow' || v === 'block') site[k] = v
    }
    if (Object.keys(site).length) out[origin] = site
  }
  return out
}
