/** The parts of Electron's <webview> element the browser uses. */
export interface WebviewEl extends HTMLElement {
  src: string
  loadURL(url: string): Promise<void>
  getURL(): string
  getTitle(): string
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
  reload(): void
  stop(): void
  focus(): void
  setZoomFactor(factor: number): void
  getWebContentsId(): number
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
  findInPage(text: string, options?: { forward?: boolean; findNext?: boolean; matchCase?: boolean }): number
  stopFindInPage(action: 'clearSelection' | 'keepSelection' | 'activateSelection'): void
  setAudioMuted(muted: boolean): void
  isAudioMuted(): boolean
  isCurrentlyAudible(): boolean
}

/** Each tab's webview, by tab id, and whether it can take loadURL yet. */
const views = new Map<string, { el: WebviewEl; ready: boolean }>()

export function registerView(id: string, el: WebviewEl): () => void {
  views.set(id, { el, ready: false })
  return () => {
    if (views.get(id)?.el === el) views.delete(id)
  }
}

export function markReady(id: string): void {
  const v = views.get(id)
  if (v) v.ready = true
}

export const viewOf = (id: string): WebviewEl | null => views.get(id)?.el ?? null

/** Opens an address in a tab's page. Before its first dom-ready a webview only takes src. */
export function loadInView(id: string, url: string): void {
  const v = views.get(id)
  if (!v) return
  if (v.ready) void v.el.loadURL(url).catch(() => undefined)
  else v.el.src = url
}
