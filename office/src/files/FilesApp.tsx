import { useEffect, useMemo, useState } from 'react'
import { Explorer, type ExplorerEntry, type ExplorerHost } from '@explorer/Explorer'
import { extensionOf, fileIcon, kindName, sizeText, timeText, type Entry } from '@explorer/files'
import { openHanded } from '../open'
import { Icon } from '../shared/Icon'
import { APP_INFO, FilesLogo, type AppId } from '../shared/logos'
import { handedFile } from '../shared/native'
import { Button, errorText, toast } from '../shared/ui'
import { appFor } from '../state'
import './files.css'

/* Files: the folders of this computer in Sonico IDE's explorer, with the file picked on the right.
   Documents open in the app for them; other files in the program Windows has for them. */

const RUNS = new Set(['exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'msi', 'msp', 'scr', 'pif', 'lnk', 'url', 'hta', 'cpl', 'jar', 'reg', 'inf', 'application', 'appref-ms', 'msc', 'gadget', 'appx', 'msix', 'appinstaller'])
const PREVIEW_LIMIT = 40 * 1024 * 1024

async function fs<T>(op: string, ...args: unknown[]): Promise<T> {
  const res = await fetch('./native/fs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, args }), cache: 'no-store' })
  if (!res.ok) throw new Error((await res.text()) || `That did not work (${res.status}).`)
  return (await res.json()) as T
}

/** Opens a file in an app of the office, or in a PDF tool. */
async function openIn(path: string, tool?: string): Promise<void> {
  try {
    await openHanded([await fs<string>('hand', path)], tool)
  } catch (e) {
    toast(errorText(e), 'error')
  }
}

const outside = (path: string): void => void fs('open', path).catch((e) => toast(errorText(e), 'error'))

/** The PDF tools that make a PDF of a file, by its kind. */
function toPdfTool(name: string): string | null {
  const ext = extensionOf(name)
  if (ext === 'docx') return 'word-to-pdf'
  if (['xlsx', 'csv'].includes(ext)) return 'excel-to-pdf'
  if (ext === 'pptx') return 'pptx-to-pdf'
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'jpg-to-pdf'
  if (['html', 'htm'].includes(ext)) return 'html-to-pdf'
  if (['md', 'txt'].includes(ext)) return 'text-to-pdf'
  return null
}

interface Action {
  label: string
  icon: string
  run(): void
}

/** What can be done with a file, the first being what a click does. */
function actionsFor(entry: Entry): Action[] {
  const app = appFor(entry.name)
  const ext = extensionOf(entry.name)
  const out: Action[] = []
  if (app && ext !== 'pptx' && !['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) out.push({ label: `Open in ${APP_INFO[app].full}`, icon: 'open_in_new', run: () => void openIn(entry.path) })
  if (ext === 'pdf') {
    out.push(
      { label: 'Edit PDF', icon: 'edit_document', run: () => void openIn(entry.path, 'edit') },
      { label: 'Sign PDF', icon: 'signature', run: () => void openIn(entry.path, 'sign') },
      { label: 'Compress PDF', icon: 'compress', run: () => void openIn(entry.path, 'compress') },
      { label: 'PDF to Word', icon: 'article', run: () => void openIn(entry.path, 'pdf-to-word') }
    )
  }
  const tool = toPdfTool(entry.name)
  if (tool) out.push({ label: 'Make a PDF of it', icon: 'picture_as_pdf', run: () => void openIn(entry.path, tool) })
  if (!RUNS.has(ext)) out.push({ label: out.length ? 'Open in its usual program' : 'Open in its program', icon: 'jump_to_element', run: () => outside(entry.path) })
  out.push({ label: 'Show in File Explorer', icon: 'folder_open', run: () => void fs('reveal', entry.path) })
  return out
}

export default function FilesApp(): React.JSX.Element {
  const [selected, setSelected] = useState<Entry | null>(null)
  const host = useMemo<ExplorerHost>(
    () => ({
      fs,
      storageKey: 'devstar-office.files',
      Icon: ({ name, size, className }) => <Icon name={name} size={size} className={className} />,
      copyText: (text) => void navigator.clipboard.writeText(text),
      faint: (e) => !e.isDir && !appFor(e.name),
      onSelect: setSelected,
      open: (e) => actionsFor(e)[0]?.run(),
      // A program has only Show in File Explorer, which the menu has already.
      openLabel: (e) => (RUNS.has(extensionOf(e.name)) ? null : (actionsFor(e)[0]?.label ?? 'Open')),
      openItems: (e): ExplorerEntry[] => actionsFor(e).filter((a) => a.label !== 'Show in File Explorer').slice(1).map((a) => ({ label: a.label, icon: a.icon, onSelect: a.run }))
    }),
    []
  )
  return (
    <div className="files-app">
      <aside className="files-side">
        <Explorer host={host} title="Files" />
      </aside>
      <section className="files-detail">{selected ? <Details key={selected.path} entry={selected} /> : <Welcome />}</section>
    </div>
  )
}

function Welcome(): React.JSX.Element {
  return (
    <div className="files-welcome">
      <FilesLogo size={56} />
      <h1>Files</h1>
      <p className="muted">Your folders, as in Sonico IDE. Pick a file to see it here; click a document to open it in its app.</p>
      <div className="files-apps">
        {(['pdf', 'sheets', 'docs'] as AppId[]).map((app) => {
          const { Logo, full, accept } = APP_INFO[app]
          return (
            <div key={app} className="files-app-card">
              <Logo size={28} />
              <div>
                <b>{full}</b>
                <span className="muted small">{accept.join(' ')}</span>
              </div>
            </div>
          )
        })}
      </div>
      <p className="muted small">Right-click a file or folder for more: new, rename, copy, move, pin and delete (to the Recycle Bin). F2 renames, Delete deletes, Ctrl C, X and V copy and move.</p>
    </div>
  )
}

/** A picture or the first page of a PDF, made here from the file. */
function Preview({ entry }: { entry: Entry }): React.JSX.Element | null {
  const [src, setSrc] = useState<string | null>(null)
  const ext = extensionOf(entry.name)
  const picture = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif'].includes(ext)
  const pdf = ext === 'pdf'
  useEffect(() => {
    if ((!picture && !pdf) || entry.size > PREVIEW_LIMIT) return
    let gone = false
    let url = ''
    void (async () => {
      const file = await handedFile(await fs<string>('hand', entry.path))
      if (!file || gone) return
      if (picture) {
        url = URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}` }))
        setSrc(url)
        return
      }
      const { openPdf, thumbnail } = await import('../pdf/engine')
      const doc = await openPdf(file.bytes)
      const made = await thumbnail(doc, 1, 520)
      if (!gone) setSrc(made)
      void doc.loadingTask.destroy()
    })().catch(() => undefined)
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [entry.path, entry.size, picture, pdf, ext])
  if (!picture && !pdf) return null
  return <div className={`files-preview ${src ? '' : 'waiting'}`}>{src ? <img src={src} alt="" /> : <Icon name={fileIcon(entry.name).icon} size={40} className={fileIcon(entry.name).tone} />}</div>
}

function Details({ entry }: { entry: Entry }): React.JSX.Element {
  const look = entry.isDir ? { icon: 'folder', tone: 'xp-tone-muted' } : fileIcon(entry.name)
  const actions = entry.isDir ? [{ label: 'Show in File Explorer', icon: 'folder_open', run: () => void fs('reveal', entry.path) }] : actionsFor(entry)
  const app = entry.isDir ? null : appFor(entry.name)
  const [first, ...more] = actions
  return (
    <div className="files-card">
      <Preview entry={entry} />
      <div className="files-title">
        {app ? <span className="files-app-logo">{(() => { const L = APP_INFO[app].Logo; return <L size={30} /> })()}</span> : <Icon name={look.icon} size={30} className={look.tone} />}
        <div>
          <h1 title={entry.name}>{entry.name}</h1>
          <span className="muted small">{kindName(entry)}</span>
        </div>
      </div>
      <dl className="files-facts">
        {!entry.isDir && (
          <>
            <dt>Size</dt>
            <dd>{sizeText(entry.size)}</dd>
          </>
        )}
        {entry.modified > 0 && (
          <>
            <dt>Changed</dt>
            <dd>{timeText(entry.modified)}</dd>
          </>
        )}
        <dt>Where</dt>
        <dd className="files-path" title={entry.path}>
          {entry.path}
        </dd>
      </dl>
      {first && (
        <div className="files-actions">
          <Button kind="primary" icon={first.icon} onClick={first.run}>
            {first.label}
          </Button>
          {more.map((a) => (
            <Button key={a.label} icon={a.icon} onClick={a.run}>
              {a.label}
            </Button>
          ))}
        </div>
      )}
      {!entry.isDir && !app && <p className="muted small">Dev Star Office does not open this kind of file{RUNS.has(extensionOf(entry.name)) ? ', and a program is never started from here' : ''}.</p>}
    </div>
  )
}
