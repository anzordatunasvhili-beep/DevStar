import { create } from 'zustand'
import type { OpenedFile } from './shared/files'
import { extOf } from './shared/files'
import type { AppId } from './shared/logos'

/* Where the office is (the address after #) and files on their way from one app to another. */

export type Route = { app: 'home' } | { app: 'files' } | { app: 'pdf'; tool?: string } | { app: 'sheets' } | { app: 'docs' }

export function parseRoute(hash: string): Route {
  const [app, tool] = hash.replace(/^#\/?/, '').split('/')
  if (app === 'pdf') return { app: 'pdf', tool: tool || undefined }
  if (app === 'sheets' || app === 'docs' || app === 'files') return { app }
  return { app: 'home' }
}

export const routeHash = (r: Route): string => (r.app === 'home' ? '#/' : r.app === 'pdf' && r.tool ? `#/pdf/${r.tool}` : `#/${r.app}`)

interface OfficeState {
  route: Route
  /** Files handed to an app (dropped on the home page, a result sent on). */
  pending: { app: AppId; files: OpenedFile[]; tool?: string } | null
  go(route: Route): void
  hand(app: AppId, files: OpenedFile[], tool?: string): void
  take(app: AppId): { files: OpenedFile[]; tool?: string } | null
  /** What each app has open (a document's name, a PDF tool), for the window's title. */
  named: Partial<Record<AppId, string>>
  name(app: AppId, text?: string | null): void
}

export const useOffice = create<OfficeState>((set, get) => ({
  route: parseRoute(location.hash),
  pending: null,
  go(route) {
    const hash = routeHash(route)
    if (location.hash !== hash) history.pushState(null, '', hash)
    set({ route })
  },
  hand(app, files, tool) {
    set({ pending: { app, files, tool } })
    get().go(app === 'pdf' ? { app: 'pdf', tool } : { app })
  },
  take(app) {
    const p = get().pending
    if (!p || p.app !== app) return null
    set({ pending: null })
    return { files: p.files, tool: p.tool }
  },
  named: {},
  name(app, text) {
    const value = text?.trim() || undefined
    if (get().named[app] !== value) set({ named: { ...get().named, [app]: value } })
  }
}))

addEventListener('popstate', () => useOffice.setState({ route: parseRoute(location.hash) }))

/** Which app opens a file. */
export function appFor(name: string): AppId | null {
  const ext = extOf(name)
  if (ext === 'pdf' || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'pptx'].includes(ext)) return 'pdf'
  if (['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(ext)) return 'sheets'
  if (['docx', 'html', 'htm', 'md', 'markdown', 'txt', 'odt'].includes(ext)) return 'docs'
  return null
}
