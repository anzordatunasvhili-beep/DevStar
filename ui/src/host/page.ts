import { call, on } from './bridge'

/**
 * <dev-page>: a web page in the interface. The page itself is a WebView2 of the app,
 * under the interface; this element says where it shows and passes on what is asked of
 * it and what happens in it, with the names Electron's <webview> had.
 */

interface PageState {
  url: string
  title: string
  back: boolean
  forward: boolean
  audible: boolean
  muted: boolean
}

const pages = new Map<number, DevPage>()
let nextPage = 1

/** Hears every page's events (for the history). */
type Watcher = (page: DevPage, event: string, detail: Record<string, unknown>) => void
const watchers = new Set<Watcher>()
export const watchPages = (w: Watcher): void => void watchers.add(w)

export class DevPage extends HTMLElement {
  readonly pageId = nextPage++
  private start = ''
  /** Names a page that comes from another window: it is taken over instead of made. */
  adopt: string | null = null
  private made = false
  private s: PageState = { url: '', title: '', back: false, forward: false, audible: false, muted: false }

  get src(): string {
    return this.start
  }

  set src(url: string) {
    this.start = url
    if (this.made && url) void this.loadURL(url)
  }

  connectedCallback(): void {
    if (this.made) return
    this.made = true
    pages.set(this.pageId, this)
    void this.begin()
  }

  private async begin(): Promise<void> {
    if (this.adopt && (await call<boolean>('page.adopt', this.pageId, this.adopt).catch(() => false))) return
    void call('page.new', this.pageId).catch((e: Error) => console.error('Page did not start:', e.message))
    if (this.start) void this.loadURL(this.start)
  }

  disconnectedCallback(): void {
    // Moved within the interface, or really gone?
    queueMicrotask(() => {
      if (this.isConnected || !this.made) return
      this.made = false
      pages.delete(this.pageId)
      void call('page.close', this.pageId)
      for (const w of watchers) w(this, 'closed', {})
    })
  }

  private act<T = void>(what: string, ...args: unknown[]): Promise<T> {
    return call<T>('page.do', this.pageId, what, args)
  }

  /** Something happened in the page. */
  receive(name: string, detail: Record<string, unknown> | null, state: PageState): void {
    this.s = state
    let event = name
    let d = detail ?? {}
    // An address change without a new document: an app's own navigation.
    if (name === 'source') {
      if (d.newDocument) return
      event = 'did-navigate-in-page'
      d = { isMainFrame: true, url: state.url }
    }
    // Back and forward became possible (or not): the interface reads them with the address.
    if (name === 'state') {
      event = 'did-navigate-in-page'
      d = { isMainFrame: true, url: state.url, same: true }
    }
    if (name === 'did-navigate') d = { url: state.url }
    for (const w of watchers) w(this, event, d)
    this.dispatchEvent(Object.assign(new Event(event), d))
  }

  loadURL(url: string): Promise<void> {
    return this.act('load', url)
  }
  getURL(): string {
    return this.s.url
  }
  getTitle(): string {
    return this.s.title
  }
  canGoBack(): boolean {
    return this.s.back
  }
  canGoForward(): boolean {
    return this.s.forward
  }
  goBack(): void {
    void this.act('back')
  }
  goForward(): void {
    void this.act('forward')
  }
  reload(): void {
    void this.act('reload')
  }
  stop(): void {
    void this.act('stop')
  }
  override focus(): void {
    void this.act('focus')
  }
  setZoomFactor(factor: number): void {
    void this.act('zoom', factor)
  }
  getWebContentsId(): number {
    return this.pageId
  }
  executeJavaScript(code: string): Promise<unknown> {
    return this.act('run', code)
  }
  findInPage(text: string, o: { forward?: boolean; findNext?: boolean; matchCase?: boolean } = {}): number {
    void this.act('find', text, o.forward ?? true, o.findNext ?? false, o.matchCase ?? false)
    return 0
  }
  stopFindInPage(): void {
    void this.act('stopFind')
  }
  setAudioMuted(muted: boolean): void {
    void this.act('mute', muted)
  }
  isAudioMuted(): boolean {
    return this.s.muted
  }
  isCurrentlyAudible(): boolean {
    return this.s.audible
  }
  capture(width: number): Promise<string | null> {
    return this.act('capture', width)
  }
  openDevTools(): void {
    void this.act('devtools')
  }
}

export const pageById = (id: number): DevPage | undefined => pages.get(id)

/* ---------------- Where pages show ---------------- */

/** What can lie over a page, and cover all of it or only its own box. */
const OVER = '.wide .titlebar.shown, .popover, .dropdown-list, .menu, .ctx-menu, .suggestions, .group-editor, .tab-preview, .reader, .page-message, .splash, .scrim > *'

/** Of those, the ones that float over a page: their shadow falls on it. */
const FLOATING = '.popover, .dropdown-list, .menu, .ctx-menu, .suggestions, .group-editor, .tab-preview'
const SHADOW = 48

const px = (n: number): number => Math.round(n * 100) / 100
let last = ''
/** A picture of each page for behind a dialog, taken when one opens. */
const frozen = new Map<DevPage, 'asked' | 'ready'>()

function freeze(scrim: boolean, shown: DevPage[]): boolean {
  if (!scrim) {
    for (const p of frozen.keys()) p.style.backgroundImage = ''
    frozen.clear()
    return false
  }
  for (const p of shown) {
    if (frozen.has(p)) continue
    frozen.set(p, 'asked')
    void p
      .capture(0)
      .catch(() => null)
      .then((picture) => {
        if (!frozen.has(p)) return
        if (picture) Object.assign(p.style, { backgroundImage: `url(${picture})`, backgroundSize: '100% 100%' })
        // A moment for the picture to be drawn before the page goes under it.
        requestAnimationFrame(() => requestAnimationFrame(() => frozen.has(p) && frozen.set(p, 'ready')))
      })
  }
  return shown.every((p) => frozen.get(p) === 'ready')
}

/**
 * The interface is see-through where a page shows, so round corners and shadows blend
 * with the page: the window's background gets a hole for each card with a page, and
 * what holds the page inside the card has a background only above it (--through).
 */
const through = new Map<HTMLElement, number>()
function seeThrough(pages: DevPage[]): void {
  const now = new Map<HTMLElement, number>()
  const holes = new Map<HTMLElement, string>()
  for (const p of pages) {
    const card = p.closest<HTMLElement>('.card')
    const top = p.getBoundingClientRect().y
    for (let el = p.parentElement; card && el; el = el === card ? null : el.parentElement) {
      const above = Math.max(0, px(top - el.getBoundingClientRect().y - el.clientTop))
      now.set(el, Math.min(above, now.get(el) ?? above))
    }
    if (!card || holes.has(card)) continue
    // To the middle of the card's border, which hides the edge.
    const c = card.getBoundingClientRect()
    const r = Math.max(0, (parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0) - 0.5)
    const [x, y, w, h] = [c.x + 0.5, c.y + 0.5, c.width - 1 - 2 * r, c.height - 1 - 2 * r].map(px)
    const arc = (dx: number, dy: number): string => `a${r} ${r} 0 0 1 ${dx} ${dy}`
    holes.set(card, `M${px(x + r)} ${y}h${w}${arc(r, r)}v${h}${arc(-r, r)}h${-w}${arc(-r, -r)}v${-h}${arc(r, -r)}z`)
  }
  for (const el of through.keys()) {
    if (now.has(el)) continue
    delete el.dataset.through
    el.style.removeProperty('--through')
  }
  for (const [el, above] of now) {
    if (through.get(el) === above) continue
    el.dataset.through = ''
    el.style.setProperty('--through', `${above}px`)
  }
  through.clear()
  for (const [el, above] of now) through.set(el, above)
  const path = holes.size ? `path(evenodd, "M0 0H30000V30000H0z${[...holes.values()].join('')}")` : 'none'
  const root = document.documentElement.style
  if (root.getPropertyValue('--holes') !== path) root.setProperty('--holes', path)
}

/** Tells the app where the pages are and what lies over them, whenever that changed. */
function layout(): void {
  requestAnimationFrame(layout)
  const visible = [...pages.values()].filter((p) => p.getClientRects().length > 0)
  const scrim = document.querySelector<HTMLElement>('.scrim')
  const dock = document.querySelector('.tool-dock')
  const below = visible.filter((p) => !p.closest('.scrim, .tool-dock'))
  const docked = visible.filter((p) => p.closest('.tool-dock'))
  const above = visible.filter((p) => p.closest('.scrim'))
  const shown: number[][] = []
  const cuts: number[][] = []

  const hole = (p: DevPage, front: boolean): void => {
    const r = p.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return
    shown.push([p.pageId, px(r.x), px(r.y), px(r.width), px(r.height), front ? 1 : 0])
    cuts.push([px(r.x), px(r.y), px(r.width), px(r.height), 0, 1])
    const card = p.closest<HTMLElement>('.card')
    if (!card) return
    // The corners it shares with its card are round. Windows cuts whole pixels, so the interface
    // keeps a little more and draws the edge smooth. Not in a peek, which is not see-through.
    const c = card.getBoundingClientRect()
    const own = (parseFloat(getComputedStyle(card).borderBottomLeftRadius) || 0) - 1
    const radius = p.closest('.scrim') ? own : own + 6
    if (own <= 0 || r.width < 2 * radius || r.height < 2 * radius) return
    for (const right of [false, true])
      for (const bottom of [false, true]) {
        if (Math.abs(right ? c.right - r.right : r.x - c.x) >= 3 || Math.abs(bottom ? c.bottom - r.bottom : r.y - c.y) >= 3) continue
        cuts.push([px(right ? r.right - radius : r.x), px(bottom ? r.bottom - radius : r.y), px(radius), px(radius), 0, 0])
        cuts.push([px(right ? r.right - 2 * radius : r.x), px(bottom ? r.bottom - 2 * radius : r.y), px(2 * radius), px(2 * radius), px(radius), 1])
      }
  }
  const cover = (el: Element): void => {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return
    // Without its round corners, and with room for its shadow: the interface is see-through there.
    const more = el.matches(FLOATING) ? SHADOW : 0
    const round = el.closest('.scrim') ? parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 : 0
    cuts.push([px(r.x - more), px(r.y - more), px(r.width + 2 * more), px(r.height + 2 * more), round, 0])
  }

  for (const p of below) hole(p, false)
  // The line over the half of a split that has the keyboard.
  for (const p of below) {
    if (!p.closest(".split[data-focus='left'] .slot-left, .split[data-focus='right'] .slot-right")) continue
    const r = p.getBoundingClientRect()
    cuts.push([px(r.x), px(r.y), px(r.width), 2, 0, 0])
  }
  if (dock) cover(dock)
  for (const p of docked) hole(p, true)
  const over = [...document.querySelectorAll(OVER)].filter((el) => getComputedStyle(el).visibility !== 'hidden')
  for (const el of over) cover(el)
  if (freeze(!!scrim, [...below, ...docked]) && scrim) cover(scrim)
  for (const p of above) hole(p, true)
  seeThrough([...below, ...docked])
  const text = JSON.stringify([shown, cuts])
  if (text === last) return
  last = text
  void call('layout', shown, cuts)
}

export function startPages(): void {
  customElements.define('dev-page', DevPage)
  on('page', (id: number, name: string, detail: Record<string, unknown> | null, state: PageState) => pages.get(id)?.receive(name, detail, state))
  on('layout', () => (last = ''))
  layout()
}
