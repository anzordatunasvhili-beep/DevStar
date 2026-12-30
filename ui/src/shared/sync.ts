import type { Bookmark, Prefs } from './api'

/* What an account keeps the same on every computer, and how two copies become one. */

export type SyncBookmark = Pick<Bookmark, 'url' | 'title' | 'folder' | 'favicon' | 'added'>
export interface SyncLink {
  name: string
  url: string
}

export interface SyncData {
  v: 1
  bookmarks: SyncBookmark[]
  prefs: Partial<Prefs>
  links: SyncLink[]
  notes: string
  siteNotes: Record<string, string>
}

/** Settings about one computer, not the person: they stay where they are. */
export const LOCAL_PREFS: readonly (keyof Prefs)[] = ['downloadFolder', 'hardwareAcceleration', 'smoothScrolling', 'sidebarCollapsed']

export const sameData = (a: unknown, b: unknown): boolean => stable(a) === stable(b)

/** JSON with keys in order, so equal data is equal text. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x
  ) ?? ''
}

/** A synced file as it came from the account, or null when this version cannot read it. */
export function readSync(v: unknown): SyncData | null {
  const d = v as SyncData
  if (!d || typeof d !== 'object' || d.v !== 1) return null
  const record = (x: unknown): boolean => !!x && typeof x === 'object' && !Array.isArray(x)
  if (!Array.isArray(d.bookmarks) || !Array.isArray(d.links) || !record(d.prefs) || !record(d.siteNotes) || typeof d.notes !== 'string') return null
  if (!d.bookmarks.every((b) => b && typeof b.url === 'string' && typeof b.folder === 'string') || !d.links.every((l) => l && typeof l.url === 'string')) return null
  return d
}

type Pick3<T> = (local: T, remote: T) => T

/**
 * Three-way merge of named values: what only one side changed since `base` wins.
 * A change beats a removal; when both sides changed a value, `pick` decides.
 */
function mergeMap<T>(base: Map<string, T>, local: Map<string, T>, remote: Map<string, T>, pick: Pick3<T>): Map<string, T> {
  const out = new Map<string, T>()
  for (const key of new Set([...local.keys(), ...remote.keys()])) {
    const b = base.get(key)
    const l = local.get(key)
    const r = remote.get(key)
    let v: T | undefined
    if (sameData(l, r) || sameData(r, b)) v = l
    else if (sameData(l, b)) v = r
    else v = l === undefined ? r : r === undefined ? l : pick(l, r)
    if (v !== undefined) out.set(key, v)
  }
  return out
}

/** The same for a list: the order is this side's if it was changed here, otherwise the other's. */
function mergeList<T>(key: (v: T) => string, base: T[], local: T[], remote: T[], pick: Pick3<T>): T[] {
  const index = (list: T[]): Map<string, T> => {
    const map = new Map<string, T>()
    for (const v of list) {
      // The same thing twice in one list stays twice.
      let k = key(v)
      while (map.has(k)) k += '\n+'
      map.set(k, v)
    }
    return map
  }
  const [b, l, r] = [index(base), index(local), index(remote)]
  const merged = mergeMap(b, l, r, pick)
  const common = [...l.keys()].filter((k) => b.has(k))
  const before = [...b.keys()].filter((k) => l.has(k))
  const movedHere = !sameData(common, before)
  const onlyHere = sameData([...r.keys()], [...b.keys()])
  const [first, second] = movedHere || onlyHere ? [l, r] : [r, l]
  return [...new Set([...first.keys(), ...second.keys()])].flatMap((k) => (merged.has(k) ? [merged.get(k)!] : []))
}

const APART = '\n\n--- From another computer ---\n'

/** Notes written in two places: both are kept. */
function pickText(local: string, remote: string): string {
  if (local.includes(remote)) return local
  if (remote.includes(local)) return remote
  return local + APART + remote
}

function mergeText(base: string, local: string, remote: string): string {
  if (local === remote || remote === base) return local
  return local === base ? remote : pickText(local, remote)
}

const entries = <T>(o: Record<string, T>): Map<string, T> => new Map(Object.entries(o))

/**
 * One copy from this computer's data and the account's. `base` is what both had after
 * the last sync; null on a computer's first one, where nothing counts as removed and
 * the account's settings win.
 */
export function mergeSync(base: SyncData | null, local: SyncData, remote: SyncData): SyncData {
  const b: SyncData = base ?? { v: 1, bookmarks: [], prefs: {}, links: [], notes: '', siteNotes: {} }
  const mine = <T>(l: T, r: T): T => (base ? l : r)
  return {
    v: 1,
    bookmarks: mergeList((x) => `${x.folder}\n${x.url}`, b.bookmarks, local.bookmarks, remote.bookmarks, mine),
    // A setting is never removed: one that is missing is only unknown to an older version.
    prefs: { ...remote.prefs, ...Object.fromEntries(mergeMap<unknown>(entries(b.prefs), entries(local.prefs), entries(remote.prefs), mine)) } as Partial<Prefs>,
    links: mergeList((x) => x.url, b.links, local.links, remote.links, mine),
    notes: mergeText(b.notes, local.notes, remote.notes),
    siteNotes: Object.fromEntries(mergeMap(entries(b.siteNotes), entries(local.siteNotes), entries(remote.siteNotes), pickText))
  }
}
