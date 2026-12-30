import type { FileRef } from './files'
/* A small key-value store in IndexedDB: documents being worked on, recent files and their handles.
   It stays on this computer, in Dev Star's profile. */

const DB = 'devstar-office'
const STORES = ['docs', 'sheets', 'recent', 'settings'] as const
export type StoreName = (typeof STORES)[number]

let opening: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise((resolve, reject) => {
    const req = act(d.transaction(store, mode).objectStore(store))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const kv = {
  get: <T>(store: StoreName, key: string): Promise<T | undefined> => run(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>),
  set: (store: StoreName, key: string, value: unknown): Promise<IDBValidKey> => run(store, 'readwrite', (s) => s.put(value, key)),
  del: (store: StoreName, key: string): Promise<undefined> => run(store, 'readwrite', (s) => s.delete(key)),
  all: async <T>(store: StoreName): Promise<{ key: string; value: T }[]> => {
    const keys = (await run(store, 'readonly', (s) => s.getAllKeys())) as string[]
    const values = (await run(store, 'readonly', (s) => s.getAll())) as T[]
    return keys.map((key, i) => ({ key, value: values[i] }))
  }
}

/** A file used lately, for the home page. */
export interface RecentFile {
  id: string
  app: 'pdf' | 'sheets' | 'docs'
  name: string
  time: number
  size?: number
  /** To open it again from where it is (with the person's permission). */
  handle?: FileRef
  /** A document kept here (Docs and Sheets keep their work between visits). */
  local?: boolean
}

export async function addRecent(r: Omit<RecentFile, 'time'>): Promise<void> {
  try {
    await kv.set('recent', r.id, { ...r, time: Date.now() })
    const all = await kv.all<RecentFile>('recent')
    // Thirty is plenty.
    for (const old of all.sort((a, b) => b.value.time - a.value.time).slice(30)) await kv.del('recent', old.key)
  } catch {
    // Storage may be full or off; the file itself is fine.
  }
}

export async function recentFiles(): Promise<RecentFile[]> {
  try {
    return (await kv.all<RecentFile>('recent')).map((r) => r.value).sort((a, b) => b.time - a.time)
  } catch {
    return []
  }
}

export const removeRecent = (id: string): Promise<undefined> => kv.del('recent', id)

export const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
