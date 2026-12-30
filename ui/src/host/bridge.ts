/* Talking to the Windows app around this page (app/BrowserWindow.cs). */

interface WebViewHost {
  postMessage(message: unknown): void
  addEventListener(type: 'message', cb: (e: MessageEvent) => void): void
}

const host = (window as unknown as { chrome: { webview: WebViewHost } }).chrome.webview

type Waiting = { resolve(v: unknown): void; reject(e: Error): void }
const waiting = new Map<number, Waiting>()
type Listener = (...args: unknown[]) => void
const listeners = new Map<string, Set<Listener>>()
let nextId = 1

host.addEventListener('message', (e) => {
  const m = e.data as { id: number; ok: boolean; r: unknown } | { ev: string; args: unknown[] }
  if ('ev' in m) {
    for (const cb of listeners.get(m.ev) ?? []) cb(...m.args)
    return
  }
  const w = waiting.get(m.id)
  waiting.delete(m.id)
  if (m.ok) w?.resolve(m.r)
  else w?.reject(new Error(String(m.r)))
})

/** Asks the app to do something. */
export function call<T = void>(method: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nextId++
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject })
    host.postMessage({ id, m: method, a: args })
  })
}

/** Hears about things that happen in the app. Returns how to stop. */
export function on<A extends unknown[]>(event: string, cb: (...args: A) => void): () => void {
  const set = listeners.get(event) ?? new Set()
  listeners.set(event, set)
  set.add(cb as unknown as Listener)
  return () => void set.delete(cb as unknown as Listener)
}
