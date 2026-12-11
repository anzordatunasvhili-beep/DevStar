import { isWebUrl, type Bookmark } from '../shared/api'
import { readJson, Saver } from './jsonFile'

const MAX = 10_000

/** Bookmarks, in a JSON file. Order in the list is the order shown. */
export class Bookmarks {
  private items: Bookmark[] = []
  private nextId = 1
  private readonly saver: Saver

  constructor(
    file: string,
    private readonly onChange: (list: Bookmark[]) => void
  ) {
    const data = readJson(file) as { items?: unknown } | null
    if (Array.isArray(data?.items)) this.items = data.items.filter(isBookmark)
    this.nextId = this.items.reduce((max, b) => Math.max(max, b.id), 0) + 1
    this.saver = new Saver(file, () => ({ items: this.items }))
  }

  list(): Bookmark[] {
    return this.items
  }

  add(input: Partial<Bookmark>): Bookmark | null {
    if (!isWebUrl(input?.url) || this.items.length >= MAX) return null
    const b: Bookmark = {
      id: this.nextId++,
      url: input.url,
      title: text(input.title, 300) || input.url,
      favicon: typeof input.favicon === 'string' && input.favicon.length < 2048 ? input.favicon : null,
      folder: text(input.folder, 100),
      added: typeof input.added === 'number' ? input.added : Date.now()
    }
    this.items.push(b)
    this.changed()
    return b
  }

  /** Adds bookmarks from another browser, skipping addresses already in the same folder. */
  importMany(list: Partial<Bookmark>[]): number {
    const have = new Set(this.items.map((b) => `${b.folder}|${b.url}`))
    let added = 0
    for (const b of list) {
      const key = `${text(b.folder, 100)}|${b.url}`
      if (have.has(key)) continue
      have.add(key)
      if (this.add(b)) added++
    }
    return added
  }

  update(id: number, patch: Partial<Pick<Bookmark, 'url' | 'title' | 'folder'>>): void {
    const b = this.items.find((x) => x.id === id)
    if (!b || !patch) return
    if (isWebUrl(patch.url)) b.url = patch.url
    if (typeof patch.title === 'string') b.title = text(patch.title, 300) || b.url
    if (typeof patch.folder === 'string') b.folder = text(patch.folder, 100)
    this.changed()
  }

  remove(id: number): void {
    this.items = this.items.filter((b) => b.id !== id)
    this.changed()
  }

  move(id: number, beforeId: number | null): void {
    const from = this.items.findIndex((b) => b.id === id)
    if (from < 0 || id === beforeId) return
    const [b] = this.items.splice(from, 1)
    const to = beforeId == null ? -1 : this.items.findIndex((x) => x.id === beforeId)
    if (to < 0) this.items.push(b)
    else this.items.splice(to, 0, b)
    this.changed()
  }

  flush(): Promise<void> {
    return this.saver.flush()
  }

  /** Writes now (on quit). */
  flushSync(): void {
    this.saver.flushSync()
  }

  private changed(): void {
    this.saver.schedule()
    this.onChange(this.items)
  }
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function isBookmark(b: unknown): b is Bookmark {
  const x = b as Bookmark
  return !!x && typeof x.id === 'number' && isWebUrl(x.url) && typeof x.title === 'string' && typeof x.folder === 'string'
}
