import { create } from 'zustand'
import type { Bookmark, Download } from '../../shared/api'

/** Bookmarks as main keeps them; changes come back from main. */
export const useBookmarks = create<{ list: Bookmark[] }>(() => ({ list: [] }))
void window.sonico.bookmarks.list().then((list) => useBookmarks.setState({ list }))
window.sonico.bookmarks.onChanged((list) => useBookmarks.setState({ list }))

export const bookmarkFor = (list: Bookmark[], url: string): Bookmark | undefined => (url ? list.find((b) => b.url === url) : undefined)

/** Folders in use, the bar ('') first. */
export const foldersOf = (list: Bookmark[]): string[] => ['', ...[...new Set(list.map((b) => b.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b))]

/** Downloads, newest first. */
export const useDownloads = create<{ list: Download[] }>(() => ({ list: [] }))
void window.sonico.downloads.list().then((list) => useDownloads.setState({ list }))

export const activeDownloads = (list: Download[]): Download[] => list.filter((d) => d.state === 'progressing' || d.state === 'paused')

export function formatBytes(n: number): string {
  if (!n || n < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const v = n / 1024 ** i
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}
