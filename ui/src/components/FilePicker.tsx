import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { createExplorer, type ExplorerHost } from '../explorer/Explorer'
import { baseName, dirName, extensionOf, fileIcon, join, kindName, sizeText, timeText, type Entry } from '../explorer/files'
import type { PickRequest } from '../shared/api'
import { Icon } from './Icon'

/*
 * Dev Star's file dialog, in place of Windows' one: Sonico IDE's explorer, a preview of the file
 * picked and its name. A site's "choose a file", Save as for downloads, and folders asked for in
 * Settings all come here (app/BrowserWindow.cs, Pick).
 */

const PickerExplorer = createExplorer()
const LAST = 'devstar.picker.last'
const BAD_NAME = /[<>:"|?*\\/\u0000-\u001f]/

interface Asked {
  id: number
  request: PickRequest
}

const usePicks = create<{ queue: Asked[] }>(() => ({ queue: [] }))

const fs = <T,>(op: string, ...args: unknown[]): Promise<T> => window.sonico.files.do<T>(op, args)

/* ---------------- Kinds of file ---------------- */

const GROUPS: Record<string, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif', 'heic', 'heif', 'tif', 'tiff', 'jfif'],
  video: ['mp4', 'webm', 'mov', 'mkv', 'avi', 'wmv', 'm4v', '3gp', 'ogv'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba', 'wma'],
  text: ['txt', 'csv', 'tsv', 'md', 'html', 'htm', 'css', 'js', 'json', 'xml', 'log', 'ics', 'vcf']
}
const MIMES: Record<string, string[]> = {
  'application/pdf': ['pdf'],
  'application/msword': ['doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.ms-excel': ['xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'application/vnd.ms-powerpoint': ['ppt'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/zip': ['zip'],
  'application/x-zip-compressed': ['zip'],
  'application/json': ['json'],
  'application/rtf': ['rtf'],
  'image/jpeg': ['jpg', 'jpeg', 'jfif'],
  'image/svg+xml': ['svg'],
  'image/x-icon': ['ico'],
  'text/plain': ['txt'],
  'text/csv': ['csv'],
  'text/html': ['html', 'htm'],
  'text/markdown': ['md']
}

/** What a file input's accept="image/*,.pdf" lets through, and how to say it; null when anything goes. */
export function kindsOf(accept: string | undefined): { label: string; exts: Set<string> } | null {
  const parts = (accept ?? '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean)
  if (!parts.length) return null
  const exts = new Set<string>()
  const words: string[] = []
  for (const p of parts) {
    if (p.startsWith('.')) exts.add(p.slice(1))
    else if (p.endsWith('/*') && GROUPS[p.slice(0, -2)]) {
      GROUPS[p.slice(0, -2)]!.forEach((e) => exts.add(e))
      words.push({ image: 'Pictures', video: 'Videos', audio: 'Sound', text: 'Text' }[p.slice(0, -2)]!)
    } else if (MIMES[p]) MIMES[p]!.forEach((e) => exts.add(e))
    else if (/^[a-z]+\/[a-z0-9.+-]+$/.test(p) && GROUPS[p.split('/')[0]!]?.includes(p.split('/')[1]!)) exts.add(p.split('/')[1]!)
    // A kind not known here: everything is shown, not too little.
    else return null
  }
  const listed = [...exts].filter((e) => !Object.values(GROUPS).some((g) => g.includes(e)) || !words.length)
  const label = words.length ? `${words.join(', ')}${listed.length ? ` and ${listed.map((e) => `.${e}`).join(' ')}` : ''}` : [...exts].map((e) => `.${e}`).join(' ')
  return { label, exts }
}

/* ---------------- The dialog ---------------- */

/** Answers the app's asks, one at a time. In every window (the browser's and the office's). */
export function FilePickerLayer(): React.JSX.Element | null {
  const queue = usePicks((s) => s.queue)
  useEffect(
    () =>
      window.sonico.files.onPick((id, request) => {
        usePicks.setState((s) => ({ queue: [...s.queue, { id, request }] }))
      }),
    []
  )
  const first = queue[0]
  if (!first) return null
  return <FilePicker key={first.id} asked={first} />
}

function answer(id: number, paths: string[] | null): void {
  window.sonico.files.answer(id, paths)
  usePicks.setState((s) => ({ queue: s.queue.filter((a) => a.id !== id) }))
}

function FilePicker({ asked }: { asked: Asked }): React.JSX.Element {
  const { id, request } = asked
  const kinds = useMemo(() => (request.kind === 'open' ? kindsOf(request.accept) : null), [request])
  const [onlyKinds, setOnlyKinds] = useState(true)
  const [selected, setSelected] = useState<Entry | null>(null)
  const [marked, setMarked] = useState<string[]>([])
  const [name, setName] = useState(request.name ?? '')
  const [replace, setReplace] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  // Where it starts: where it was asked to, where the last pick was, or else Documents (Save as) or Downloads.
  const [start, setStart] = useState<string | null>(() => request.start || localStorage.getItem(LAST) || null)
  const [folder, setFolder] = useState(start ?? '')
  useEffect(() => {
    if (start !== null) return
    void fs<{ places: { name: string; path: string }[] }>('places')
      .then(({ places }) => {
        const path = (places.find((p) => p.name === (request.kind === 'save' ? 'Documents' : 'Downloads')) ?? places[0])?.path ?? ''
        setFolder(path)
        setStart(path)
      })
      .catch(() => setStart(''))
  }, [start, request.kind])

  const done = (paths: string[] | null): void => {
    if (paths?.length) localStorage.setItem(LAST, request.kind === 'folder' ? paths[0]! : dirName(paths[0]!))
    answer(id, paths)
  }

  const files = (paths: string[]): string[] => paths.filter((p) => request.kind !== 'open' || !/[\\/]$/.test(p))

  async function confirm(entry?: Entry): Promise<void> {
    setProblem(null)
    if (request.kind === 'folder') {
      const path = entry?.isDir ? entry.path : selected?.isDir ? selected.path : folder
      return path ? done([path]) : setProblem('Pick a folder.')
    }
    if (request.kind === 'open') {
      // A double click on a file opens it, or all picked with it.
      const picked = entry ? (marked.includes(entry.path) && request.multiple ? marked : [entry.path]) : marked
      const chosen = files(picked)
      const real = await Promise.all(chosen.map(async (p) => ((await fs<boolean>('exists', p)) ? p : null)))
      const ok = real.filter((p): p is string => !!p && !isFolderPath(p))
      return ok.length ? done(request.multiple ? ok : ok.slice(0, 1)) : setProblem(request.multiple ? 'Pick one or more files.' : 'Pick a file.')
    }
    // Save as: a name in the folder picked.
    const clean = name.trim()
    if (!clean) return setProblem('Type a name.')
    if (BAD_NAME.test(clean) || /[ .]$/.test(clean)) return setProblem('A name cannot contain < > : " / \\ | ? * or end with a space or a dot.')
    if (!folder) return setProblem('Pick a folder.')
    const path = join(folder, clean)
    if (replace !== path && (await fs<boolean>('exists', path))) return setReplace(path)
    done([path])
  }

  // Folders the explorer listed, to tell a picked folder from a file.
  const folders = useRef(new Set<string>())
  const isFolderPath = (p: string): boolean => folders.current.has(p.toLowerCase())

  const host = useMemo<ExplorerHost>(
    () => ({
      fs,
      storageKey: 'devstar.picker',
      Icon: ({ name: n, size, className }) => <Icon name={n} size={size} className={className} />,
      copyText: (text) => void navigator.clipboard.writeText(text),
      pick: { multiple: !!request.multiple, folders: request.kind === 'folder' },
      start: start || undefined,
      visible: (e) => {
        if (e.isDir) {
          folders.current.add(e.path.toLowerCase())
          return true
        }
        if (request.kind === 'folder') return false
        return !kinds || !onlyKinds || kinds.exts.has(extensionOf(e.name))
      },
      openLabel: () => (request.kind === 'save' ? null : 'Choose'),
      open: (e) => void confirm(e),
      onSelect: (e) => {
        setSelected(e)
        setReplace(null)
        setProblem(null)
        if (!e) return
        if (e.isDir) folders.current.add(e.path.toLowerCase())
        setFolder(e.isDir ? e.path : dirName(e.path))
        // Save as over a file: its name, as in Windows.
        if (request.kind === 'save' && !e.isDir) setName(e.name)
      },
      onMarked: setMarked
    }),
    // confirm reads the newest state through the closures it is made with each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [request, kinds, onlyKinds, start, marked, name, folder, replace, selected]
  )

  useEffect(() => {
    if (request.kind !== 'save') return
    const el = nameRef.current
    if (!el) return
    el.focus()
    const dot = el.value.lastIndexOf('.')
    el.setSelectionRange(0, dot > 0 ? dot : el.value.length)
  }, [request.kind])

  const title = request.title || (request.kind === 'save' ? 'Save as' : request.kind === 'folder' ? 'Choose a folder' : request.multiple ? 'Choose files' : 'Choose a file')
  const action = request.kind === 'save' ? (replace ? 'Replace' : 'Save') : request.kind === 'folder' ? 'Choose folder' : request.multiple && marked.length > 1 ? `Choose ${files(marked).length} files` : 'Choose'
  const pickedFiles = files(marked).filter((p) => !isFolderPath(p))
  const ready = request.kind === 'open' ? pickedFiles.length > 0 : request.kind === 'folder' ? !!(selected?.isDir || folder) : !!name.trim()

  return (
    <div
      className="scrim fp-scrim"
      onMouseDown={(e) => e.target === e.currentTarget && done(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.xp-menu, .xp-modal, .xp-input')) {
          e.stopPropagation()
          done(null)
        }
      }}
    >
      <div className="fp card" role="dialog" aria-modal="true" aria-label={title}>
        <header className="fp-head">
          <Icon name={request.kind === 'save' ? 'save' : request.kind === 'folder' ? 'folder_open' : 'upload_file'} size={20} />
          <div className="fp-titles">
            <h2>{title}</h2>
            {request.site && (
              <span className="fp-site">
                <Icon name="lock" size={12} />
                {request.site} asks for {request.kind === 'folder' ? 'a folder' : request.multiple ? 'files' : 'a file'}
              </span>
            )}
          </div>
          <span className="spacer" />
          <button className="icon-btn tiny ghost" aria-label="Cancel" title="Cancel (Esc)" onClick={() => done(null)}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="fp-body">
          <div className="fp-tree">
            {start !== null && <PickerExplorer host={host} title={request.kind === 'folder' ? 'Folders' : 'Explorer'} />}
          </div>
          <aside className="fp-side">
            <Preview selected={selected} marked={pickedFiles} kind={request.kind} folder={folder} />
          </aside>
        </div>
        <footer className="fp-foot">
          <label className="fp-name">
            <span>{request.kind === 'folder' ? 'Folder' : 'File name'}</span>
            {request.kind === 'save' ? (
              <input
                ref={nameRef}
                className="settings-input"
                value={name}
                spellCheck={false}
                aria-label="File name"
                onChange={(e) => {
                  setName(e.target.value)
                  setReplace(null)
                  setProblem(null)
                }}
                onKeyDown={(e) => e.key === 'Enter' && void confirm()}
              />
            ) : (
              <input
                className="settings-input"
                readOnly
                aria-label={request.kind === 'folder' ? 'Folder' : 'Files picked'}
                value={request.kind === 'folder' ? (selected?.isDir ? selected.path : folder) : pickedFiles.length > 1 ? pickedFiles.map((p) => `"${baseName(p)}"`).join(' ') : pickedFiles[0] ? baseName(pickedFiles[0]) : ''}
                placeholder={request.kind === 'folder' ? 'Pick a folder on the left' : request.multiple ? 'Pick files on the left (Ctrl or Shift for more)' : 'Pick a file on the left'}
              />
            )}
          </label>
          {kinds && (
            <select className="settings-input fp-kinds" value={onlyKinds ? 'kinds' : 'all'} aria-label="Kinds of file" onChange={(e) => setOnlyKinds(e.target.value === 'kinds')}>
              <option value="kinds">{kinds.label}</option>
              <option value="all">All files</option>
            </select>
          )}
          <div className="fp-buttons">
            {(problem || replace) && <span className={`fp-problem ${replace ? 'warn' : ''}`}>{replace ? `${baseName(replace)} is already there. Replace it?` : problem}</span>}
            <button className="btn small-btn" onClick={() => done(null)}>
              Cancel
            </button>
            <button className={`btn small-btn primary ${replace ? 'danger-solid' : ''}`} disabled={!ready} onClick={() => void confirm()}>
              {action}
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}

/** The file picked: Windows' own thumbnail of it, and what it is. */
function Preview({ selected, marked, kind, folder }: { selected: Entry | null; marked: string[]; kind: PickRequest['kind']; folder: string }): React.JSX.Element {
  const [thumb, setThumb] = useState<string | null>(null)
  const path = selected && !selected.isDir ? selected.path : null
  useEffect(() => {
    setThumb(null)
    if (!path) return
    let gone = false
    const t = window.setTimeout(() => {
      void fs<string | null>('thumb', path, 360)
        .then((url) => !gone && setThumb(url))
        .catch(() => undefined)
    }, 60)
    return () => {
      gone = true
      window.clearTimeout(t)
    }
  }, [path])

  if (marked.length > 1)
    return (
      <div className="fp-preview">
        <div className="fp-count">
          <Icon name="library_add_check" size={30} />
          <b>{marked.length} files</b>
        </div>
        <ul className="fp-list">
          {marked.map((p) => {
            const look = fileIcon(p)
            return (
              <li key={p} title={p}>
                <Icon name={look.icon} size={15} className={look.tone} />
                <span>{baseName(p)}</span>
              </li>
            )
          })}
        </ul>
      </div>
    )
  if (!selected)
    return (
      <div className="fp-preview empty">
        <Icon name={kind === 'save' ? 'save' : kind === 'folder' ? 'folder_open' : 'draft'} size={34} />
        <p>{kind === 'save' ? `Saves in ${baseName(folder) || 'the folder you pick'}.` : kind === 'folder' ? 'Pick a folder on the left.' : 'Pick a file on the left to see it here.'}</p>
      </div>
    )
  const look = selected.isDir ? { icon: 'folder', tone: 'xp-tone-muted' } : fileIcon(selected.name)
  return (
    <div className="fp-preview">
      <div className={`fp-thumb ${thumb ? 'has' : ''}`}>{thumb ? <img src={thumb} alt="" /> : <Icon name={look.icon} size={44} className={look.tone} />}</div>
      <div className="fp-file">
        <b title={selected.name}>{selected.name}</b>
        <span>{kindName(selected)}</span>
        {!selected.isDir && <span>{sizeText(selected.size)}</span>}
        {selected.modified > 0 && <span>{timeText(selected.modified)}</span>}
      </div>
    </div>
  )
}
