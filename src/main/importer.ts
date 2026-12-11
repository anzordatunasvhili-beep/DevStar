import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isWebUrl, type Bookmark, type HistoryEntry, type ImportResult, type ImportSource } from '../shared/api'

/** Visits read from another browser at most. */
const MAX_VISITS = 20_000

const SOURCES: { id: ImportSource['id']; name: string; dir: string[] }[] = [
  { id: 'chrome', name: 'Google Chrome', dir: ['Google', 'Chrome', 'User Data', 'Default'] },
  { id: 'edge', name: 'Microsoft Edge', dir: ['Microsoft', 'Edge', 'User Data', 'Default'] },
  { id: 'brave', name: 'Brave', dir: ['BraveSoftware', 'Brave-Browser', 'User Data', 'Default'] }
]

const profileDir = (id: ImportSource['id']): string | null => {
  const s = SOURCES.find((x) => x.id === id)
  const local = process.env.LOCALAPPDATA
  return s && local ? join(local, ...s.dir) : null
}

/** Chromium keeps times as microseconds since 1601. */
const fromWebkit = (t: number): number => Math.round(t / 1000 - 11_644_473_600_000)

interface ChromeNode {
  type?: string
  name?: string
  url?: string
  date_added?: string
  children?: ChromeNode[]
}

/** Bookmarks of a Chromium browser. The bar keeps its folders; the rest go to "Other bookmarks". */
function readBookmarks(dir: string): Partial<Bookmark>[] {
  const file = join(dir, 'Bookmarks')
  if (!existsSync(file)) return []
  const roots = (JSON.parse(readFileSync(file, 'utf8')) as { roots?: Record<string, ChromeNode> }).roots ?? {}
  const out: Partial<Bookmark>[] = []
  const walk = (node: ChromeNode, folder: string): void => {
    if (node.type === 'url' && isWebUrl(node.url)) {
      const added = Number(node.date_added)
      out.push({ url: node.url, title: node.name ?? '', folder, added: added ? fromWebkit(added) : Date.now() })
    }
    for (const child of node.children ?? []) {
      walk(child, child.type === 'folder' ? [folder, child.name ?? 'Folder'].filter(Boolean).join(' / ') : folder)
    }
  }
  if (roots.bookmark_bar) walk(roots.bookmark_bar, '')
  if (roots.other) walk(roots.other, 'Other bookmarks')
  if (roots.synced) walk(roots.synced, 'Mobile bookmarks')
  return out
}

/**
 * Runs `read` on a copy of the browser's history database: the browser keeps
 * the file open while it runs.
 */
async function withHistoryDb<T>(dir: string, read: (db: DatabaseSync) => T): Promise<T | null> {
  const file = join(dir, 'History')
  if (!existsSync(file)) return null
  const copy = join(app.getPath('temp'), `sonico-import-${process.pid}-${Date.now()}.db`)
  try {
    await copyFile(file, copy)
    const db = new DatabaseSync(copy, { readOnly: true })
    try {
      return read(db)
    } finally {
      db.close()
    }
  } catch {
    return null
  } finally {
    await rm(copy, { force: true }).catch(() => undefined)
  }
}

export async function importSources(): Promise<ImportSource[]> {
  const out: ImportSource[] = []
  for (const s of SOURCES) {
    const dir = profileDir(s.id)
    if (!dir || !existsSync(dir)) continue
    let bookmarks = 0
    try {
      bookmarks = readBookmarks(dir).length
    } catch {
      // Unreadable bookmarks file.
    }
    const history = (await withHistoryDb(dir, (db) => (db.prepare('SELECT COUNT(*) AS n FROM visits').get() as { n: number }).n)) ?? 0
    out.push({ id: s.id, name: s.name, bookmarks, history: Math.min(history, MAX_VISITS) })
  }
  return out
}

export async function readImport(
  id: ImportSource['id'],
  what: { bookmarks: boolean; history: boolean }
): Promise<{ bookmarks: Partial<Bookmark>[]; history: Omit<HistoryEntry, 'id'>[] }> {
  const dir = profileDir(id)
  if (!dir || !existsSync(dir)) return { bookmarks: [], history: [] }
  let bookmarks: Partial<Bookmark>[] = []
  if (what.bookmarks) {
    try {
      bookmarks = readBookmarks(dir).map((b) => ({ ...b, folder: b.folder }))
    } catch {
      bookmarks = []
    }
  }
  const history = what.history
    ? ((await withHistoryDb(dir, (db) => {
        const rows = db
          .prepare(
            'SELECT urls.url AS url, urls.title AS title, visits.visit_time AS time FROM visits JOIN urls ON urls.id = visits.url ORDER BY visits.visit_time DESC LIMIT ?'
          )
          .all(MAX_VISITS) as { url: string; title: string; time: number }[]
        return rows
          .filter((r) => isWebUrl(r.url))
          .map((r) => ({ url: r.url, title: String(r.title ?? '').slice(0, 500), favicon: null, time: fromWebkit(Number(r.time)) }))
      })) ?? [])
    : []
  return { bookmarks, history }
}

export type { ImportResult }
