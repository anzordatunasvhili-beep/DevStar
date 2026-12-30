import { isWebUrl, type ApiRequest, type ApiResponse, type Emulation, type ExtensionInfo, type LinkCheck, type PageConditions, type PageRequest, type SiteCookie } from '../shared/api'
import { call, on } from './bridge'
import { readJson, Saver } from './files'
import { onShared, share } from './share'
import { pageById } from './page'

/* What the tools panel and device mode need of the engine, over the DevTools protocol. */

/** Sends a DevTools command to a page; 0 is a hidden page with the same cookies and storage. */
const cdp = <T = unknown>(pageId: number, method: string, params: object = {}): Promise<T> => call<T>('cdp', pageId, method, params)

/* ---------------- Requests a page makes ---------------- */

const MAX_REQUESTS = 200
const MAX_BODY = 200_000

interface NetEvent {
  requestId: string
  request?: { method: string; url: string; headers: Record<string, string>; postData?: string }
  response?: { status: number; mimeType: string; headers: Record<string, string> }
  timestamp: number
  errorText?: string
  loaderId?: string
}

/**
 * The fetch and XHR calls of the pages the API tester looks at, in memory only
 * (they can hold sign-in tokens).
 */
export class RequestLog {
  private readonly pages = new Map<number, { list: PageRequest[]; ids: Map<string, { r: PageRequest; at: number }> }>()
  private nextId = 1

  constructor() {
    on('net', (pageId: number, name: string, e: NetEvent) => this.heard(pageId, name, e))
  }

  watches(pageId: number): boolean {
    return this.pages.has(pageId)
  }

  list(pageId: number): PageRequest[] {
    const page = this.pages.get(pageId)
    if (page) return page.list.map((r) => ({ ...r }))
    if (!pageById(pageId)) return []
    this.pages.set(pageId, { list: [], ids: new Map() })
    void call('page.do', pageId, 'watch', [])
      .then(() => cdp(pageId, 'Network.enable', { maxPostDataSize: MAX_BODY }))
      .catch(() => this.pages.delete(pageId))
    return []
  }

  /** The list starts again: a new page, or asked to. */
  clear(pageId: number): void {
    const page = this.pages.get(pageId)
    if (page) Object.assign(page, { list: [], ids: new Map() })
  }

  drop(pageId: number): void {
    this.pages.delete(pageId)
  }

  private heard(pageId: number, name: string, e: NetEvent): void {
    const page = this.pages.get(pageId)
    if (!page) return
    const known = page.ids.get(e.requestId)
    if (name === 'requestWillBeSent' && e.request && isWebUrl(e.request.url)) {
      // A redirect comes back with the same id: it replaces the first try.
      if (known) page.list.splice(page.list.indexOf(known.r), 1)
      const r: PageRequest = { id: this.nextId++, method: e.request.method, url: e.request.url, headers: e.request.headers, body: (e.request.postData ?? '').slice(0, MAX_BODY), started: Date.now(), ms: null, status: null, type: '', error: '' }
      page.ids.set(e.requestId, { r, at: e.timestamp })
      page.list.push(r)
      if (page.list.length > MAX_REQUESTS) page.list.splice(0, page.list.length - MAX_REQUESTS)
    }
    if (!known) return
    const ms = Math.max(0, Math.round((e.timestamp - known.at) * 1000))
    if (name === 'responseReceived' && e.response) Object.assign(known.r, { status: e.response.status, type: e.response.mimeType, ms })
    if (name === 'loadingFinished') known.r.ms = ms
    if (name === 'loadingFailed') Object.assign(known.r, { error: e.errorText || 'Failed', ms })
  }
}

/* ---------------- Sending a request ---------------- */

/** Set by the network stack; sending a copied value breaks the request. */
const OWN_HEADERS = /^(host|content-length|connection|accept-encoding|cookie|sec-.*)$/i

interface Answer {
  status: number
  statusText: string
  size: number
  headers: [string, string][]
  body: string
  error: string
}

/** Sends a request and follows its redirects. Cookies and the authorization go only to the sites they belong to. */
async function send(method: string, url: string, headers: [string, string][], body: string, cookies: boolean, timeout: number): Promise<Answer> {
  for (let hop = 0; ; hop++) {
    const own = cookies ? (await listCookies(url)).map((c) => `${c.name}=${c.value}`).join('; ') : ''
    const all = own ? [...headers, ['Cookie', own]] : headers
    const res = await call<Answer>('http.send', { method, url, headers: all, body, timeout })
    const to = res.error || res.status < 300 || res.status >= 400 ? undefined : res.headers.find(([k]) => k === 'location')?.[1]
    if (!to || !URL.canParse(to, url)) return res
    if (hop === 20) return { ...res, error: 'Too many redirects' }
    const next = new URL(to, url)
    if (next.origin !== new URL(url).origin) headers = headers.filter(([k]) => !/^authorization$/i.test(k))
    if (res.status === 303 || (res.status < 303 && method === 'POST')) {
      if (method !== 'HEAD') method = 'GET'
      body = ''
      headers = headers.filter(([k]) => !/^content-/i.test(k))
    }
    url = next.href
  }
}

export async function sendRequest(r: ApiRequest): Promise<ApiResponse> {
  const started = performance.now()
  const method = String(r.method || 'GET').toUpperCase()
  const headers = (r.headers ?? []).map(([k, v]): [string, string] => [k.trim(), String(v)]).filter(([k]) => k && !OWN_HEADERS.test(k))
  if (!headers.some(([k]) => /^user-agent$/i.test(k))) headers.push(['User-Agent', navigator.userAgent])
  if (!headers.some(([k]) => /^accept$/i.test(k))) headers.push(['Accept', '*/*'])
  const res = await send(method, r.url, headers, method === 'GET' || method === 'HEAD' ? '' : r.body, r.cookies, 60_000).catch((e: Error) => ({ error: e.message }) as Answer)
  const ms = Math.round(performance.now() - started)
  if (res.error) return { ok: false, status: 0, statusText: '', ms, size: 0, headers: [], body: '', error: res.error === 'timeout' ? 'No answer after 60 seconds' : res.error }
  return { ...res, ok: res.status >= 200 && res.status < 300, ms }
}

/** Whether links still work. Asks for the headers only, a few at a time, without cookies so nothing happens on your account. */
export async function checkLinks(urls: unknown): Promise<LinkCheck[]> {
  const todo = [...new Set(Array.isArray(urls) ? urls.filter(isWebUrl) : [])].slice(0, 100)
  const out: LinkCheck[] = []
  const worker = async (): Promise<void> => {
    for (let url = todo.shift(); url; url = todo.shift()) {
      const res = await send('HEAD', url, [['User-Agent', navigator.userAgent], ['Accept', '*/*']], '', false, 10_000).catch(() => null)
      out.push({ url, status: res && !res.error ? res.status : 0 })
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return out
}

/* ---------------- Cookies and site data ---------------- */

interface EngineCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: number
  httpOnly: boolean
  secure: boolean
  session: boolean
  sameSite?: 'Strict' | 'Lax' | 'None'
}
const SAME_SITE = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' } as const

export async function listCookies(url: string): Promise<SiteCookie[]> {
  if (!isWebUrl(url)) return []
  const { cookies } = await cdp<{ cookies: EngineCookie[] }>(0, 'Network.getCookies', { urls: [url] })
  return cookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    hostOnly: !c.domain.startsWith('.'),
    path: c.path,
    secure: c.secure,
    httpOnly: c.httpOnly,
    sameSite: c.sameSite ? SAME_SITE[c.sameSite] : 'unspecified',
    expires: c.session ? null : c.expires
  }))
}

export async function setCookie(url: string, c: SiteCookie): Promise<void> {
  if (!isWebUrl(url)) return
  const sameSite = c.sameSite === 'unspecified' ? undefined : c.sameSite === 'strict' ? 'Strict' : c.sameSite === 'lax' ? 'Lax' : 'None'
  const { success } = await cdp<{ success: boolean }>(0, 'Network.setCookie', {
    url,
    name: String(c.name),
    value: String(c.value),
    // A cookie for this host only has no domain; naming one would widen it to subdomains.
    ...(c.hostOnly || !c.domain ? {} : { domain: c.domain }),
    path: c.path || '/',
    secure: c.secure,
    httpOnly: c.httpOnly,
    ...(sameSite ? { sameSite } : {}),
    ...(c.expires === null ? {} : { expires: c.expires })
  })
  if (!success) throw new Error('The browser refused this cookie.')
}

export async function removeCookie(url: string, name: string): Promise<void> {
  for (const c of await listCookies(url)) if (c.name === name) await cdp(0, 'Network.deleteCookies', { name, domain: c.domain, path: c.path })
}

export async function clearSite(url: string): Promise<void> {
  if (!isWebUrl(url)) return
  await cdp(0, 'Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'all' })
  for (const c of await listCookies(url)) await cdp(0, 'Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path })
}

/* ---------------- Conditions: slow network, offline, dark mode, time zone ---------------- */

/** Bytes per second and ms, as in Chrome's DevTools. */
const SPEEDS: Record<PageConditions['network'], { offline: boolean; latency: number; down: number; up: number }> = {
  full: { offline: false, latency: 0, down: -1, up: -1 },
  fast4g: { offline: false, latency: 60, down: 1_000_000, up: 190_000 },
  slow4g: { offline: false, latency: 560, down: 180_000, up: 84_000 },
  '3g': { offline: false, latency: 2000, down: 50_000, up: 50_000 },
  offline: { offline: true, latency: 0, down: 0, up: 0 }
}

/** Applies conditions to one page until they are changed or the tab closes; false when the page cannot take them. */
export async function setConditions(pageId: number, c: PageConditions, requests: RequestLog): Promise<boolean> {
  const net = SPEEDS[c?.network] ?? SPEEDS.full
  const features = [
    ...(c.colorScheme ? [{ name: 'prefers-color-scheme', value: c.colorScheme }] : []),
    ...(c.reducedMotion ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [])
  ]
  try {
    await cdp(pageId, 'Network.enable', { maxPostDataSize: MAX_BODY })
    await cdp(pageId, 'Network.emulateNetworkConditions', { offline: net.offline, latency: net.latency, downloadThroughput: net.down, uploadThroughput: net.up })
    await cdp(pageId, 'Network.setCacheDisabled', { cacheDisabled: c.noCache === true })
    await cdp(pageId, 'Emulation.setEmulatedMedia', { media: c.print ? 'print' : '', features })
    await cdp(pageId, 'Emulation.setTimezoneOverride', { timezoneId: String(c.timezone || '') })
    if (net === SPEEDS.full && !c.noCache && !requests.watches(pageId)) await cdp(pageId, 'Network.disable')
    return true
  } catch {
    return false
  }
}

/* ---------------- Device mode ---------------- */

/** The user agent each page claims in device mode. */
const agents = new Map<number, string>()

export async function emulate(pageId: number, e: Emulation | null): Promise<void> {
  const el = pageById(pageId)
  el?.classList.toggle('device', !!e)
  if (el) Object.assign(el.style, e ? { width: `${Math.floor(e.width * e.scale)}px`, height: `${Math.floor(e.height * e.scale)}px` } : { width: '', height: '' })
  if (e) {
    const num = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, Number(v) || min))
    const [width, height] = [Math.round(num(e.width, 50, 10_000)), Math.round(num(e.height, 50, 10_000))]
    const landscape = width > height
    await cdp(pageId, 'Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: num(e.dpr, 0.5, 5),
      mobile: e.mobile,
      scale: num(e.scale, 0.1, 4),
      screenWidth: width,
      screenHeight: height,
      ...(e.mobile ? { screenOrientation: { type: landscape ? 'landscapePrimary' : 'portraitPrimary', angle: landscape ? 90 : 0 } } : {})
    })
  } else await cdp(pageId, 'Emulation.clearDeviceMetricsOverride')
  const mobile = e?.mobile === true
  await cdp(pageId, 'Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 })
  await cdp(pageId, 'Emulation.setEmitTouchEventsForMouse', { enabled: mobile, configuration: mobile ? 'mobile' : 'desktop' })
  const agent = e?.userAgent ?? ''
  if (agent === (agents.get(pageId) ?? '')) return
  agents.set(pageId, agent)
  await cdp(pageId, 'Emulation.setUserAgentOverride', { userAgent: agent })
  el?.reload()
}

/* ---------------- Volume ---------------- */

/**
 * Sets the loudness of a page's players (100 = as the site plays them). Above 100
 * the sound goes through an amplifier in the page; that only works for players the
 * browser lets the page read (a file from another site would turn silent), so
 * those are left at normal volume and counted as `skipped`.
 */
const VOLUME_SCRIPT = (percent: number): string => `(() => {
  const gain = ${percent} / 100
  const w = window
  const store = (w.__devstarAudio ??= { ctx: null, nodes: new WeakMap() })
  let boosted = 0, skipped = 0
  for (const el of document.querySelectorAll('video, audio')) {
    let node = store.nodes.get(el)
    if (!node && gain > 1) {
      const src = el.currentSrc || el.src
      const readable = !!el.srcObject || src.startsWith('blob:') || src.startsWith('data:') || el.crossOrigin !== null || (src && new URL(src, location.href).origin === location.origin)
      if (!readable || !src && !el.srcObject) { skipped++; continue }
      try {
        store.ctx ??= new AudioContext()
        const source = store.ctx.createMediaElementSource(el)
        node = store.ctx.createGain()
        source.connect(node).connect(store.ctx.destination)
        store.nodes.set(el, node)
      } catch { skipped++; continue }
    }
    if (node) { node.gain.value = gain; void store.ctx.resume() }
    else el.volume = Math.min(1, gain)
    boosted++
  }
  return { boosted, skipped }
})()`

export async function setVolume(pageId: number, percent: number): Promise<{ boosted: number; skipped: number }> {
  const p = Math.max(0, Math.min(600, Math.round(Number(percent) || 0)))
  const all = await call<({ boosted: number; skipped: number } | null)[]>('page.do', pageId, 'runAll', [VOLUME_SCRIPT(p)])
  return (all ?? []).reduce<{ boosted: number; skipped: number }>((sum, r) => ({ boosted: sum.boosted + (r?.boosted ?? 0), skipped: sum.skipped + (r?.skipped ?? 0) }), { boosted: 0, skipped: 0 })
}

/* ---------------- Extensions ---------------- */

interface Known {
  folder: string
  id: string
  name: string
  version: string
  /** From the Chrome Web Store: can be updated. */
  store?: boolean
}

/** The id in a Chrome Web Store link, or the id itself. */
const storeId = (text: string): string => /(?:^|\/)([a-p]{32})(?:[/?#]|$)/.exec(text.trim())?.[1] ?? ''

/** Unpacked extensions the person added. The engine keeps them; the file remembers their folders. */
export class Extensions {
  private known: Known[]
  private readonly saver: Saver
  private readonly ready: Promise<void>

  constructor(private readonly engine: string) {
    onShared('extensions', (known: Known[]) => (this.known = known))
    const saved = readJson('extensions.json')
    const list = Array.isArray(saved) ? (saved as unknown[]) : []
    this.known = list.filter((e): e is Known => !!e && typeof (e as Known).folder === 'string')
    this.saver = new Saver('extensions.json', () => this.known, 0)
    // The Electron version kept only the folders: those are added once.
    const folders = list.filter((e): e is string => typeof e === 'string')
    this.ready = this.addOld(folders)
  }

  private async addOld(folders: string[]): Promise<void> {
    for (const f of folders) if (await this.put(f)) this.known.push({ folder: f, id: '', name: f, version: '' })
    if (folders.length) await this.save()
  }

  async list(): Promise<ExtensionInfo[]> {
    await this.ready
    if (!this.known.length) return []
    const loaded = await call<{ id: string; name: string }[]>('extension.list')
    return Promise.all(
      this.known.map(async (k) => ({
        folder: k.folder,
        id: k.id,
        name: loaded.find((e) => e.id === k.id)?.name ?? k.name,
        version: k.version,
        store: !!k.store,
        loaded: loaded.some((e) => e.id === k.id),
        ...(await call<{ popup: string; options: string; icon: string }>('extension.popup', k.folder))
      }))
    )
  }

  async add(): Promise<string> {
    const folder = await call<string | null>('app.pickFolder', '')
    if (!folder) return ''
    if (!(await call<boolean>('file.exists', `${folder}\\manifest.json`))) return 'That folder has no manifest.json. Pick the folder of an unpacked extension.'
    const problem = await this.put(folder)
    await this.save()
    return problem
  }

  /** Adds (or updates) one from the Chrome Web Store, by its link or id. */
  async addStore(text: string): Promise<string> {
    const id = storeId(text)
    if (!id) return 'That is not a link to an extension in the Chrome Web Store.'
    await this.ready
    const old = this.known.find((k) => k.id === id)
    try {
      const problem = await this.put(await call<string>('extension.store', id), true)
      if (!problem && old) await call('extension.discard', old.folder)
      await this.save()
      return problem
    } catch (e) {
      return (e as Error).message
    }
  }

  /** Updates those from the store that have a newer version; gives their names. */
  async update(): Promise<string[]> {
    await this.ready
    const names: string[] = []
    for (const k of this.known.filter((x) => x.store)) {
      const ask = `https://clients2.google.com/service/update2/crx?response=updatecheck&acceptformat=crx3&prodversion=${this.engine}&x=id%3D${k.id}%26v%3D${k.version}%26uc`
      const answer = await call<string>('http.get', ask).catch(() => '')
      const version = /<updatecheck[^>]*\bversion="([\d.]+)"/.exec(answer)?.[1]
      if (version && version !== k.version && !(await this.addStore(k.id))) names.push(k.name)
    }
    return names
  }

  private async save(): Promise<void> {
    await this.saver.flush()
    share('extensions', this.known)
  }

  private async put(folder: string, store = false): Promise<string> {
    try {
      const e = await call<{ id: string; name: string; version: string }>('extension.add', folder)
      this.known = [...this.known.filter((k) => k.folder !== folder && k.id !== e.id), { folder, ...e, ...(store ? { store } : {}) }]
      return ''
    } catch (err) {
      return (err as Error).message
    }
  }

  async remove(folder: string): Promise<void> {
    const k = this.known.find((x) => x.folder === folder)
    if (k?.id) await call('extension.remove', k.id)
    if (k?.store) await call('extension.discard', k.folder)
    this.known = this.known.filter((x) => x !== k)
    await this.save()
  }
}
