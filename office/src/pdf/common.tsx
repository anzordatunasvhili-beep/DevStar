import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { extOf, formatSize, type OpenedFile } from '../shared/files'
import { Icon } from '../shared/Icon'
import { Button, IconButton, Modal, TextInput } from '../shared/ui'
import { NeedsPassword, openPdf, thumbnail } from './engine'
import { isImageName } from './ops'
import type { InFile, PagePick } from './types'

/* Pieces the tools share: thumbnails, the file and page grids, the password prompt. */

let fileSeq = 0
export const fileId = (): string => `f${++fileSeq}-${Date.now().toString(36)}`

/** A file chosen for a tool. PDFs are opened (to show them); a locked one asks for its password. */
export async function toInFile(f: OpenedFile, askPassword: (name: string, wrong: boolean) => Promise<string | null>): Promise<InFile | null> {
  const base = { id: fileId(), name: f.name, bytes: f.bytes, handle: f.handle }
  if (extOf(f.name) !== 'pdf') return { ...base, kind: isImageName(f.name) ? 'image' : 'other' }
  let password: string | undefined
  for (;;) {
    try {
      const doc = await openPdf(f.bytes, password)
      return { ...base, kind: 'pdf', doc, pages: doc.numPages, password }
    } catch (e) {
      if (!(e instanceof NeedsPassword)) return { ...base, kind: 'pdf', broken: e instanceof Error ? e.message : String(e) }
      const p = await askPassword(f.name, e.wrong)
      if (p === null) return null
      password = p
    }
  }
}

export function useVisible<T extends Element>(margin = '300px'): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || visible) return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), { rootMargin: margin })
    io.observe(el)
    return () => io.disconnect()
  }, [margin, visible])
  return [ref, visible]
}

/** A page's picture, made when it scrolls into view. */
export function PageThumb({ doc, n, width = 180, rotation = 0, className = '' }: { doc?: PDFDocumentProxy; n: number; width?: number; rotation?: number; className?: string }): React.JSX.Element {
  const [ref, visible] = useVisible<HTMLDivElement>()
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!visible || !doc || n < 1) return
    let live = true
    thumbnail(doc, n, width).then((u) => live && setSrc(u), () => undefined)
    return () => {
      live = false
    }
  }, [visible, doc, n, width])
  return (
    <div ref={ref} className={`thumb ${className}`}>
      {n === 0 ? <div className="thumb-blank" style={{ transform: `rotate(${rotation}deg)` }} /> : src ? <img src={src} alt="" draggable={false} style={{ transform: `rotate(${rotation}deg)` }} /> : <div className="thumb-wait" />}
    </div>
  )
}

/** A picture file's own preview. */
function ImageThumb({ bytes, name }: { bytes: Uint8Array; name: string }): React.JSX.Element {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    const ext = extOf(name)
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: ext === 'svg' ? 'image/svg+xml' : `image/${ext === 'jpg' ? 'jpeg' : ext}` }))
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [bytes, name])
  return <div className="thumb">{src && <img src={src} alt="" draggable={false} />}</div>
}

const KIND_ICON: Record<string, string> = { docx: 'description', doc: 'description', xlsx: 'table_chart', xls: 'table_chart', csv: 'table_chart', pptx: 'slideshow', html: 'html', htm: 'html', md: 'markdown', txt: 'article' }

export function FileThumb({ file }: { file: InFile }): React.JSX.Element {
  if (file.kind === 'pdf' && file.doc) return <PageThumb doc={file.doc} n={1} />
  if (file.kind === 'image') return <ImageThumb bytes={file.bytes} name={file.name} />
  return (
    <div className="thumb thumb-icon">
      <Icon name={file.broken ? 'broken_image' : (KIND_ICON[extOf(file.name)] ?? (extOf(file.name) === 'pdf' ? 'picture_as_pdf' : 'draft'))} size={42} />
      <span>{extOf(file.name).toUpperCase()}</span>
    </div>
  )
}

/** Moves one item of a list to another place. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const copy = [...list]
  const [item] = copy.splice(from, 1)
  copy.splice(to, 0, item)
  return copy
}

/** Reordering by dragging, inside one grid (files dragged in from outside are left to the page). */
function useReorder<T>(list: T[], onChange?: (list: T[]) => void): { dragging: number | null; props(i: number): React.HTMLAttributes<HTMLElement> } {
  const [dragging, setDragging] = useState<number | null>(null)
  const [preview, setPreview] = useState<T[] | null>(null)
  const current = preview ?? list
  return {
    dragging,
    props: (i) =>
      onChange
        ? {
            draggable: true,
            onDragStart: (e) => {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/x-devstar-item', String(i))
              setDragging(i)
              setPreview(list)
            },
            onDragOver: (e) => {
              if (dragging === null) return
              e.preventDefault()
              e.stopPropagation()
              if (i !== dragging) {
                setPreview(moved(current, dragging, i))
                setDragging(i)
              }
            },
            onDrop: (e) => {
              if (dragging === null) return
              e.preventDefault()
              e.stopPropagation()
            },
            onDragEnd: () => {
              if (preview) onChange(preview)
              setPreview(null)
              setDragging(null)
            }
          }
        : {}
  }
}

/** The files of a tool, as cards; dragged to change their order. */
export function FileGrid({ files, onChange, onAdd, addLabel = 'Add files', badge }: { files: InFile[]; onChange?(files: InFile[]): void; onAdd?(): void; addLabel?: string; badge?(f: InFile, i: number): React.ReactNode }): React.JSX.Element {
  const [order, setOrder] = useState<InFile[] | null>(null)
  const list = order ?? files
  const drag = useReorder(list, (l) => {
    setOrder(null)
    onChange?.(l)
  })
  return (
    <div className="file-grid">
      {list.map((f, i) => (
        <div key={f.id} className={`file-card ${drag.dragging === i ? 'dragging' : ''}`} {...drag.props(i)} title={f.name}>
          <div className="file-card-art">
            <FileThumb file={f} />
            {badge?.(f, i)}
            {onChange && (
              <div className="file-card-tools">
                <IconButton icon="close" label={`Remove ${f.name}`} className="small" onClick={() => onChange(files.filter((x) => x.id !== f.id))} />
              </div>
            )}
          </div>
          <div className="file-card-name ellipsis">{f.name}</div>
          <div className="file-card-meta muted">
            {f.pages ? `${f.pages} page${f.pages === 1 ? '' : 's'} · ` : ''}
            {formatSize(f.bytes.length)}
            {f.password ? ' · ' : ''}
            {f.password && <Icon name="lock_open" size={12} />}
          </div>
        </div>
      ))}
      {onAdd && (
        <button className="file-card file-add" onClick={onAdd}>
          <span className="file-add-art">
            <Icon name="add" size={30} />
          </span>
          <span>{addLabel}</span>
        </button>
      )}
    </div>
  )
}

export interface PageAction {
  icon: string
  label: string
  onClick(i: number): void
}

/** Pages as a grid: picked by clicking (shift for a run), turned, dragged into a new order. */
export function PageGrid({
  items,
  docs,
  selected,
  onSelect,
  onReorder,
  actions,
  size = 150,
  mark,
  tint
}: {
  items: PagePick[]
  docs: Record<string, PDFDocumentProxy | undefined>
  selected?: Set<string>
  onSelect?(keys: Set<string>): void
  onReorder?(items: PagePick[]): void
  actions?: PageAction[]
  size?: number
  /** A word or symbol on a page (e.g. its part in a split). */
  mark?(p: PagePick, i: number): { text?: string; color?: string; crossed?: boolean } | null
  tint?(p: PagePick): string | undefined
}): React.JSX.Element {
  const [order, setOrder] = useState<PagePick[] | null>(null)
  const list = order ?? items
  const anchor = useRef<number | null>(null)
  const drag = useReorder(list, (l) => {
    setOrder(null)
    onReorder?.(l)
  })
  const click = (e: React.MouseEvent, i: number): void => {
    if (!onSelect || !selected) return
    const key = list[i].key
    const next = new Set(selected)
    if (e.shiftKey && anchor.current !== null) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)]
      for (let k = a; k <= b; k++) next.add(list[k].key)
    } else if (next.has(key)) next.delete(key)
    else next.add(key)
    anchor.current = i
    onSelect(next)
  }
  return (
    <div className="page-grid" style={{ '--thumb': `${size}px` } as React.CSSProperties}>
      {list.map((p, i) => {
        const m = mark?.(p, i)
        const on = selected?.has(p.key)
        const color = tint?.(p)
        return (
          <div
            key={p.key}
            className={`page-card ${on ? 'on' : ''} ${drag.dragging === i ? 'dragging' : ''} ${onSelect ? 'pickable' : ''} ${m?.crossed ? 'crossed' : ''}`}
            {...drag.props(i)}
            onClick={(e) => click(e, i)}
            style={color ? ({ '--tint': color } as React.CSSProperties) : undefined}
          >
            <div className="page-card-art">
              <PageThumb doc={docs[p.file]} n={p.page} width={size} rotation={p.rotation} />
              {selected && (
                <span className={`page-check ${on ? 'on' : ''}`}>
                  <Icon name="check" size={14} />
                </span>
              )}
              {m?.crossed && (
                <span className="page-cross">
                  <Icon name="close" size={40} />
                </span>
              )}
              {m?.text && (
                <span className="page-mark" style={m.color ? { background: m.color } : undefined}>
                  {m.text}
                </span>
              )}
              {actions && (
                <div className="page-tools" onClick={(e) => e.stopPropagation()}>
                  {actions.map((a) => (
                    <IconButton key={a.label} icon={a.icon} label={a.label} className="small" onClick={() => a.onClick(i)} />
                  ))}
                </div>
              )}
            </div>
            <div className="page-card-num">{p.page === 0 ? 'Blank' : p.page}</div>
          </div>
        )
      })}
    </div>
  )
}

/** Asks for a PDF's password. */
export function PasswordPrompt({ name, wrong, onDone }: { name: string; wrong: boolean; onDone(password: string | null): void }): React.JSX.Element {
  const [value, setValue] = useState('')
  const [show, setShow] = useState(false)
  return (
    <Modal
      title="This PDF is locked"
      icon="lock"
      onClose={() => onDone(null)}
      footer={
        <>
          <Button onClick={() => onDone(null)}>Skip this file</Button>
          <Button kind="primary" disabled={!value} onClick={() => onDone(value)}>
            Unlock
          </Button>
        </>
      }
    >
      <p>
        <b className="ellipsis">{name}</b> needs its password to be opened.
      </p>
      <div className="password-row">
        <TextInput type={show ? 'text' : 'password'} value={value} placeholder="Password" autoFocus onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && value && onDone(value)} />
        <IconButton icon={show ? 'visibility_off' : 'visibility'} label={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)} />
      </div>
      {wrong && <p className="error-text">That password is not right. Try again.</p>}
      <p className="muted small">The password is used only here, to open the file.</p>
    </Modal>
  )
}

/** One of nine places on a page. */
export type Spot = 'tl' | 'tc' | 'tr' | 'ml' | 'mc' | 'mr' | 'bl' | 'bc' | 'br'
export const SPOTS: Spot[] = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br']

export function SpotPicker({ value, onChange, allowed = SPOTS }: { value: Spot; onChange(v: Spot): void; allowed?: Spot[] }): React.JSX.Element {
  return (
    <div className="spot-picker" role="radiogroup">
      {SPOTS.map((s) => (
        <button key={s} type="button" role="radio" aria-checked={value === s} aria-label={s} disabled={!allowed.includes(s)} className={value === s ? 'on' : ''} onClick={() => onChange(s)}>
          <span />
        </button>
      ))}
    </div>
  )
}

/** Where a box of (w, h) goes at a spot on a page of (W, H) seen size, `m` from the edges: its top left. */
export function spotPlace(spot: Spot, W: number, H: number, w: number, h: number, m: number): { left: number; top: number } {
  const col = spot[1] === 'l' ? 0 : spot[1] === 'c' ? 1 : 2
  const row = spot[0] === 't' ? 0 : spot[0] === 'm' ? 1 : 2
  return { left: col === 0 ? m : col === 1 ? (W - w) / 2 : W - m - w, top: row === 0 ? m : row === 1 ? (H - h) / 2 : H - m - h }
}

/** A page with things drawn over it, for previews. Children are placed in page points via --s (scale). */
export function PagePreview({ doc, n = 1, width = 320, children, className = '' }: { doc?: PDFDocumentProxy; n?: number; width?: number; children?: (size: { w: number; h: number; scale: number }) => React.ReactNode; className?: string }): React.JSX.Element {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!doc) return
    let live = true
    void doc.getPage(Math.min(n, doc.numPages)).then((page) => {
      const v = page.getViewport({ scale: 1 })
      if (live) setSize({ w: v.width, h: v.height })
    })
    thumbnail(doc, Math.min(n, doc.numPages), width).then((u) => live && setSrc(u), () => undefined)
    return () => {
      live = false
    }
  }, [doc, n, width])
  const scale = size ? width / size.w : 1
  return (
    <div className={`page-preview ${className}`} style={{ width, height: size ? size.h * scale : width * 1.3 }}>
      {src && <img src={src} alt="" draggable={false} />}
      {size && <div className="page-preview-layer">{children?.({ w: size.w, h: size.h, scale })}</div>}
    </div>
  )
}

/** All pages of the files as picks, in order. */
export const picksOf = (files: InFile[]): PagePick[] =>
  files.flatMap((f) => (f.kind === 'pdf' ? Array.from({ length: f.pages ?? 0 }, (_, i) => ({ key: `${f.id}:${i + 1}:${Math.random().toString(36).slice(2, 6)}`, file: f.id, page: i + 1, rotation: 0 })) : []))

export const FILE_TINTS = ['#e5542e', '#2563eb', '#16a34a', '#9333ea', '#d97706', '#0891b2', '#db2777', '#4b5563']
