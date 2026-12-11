import { net } from 'electron'
import { Socket } from 'node:net'
import type { DevServer, SearchEngineId } from '../shared/api'

/** Suggestion services of the engines that have one, all answering ["query", ["suggestion", …]]. */
const SUGGEST: Partial<Record<SearchEngineId, string>> = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s',
  bing: 'https://api.bing.com/osjson.aspx?query=%s',
  duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=%s',
  brave: 'https://search.brave.com/api/suggest?q=%s',
  ecosia: 'https://ac.ecosia.org/autocomplete?type=list&q=%s'
}

async function fetchWithin(url: string, ms: number): Promise<Response> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), ms)
  try {
    return await net.fetch(url, { signal: abort.signal, credentials: 'omit' } as RequestInit)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Search suggestions from the engine the person chose, and only from it.
 * Sent without cookies; nothing is asked for engines without a service.
 */
export async function searchSuggestions(engine: SearchEngineId, query: string): Promise<string[]> {
  const template = SUGGEST[engine]
  const q = String(query ?? '').trim().slice(0, 200)
  if (!template || !q) return []
  try {
    const res = await fetchWithin(template.replace('%s', encodeURIComponent(q)), 2500)
    if (!res.ok) return []
    const data = (await res.json()) as unknown
    const list = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : []
    return list.filter((s): s is string => typeof s === 'string').slice(0, 8)
  } catch {
    return []
  }
}

/** Ports web dev servers usually start on. */
const DEV_PORTS = [3000, 3001, 3002, 4000, 4200, 4321, 5000, 5173, 5174, 5500, 6006, 8000, 8080, 8081, 8888, 9000]

const isOpen = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = new Socket()
    const done = (open: boolean): void => {
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(250)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
    socket.connect(port, '127.0.0.1')
  })

/**
 * Web servers running on this computer: a port that answers HTTP with a page.
 * `skip` leaves out the app's own (its development server).
 */
export async function findDevServers(skip: number[]): Promise<DevServer[]> {
  const ports = DEV_PORTS.filter((p) => !skip.includes(p))
  const open = (await Promise.all(ports.map(async (p) => ((await isOpen(p)) ? p : 0)))).filter(Boolean)
  const found = await Promise.all(
    open.map(async (port): Promise<DevServer | null> => {
      const url = `http://localhost:${port}/`
      try {
        const res = await fetchWithin(url, 1500)
        if (!(res.headers.get('content-type') ?? '').includes('text/html')) return { port, url, title: '' }
        const html = (await res.text()).slice(0, 20_000)
        const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? ''
        return { port, url, title: decodeEntities(title).slice(0, 120) }
      } catch {
        return null
      }
    })
  )
  return found.filter((s): s is DevServer => s !== null)
}

const decodeEntities = (s: string): string =>
  s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
