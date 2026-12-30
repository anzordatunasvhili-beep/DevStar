import { create } from 'zustand'
import { useActiveTab, type Tab } from './store'
import { isWeb } from './url'
import { viewOf } from './views'

/* The tools panel: which tool shows next to the page, and what the tools remember. */

export type ToolId = 'files' | 'ai' | 'notes' | 'volume' | 'links' | 'extensions' | 'api' | 'inspect' | 'check' | 'forms' | 'storage' | 'conditions' | 'convert'

export interface Tool {
  id: ToolId
  name: string
  icon: string
  kind: 'Everyday' | 'Developer'
  hint: string
  keys?: string
}

export const TOOLS: Tool[] = [
  { id: 'files', name: 'Files', icon: 'folder_open', kind: 'Everyday', hint: 'Your folders: open, rename, copy, move, delete' },
  { id: 'ai', name: 'AI chat', icon: 'smart_toy', kind: 'Everyday', hint: 'ChatGPT, Claude and others next to the page', keys: 'Ctrl Shift Y' },
  { id: 'links', name: 'Shortcuts', icon: 'apps', kind: 'Everyday', hint: 'Docs and sites you use a lot' },
  { id: 'notes', name: 'Notepad', icon: 'edit_note', kind: 'Everyday', hint: 'Notes for you and for each site', keys: 'Ctrl Shift N' },
  { id: 'volume', name: 'Volume booster', icon: 'volume_up', kind: 'Everyday', hint: 'Louder than the site allows, up to 600%' },
  { id: 'extensions', name: 'Extensions', icon: 'extension', kind: 'Everyday', hint: 'From the Chrome Web Store or a folder' },
  { id: 'api', name: 'API tester', icon: 'send', kind: 'Developer', hint: 'The page’s own calls: edit, resend, save', keys: 'Ctrl Shift U' },
  { id: 'inspect', name: 'Components', icon: 'account_tree', kind: 'Developer', hint: 'Angular, React and Vue: click to inspect', keys: 'Ctrl Shift E' },
  { id: 'check', name: 'Page check', icon: 'fact_check', kind: 'Developer', hint: 'Speed, accessibility, SEO, broken links' },
  { id: 'forms', name: 'Form filler', icon: 'edit_document', kind: 'Developer', hint: 'Fill forms with test data in a click' },
  { id: 'storage', name: 'Storage', icon: 'database', kind: 'Developer', hint: 'Cookies and local storage: edit, clear' },
  { id: 'conditions', name: 'Conditions', icon: 'network_check', kind: 'Developer', hint: 'Slow network, offline, dark mode, time zone' },
  { id: 'convert', name: 'Converters', icon: 'data_object', kind: 'Developer', hint: 'JSON, JWT, Base64, time, regex, hash' }
]

/* ---------------- Shortcuts to sites ---------------- */

export interface SiteLink {
  name: string
  url: string
  group: 'AI' | 'Developer' | 'Mine'
}

export const LINKS: SiteLink[] = [
  { name: 'ChatGPT', url: 'https://chatgpt.com/', group: 'AI' },
  { name: 'Claude', url: 'https://claude.ai/new', group: 'AI' },
  { name: 'Copilot', url: 'https://copilot.microsoft.com/', group: 'AI' },
  { name: 'Perplexity', url: 'https://www.perplexity.ai/', group: 'AI' },
  { name: 'Mistral', url: 'https://chat.mistral.ai/', group: 'AI' },
  { name: 'GitHub', url: 'https://github.com/', group: 'Developer' },
  { name: 'Stack Overflow', url: 'https://stackoverflow.com/', group: 'Developer' },
  { name: 'MDN', url: 'https://developer.mozilla.org/', group: 'Developer' },
  { name: 'Angular docs', url: 'https://angular.dev/', group: 'Developer' },
  { name: 'React docs', url: 'https://react.dev/', group: 'Developer' },
  { name: 'TypeScript', url: 'https://www.typescriptlang.org/docs/', group: 'Developer' },
  { name: 'RxJS', url: 'https://rxjs.dev/', group: 'Developer' },
  { name: 'npm', url: 'https://www.npmjs.com/', group: 'Developer' },
  { name: 'Can I use', url: 'https://caniuse.com/', group: 'Developer' }
]

/* ---------------- Saved API requests ---------------- */

export interface SavedRequest {
  id: string
  name: string
  method: string
  url: string
  headers: [string, string][]
  body: string
  cookies: boolean
  /** What a good answer looks like, for "Run all". Empty parts are not checked. */
  expect: { status: string; contains: string; maxMs: string }
}

export const blankRequest = (url = ''): SavedRequest => ({
  id: '',
  name: '',
  method: 'GET',
  url,
  headers: [],
  body: '',
  cookies: true,
  expect: { status: '', contains: '', maxMs: '' }
})

/* ---------------- Store ---------------- */

interface Remembered {
  width: number
  pinned: ToolId[]
  notes: string
  /** Notes by site (origin). */
  siteNotes: Record<string, string>
  myLinks: SiteLink[]
  requests: SavedRequest[]
  /** {{name}} in a request is replaced by its value. */
  variables: [string, string][]
  /** Form values kept by page (origin and path). */
  forms: Record<string, Record<string, string | boolean>>
}

interface ToolsState extends Remembered {
  open: ToolId | null
  menu: boolean
  /** The site shown in the AI tool and in Shortcuts. */
  sites: { ai: string | null; links: string | null }
  /** The request being edited in the API tester: stays while other tools show. */
  draft: SavedRequest
  /** Loudness by tab. */
  volume: Record<string, number>
  toggle(id: ToolId): void
  /** Changes something that is kept for the next start. */
  remember(change: Partial<Remembered>): void
}

export const TOOLS_KEY = 'sonico.browser.tools'

function load(): Remembered {
  const base: Remembered = { width: 420, pinned: ['ai', 'api'], notes: '', siteNotes: {}, myLinks: [], requests: [], variables: [], forms: {} }
  try {
    const saved = JSON.parse(localStorage.getItem(TOOLS_KEY) ?? '{}') as Partial<Remembered>
    return { ...base, ...saved, pinned: (saved.pinned ?? base.pinned).filter((id) => TOOLS.some((t) => t.id === id)) }
  } catch {
    return base
  }
}

export const useTools = create<ToolsState>((set, get) => ({
  ...load(),
  open: null,
  menu: false,
  sites: { ai: null, links: null },
  draft: blankRequest(),
  volume: {},

  toggle(id) {
    set((s) => ({ open: s.open === id ? null : id, menu: false }))
  },

  remember(change) {
    set(change)
    const { width, pinned, notes, siteNotes, myLinks, requests, variables, forms } = get()
    localStorage.setItem(TOOLS_KEY, JSON.stringify({ width, pinned, notes, siteNotes, myLinks, requests, variables, forms }))
  }
}))

// Changed in another window; the width of the panel stays each window's own.
window.addEventListener('storage', (e) => e.key === TOOLS_KEY && useTools.setState((s) => ({ ...load(), width: s.width })))

/* ---------------- The page the tools work on ---------------- */

export interface ToolPage {
  tab: Tab
  url: string
  origin: string
  pageId: number
}

/** The web page in the active tab, once it can be worked with. */
export function useToolPage(): ToolPage | null {
  const tab = useActiveTab()
  if (!tab || !isWeb(tab.url) || tab.pageId === null || tab.asleep) return null
  return { tab, url: tab.url, origin: new URL(tab.url).origin, pageId: tab.pageId }
}

/**
 * Runs a function inside a tab's page and gives back its result. The function is
 * sent as text: it can only use its arguments and what the page has.
 */
export function inPage<A extends unknown[], R>(tabId: string, fn: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
  const view = viewOf(tabId)
  if (!view) return Promise.reject(new Error('The page is not ready.'))
  return view.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true) as Promise<Awaited<R>>
}

export const copyText = (text: string): void => void navigator.clipboard.writeText(text)
