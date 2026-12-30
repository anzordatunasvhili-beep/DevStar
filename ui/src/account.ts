import { create } from 'zustand'
import { cleanPrefs, isWebUrl, type AccountState, type Prefs } from './shared/api'
import { LOCAL_PREFS, mergeSync, sameData, type SyncData } from './shared/sync'
import { useBookmarks } from './data'
import { getPrefs, usePrefs } from './prefs'
import { TOOLS_KEY, useTools } from './tools'

/* The account of this profile (Dev Star's own, not a website's) and what it syncs. */

interface Store {
  account: AccountState | null
  syncing: boolean
  /** What went wrong last, in words for the person. */
  error: string
  signIn(): Promise<void>
  signOut(): Promise<void>
  setSync(on: boolean): Promise<void>
  deleteSynced(): Promise<void>
  /** Picks the Google client file; false when cancelled. */
  chooseClient(): Promise<void>
}

const api = window.sonico.account

export const useAccount = create<Store>((set) => ({
  account: null,
  syncing: false,
  error: '',
  async signIn() {
    set({ error: '' })
    const error = await api.signIn()
    set({ error })
    void syncNow()
  },
  async signOut() {
    set({ error: '' })
    await api.signOut()
  },
  async setSync(on) {
    set({ error: '' })
    await api.setSync(on)
    if (on) void syncNow()
  },
  async deleteSynced() {
    try {
      await api.deleteSynced()
      set({ error: '' })
    } catch (e) {
      set({ error: errorText(e) })
    }
  },
  async chooseClient() {
    set({ error: await api.chooseClient() })
  }
}))

// Electron puts its own words before an error from the main process.
const errorText = (e: unknown): string => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(e))

/** This computer's side of the sync. */
async function collect(): Promise<SyncData> {
  // From main, not from the window's copy: that one is empty until it has loaded.
  const bookmarks = await window.sonico.bookmarks.list()
  const prefs = { ...getPrefs() } as Partial<Prefs>
  for (const key of LOCAL_PREFS) delete prefs[key]
  const { myLinks, notes, siteNotes } = useTools.getState()
  return {
    v: 1,
    bookmarks: bookmarks.map(({ url, title, folder, favicon, added }) => ({ url, title, folder, favicon, added })),
    prefs,
    links: myLinks.map(({ name, url }) => ({ name, url })),
    notes,
    siteNotes
  }
}

/**
 * Lost files are not deletions: when everything of a kind is gone here (a broken
 * file, cleared window storage), it comes back from the account instead of being
 * removed there too.
 */
function trusted(base: SyncData | null, local: SyncData): SyncData | null {
  if (!base) return null
  const lostTools = localStorage.getItem(TOOLS_KEY) === null
  return {
    ...base,
    bookmarks: base.bookmarks.length > 2 && !local.bookmarks.length ? [] : base.bookmarks,
    ...(lostTools ? { links: [], notes: '', siteNotes: {} } : {})
  }
}

async function apply(sent: SyncData, merged: SyncData): Promise<void> {
  // Whatever changed here while Google answered stays, and goes with the next sync.
  const now = await collect()
  const next = mergeSync(sent, now, merged)
  if (!sameData(next.bookmarks, now.bookmarks)) await window.sonico.bookmarks.replace(next.bookmarks)
  const prefs = cleanPrefs({ ...getPrefs(), ...next.prefs })
  for (const key of LOCAL_PREFS) Object.assign(prefs, { [key]: getPrefs()[key] })
  if (!sameData(prefs, getPrefs())) await usePrefs.getState().set(prefs)
  // Read again: typing in the notepad does not wait for the lines above.
  const { myLinks, notes, siteNotes } = useTools.getState()
  const last = mergeSync(now, { ...now, links: myLinks.map(({ name, url }) => ({ name, url })), notes, siteNotes }, next)
  if (!sameData([last.links, last.notes, last.siteNotes], [myLinks.map(({ name, url }) => ({ name, url })), notes, siteNotes]))
    useTools.getState().remember({
      myLinks: last.links.filter((l) => isWebUrl(l.url)).map((l) => ({ name: String(l.name ?? l.url), url: l.url, group: 'Mine' })),
      notes: last.notes,
      siteNotes: last.siteNotes
    })
}

let running = false
let again = false
let lastTry = 0

/** Brings this computer and the account together. */
export async function syncNow(): Promise<void> {
  const { account } = useAccount.getState()
  if (!account?.user || !account.sync || account.needsSignIn) return
  // One window does it for all.
  if (!(await window.sonico.window.isFirst())) return api.ask()
  if (running) return void (again = true)
  running = true
  lastTry = Date.now()
  useAccount.setState({ syncing: true, error: '' })
  try {
    for (let tries = 0; ; tries++) {
      const { remote, version, base } = await api.pull()
      const local = await collect()
      const merged = remote ? mergeSync(trusted(base, local), local, remote) : local
      if (await api.push(merged, version, !sameData(merged, remote))) {
        await apply(local, merged)
        break
      }
      if (tries === 3) throw new Error('Another computer is syncing. Dev Star will try again later.')
    }
  } catch (e) {
    useAccount.setState({ error: errorText(e) })
  } finally {
    running = false
    useAccount.setState({ syncing: false })
    if (again) {
      again = false
      schedule()
    }
  }
}

let timer = 0
function schedule(): void {
  if (!useAccount.getState().account?.sync) return
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void syncNow(), 10_000)
}

/** Starts keeping the account in step: at start, after changes, on coming back, and now and then. */
export function startSync(): void {
  if (window.sonico.start.private) return
  // A moment, so the change that asked for it has arrived here.
  api.onAsked(() => void window.setTimeout(() => void window.sonico.window.isFirst().then((first) => (first ? syncNow() : undefined)), 1500))
  api.onChanged((account) => useAccount.setState({ account }))
  void api.state().then((account) => {
    useAccount.setState({ account })
    void syncNow()
  })
  useBookmarks.subscribe(schedule)
  usePrefs.subscribe((s, old) => s.prefs !== old.prefs && schedule())
  useTools.subscribe((s, old) => (s.notes !== old.notes || s.siteNotes !== old.siteNotes || s.myLinks !== old.myLinks) && schedule())
  window.addEventListener('focus', () => Date.now() - lastTry > 5 * 60_000 && void syncNow())
  window.setInterval(() => void syncNow(), 15 * 60_000)
}
