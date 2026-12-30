import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { baseName, dirName, fileIcon, join, kindName, sizeText, timeText, under, type Entry, type Place } from './files'
import './explorer.css'

/*
 * The files explorer, in the style of Sonico IDE's: a tree of folders with an inline name box,
 * cut, copy, paste, rename and delete to the Recycle Bin. The browser's Files tool and Dev Star
 * Office's Files each give it a host: how to reach the files, open one, and draw an icon.
 */

export type IconComponent = (p: { name: string; size?: number; className?: string }) => React.JSX.Element

export interface ExplorerItem {
  label: string
  icon?: string
  keys?: string
  danger?: boolean
  disabled?: boolean
  onSelect(): void
}
export type ExplorerEntry = ExplorerItem | null | false | undefined

export interface ExplorerHost {
  /** app/Files.cs: an operation and its arguments. */
  fs<T>(op: string, ...args: unknown[]): Promise<T>
  /** A click on a file, or Enter. */
  open(entry: Entry): void
  /** What the menu's first item, Open, says for a file ("Open in Dev Star Docs"); null leaves it out. */
  openLabel?(entry: Entry): string | null
  /** More ways to open a file, at the top of its menu. */
  openItems?(entry: Entry): ExplorerEntry[]
  copyText(text: string): void
  pickFolder?(): Promise<string | null>
  /** Where the explorer keeps what is pinned and open (local storage). */
  storageKey: string
  Icon: IconComponent
  /** Files shown fainter: ones the host cannot open itself. */
  faint?(entry: Entry): boolean
  /** The selected file, for a host that shows more of it. */
  onSelect?(entry: Entry | null): void
  /** A file dialog: a click picks (Ctrl and Shift for more), a double click or Enter is open(). */
  pick?: { multiple: boolean; folders: boolean }
  /** What is picked, as it changes. */
  onMarked?(paths: string[]): void
  /** Files left out (a dialog's kinds of file). */
  visible?(entry: Entry): boolean
  /** A folder to show and select at first. */
  start?: string
}

const BAD_NAME = /[<>:"|?*\u0000-\u001f]/
const DIMMED = new Set(['node_modules', 'bin', 'obj', 'out', 'dist', '.git'])

type Edit = { mode: 'new-file' | 'new-folder'; dir: string } | { mode: 'rename'; path: string }
interface Menu {
  x: number
  y: number
  title?: string
  entries: ExplorerEntry[]
}

interface State {
  places: Place[]
  drives: Place[]
  pinned: string[]
  expanded: Record<string, boolean>
  children: Record<string, Entry[] | undefined>
  /** Folders that could not be read, and why. */
  failed: Record<string, string>
  selected: string | null
  edit: Edit | null
  clip: { paths: string[]; cut: boolean } | null
  confirmDelete: { path: string; isDir: boolean } | null
  error: string | null
  filter: string
  menu: Menu | null
  /** Picked in a file dialog. */
  marked: string[]
}

/** Icons picked as the explorer runs, for the office's icon set. */
export const TREE_ICONS = { icons: ['keyboard_arrow_down', 'chevron_right', 'keep_off', 'error'] }

/** An explorer with a state of its own (the Files tool and a file dialog are two). */
export function createExplorer(): (p: { host: ExplorerHost; title?: string }) => React.JSX.Element {
const useX = create<State>(() => ({
  places: [], drives: [], pinned: [], expanded: {}, children: {}, failed: {},
  selected: null, edit: null, clip: null, confirmDelete: null, error: null, filter: '', menu: null, marked: []
}))

/** The host of this explorer; set as it draws, so its rows have it from the start. */
let current: ExplorerHost | null = null
const host = (): ExplorerHost => current!
/** This explorer's tree, for its rows (another explorer may be on the page). */
let treeEl: HTMLElement | null = null
const errorText = (e: unknown): string => {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error:\s*/, '') || 'Something went wrong.'
}
const fail = (e: unknown): void => useX.setState({ error: errorText(e) })

/* ---------------- Remembering ---------------- */

function load(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(host().storageKey) ?? '{}') as { pinned?: string[]; expanded?: Record<string, boolean> }
    useX.setState({ pinned: Array.isArray(saved.pinned) ? saved.pinned.filter((p) => typeof p === 'string') : [], expanded: saved.expanded && typeof saved.expanded === 'object' ? saved.expanded : {} })
  } catch {
    /* A bad entry starts afresh. */
  }
}

function save(): void {
  const { pinned, expanded } = useX.getState()
  const open = Object.fromEntries(Object.entries(expanded).filter(([, v]) => v))
  try {
    localStorage.setItem(host().storageKey, JSON.stringify({ pinned, expanded: open }))
  } catch {
    /* Full or closed: not kept. */
  }
}

/* ---------------- Folders ---------------- */

async function refreshDir(dir: string): Promise<void> {
  try {
    const list = await host().fs<Entry[]>('list', dir)
    const { failed } = useX.getState()
    const { [dir]: _, ...rest } = failed
    useX.setState((s) => ({ children: { ...s.children, [dir]: list }, failed: rest }))
  } catch (e) {
    useX.setState((s) => ({ children: { ...s.children, [dir]: [] }, failed: { ...s.failed, [dir]: errorText(e) } }))
  }
}

async function toggleDir(dir: string, open?: boolean): Promise<void> {
  const now = open ?? !useX.getState().expanded[dir]
  useX.setState((s) => ({ expanded: { ...s.expanded, [dir]: now } }))
  save()
  if (now) await refreshDir(dir)
}

async function expand(dir: string): Promise<void> {
  if (!useX.getState().expanded[dir]) await toggleDir(dir, true)
}

async function loadPlaces(): Promise<void> {
  try {
    const { places, drives } = await host().fs<{ places: Place[]; drives: Place[] }>('places')
    useX.setState({ places, drives })
  } catch (e) {
    fail(e)
  }
}

function refreshAll(): void {
  void loadPlaces()
  for (const [path, open] of Object.entries(useX.getState().expanded)) if (open) void refreshDir(path)
}

function collapseAll(): void {
  useX.setState({ expanded: {} })
  save()
}

/** Is it a folder? From the listing it is in, or because it is a top folder. */
function isFolder(path: string): boolean {
  const s = useX.getState()
  if (s.pinned.includes(path) || s.places.some((p) => p.path === path) || s.drives.some((d) => d.path === path)) return true
  return !!s.children[dirName(path)]?.find((c) => c.path === path)?.isDir
}

const isTop = (path: string): boolean => {
  const s = useX.getState()
  return s.pinned.includes(path) || s.places.some((p) => p.path === path) || s.drives.some((d) => d.path === path)
}

function entryOf(path: string): Entry | null {
  return useX.getState().children[dirName(path)]?.find((c) => c.path === path) ?? null
}

function select(path: string | null): void {
  useX.setState({ selected: path })
  if (host().pick) mark(path ? [path] : [])
  host().onSelect?.(path ? entryOf(path) : null)
}

function mark(paths: string[]): void {
  useX.setState({ marked: paths })
  host().onMarked?.(paths)
}

/** A click in a file dialog: Ctrl adds or takes away, Shift picks all from the last one. */
function pickClick(e: React.MouseEvent, path: string): void {
  const h = host()
  const s = useX.getState()
  if (!h.pick?.multiple || (!e.ctrlKey && !e.shiftKey)) return select(path)
  if (e.ctrlKey) {
    const marked = s.marked.includes(path) ? s.marked.filter((p) => p !== path) : [...s.marked, path]
    useX.setState({ selected: path })
    h.onSelect?.(entryOf(path))
    return mark(marked)
  }
  const tree = (e.currentTarget as HTMLElement).closest('.xp-tree') as HTMLElement | null
  const all = tree ? rows(tree).filter((r) => r.dataset.file === '1').map((r) => r.dataset.path!) : []
  const from = all.indexOf(s.selected ?? path)
  const to = all.indexOf(path)
  if (from < 0 || to < 0) return select(path)
  useX.setState({ selected: path })
  h.onSelect?.(entryOf(path))
  mark(all.slice(Math.min(from, to), Math.max(from, to) + 1))
}

/** Opens the folders down to one and selects it. */
async function reveal(path: string): Promise<void> {
  const s = useX.getState()
  const tops = [...s.pinned, ...s.places.map((p) => p.path), ...s.drives.map((d) => d.path)].filter((t) => under(path, t)).sort((a, b) => b.length - a.length)
  const top = tops[0]
  if (!top) return
  const chain: string[] = []
  for (let d = path; d.toLowerCase() !== top.toLowerCase() && d !== dirName(d); d = dirName(d)) chain.unshift(d)
  await expand(top)
  for (const d of chain) await expand(d)
  select(path)
  requestAnimationFrame(() => (treeEl ? rows(treeEl) : []).find((r) => r.dataset.path === path)?.scrollIntoView({ block: 'center' }))
}

/* ---------------- Changes ---------------- */

function nameProblem(name: string, folder: boolean): string | null {
  if (!name.trim()) return 'Type a name.'
  if (BAD_NAME.test(name)) return 'A name cannot contain < > : " | ? *'
  if (/(^|[\\/])\.\.?([\\/]|$)/.test(name) || /^[\\/]/.test(name)) return 'Use a plain name or a relative path.'
  if (folder && /[\\/]/.test(name)) return 'Create one folder at a time.'
  if (/[ .]$/.test(name)) return 'A name cannot end with a space or a dot.'
  return null
}

async function startNew(dir: string, mode: 'new-file' | 'new-folder'): Promise<void> {
  await expand(dir)
  useX.setState({ edit: { mode, dir }, error: null })
}

async function createItem(dir: string, name: string, folder: boolean): Promise<void> {
  const problem = nameProblem(name, folder)
  if (problem) return fail(problem)
  const path = join(dir, name.trim())
  try {
    await host().fs(folder ? 'mkdir' : 'create', path)
    useX.setState({ edit: null, error: null })
    await refreshDir(dir)
    // "notes/today.txt" made a folder too: show it.
    for (let d = dirName(path); under(d, dir) && d.toLowerCase() !== dir.toLowerCase(); d = dirName(d)) {
      useX.setState((s) => ({ expanded: { ...s.expanded, [d]: true } }))
      await refreshDir(d)
    }
    select(path)
  } catch (e) {
    fail(e)
  }
}

async function renameItem(path: string, name: string): Promise<void> {
  const folder = isFolder(path)
  const problem = nameProblem(name, folder)
  if (problem) return fail(problem)
  if (name === baseName(path)) return useX.setState({ edit: null })
  const to = join(dirName(path), name.trim())
  try {
    await host().fs('rename', path, to)
    moveOpen(path, to)
    useX.setState({ edit: null, error: null })
    await refreshDir(dirName(path))
    select(to)
  } catch (e) {
    fail(e)
  }
}

/** Open folders inside one that moved stay open at their new place. */
function moveOpen(from: string, to: string): void {
  const s = useX.getState()
  const expanded: Record<string, boolean> = {}
  for (const [p, v] of Object.entries(s.expanded)) expanded[under(p, from) ? to + p.slice(from.length) : p] = v
  const pinned = s.pinned.map((p) => (under(p, from) ? to + p.slice(from.length) : p))
  useX.setState({ expanded, pinned })
  save()
  for (const [p, v] of Object.entries(expanded)) if (v && under(p, to)) void refreshDir(p)
}

function askDelete(path: string): void {
  useX.setState({ confirmDelete: { path, isDir: isFolder(path) } })
}

async function deleteItem(path: string): Promise<void> {
  try {
    await host().fs('trash', path)
    useX.setState((s) => ({ error: null, selected: s.selected && under(s.selected, path) ? null : s.selected }))
    await refreshDir(dirName(path))
  } catch (e) {
    fail(e)
  }
}

/** "notes.txt" → "notes copy.txt", then "notes copy 2.txt"… */
async function freeName(dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  let candidate = join(dir, name)
  for (let n = 1; await host().fs<boolean>('exists', candidate); n++) candidate = join(dir, `${stem} copy${n > 1 ? ` ${n}` : ''}${ext}`)
  return candidate
}

async function paste(dir: string): Promise<void> {
  const clip = useX.getState().clip
  if (!clip) return
  try {
    for (const from of clip.paths) {
      if (clip.cut) {
        if (under(dir, from)) throw new Error(`${baseName(from)} cannot go inside itself.`)
        if (dirName(from).toLowerCase() === dir.toLowerCase()) continue
        const to = join(dir, baseName(from))
        await host().fs('rename', from, to)
        moveOpen(from, to)
        await refreshDir(dirName(from))
      } else {
        await host().fs('copy', from, await freeName(dir, baseName(from)))
      }
    }
    if (clip.cut) useX.setState({ clip: null })
    useX.setState({ error: null })
    await expand(dir)
    await refreshDir(dir)
  } catch (e) {
    fail(e)
  }
}

async function duplicate(path: string): Promise<void> {
  try {
    const to = await freeName(dirName(path), baseName(path))
    await host().fs('copy', path, to)
    await refreshDir(dirName(path))
    select(to)
  } catch (e) {
    fail(e)
  }
}

function pin(path: string, on: boolean): void {
  useX.setState((s) => ({ pinned: on ? [...s.pinned.filter((p) => p !== path), path] : s.pinned.filter((p) => p !== path) }))
  save()
}

async function pinFolder(): Promise<void> {
  const path = await host().pickFolder?.()
  if (!path) return
  pin(path, true)
  await expand(path)
  select(path)
}

/* ---------------- Menu ---------------- */

function openMenu(e: React.MouseEvent, path: string): void {
  e.preventDefault()
  e.stopPropagation()
  select(path)
  const h = host()
  const s = useX.getState()
  const dir = isFolder(path)
  const top = isTop(path)
  const pinned = s.pinned.includes(path)
  const entry = entryOf(path)
  const where = dir ? path : dirName(path)
  const clip = s.clip
  const isDrive = s.drives.some((d) => d.path === path)
  const entries: ExplorerEntry[] = [
    !dir && entry && h.openLabel?.(entry) !== null && { label: h.openLabel?.(entry) ?? 'Open', icon: 'draft', keys: 'Enter', onSelect: () => h.open(entry) },
    ...(!dir && entry && h.openItems ? h.openItems(entry) : []),
    dir && { label: 'New file…', icon: 'note_add', onSelect: () => void startNew(path, 'new-file') },
    dir && { label: 'New folder…', icon: 'create_new_folder', onSelect: () => void startNew(path, 'new-folder') },
    null,
    { label: 'Show in File Explorer', icon: 'folder_open', keys: 'Shift+Alt+R', onSelect: () => void h.fs('reveal', path).catch(fail) },
    dir && !pinned && !isDrive && { label: 'Pin to the top', icon: 'keep', onSelect: () => pin(path, true) },
    pinned && { label: 'Unpin', icon: 'keep_off', onSelect: () => pin(path, false) },
    null,
    !top && { label: 'Cut', icon: 'content_cut', keys: 'Ctrl+X', onSelect: () => useX.setState({ clip: { paths: [path], cut: true } }) },
    !top && { label: 'Copy', icon: 'content_copy', keys: 'Ctrl+C', onSelect: () => useX.setState({ clip: { paths: [path], cut: false } }) },
    dir && { label: clip ? `Paste ${baseName(clip.paths[0]!)}` : 'Paste', icon: 'content_paste', keys: 'Ctrl+V', disabled: !clip, onSelect: () => void paste(where) },
    !top && !dir && { label: 'Duplicate', icon: 'file_copy', onSelect: () => void duplicate(path) },
    null,
    { label: 'Copy path', icon: 'link', keys: 'Shift+Alt+C', onSelect: () => h.copyText(path) },
    { label: 'Copy name', icon: 'text_fields', onSelect: () => h.copyText(baseName(path)) },
    null,
    !top && { label: 'Rename…', icon: 'edit', keys: 'F2', onSelect: () => useX.setState({ edit: { mode: 'rename', path }, error: null }) },
    !top && { label: 'Delete', icon: 'delete', keys: 'Del', danger: true, onSelect: () => askDelete(path) },
    top && dir && { label: 'Refresh', icon: 'refresh', onSelect: () => void refreshDir(path) }
  ]
  useX.setState({ menu: { x: e.clientX, y: e.clientY, entries, title: baseName(path) } })
}

/* ---------------- Keys ---------------- */

function rows(tree: HTMLElement): HTMLElement[] {
  return [...tree.querySelectorAll<HTMLElement>('.xp-row[data-path]')]
}

function onTreeKey(e: React.KeyboardEvent<HTMLDivElement>): void {
  const s = useX.getState()
  if (s.edit || (e.target as HTMLElement).tagName === 'INPUT') return
  const path = s.selected
  const key = `${e.ctrlKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${e.key.length === 1 ? e.key.toUpperCase() : e.key}`
  const all = rows(e.currentTarget)
  const at = all.findIndex((r) => r.dataset.path === path)
  const go = (i: number): void => {
    const row = all[Math.max(0, Math.min(all.length - 1, i))]
    if (!row) return
    row.focus()
    select(row.dataset.path!)
  }
  if (key === 'ArrowDown') return void (e.preventDefault(), go(at + 1))
  if (key === 'ArrowUp') return void (e.preventDefault(), go(at < 0 ? 0 : at - 1))
  if (key === 'Home') return void (e.preventDefault(), go(0))
  if (key === 'End') return void (e.preventDefault(), go(all.length - 1))
  if (!path) return
  const dir = isFolder(path)
  const top = isTop(path)
  const actions: Record<string, () => void> = {
    ArrowRight: () => (dir && !s.expanded[path] ? void toggleDir(path, true) : go(at + 1)),
    ArrowLeft: () => {
      if (dir && s.expanded[path]) return void toggleDir(path, false)
      const parent = all.find((r) => r.dataset.path === dirName(path))
      if (parent && !top) go(all.indexOf(parent))
    },
    Enter: () => {
      if (dir) return void toggleDir(path)
      const entry = entryOf(path)
      if (entry) host().open(entry)
    },
    F2: () => !top && useX.setState({ edit: { mode: 'rename', path }, error: null }),
    Delete: () => !top && askDelete(path),
    'Ctrl+C': () => !top && useX.setState({ clip: { paths: [path], cut: false } }),
    'Ctrl+X': () => !top && useX.setState({ clip: { paths: [path], cut: true } }),
    'Ctrl+V': () => void paste(dir ? path : dirName(path)),
    'Shift+Alt+R': () => void host().fs('reveal', path).catch(fail),
    'Shift+Alt+C': () => host().copyText(path),
    F5: () => refreshAll()
  }
  const run = actions[key]
  if (!run) return
  e.preventDefault()
  e.stopPropagation()
  run()
}

/* ---------------- Views ---------------- */

/** The explorer. */
function Explorer({ host: given, title = 'Explorer' }: { host: ExplorerHost; title?: string }): React.JSX.Element {
  const { places, drives, pinned, error, confirmDelete, edit, filter, menu } = useX()
  const [ready, setReady] = useState(false)
  const Icon = given.Icon
  current = given

  useEffect(() => {
    load()
    void loadPlaces().then(() => {
      setReady(true)
      for (const [path, open] of Object.entries(useX.getState().expanded)) if (open) void refreshDir(path)
      if (given.start) void reveal(given.start)
    })
    // Files change outside too: look again when the window comes back.
    const onFocus = (): void => {
      for (const [path, open] of Object.entries(useX.getState().expanded)) if (open) void refreshDir(path)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const target = (): string | null => {
    const sel = useX.getState().selected
    if (!sel) return pinned[0] ?? places[0]?.path ?? null
    return isFolder(sel) ? sel : dirName(sel)
  }

  return (
    <div className="xp">
      <div className="xp-head">
        <span>{title}</span>
        <span className="xp-actions">
          <button className="xp-btn" title="New file" aria-label="New file" onClick={() => { const t = target(); if (t) void startNew(t, 'new-file') }}>
            <Icon name="note_add" size={15} />
          </button>
          <button className="xp-btn" title="New folder" aria-label="New folder" onClick={() => { const t = target(); if (t) void startNew(t, 'new-folder') }}>
            <Icon name="create_new_folder" size={15} />
          </button>
          {given.pickFolder && (
            <button className="xp-btn" title="Pin a folder" aria-label="Pin a folder" onClick={() => void pinFolder()}>
              <Icon name="keep" size={15} />
            </button>
          )}
          <button className="xp-btn" title="Refresh (F5)" aria-label="Refresh" onClick={refreshAll}>
            <Icon name="refresh" size={15} />
          </button>
          <button className="xp-btn" title="Collapse all" aria-label="Collapse all" onClick={collapseAll}>
            <Icon name="unfold_less" size={15} />
          </button>
        </span>
      </div>
      <label className="xp-filter">
        <Icon name="filter_list" size={15} />
        <input value={filter} placeholder="Filter open folders" spellCheck={false} aria-label="Filter open folders" onChange={(e) => useX.setState({ filter: e.target.value })} onKeyDown={(e) => e.key === 'Escape' && useX.setState({ filter: '' })} />
        {filter && (
          <button className="xp-btn" aria-label="Clear the filter" onClick={() => useX.setState({ filter: '' })}>
            <Icon name="close" size={14} />
          </button>
        )}
      </label>
      <div className="xp-tree" role="tree" aria-label={title} onKeyDown={onTreeKey} ref={(el) => void (treeEl = el)}>
        {pinned.length > 0 && <div className="xp-section">Pinned</div>}
        {pinned.map((p) => (
          <Node key={`pin ${p}`} path={p} name={baseName(p)} isDir depth={0} icon="keep" />
        ))}
        {places.length > 0 && <div className="xp-section">Places</div>}
        {places.map((p) => (
          <Node key={p.path} path={p.path} name={p.name} isDir depth={0} icon={p.icon} />
        ))}
        {drives.length > 0 && <div className="xp-section">Drives</div>}
        {drives.map((d) => (
          <Node key={d.path} path={d.path} name={d.name} isDir depth={0} icon={d.icon} hint={d.total ? `${sizeText(d.free ?? 0)} free of ${sizeText(d.total)}` : undefined} />
        ))}
        {ready && !places.length && !drives.length && !pinned.length && <div className="xp-empty">No folders to show.</div>}
      </div>
      <Status />
      {error && !edit && (
        <button className="xp-error" onClick={() => useX.setState({ error: null })} title="Close">
          <Icon name="error" size={15} />
          <span>{error}</span>
        </button>
      )}
      {confirmDelete && <DeleteDialog {...confirmDelete} />}
      {menu && <MenuView menu={menu} />}
    </div>
  )
}

/** The selected file's kind, size and date, under the tree. */
function Status(): React.JSX.Element | null {
  const selected = useX((s) => s.selected)
  const children = useX((s) => (s.selected ? s.children[dirName(s.selected)] : undefined))
  const entry = selected ? children?.find((c) => c.path === selected) : undefined
  if (!entry) return null
  return (
    <div className="xp-status" title={entry.path}>
      <span>{kindName(entry)}</span>
      {!entry.isDir && <span>{sizeText(entry.size)}</span>}
      {entry.modified > 0 && <span>{timeText(entry.modified)}</span>}
    </div>
  )
}

function DeleteDialog({ path, isDir }: { path: string; isDir: boolean }): React.JSX.Element {
  const Icon = host().Icon
  const close = (): void => useX.setState({ confirmDelete: null })
  const ok = useRef<HTMLButtonElement>(null)
  useEffect(() => ok.current?.focus(), [])
  return (
    <div className="xp-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), close())}>
      <div className="xp-modal" role="dialog" aria-modal="true" aria-label={`Delete ${baseName(path)}?`}>
        <h2>Delete {baseName(path)}?</h2>
        <p>{isDir ? 'This folder and everything in it go' : 'This file goes'} to the Recycle Bin, so you can restore it from there.</p>
        <div className="xp-modal-foot">
          <button className="xp-button" onClick={close}>
            Cancel
          </button>
          <button
            ref={ok}
            className="xp-button danger"
            onClick={() => {
              close()
              void deleteItem(path)
            }}
          >
            <Icon name="delete" size={16} />
            Move to Recycle Bin
          </button>
        </div>
      </div>
    </div>
  )
}

function MenuView({ menu }: { menu: Menu }): React.JSX.Element {
  const Icon = host().Icon
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const items = useMemo(() => {
    // No separator first, last or twice.
    const out: (ExplorerItem | null)[] = []
    for (const e of menu.entries) {
      if (e === false || e === undefined) continue
      if (e === null && (!out.length || out[out.length - 1] === null)) continue
      out.push(e)
    }
    while (out.length && out[out.length - 1] === null) out.pop()
    return out
  }, [menu])
  const [active, setActive] = useState(-1)
  const close = (): void => useX.setState({ menu: null })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({ left: Math.max(4, Math.min(menu.x, innerWidth - r.width - 6)), top: Math.max(4, Math.min(menu.y, innerHeight - r.height - 6)) })
    el.focus()
  }, [menu])

  useEffect(() => {
    const away = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('mousedown', away, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', away, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [])

  const enabled = items.map((it, i) => (it && !it.disabled ? i : -1)).filter((i) => i >= 0)
  const choose = (it: ExplorerItem): void => {
    close()
    it.onSelect()
  }
  return (
    <div
      ref={ref}
      className="xp-menu"
      role="menu"
      tabIndex={-1}
      style={pos ?? { left: -9999, top: -9999 }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const at = enabled.indexOf(active)
        if (e.key === 'Escape') close()
        else if (e.key === 'ArrowDown') setActive(enabled[(at + 1) % enabled.length] ?? -1)
        else if (e.key === 'ArrowUp') setActive(enabled[(at - 1 + enabled.length) % enabled.length] ?? -1)
        else if ((e.key === 'Enter' || e.key === ' ') && items[active]) choose(items[active]!)
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {menu.title && <div className="xp-menu-title">{menu.title}</div>}
      {items.map((it, i) =>
        it === null ? (
          <div key={i} className="xp-menu-sep" role="separator" />
        ) : (
          <button key={i} role="menuitem" className={`xp-menu-item ${i === active ? 'active' : ''} ${it.danger ? 'danger' : ''}`} disabled={it.disabled} onMouseEnter={() => setActive(it.disabled ? -1 : i)} onMouseLeave={() => setActive(-1)} onClick={() => choose(it)}>
            <span className="xp-menu-icon">{it.icon && <Icon name={it.icon} size={16} />}</span>
            <span className="xp-menu-label">{it.label}</span>
            {it.keys && <span className="xp-menu-keys">{it.keys}</span>}
          </button>
        )
      )}
    </div>
  )
}

/** The inline box for a new name or a rename. Enter confirms, Escape cancels. */
function NameBox({ initial, folder, depth, onDone }: { initial: string; folder: boolean; depth: number; onDone(name: string | null): void }): React.JSX.Element {
  const Icon = host().Icon
  const ref = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initial)
  const error = useX((s) => s.error)
  const done = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    // The name without its extension is selected, as in File Explorer.
    const dot = initial.lastIndexOf('.')
    el.setSelectionRange(0, !folder && dot > 0 ? dot : initial.length)
  }, [initial, folder])

  const finish = (name: string | null): void => {
    if (done.current) return
    if (name !== null) {
      const problem = name.trim() ? nameProblem(name, folder) : null
      if (problem) return useX.setState({ error: problem })
    }
    done.current = true
    onDone(name !== null && name.trim() ? name : null)
    // A create or rename that fails keeps the box, with the error.
    setTimeout(() => (done.current = false), 0)
  }

  const icon = folder ? { icon: 'folder', tone: 'xp-tone-muted' } : fileIcon(value || 'file')
  return (
    <div className="xp-row editing" style={{ paddingLeft: 8 + depth * 14 }}>
      <span className="xp-chevron" />
      <Icon name={icon.icon} size={15} className={icon.tone} />
      <div className="xp-edit">
        <input
          ref={ref}
          className={`xp-input ${error ? 'invalid' : ''}`}
          value={value}
          spellCheck={false}
          aria-label={folder ? 'Folder name' : 'File name'}
          onChange={(e) => {
            setValue(e.target.value)
            useX.setState({ error: null })
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') finish(value)
            if (e.key === 'Escape') finish(null)
          }}
          // Clicking away keeps a good new name and drops a bad or unchanged one.
          onBlur={() => finish(value.trim() && value !== initial && !nameProblem(value, folder) ? value : null)}
        />
        {error && <div className="xp-input-error">{error}</div>}
      </div>
    </div>
  )
}

interface NodeProps {
  path: string
  name: string
  isDir: boolean
  depth: number
  /** A top folder's icon (a place, a drive, a pinned folder). */
  icon?: string
  hint?: string
}

function Node({ path, name, isDir, depth, icon, hint }: NodeProps): React.JSX.Element {
  const Icon = host().Icon
  const expanded = useX((s) => !!s.expanded[path])
  const children = useX((s) => s.children[path])
  const failed = useX((s) => s.failed[path])
  const selected = useX((s) => s.selected === path)
  const marked = useX((s) => s.marked.includes(path))
  const cut = useX((s) => !!s.clip?.cut && s.clip.paths.includes(path))
  const edit = useX((s) => s.edit)
  const filter = useX((s) => s.filter.trim().toLowerCase())
  const indent = { paddingLeft: 8 + depth * 14 }
  const renaming = edit?.mode === 'rename' && edit.path === path

  if (renaming) return <NameBox initial={name} folder={isDir} depth={depth} onDone={(n) => (n === null ? useX.setState({ edit: null, error: null }) : void renameItem(path, n))} />

  if (!isDir) {
    const look = fileIcon(path)
    const entry = { name, path, isDir, size: 0, modified: 0 }
    const faint = host().faint?.(entry)
    return (
      <button
        role="treeitem"
        aria-selected={selected}
        data-path={path}
        data-file="1"
        className={`xp-row ${selected || marked ? 'selected' : ''} ${cut ? 'cut' : ''} ${faint ? 'faint' : ''}`}
        style={indent}
        onClick={(e) => {
          if (host().pick) return pickClick(e, path)
          select(path)
          const full = entryOf(path)
          if (full) host().open(full)
        }}
        onDoubleClick={() => {
          const full = entryOf(path)
          if (host().pick && full) host().open(full)
        }}
        onFocus={() => useX.getState().selected !== path && select(path)}
        onContextMenu={(e) => openMenu(e, path)}
        title={path}
      >
        <span className="xp-chevron" />
        <Icon name={look.icon} size={15} className={look.tone} />
        <span className="xp-name">{name}</span>
      </button>
    )
  }

  const creating = edit && edit.mode !== 'rename' && edit.dir === path ? edit : null
  const visible = host().visible
  const listed = visible ? children?.filter((c) => visible(c)) : children
  const shown = filter ? listed?.filter((c) => c.isDir || c.name.toLowerCase().includes(filter)) : listed
  return (
    <>
      <button
        role="treeitem"
        aria-expanded={expanded}
        aria-selected={selected}
        data-path={path}
        className={`xp-row ${depth === 0 ? 'root' : ''} ${DIMMED.has(name.toLowerCase()) ? 'dimmed' : ''} ${selected || marked ? 'selected' : ''} ${cut ? 'cut' : ''}`}
        style={indent}
        onClick={() => {
          select(path)
          void toggleDir(path)
        }}
        onFocus={() => useX.getState().selected !== path && select(path)}
        onDoubleClick={() => host().pick?.folders && host().open({ name, path, isDir: true, size: 0, modified: 0 })}
        onContextMenu={(e) => openMenu(e, path)}
        title={hint ? `${path}\n${hint}` : path}
      >
        <Icon name={expanded ? 'keyboard_arrow_down' : 'chevron_right'} size={16} className="xp-chevron" />
        {icon ? <Icon name={icon} size={15} className="xp-tone-place" /> : null}
        <span className="xp-name">{name}</span>
        {hint && depth === 0 && <span className="xp-badge">{hint.split(' free')[0]}</span>}
      </button>
      {expanded && creating && (
        <NameBox initial="" folder={creating.mode === 'new-folder'} depth={depth + 1} onDone={(n) => (n === null ? useX.setState({ edit: null, error: null }) : void createItem(path, n, creating.mode === 'new-folder'))} />
      )}
      {expanded && failed && (
        <div className="xp-row note" style={{ paddingLeft: 8 + (depth + 1) * 14 }}>
          <span className="xp-chevron" />
          <span className="xp-name">{failed}</span>
        </div>
      )}
      {expanded && !failed && children === undefined && (
        <div className="xp-row note" style={{ paddingLeft: 8 + (depth + 1) * 14 }}>
          <span className="xp-chevron" />
          <span className="xp-name">Opening…</span>
        </div>
      )}
      {expanded && !failed && children?.length === 0 && !creating && (
        <div className="xp-row note" style={{ paddingLeft: 8 + (depth + 1) * 14 }}>
          <span className="xp-chevron" />
          <span className="xp-name">Empty folder</span>
        </div>
      )}
      {expanded && shown?.map((c) => <Node key={c.path} path={c.path} name={c.name} isDir={c.isDir} depth={depth + 1} />)}
    </>
  )
}

return Explorer
}

/** The explorer of the Files tool (and of the office's Files). */
export const Explorer = createExplorer()
