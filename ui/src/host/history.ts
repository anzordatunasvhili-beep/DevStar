import type { HistoryEntry, PageStat } from '../shared/api'
import { readJson, Saver } from './files'
import { onShared, share } from './share'

/** Visits kept; older ones drop off. */
const MAX_ENTRIES = 30_000
/** The same address again within this time updates the last visit instead of adding one. */
const SAME_VISIT_MS = 60_000
const DAY = 86_400_000

/**
 * Browsing history, in a JSON file next to the settings. Visits are recorded
 * from what pages report (see sonico.ts).
 */
export class History {
  private entries: HistoryEntry[] = []
  private lastId: number
  private changeTimer: ReturnType<typeof setTimeout> | null = null
  private readonly saver: Saver

  constructor(
    file: string,
    /** The window's number: windows do not give out the same ids. */
    number: number,
    private readonly onChange: () => void
  ) {
    const data = readJson(file) as { entries?: unknown } | null
    if (Array.isArray(data?.entries)) this.entries = data.entries.filter(isEntry)
    this.lastId = Date.now() * 100 + (number % 100)
    this.saver = new Saver(file, () => ({ entries: this.entries }), 1500)
    onShared('history', (c: { put?: HistoryEntry; remove?: number[]; all?: HistoryEntry[] }) => {
      if (c.all) this.entries = c.all
      if (c.remove) this.drop(c.remove)
      if (c.put) {
        const old = this.find(c.put.id)
        if (old) Object.assign(old, c.put)
        else this.entries.push(c.put)
      }
      this.tell()
    })
  }

  /** Records a visit and returns its id. */
  add(url: string, title: string): number {
    const now = Date.now()
    const last = this.entries[this.entries.length - 1]
    if (last && last.url === url && now - last.time < SAME_VISIT_MS) {
      last.time = now
      if (title && title !== url) last.title = title
      share('history', { put: last })
      this.changed()
      return last.id
    }
    const entry: HistoryEntry = { id: this.newId(), url, title: title && title !== url ? title : '', favicon: null, time: now }
    this.entries.push(entry)
    this.trim()
    share('history', { put: entry })
    this.changed()
    return entry.id
  }

  /** Adds visits from another browser, keeping the list in time order. Returns how many were new. */
  importMany(visits: Omit<HistoryEntry, 'id'>[]): number {
    const seen = new Set(this.entries.map((e) => `${e.time}|${e.url}`))
    let added = 0
    for (const v of visits) {
      const key = `${v.time}|${v.url}`
      if (seen.has(key)) continue
      seen.add(key)
      this.entries.push({ ...v, id: this.newId() })
      added++
    }
    this.entries.sort((a, b) => a.time - b.time)
    this.trim()
    share('history', { all: this.entries })
    this.changed()
    return added
  }

  update(id: number, patch: Partial<Pick<HistoryEntry, 'title' | 'favicon'>>): void {
    const entry = this.find(id)
    if (!entry) return
    if (patch.title !== undefined) entry.title = patch.title.slice(0, 500)
    if (patch.favicon !== undefined) entry.favicon = patch.favicon && patch.favicon.length < 2048 ? patch.favicon : null
    share('history', { put: entry })
    this.changed()
  }

  list(query: string, limit: number): HistoryEntry[] {
    const q = String(query ?? '').trim().toLowerCase()
    const max = clampLimit(limit, 500, 5000)
    const out: HistoryEntry[] = []
    for (let i = this.entries.length - 1; i >= 0 && out.length < max; i--) {
      const e = this.entries[i]
      if (!q || e.title.toLowerCase().includes(q) || e.url.toLowerCase().includes(q)) out.push(e)
    }
    return out
  }

  /**
   * Pages for the address bar. A page whose address starts with what was
   * typed ranks first, then by how often and how lately it was visited.
   */
  suggest(query: string, limit: number): PageStat[] {
    const q = String(query ?? '').trim().toLowerCase()
    if (!q) return []
    const words = q.split(/\s+/)
    const stats = this.stats(0, (e) => {
      const text = `${e.title} ${e.url}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
    const now = Date.now()
    const score = (s: PageStat): number => {
      const bare = s.url.replace(/^https?:\/\/(www\.)?/i, '').toLowerCase()
      const prefix = bare.startsWith(q) ? 100 : 0
      const age = (now - s.last) / DAY
      return prefix + Math.log2(1 + s.visits) * 10 + Math.max(0, 30 - age)
    }
    return stats.sort((a, b) => score(b) - score(a)).slice(0, clampLimit(limit, 6, 50))
  }

  /** The most visited pages of the last four weeks. */
  top(limit: number): PageStat[] {
    return this.stats(Date.now() - 28 * DAY, () => true)
      .sort((a, b) => b.visits - a.visits || b.last - a.last)
      .slice(0, clampLimit(limit, 8, 50))
  }

  remove(ids: number[]): void {
    this.drop(ids)
    share('history', { remove: ids })
    this.changed()
  }

  clear(): void {
    this.entries = []
    share('history', { all: [] })
    this.changed()
  }

  private drop(ids: number[]): void {
    const gone = new Set(ids)
    this.entries = this.entries.filter((e) => !gone.has(e.id))
  }

  private newId(): number {
    return (this.lastId += 100)
  }

  /** Visits since `since` that pass `keep`, one row per address. */
  private stats(since: number, keep: (e: HistoryEntry) => boolean): PageStat[] {
    const byUrl = new Map<string, PageStat>()
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]
      if (e.time < since) break
      if (!keep(e)) continue
      const s = byUrl.get(e.url)
      if (s) {
        s.visits++
        if (!s.title && e.title) s.title = e.title
        if (!s.favicon && e.favicon) s.favicon = e.favicon
      } else byUrl.set(e.url, { url: e.url, title: e.title, favicon: e.favicon, visits: 1, last: e.time })
    }
    return [...byUrl.values()]
  }

  private trim(): void {
    if (this.entries.length > MAX_ENTRIES) this.entries.splice(0, this.entries.length - MAX_ENTRIES)
  }

  private find(id: number): HistoryEntry | undefined {
    for (let i = this.entries.length - 1; i >= 0; i--) if (this.entries[i].id === id) return this.entries[i]
    return undefined
  }

  private changed(): void {
    this.saver.schedule()
    this.tell()
  }

  private tell(): void {
    if (this.changeTimer) clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(this.onChange, 150)
  }
}

const clampLimit = (v: unknown, fallback: number, max: number): number => Math.max(1, Math.min(Number(v) || fallback, max))

function isEntry(e: unknown): e is HistoryEntry {
  const x = e as HistoryEntry
  return !!x && typeof x.id === 'number' && typeof x.url === 'string' && typeof x.title === 'string' && typeof x.time === 'number'
}
