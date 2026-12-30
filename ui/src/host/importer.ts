import { isWebUrl, type Bookmark, type HistoryEntry, type ImportSource } from '../shared/api'
import { call } from './bridge'

/** Visits read from another browser at most. */
const MAX_VISITS = 20_000

/** Chromium keeps times as microseconds since 1601. */
const fromWebkit = (t: number): number => Math.round(t / 1000 - 11_644_473_600_000)

interface ChromeNode {
  type?: string
  name?: string
  url?: string
  date_added?: string
  children?: ChromeNode[]
}

/** A Chromium browser's bookmarks file. The bar keeps its folders; the rest go to "Other bookmarks". */
function readBookmarks(text: string | null): Partial<Bookmark>[] {
  let roots: Record<string, ChromeNode> = {}
  try {
    roots = (JSON.parse(text ?? '{}') as { roots?: Record<string, ChromeNode> }).roots ?? {}
  } catch {
    // Unreadable bookmarks file.
  }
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

export async function importSources(): Promise<ImportSource[]> {
  const found = await call<{ id: ImportSource['id']; name: string; bookmarks: string | null; history: number }[]>('import.sources')
  return found.map((s) => ({ ...s, bookmarks: readBookmarks(s.bookmarks).length, history: Math.min(s.history, MAX_VISITS) }))
}

export async function readImport(id: ImportSource['id'], what: { bookmarks: boolean; history: boolean }): Promise<{ bookmarks: Partial<Bookmark>[]; history: Omit<HistoryEntry, 'id'>[] }> {
  const bookmarks = what.bookmarks ? readBookmarks(await call<string | null>('import.bookmarks', id)) : []
  const visits = what.history ? await call<{ url: string; title: string; time: number }[]>('import.history', id, MAX_VISITS) : []
  return {
    bookmarks,
    history: visits.filter((v) => isWebUrl(v.url)).map((v) => ({ url: v.url, title: v.title.slice(0, 500), favicon: null, time: fromWebkit(v.time) }))
  }
}
