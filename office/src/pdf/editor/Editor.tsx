import type { PDFDocumentProxy } from 'pdfjs-dist'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { kv } from '../../shared/db'
import { droppedFiles, extOf, openFiles } from '../../shared/files'
import { Icon } from '../../shared/Icon'
import { Busy, Button, errorText, IconButton, Popup, TextInput, toast } from '../../shared/ui'
import { PageThumb } from '../common'
import { readPage, type PageText } from '../convert/layout'
import { loadPreviewFonts } from '../engine'
import { outName } from '../ops'
import { PageCanvas, useNear } from '../PageCanvas'
import type { WorkspaceProps } from '../types'
import { baselineRatio, faceKey, fitText, matchFace, measure } from './fonts'
import { applyEdits, boundsOf, moveObj, newObjId, readFields, resizeObj, type FieldInfo, type FieldValues, type Obj, type TextObj, type Tool } from './model'
import { ObjView, Selection, type Handle } from './Objects'
import { DEFAULT_STYLE, FormPanel, OBJ_NAMES, PropsPanel, SearchPanel, SignPanel, type Style } from './Panel'
import { savedSignatures, SignatureModal, type Signature } from './Signature'

/* The PDF editor: add text, pictures, signatures, drawings, shapes, highlights, notes, links and
   stamps; change the words of the page; fill in forms; black out for good. What is added stays
   apart from the page until it is saved, so everything can be moved, changed and undone. */

export type EditorMode = 'edit' | 'sign' | 'fill' | 'redact'
type EdTool = Tool | 'initials' | 'date' | 'shapes'

const GAP = 18
const PAD = 28

const TOOL_INFO: Record<string, { icon: string; label: string; key?: string }> = {
  select: { icon: 'arrow_selector_tool', label: 'Select', key: 'V' },
  'edit-text': { icon: 'edit_note', label: 'Edit text', key: 'E' },
  text: { icon: 'title', label: 'Add text', key: 'T' },
  image: { icon: 'image', label: 'Picture' },
  sign: { icon: 'signature', label: 'Signature' },
  initials: { icon: 'text_fields', label: 'Initials' },
  date: { icon: 'calendar_today', label: 'Date' },
  draw: { icon: 'draw', label: 'Draw', key: 'D' },
  highlight: { icon: 'ink_highlighter', label: 'Highlight', key: 'H' },
  shapes: { icon: 'shapes', label: 'Shapes' },
  rect: { icon: 'rectangle', label: 'Rectangle' },
  ellipse: { icon: 'circle', label: 'Ellipse' },
  line: { icon: 'horizontal_rule', label: 'Line' },
  arrow: { icon: 'north_east', label: 'Arrow' },
  whiteout: { icon: 'ink_eraser', label: 'Whiteout' },
  redact: { icon: 'visibility_off', label: 'Black out' },
  note: { icon: 'sticky_note_2', label: 'Note' },
  link: { icon: 'link', label: 'Link' },
  stamp: { icon: 'approval', label: 'Stamp' },
  check: { icon: 'check', label: 'Tick' },
  cross: { icon: 'close', label: 'Cross' }
}

const TOOLSETS: Record<EditorMode, (EdTool | '|')[]> = {
  edit: ['select', '|', 'edit-text', 'text', 'image', 'sign', '|', 'draw', 'highlight', 'shapes', 'whiteout', '|', 'note', 'link', 'stamp', 'check', 'redact'],
  sign: ['select', '|', 'sign', 'initials', 'text', 'date', '|', 'check', 'cross', 'draw', 'image', 'stamp'],
  fill: ['select', '|', 'text', 'date', 'check', 'cross', '|', 'sign', 'initials', 'draw', 'whiteout'],
  redact: ['select', '|', 'redact', 'whiteout']
}
const SHAPES: Tool[] = ['rect', 'ellipse', 'line', 'arrow']
const SUFFIX: Record<EditorMode, string> = { edit: 'edited', sign: 'signed', fill: 'filled', redact: 'redacted' }
const SAVE_LABEL: Record<EditorMode, string> = { edit: 'Save PDF', sign: 'Save signed PDF', fill: 'Save filled PDF', redact: 'Black out and save' }

const STAMPS: { text: string; color: string }[] = [
  { text: 'APPROVED', color: '#188038' },
  { text: 'PAID', color: '#188038' },
  { text: 'REVIEWED', color: '#1a73e8' },
  { text: 'RECEIVED', color: '#1a73e8' },
  { text: 'DRAFT', color: '#7f7f7f' },
  { text: 'COPY', color: '#7f7f7f' },
  { text: 'CONFIDENTIAL', color: '#d93025' },
  { text: 'REJECTED', color: '#d93025' },
  { text: 'URGENT', color: '#e8710a' },
  { text: 'FINAL', color: '#9334e6' }
]

interface Snap {
  objs: Obj[]
  values: FieldValues
}
interface Hist {
  past: Snap[]
  now: Snap
  future: Snap[]
  /** Where a change made of many small steps (a drag, typing) began. */
  mark: Snap | null
}
type UpdateMode = 'step' | 'live' | 'silent'

/** Undo and redo: each step is a picture of what was added and what the fields say. */
function useHistory(initial: Snap): { now: Snap; canUndo: boolean; canRedo: boolean; begin(): void; update(fn: (s: Snap) => Snap, mode?: UpdateMode): void; undo(): void; redo(): void } {
  const [h, setH] = useState<Hist>({ past: [], now: initial, future: [], mark: null })
  const begin = useCallback(() => setH((s) => ({ ...s, mark: s.now })), [])
  const update = useCallback(
    (fn: (s: Snap) => Snap, mode: UpdateMode = 'step') =>
      setH((s) => {
        const now = fn(s.now)
        if (now === s.now) return s
        if (mode === 'silent') return { ...s, now }
        if (mode === 'live') return s.mark ? { past: [...s.past.slice(-199), s.mark], now, future: [], mark: null } : { ...s, now }
        return { past: [...s.past.slice(-199), s.now], now, future: [], mark: null }
      }),
    []
  )
  const undo = useCallback(() => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past[s.past.length - 1], future: [s.now, ...s.future], mark: null } : s)), [])
  const redo = useCallback(() => setH((s) => (s.future.length ? { past: [...s.past, s.now], now: s.future[0], future: s.future.slice(1), mark: null } : s)), [])
  return { now: h.now, canUndo: h.past.length > 0, canRedo: h.future.length > 0, begin, update, undo, redo }
}

/** The same lists for pages whose things did not change, so those pages are not drawn again. */
function useByPage<T extends { page: number }>(items: T[]): Map<number, T[]> {
  const prev = useRef(new Map<number, T[]>())
  return useMemo(() => {
    const next = new Map<number, T[]>()
    for (const it of items) {
      const list = next.get(it.page)
      if (list) list.push(it)
      else next.set(it.page, [it])
    }
    for (const [k, list] of next) {
      const old = prev.current.get(k)
      if (old && old.length === list.length && old.every((x, i) => x === list[i])) next.set(k, old)
    }
    prev.current = next
    return next
  }, [items])
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface Hit extends Box {
  page: number
}
interface Seg {
  text: string
  x: number
  y: number
  w: number
  base: number
  size: number
  family: 'serif' | 'sans' | 'mono'
  font: string
  ps?: string
  bold: boolean
  italic: boolean
}
interface Draft extends Box {
  page: number
  kind: EdTool
  a?: [number, number]
  b?: [number, number]
  points?: [number, number][]
}
interface Placing {
  kind: 'image' | 'signature' | 'stamp'
  src?: string
  text?: string
  color?: string
  w: number
  h: number
}
interface WidgetRef {
  page: number
  field: FieldInfo
  box: FieldInfo['widgets'][number]
  i: number
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const today = (): string => new Date().toLocaleDateString()
const lineBox = (l: PageText['lines'][number]): { top: number; bottom: number } => ({ top: Math.min(...l.spans.map((s) => s.y)), bottom: Math.max(...l.spans.map((s) => s.base + s.size * 0.22)) })

/** Runs of text with one look, from the page's lines: what "Edit text" lets one change. */
function segmentsOf(t: PageText): Seg[] {
  const out: Seg[] = []
  for (const line of t.lines) {
    let cur: Seg | null = null
    for (const s of line.spans) {
      const same = cur && cur.font === s.font && Math.abs(cur.size - s.size) < 0.6 && cur.bold === s.bold && cur.italic === s.italic && s.x - (cur.x + cur.w) < s.size * 1.2
      if (cur && same) {
        const gap = s.x - (cur.x + cur.w)
        cur.text += (gap > s.size * 0.12 && !cur.text.endsWith(' ') && !s.text.startsWith(' ') ? ' ' : '') + s.text
        cur.w = s.x + s.w - cur.x
        cur.y = Math.min(cur.y, s.y)
        cur.base = Math.max(cur.base, s.base)
      } else {
        cur = { text: s.text, x: s.x, y: s.y, w: s.w, base: s.base, size: s.size, family: s.family, font: s.font, ps: s.ps, bold: s.bold, italic: s.italic }
        out.push(cur)
      }
    }
  }
  for (const s of out) s.text = s.text.trimEnd()
  return out.filter((s) => s.text.trim())
}

/** Words of a line with where each letter is, to find words and mark them. */
function lineChars(line: PageText['lines'][number]): { str: string; xs: number[]; ws: number[] } {
  let str = ''
  const xs: number[] = []
  const ws: number[] = []
  let end: number | null = null
  for (const s of line.spans) {
    if (end !== null && s.x - end > s.size * 0.12 && !str.endsWith(' ') && !s.text.startsWith(' ')) {
      str += ' '
      xs.push(end)
      ws.push(s.x - end)
    }
    const per = s.w / Math.max(1, s.text.length)
    for (let i = 0; i < s.text.length; i++) {
      str += s.text[i]
      xs.push(s.x + i * per)
      ws.push(per)
    }
    end = s.x + s.w
  }
  return { str, xs, ws }
}

function findIn(t: PageText, re: RegExp, page: number): Hit[] {
  const out: Hit[] = []
  for (const line of t.lines) {
    const { str, xs, ws } = lineChars(line)
    const { top, bottom } = lineBox(line)
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(str))) {
      if (!m[0].length) {
        re.lastIndex++
        continue
      }
      const i = m.index
      const j = i + m[0].length - 1
      out.push({ page, x: xs[i] - 0.5, y: top - 0.5, w: xs[j] + ws[j] - xs[i] + 1, h: bottom - top + 1 })
    }
  }
  return out
}

/** Letters inside a box dragged across the page, line by line. */
function textIn(t: PageText, r: Box): Box[] {
  const out: Box[] = []
  for (const line of t.lines) {
    const { top, bottom } = lineBox(line)
    if (Math.min(bottom, r.y + r.h) - Math.max(top, r.y) < (bottom - top) * 0.3) continue
    const { str, xs, ws } = lineChars(line)
    let x0 = Infinity
    let x1 = -Infinity
    for (let i = 0; i < str.length; i++) {
      const cx = xs[i] + ws[i] / 2
      if (str[i].trim() && cx >= r.x && cx <= r.x + r.w) {
        x0 = Math.min(x0, xs[i])
        x1 = Math.max(x1, xs[i] + ws[i])
      }
    }
    if (x1 > x0) out.push({ x: x0 - 0.5, y: top - 0.5, w: x1 - x0 + 1, h: bottom - top + 1 })
  }
  return out
}

/** The word under a point. */
function wordAt(t: PageText, x: number, y: number): Box | null {
  for (const line of t.lines) {
    const { top, bottom } = lineBox(line)
    if (y < top || y > bottom) continue
    const { str, xs, ws } = lineChars(line)
    let i = xs.findIndex((x0, k) => x >= x0 && x <= x0 + ws[k])
    if (i < 0 || !str[i].trim()) continue
    let j = i
    while (i > 0 && str[i - 1].trim()) i--
    while (j < str.length - 1 && str[j + 1].trim()) j++
    return { x: xs[i] - 0.5, y: top - 0.5, w: xs[j] + ws[j] - xs[i] + 1, h: bottom - top + 1 }
  }
  return null
}

/** The colour of the paper around a box of the page, and of the ink in it, from its picture. */
function sampleColors(canvas: HTMLCanvasElement | null, b: Box, pageW: number): { ink: string; paper: string } {
  const fallback = { ink: '#111111', paper: '#ffffff' }
  const ctx = canvas?.getContext('2d')
  if (!canvas || !ctx) return fallback
  const k = canvas.width / pageW
  const x0 = clamp(Math.floor((b.x - 2) * k), 0, canvas.width - 1)
  const y0 = clamp(Math.floor((b.y - 2) * k), 0, canvas.height - 1)
  const x1 = clamp(Math.ceil((b.x + b.w + 2) * k), x0 + 1, canvas.width)
  const y1 = clamp(Math.ceil((b.y + b.h + 2) * k), y0 + 1, canvas.height)
  let img: ImageData
  try {
    img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0)
  } catch {
    return fallback
  }
  const { width: W, height: H, data } = img
  const px = (x: number, y: number): [number, number, number] => {
    const i = (y * W + x) * 4
    return [data[i], data[i + 1], data[i + 2]]
  }
  // Paper: the commonest colour along the edge.
  const buckets = new Map<number, { n: number; sum: [number, number, number] }>()
  const add = (c: [number, number, number]): void => {
    const key = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4)
    const e = buckets.get(key) ?? { n: 0, sum: [0, 0, 0] }
    e.n++
    e.sum = [e.sum[0] + c[0], e.sum[1] + c[1], e.sum[2] + c[2]]
    buckets.set(key, e)
  }
  for (let x = 0; x < W; x++) add(px(x, 0)), add(px(x, H - 1))
  for (let y = 0; y < H; y++) add(px(0, y)), add(px(W - 1, y))
  const top = [...buckets.values()].sort((a, c) => c.n - a.n)[0]
  const paper = top ? (top.sum.map((v) => Math.round(v / top.n)) as [number, number, number]) : [255, 255, 255]
  // Ink: what is farthest from the paper.
  const far: { d: number; c: [number, number, number] }[] = []
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const c = px(x, y)
      far.push({ d: Math.abs(c[0] - paper[0]) + Math.abs(c[1] - paper[1]) + Math.abs(c[2] - paper[2]), c })
    }
  far.sort((a, c) => c.d - a.d)
  const take = far.slice(0, Math.max(1, Math.floor(far.length * 0.06)))
  const ink = [0, 1, 2].map((i) => Math.round(take.reduce((n, p) => n + p.c[i], 0) / take.length))
  const hex = (c: number[]): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`
  const inkDark = ink[0] * 0.299 + ink[1] * 0.587 + ink[2] * 0.114
  return { ink: Math.max(...ink) - Math.min(...ink) < 24 && inkDark < 80 ? '#000000' : hex(ink), paper: hex(paper) }
}

/** A picture file as something a PDF can hold (JPEG or PNG), with its size. */
async function pictureSource(bytes: Uint8Array, name: string): Promise<{ src: string; w: number; h: number }> {
  const ext = extOf(name)
  const type = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : ext === 'svg' ? 'image/svg+xml' : `image/${ext}`
  const blob = new Blob([bytes as BlobPart], { type })
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const w = img.naturalWidth || 300
    const h = img.naturalHeight || 150
    if (type === 'image/jpeg' || type === 'image/png') {
      const src = await new Promise<string>((res) => {
        const r = new FileReader()
        r.onload = () => res(String(r.result))
        r.readAsDataURL(blob)
      })
      return { src, w, h }
    }
    // Others (WebP, GIF, BMP, SVG) are drawn into a PNG, SVG twice as sharp.
    const k = type === 'image/svg+xml' ? 2 : 1
    const canvas = document.createElement('canvas')
    canvas.width = w * k
    canvas.height = h * k
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { src: canvas.toDataURL('image/png'), w, h }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/* ---------------- One page ---------------- */

interface Api {
  down(e: React.PointerEvent, n: number, layer: HTMLElement): void
  hover(e: React.PointerEvent, n: number, layer: HTMLElement): void
  dbl(e: React.MouseEvent, n: number): void
  text(id: string, text: string): void
  endEdit(): void
  del(): void
  copy(): void
  edit(id: string): void
  field(name: string, v: string | boolean | string[], live?: boolean): void
  fieldFocus(): void
  segs(n: number, segs: Seg[]): void
}

function FieldBox({ field, box, z, value, api }: { field: FieldInfo; box: WidgetRef['box']; z: number; value: FieldValues[string] | undefined; api: React.RefObject<Api> }): React.JSX.Element {
  const style: React.CSSProperties = { left: box.x * z, top: box.y * z, width: box.w * z, height: box.h * z, fontSize: Math.max(7, Math.min(box.h * 0.62, 12)) * z }
  const set = (v: string | boolean | string[], live?: boolean): void => api.current.field(field.name, v, live)
  const common = { 'data-field': field.name, title: field.name, disabled: field.readOnly, onFocus: () => api.current.fieldFocus() }
  switch (field.kind) {
    case 'text':
      return <input className="fld" style={style} value={String(value ?? '')} maxLength={field.maxLength} onChange={(e) => set(e.target.value, true)} {...common} />
    case 'multiline':
      return <textarea className="fld fld-multi" style={{ ...style, fontSize: Math.min(10, box.h * 0.4) * z }} value={String(value ?? '')} maxLength={field.maxLength} onChange={(e) => set(e.target.value, true)} {...common} />
    case 'check':
      return (
        <button type="button" className={`fld fld-check ${value ? 'on' : ''}`} style={style} aria-pressed={!!value} onClick={() => set(!value)} {...common}>
          {value ? <Icon name="check" size={Math.max(8, Math.min(box.w, box.h) * z * 0.85)} /> : null}
        </button>
      )
    case 'radio': {
      const on = !!box.option && value === box.option
      return (
        <button type="button" className={`fld fld-radio ${on ? 'on' : ''}`} style={style} aria-pressed={on} onClick={() => set(on ? '' : (box.option ?? ''))} {...common}>
          <span />
        </button>
      )
    }
    case 'dropdown':
      return (
        <select className="fld" style={style} value={String(value ?? '')} onChange={(e) => set(e.target.value)} {...common}>
          <option value="" />
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )
    case 'list':
      return (
        <select multiple className="fld fld-list" style={style} value={Array.isArray(value) ? value : []} onChange={(e) => set([...e.target.selectedOptions].map((o) => o.value))} {...common}>
          {field.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      )
  }
}

function DraftView({ d, z, style }: { d: Draft; z: number; style: Style }): React.JSX.Element | null {
  if (d.kind === 'draw' && d.points)
    return (
      <svg className="draft-svg">
        <polyline points={d.points.map(([x, y]) => `${x * z},${y * z}`).join(' ')} fill="none" stroke={style.ink} strokeWidth={style.inkWidth * z} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  if ((d.kind === 'line' || d.kind === 'arrow') && d.a && d.b)
    return (
      <svg className="draft-svg">
        <line x1={d.a[0] * z} y1={d.a[1] * z} x2={d.b[0] * z} y2={d.b[1] * z} stroke={style.stroke} strokeWidth={style.width * z} strokeLinecap="round" />
      </svg>
    )
  const box = { left: d.x * z, top: d.y * z, width: d.w * z, height: d.h * z }
  if (d.kind === 'highlight') return <div className="draft draft-highlight" style={{ ...box, background: style.highlight }} />
  if (d.kind === 'redact') return <div className="draft obj-redact" style={box} />
  if (d.kind === 'whiteout') return <div className="draft" style={{ ...box, background: style.whiteout, outline: '1px dashed var(--accent)' }} />
  if (d.kind === 'ellipse') return <div className="draft" style={{ ...box, borderRadius: '50%', border: `${style.width * z}px solid ${style.stroke}`, background: style.fill ?? 'transparent' }} />
  if (d.kind === 'rect') return <div className="draft" style={{ ...box, border: `${style.width * z}px solid ${style.stroke}`, background: style.fill ?? 'transparent' }} />
  return <div className="draft draft-box" style={box} />
}

interface PageProps {
  doc: PDFDocumentProxy
  n: number
  w: number
  h: number
  zoom: number
  tool: EdTool
  objs?: Obj[]
  selected?: Obj | null
  editing?: string | null
  widgets?: WidgetRef[]
  values?: FieldValues
  hits?: Hit[]
  hit?: Hit | null
  draft?: Draft | null
  ghost?: (Placing & { x: number; y: number }) | null
  fieldsShown: boolean
  style: Style
  api: React.RefObject<Api>
  textOf(n: number): Promise<PageText>
}

const PageView = memo(function PageView({ doc, n, w, h, zoom, tool, objs, selected, editing, widgets, values, hits, hit, draft, ghost, fieldsShown, style, api, textOf }: PageProps): React.JSX.Element {
  const [ref, near] = useNear<HTMLDivElement>('400px')
  const [segs, setSegs] = useState<Seg[] | null>(null)
  useEffect(() => {
    if (tool !== 'edit-text' || !near || segs) return
    let live = true
    void textOf(n).then((t) => {
      if (!live) return
      const list = segmentsOf(t)
      setSegs(list)
      api.current.segs(n, list)
    })
    return () => {
      live = false
    }
  }, [tool, near, segs, n, textOf, api])

  const z = zoom
  return (
    <div ref={ref} className="ed-page" style={{ width: w * z, height: h * z }} data-page={n}>
      <PageCanvas doc={doc} n={n + 1} scale={z} width={w} height={h} annotations={fieldsShown ? 'no-fields' : 'all'} className="ed-canvas" />
      <div className={`ed-layer tool-${tool} ${ghost ? 'placing' : ''}`} onPointerDown={(e) => api.current.down(e, n, e.currentTarget)} onPointerMove={(e) => api.current.hover(e, n, e.currentTarget)} onDoubleClick={(e) => api.current.dbl(e, n)}>
        {tool === 'edit-text' &&
          segs?.map((s, i) => {
            const covered = objs?.some((o) => o.type === 'text' && o.cover && Math.abs(o.cover.x - (s.x - 1)) < 0.5 && Math.abs(o.cover.y - (s.y - 1)) < 0.5)
            return covered ? null : <div key={i} className="seg" data-seg={i} style={{ left: (s.x - 1) * z, top: (s.y - 1) * z, width: (s.w + 2) * z, height: (s.base - s.y + s.size * 0.25 + 2) * z }} title="Click to change this text" />
          })}
        {tool === 'edit-text' && segs && segs.length === 0 && near && <div className="seg-none">No text to change on this page{n === 0 ? ' (it may be a scan: run OCR first, or cover it with Whiteout and add text)' : ''}.</div>}
        {widgets?.map((wr) => <FieldBox key={`${wr.field.name}:${wr.i}`} field={wr.field} box={wr.box} z={z} value={values?.[wr.field.name]} api={api} />)}
        {objs?.map((o) => <ObjView key={o.id} o={o} z={z} editing={editing === o.id} onText={(t) => api.current.text(o.id, t)} onDone={() => api.current.endEdit()} />)}
        {hits?.map((r, i) => <div key={i} className={`hit ${hit === r ? 'on' : ''}`} style={{ left: r.x * z, top: r.y * z, width: r.w * z, height: r.h * z }} />)}
        {selected && editing !== selected.id && <Selection o={selected} z={z} onDelete={() => api.current.del()} onCopy={() => api.current.copy()} onEdit={selected.type === 'text' ? () => api.current.edit(selected.id) : undefined} />}
        {draft && <DraftView d={draft} z={z} style={style} />}
        {ghost && (
          <div className="ghost" style={{ left: (ghost.x - ghost.w / 2) * z, top: (ghost.y - ghost.h / 2) * z, width: ghost.w * z, height: ghost.h * z }}>
            {ghost.src ? <img src={ghost.src} alt="" /> : <span style={{ color: ghost.color, borderColor: ghost.color, fontSize: ghost.h * 0.5 * z }}>{ghost.text}</span>}
          </div>
        )}
      </div>
      <span className="ed-page-no">{n + 1}</span>
    </div>
  )
})

/* ---------------- The editor ---------------- */

export function Editor({ files, done, setGuard, mode }: WorkspaceProps & { mode: EditorMode }): React.JSX.Element {
  const file = files[0]
  const doc = file.doc!
  const pages = doc.numPages
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>(() => Array.from({ length: pages }, () => ({ w: 595, h: 842 })))
  const hist = useHistory({ objs: [], values: {} })
  const { objs, values } = hist.now
  const [fields, setFields] = useState<FieldInfo[]>([])
  const [initial, setInitial] = useState<FieldValues>({})
  const [tool, setToolState] = useState<EdTool>(mode === 'redact' ? 'redact' : mode === 'edit' ? 'text' : 'select')
  const [shape, setShape] = useState<Tool>('rect')
  const [sel, setSel] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [fit, setFit] = useState(true)
  const [page, setPage] = useState(0)
  const [style, setStyleState] = useState<Style>(DEFAULT_STYLE)
  const [placing, setPlacing] = useState<Placing | null>(null)
  const [ghost, setGhost] = useState<{ page: number; x: number; y: number } | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [sigFor, setSigFor] = useState<'signature' | 'initials' | null>(null)
  const [signatures, setSignatures] = useState<Signature[]>([])
  const [query, setQueryState] = useState<{ q: string; regex: boolean }>({ q: '', regex: false })
  const [hits, setHits] = useState<Hit[]>([])
  const [hitIndex, setHitIndex] = useState(0)
  const [searching, setSearching] = useState(false)
  const [flatten, setFlatten] = useState(false)
  const [saving, setSaving] = useState<{ v: number; t?: string } | null>(null)
  const [thumbs, setThumbs] = useState(true)
  const [popup, setPopup] = useState<{ kind: 'shapes' | 'stamp'; anchor: HTMLElement } | null>(null)
  const [customStamp, setCustomStamp] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const texts = useRef(new Map<number, Promise<PageText>>())
  const segsOf = useRef(new Map<number, Seg[]>())
  const clip = useRef<Obj | null>(null)
  const lastInk = useRef<{ id: string; page: number; time: number } | null>(null)
  const freshEdit = useRef<{ id: string; text: string } | null>(null)
  const anchor = useRef<number | null>(null)

  const selObj = useMemo(() => objs.find((o) => o.id === sel) ?? null, [objs, sel])
  const editingPage = useMemo(() => (editing ? objs.find((o) => o.id === editing)?.page : undefined), [objs, editing])
  const formChanged = useMemo(() => fields.some((f) => JSON.stringify(values[f.name] ?? null) !== JSON.stringify(initial[f.name] ?? null)), [fields, values, initial])
  const dirty = objs.length > 0 || formChanged
  const byPage = useByPage(objs)
  const hitsByPage = useByPage(hits)
  const widgets = useMemo(() => {
    const list: WidgetRef[] = []
    for (const field of fields) field.widgets.forEach((box, i) => list.push({ page: box.page, field, box, i }))
    return list
  }, [fields])
  const widgetsByPage = useByPage(widgets)

  // Page sizes, the first at once and the rest as they come.
  useEffect(() => {
    let live = true
    void (async () => {
      const out: { w: number; h: number }[] = []
      for (let i = 1; i <= pages && live; i++) {
        const vp = (await doc.getPage(i)).getViewport({ scale: 1 })
        out.push({ w: vp.width, h: vp.height })
        if (i === 1 || i % 25 === 0 || i === pages) {
          const known = out.slice()
          setSizes((prev) => prev.map((s, k) => known[k] ?? known[0] ?? s))
        }
      }
    })()
    return () => {
      live = false
    }
  }, [doc, pages])

  // The form, the fonts, the look last used, the signatures.
  useEffect(() => {
    void loadPreviewFonts()
    void readFields(file)
      .then((r) => {
        setFields(r.fields)
        setInitial(r.values)
        hist.update((s) => ({ ...s, values: r.values }), 'silent')
        if (mode === 'fill' && !r.fields.length) setToolState('text')
      })
      .catch(() => undefined)
    void kv.get<Partial<Style>>('settings', 'pdf-editor-style').then((s) => s && setStyleState({ ...DEFAULT_STYLE, ...s }))
    void savedSignatures().then(setSignatures)
    // Once, for the file opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file])

  const setStyle = useCallback((p: Partial<Style>) => {
    setStyleState((s) => {
      const next = { ...s, ...p }
      void kv.set('settings', 'pdf-editor-style', next)
      return next
    })
  }, [])

  // Leaving with changes not saved: asked first.
  useEffect(() => {
    setGuard?.(dirty ? () => 'The changes made to this PDF are not saved yet.' : null)
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent): void => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, setGuard])
  useEffect(() => () => setGuard?.(null), [setGuard])

  const textOf = useCallback(
    (n: number): Promise<PageText> => {
      let p = texts.current.get(n)
      if (!p) {
        p = doc.getPage(n + 1).then((pg) => readPage(pg))
        texts.current.set(n, p)
      }
      return p
    },
    [doc]
  )

  /* ----- Zoom and pages ----- */

  const maxW = useMemo(() => Math.max(...sizes.map((s) => s.w)), [sizes])
  const fitZoom = useCallback(() => {
    const el = scroller.current
    if (!el) return 1
    return clamp((el.clientWidth - PAD * 2) / maxW, 0.25, 3)
  }, [maxW])
  useEffect(() => {
    const el = scroller.current
    if (!el || !fit) return
    const ro = new ResizeObserver(() => setZoom(fitZoom()))
    ro.observe(el)
    return () => ro.disconnect()
  }, [fit, fitZoom])

  const zoomTo = useCallback((z: number) => {
    const el = scroller.current
    if (el) anchor.current = (el.scrollTop + el.clientHeight / 2) / Math.max(1, el.scrollHeight)
    setFit(false)
    setZoom(clamp(Math.round(z * 100) / 100, 0.25, 5))
  }, [])
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && anchor.current !== null) {
      el.scrollTop = anchor.current * el.scrollHeight - el.clientHeight / 2
      anchor.current = null
    }
  }, [zoom])
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoom, zoomTo])

  const tops = useMemo(() => {
    const out: number[] = []
    let y = PAD
    for (const s of sizes) {
      out.push(y)
      y += s.h * zoom + GAP
    }
    return out
  }, [sizes, zoom])
  const onScroll = (): void => {
    const el = scroller.current
    if (!el) return
    const mid = el.scrollTop + el.clientHeight * 0.35
    let lo = 0
    let hi = tops.length - 1
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (tops[m] <= mid) lo = m
      else hi = m - 1
    }
    if (lo !== page) setPage(lo)
  }
  const goPage = (n: number, y = 0): void => scroller.current?.scrollTo({ top: tops[n] + y * zoom - 12, behavior: 'smooth' })

  /* ----- Changes ----- */

  /** A text box's size and baseline, worked out again after its words or look change. */
  const fitted = useCallback((o: Obj): Obj => {
    if (o.type !== 'text') return o
    const { w, h } = fitText(o)
    return { ...o, w, h, baseline: baselineRatio(o.font, o.bold, o.italic) }
  }, [])

  const add = useCallback(
    (list: Obj[], mode: UpdateMode = 'step') => {
      hist.update((s) => ({ ...s, objs: [...s.objs, ...list.map(fitted)] }), mode)
      if (list.length) setSel(list[list.length - 1].id)
    },
    [hist, fitted]
  )
  const change = useCallback(
    (id: string, patch: Partial<Obj>, mode: UpdateMode = 'step') => hist.update((s) => ({ ...s, objs: s.objs.map((o) => (o.id === id ? fitted({ ...o, ...patch } as Obj) : o)) }), mode),
    [hist, fitted]
  )
  const remove = useCallback(
    (id: string, mode: UpdateMode = 'step') => {
      hist.update((s) => ({ ...s, objs: s.objs.filter((o) => o.id !== id) }), mode)
      setSel((cur) => (cur === id ? null : cur))
      setEditing((cur) => (cur === id ? null : cur))
    },
    [hist]
  )
  const duplicate = useCallback(
    (o: Obj, dx = 12, dy = 12) => {
      const size = sizes[o.page]
      const copy = moveObj({ ...o, id: newObjId() }, o.x + o.w + dx > size.w ? -dx : dx, o.y + o.h + dy > size.h ? -dy : dy)
      if (copy.type === 'text') delete (copy as TextObj).cover
      add([copy])
    },
    [add, sizes]
  )

  const setTool = (t: EdTool): void => {
    setToolState(t)
    setPlacing(null)
    setGhost(null)
    if (t !== 'select') setSel(null)
  }

  const startEditing = (id: string): void => {
    hist.begin()
    setSel(id)
    setEditing(id)
  }
  const endEditing = (): void => {
    const id = editing
    setEditing(null)
    if (!id) return
    const o = objs.find((x) => x.id === id)
    if (o?.type !== 'text') return
    const fresh = freshEdit.current?.id === id ? freshEdit.current : null
    freshEdit.current = null
    // A new box left empty, or page text clicked but not changed: as if nothing happened.
    if ((!o.text.trim() && !o.cover) || (fresh && fresh.text === o.text)) remove(id, 'silent')
  }

  /* ----- Pointer ----- */

  const toPage = (layer: HTMLElement, e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = layer.getBoundingClientRect()
    return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom }
  }

  const follow = (onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void): void => {
    const move = (e: PointerEvent): void => onMove(e)
    const up = (e: PointerEvent): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      onUp(e)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const startMove = (e: React.PointerEvent, layer: HTMLElement, o: Obj, wasSelected: boolean): void => {
    const p0 = toPage(layer, e)
    const size = sizes[o.page]
    let moved = false
    hist.begin()
    follow(
      (ev) => {
        const p = toPage(layer, ev)
        let dx = p.x - p0.x
        let dy = p.y - p0.y
        if (!moved && Math.hypot(dx, dy) * zoom < 3) return
        moved = true
        if (ev.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0
          else dx = 0
        }
        dx = clamp(dx, -o.x - o.w + 8, size.w - o.x - 8)
        dy = clamp(dy, -o.y - o.h + 8, size.h - o.y - 8)
        hist.update((s) => ({ ...s, objs: s.objs.map((x) => (x.id === o.id ? moveObj(o, dx, dy) : x)) }), 'live')
      },
      () => {
        if (!moved && wasSelected && o.type === 'text') startEditing(o.id)
      }
    )
  }

  const startResize = (e: React.PointerEvent, layer: HTMLElement, o: Obj, handle: Handle): void => {
    const p0 = toPage(layer, e)
    hist.begin()
    follow(
      (ev) => {
        const p = toPage(layer, ev)
        let next: Obj
        if (handle === 'a' || handle === 'b') {
          if (o.type !== 'line' && o.type !== 'arrow') return
          let q: [number, number] = [p.x, p.y]
          const other = handle === 'a' ? o.b : o.a
          if (ev.shiftKey) {
            const ang = Math.round(Math.atan2(q[1] - other[1], q[0] - other[0]) / (Math.PI / 4)) * (Math.PI / 4)
            const len = Math.hypot(q[0] - other[0], q[1] - other[1])
            q = [other[0] + len * Math.cos(ang), other[1] + len * Math.sin(ang)]
          }
          const a = handle === 'a' ? q : o.a
          const b = handle === 'b' ? q : o.b
          next = { ...o, ...boundsOf([a, b], o.width / 2 + 3), a, b }
        } else {
          const dx = p.x - p0.x
          const dy = p.y - p0.y
          let { x, y, w, h } = o
          if (handle.includes('w')) (x = o.x + dx), (w = o.w - dx)
          if (handle.includes('e')) w = o.w + dx
          if (handle.includes('n')) (y = o.y + dy), (h = o.h - dy)
          if (handle.includes('s')) h = o.h + dy
          const keep = handle.length === 2 && ['image', 'check', 'cross', 'stamp'].includes(o.type) !== ev.shiftKey
          if (keep && o.h > 0) {
            const r = o.w / o.h
            if (w / Math.max(1, h) > r) w = h * r
            else h = w / r
            if (handle.includes('w')) x = o.x + o.w - w
            if (handle.includes('n')) y = o.y + o.h - h
          }
          if (w < 6) {
            if (handle.includes('w')) x = o.x + o.w - 6
            w = 6
          }
          if (h < 4) {
            if (handle.includes('n')) y = o.y + o.h - 4
            h = 4
          }
          next = o.type === 'text' ? fitted({ ...o, x, w, wrap: true }) : resizeObj(o, { x, y, w, h })
        }
        hist.update((s) => ({ ...s, objs: s.objs.map((x) => (x.id === o.id ? next : x)) }), 'live')
      },
      () => undefined
    )
  }

  const newText = (n: number, x: number, y: number, text: string, wrapW?: number): TextObj => ({
    type: 'text',
    id: newObjId(),
    page: n,
    x,
    y,
    w: wrapW ?? 10,
    h: style.size * 1.25,
    text,
    font: style.font,
    size: style.size,
    bold: style.bold,
    italic: style.italic,
    color: style.color,
    align: style.align,
    wrap: !!wrapW
  })

  const startCreate = (layer: HTMLElement, n: number, kind: EdTool, p0: { x: number; y: number }): void => {
    const size = sizes[n]
    const at = (ev: PointerEvent | React.PointerEvent): { x: number; y: number } => {
      const p = toPage(layer, ev)
      return { x: clamp(p.x, 0, size.w), y: clamp(p.y, 0, size.h) }
    }
    let last = p0
    follow(
      (ev) => {
        let p = at(ev)
        if ((kind === 'line' || kind === 'arrow') && ev.shiftKey) {
          const ang = Math.round(Math.atan2(p.y - p0.y, p.x - p0.x) / (Math.PI / 4)) * (Math.PI / 4)
          const len = Math.hypot(p.x - p0.x, p.y - p0.y)
          p = { x: p0.x + len * Math.cos(ang), y: p0.y + len * Math.sin(ang) }
        }
        last = p
        setDraft({ page: n, kind, x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), w: Math.abs(p.x - p0.x), h: Math.abs(p.y - p0.y), a: [p0.x, p0.y], b: [p.x, p.y] })
      },
      () => {
        setDraft(null)
        void finishCreate(n, kind, p0, last)
      }
    )
  }

  const finishCreate = async (n: number, kind: EdTool, p0: { x: number; y: number }, p1: { x: number; y: number }): Promise<void> => {
    const dragged = Math.hypot(p1.x - p0.x, p1.y - p0.y) * zoom > 5
    const r: Box = { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w: Math.abs(p1.x - p0.x), h: Math.abs(p1.y - p0.y) }
    const size = sizes[n]
    const base = { id: newObjId(), page: n }
    switch (kind) {
      case 'text': {
        const wide = dragged && r.w > 30
        const o = newText(n, wide ? r.x : p0.x, (wide ? r.y : p0.y) - style.size * 0.7, '', wide ? r.w : undefined)
        hist.begin()
        add([o], 'silent')
        setEditing(o.id)
        return
      }
      case 'highlight':
      case 'redact': {
        const t = await textOf(n)
        const boxes = dragged ? textIn(t, r) : [wordAt(t, p0.x, p0.y)].filter((b): b is Box => !!b)
        const list = boxes.length ? boxes : dragged && r.w > 2 && r.h > 2 ? [r] : []
        if (!list.length) return
        add(list.map((b) => ({ ...b, id: newObjId(), page: n, type: kind, color: kind === 'highlight' ? style.highlight : '#000000' })))
        return
      }
      case 'rect':
      case 'ellipse': {
        const b = dragged ? r : { x: clamp(p0.x - 60, 0, size.w - 120), y: clamp(p0.y - 40, 0, size.h - 80), w: 120, h: 80 }
        add([{ ...base, ...b, type: kind, stroke: style.stroke, fill: style.fill, width: style.width, opacity: style.opacity }])
        return
      }
      case 'whiteout': {
        const b = dragged ? r : { x: p0.x - 50, y: p0.y - 10, w: 100, h: 20 }
        add([{ ...base, ...b, type: 'whiteout', color: style.whiteout }])
        return
      }
      case 'link': {
        const b = dragged ? r : { x: p0.x - 60, y: p0.y - 9, w: 120, h: 18 }
        add([{ ...base, ...b, type: 'link', url: '', toPage: 0 }])
        return
      }
      case 'line':
      case 'arrow': {
        const a: [number, number] = [p0.x, p0.y]
        const b: [number, number] = dragged ? [p1.x, p1.y] : [Math.min(size.w, p0.x + 100), p0.y]
        add([{ ...base, ...boundsOf([a, b], style.width / 2 + 3), type: kind, a, b, stroke: style.stroke, width: style.width, opacity: style.opacity }])
        return
      }
    }
  }

  const startInk = (layer: HTMLElement, n: number, p0: { x: number; y: number }): void => {
    const pts: [number, number][] = [[p0.x, p0.y]]
    let frame = 0
    setDraft({ page: n, kind: 'draw', x: 0, y: 0, w: 0, h: 0, points: pts.slice() })
    follow(
      (ev) => {
        for (const c of ev.getCoalescedEvents?.() ?? [ev]) {
          const p = toPage(layer, c)
          const [lx, ly] = pts[pts.length - 1]
          if (Math.hypot(p.x - lx, p.y - ly) * zoom > 1.2) pts.push([p.x, p.y])
        }
        if (!frame)
          frame = requestAnimationFrame(() => {
            frame = 0
            setDraft({ page: n, kind: 'draw', x: 0, y: 0, w: 0, h: 0, points: pts.slice() })
          })
      },
      () => {
        cancelAnimationFrame(frame)
        setDraft(null)
        // A little smoothing for a steadier line.
        const smooth = pts.map((p, i) => (i === 0 || i === pts.length - 1 ? p : ([(pts[i - 1][0] + p[0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] + p[1] * 2 + pts[i + 1][1]) / 4] as [number, number])))
        const prev = lastInk.current
        const old = prev && prev.page === n && Date.now() - prev.time < 1500 ? objs.find((o) => o.id === prev.id && o.type === 'ink') : null
        if (old && old.type === 'ink' && old.stroke === style.ink && old.width === style.inkWidth) {
          const strokes = [...old.strokes, smooth]
          change(old.id, { strokes, ...boundsOf(strokes.flat(), old.width / 2 + 2) } as Partial<Obj>)
          lastInk.current = { id: old.id, page: n, time: Date.now() }
        } else {
          const o: Obj = { id: newObjId(), page: n, type: 'ink', strokes: [smooth], stroke: style.ink, width: style.inkWidth, opacity: 1, ...boundsOf(smooth, style.inkWidth / 2 + 2) }
          hist.update((s) => ({ ...s, objs: [...s.objs, o] }))
          lastInk.current = { id: o.id, page: n, time: Date.now() }
        }
      }
    )
  }

  const placeAt = (n: number, p: { x: number; y: number }): void => {
    const pl = placing
    if (!pl) return
    const size = sizes[n]
    const w = Math.min(pl.w, size.w)
    const h = Math.min(pl.h, size.h)
    const box = { id: newObjId(), page: n, x: clamp(p.x - w / 2, 0, size.w - w), y: clamp(p.y - h / 2, 0, size.h - h), w, h }
    if (pl.kind === 'stamp') add([{ ...box, type: 'stamp', text: pl.text ?? 'APPROVED', color: pl.color ?? '#d93025' }])
    else add([{ ...box, type: 'image', src: pl.src!, opacity: 1, signature: pl.kind === 'signature' }])
    setPlacing(null)
    setGhost(null)
    setToolState('select')
  }

  /** Text of the page clicked in "Edit text": a text box in its place, over the old words. */
  const editSegment = async (n: number, s: Seg, layer: HTMLElement): Promise<void> => {
    const canvas = layer.parentElement?.querySelector<HTMLCanvasElement>('canvas.page-canvas') ?? null
    const cover = { x: s.x - 1, y: s.y - 1, w: s.w + 2, h: s.base - s.y + s.size * 0.25 + 2 }
    const { ink, paper } = sampleColors(canvas, cover, sizes[n].w)
    let font: string = s.family
    let bold = s.bold
    let italic = s.italic
    const face = await matchFace(s.ps, s.font, s.bold, s.italic).catch(() => null)
    if (face) {
      font = await faceKey(face)
      bold = false
      italic = false
    }
    const o: TextObj = { type: 'text', id: newObjId(), page: n, x: s.x, y: 0, w: s.w, h: s.size * 1.25, text: s.text, font, size: Math.round(s.size * 10) / 10, bold, italic, color: ink, align: 'left', wrap: false, cover: { ...cover, color: paper } }
    o.baseline = baselineRatio(o.font, o.bold, o.italic)
    o.y = s.base - o.baseline * o.size
    freshEdit.current = { id: o.id, text: o.text }
    hist.begin()
    add([o], 'silent')
    setEditing(o.id)
  }

  const api = useRef<Api>(null as unknown as Api)
  api.current = {
    down(e, n, layer) {
      if (e.button !== 0) return
      const target = e.target as HTMLElement
      if (target.closest('.fld, .sel-bar, textarea')) return
      if (editing) {
        ;(document.activeElement as HTMLElement | null)?.blur?.()
        return
      }
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      e.preventDefault()
      const p = toPage(layer, e)
      if (placing) return placeAt(n, p)
      const handle = target.closest('[data-handle]')?.getAttribute('data-handle') as Handle | null
      if (handle && selObj) return startResize(e, layer, selObj, handle)
      const id = target.closest('[data-id]')?.getAttribute('data-id')
      const grabbing = !['draw', 'highlight', 'rect', 'ellipse', 'line', 'arrow', 'whiteout', 'redact'].includes(tool)
      const hitObj = id ? objs.find((o) => o.id === id) : null
      if (hitObj && (grabbing || hitObj.id === sel)) {
        const was = sel === hitObj.id
        setSel(hitObj.id)
        return startMove(e, layer, hitObj, was)
      }
      if (tool === 'edit-text') {
        const segEl = target.closest('[data-seg]')
        const s = segEl ? segsOf.current.get(n)?.[Number(segEl.getAttribute('data-seg'))] : null
        if (s) void editSegment(n, s, layer)
        else setSel(null)
        return
      }
      switch (tool) {
        case 'select':
          setSel(null)
          return
        case 'date':
          return add([newText(n, p.x, p.y - style.size * 0.7, today())])
        case 'note':
          return add([{ id: newObjId(), page: n, type: 'note', x: p.x - 11, y: p.y - 11, w: 22, h: 22, text: '', color: style.note }])
        case 'check':
        case 'cross':
          return add([{ id: newObjId(), page: n, type: tool, x: p.x - 8, y: p.y - 8, w: 16, h: 16, color: style.mark }])
        case 'draw':
          return startInk(layer, n, p)
        case 'image':
        case 'sign':
        case 'initials':
        case 'stamp':
        case 'shapes':
          setSel(null)
          return
        default:
          return startCreate(layer, n, tool, p)
      }
    },
    hover(e, n, layer) {
      if (!placing) return
      const p = toPage(layer, e)
      setGhost({ page: n, x: p.x, y: p.y })
    },
    dbl(e) {
      const id = (e.target as HTMLElement).closest('[data-id]')?.getAttribute('data-id')
      const o = id ? objs.find((x) => x.id === id) : null
      if (o?.type === 'text') startEditing(o.id)
    },
    text(id, text) {
      change(id, { text } as Partial<Obj>, 'live')
    },
    endEdit: endEditing,
    del() {
      if (sel) remove(sel)
    },
    copy() {
      if (selObj) duplicate(selObj)
    },
    edit(id) {
      startEditing(id)
    },
    field(name, v, live) {
      hist.update((s) => ({ ...s, values: { ...s.values, [name]: v } }), live ? 'live' : 'step')
    },
    fieldFocus() {
      hist.begin()
    },
    segs(n, list) {
      segsOf.current.set(n, list)
    }
  }

  /* ----- Tools that ask first ----- */

  const pickPicture = async (): Promise<void> => {
    const [f] = await openFiles({ accept: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg'] })
    if (!f) return
    await placePicture(f.bytes, f.name)
  }
  const placePicture = async (bytes: Uint8Array, name: string, at?: { page: number; x: number; y: number }): Promise<void> => {
    try {
      const pic = await pictureSource(bytes, name)
      const size = sizes[at?.page ?? page]
      let w = pic.w * 0.75
      let h = pic.h * 0.75
      const k = Math.min(1, (size.w * 0.5) / w, (size.h * 0.5) / h)
      w *= k
      h *= k
      const pl: Placing = { kind: 'image', src: pic.src, w, h }
      if (at) {
        const box = { id: newObjId(), page: at.page, x: clamp(at.x - w / 2, 0, size.w - w), y: clamp(at.y - h / 2, 0, size.h - h), w, h }
        add([{ ...box, type: 'image', src: pic.src, opacity: 1 }])
        setToolState('select')
      } else {
        setPlacing(pl)
        toast('Click where the picture goes.', 'info')
      }
    } catch {
      toast(`${name} could not be read as a picture.`, 'error')
    }
  }
  const placeSignature = (s: Signature): void => {
    const w = s.initials ? 64 : 160
    let h = w * (s.h / Math.max(1, s.w))
    let ww = w
    const maxH = s.initials ? 40 : 64
    if (h > maxH) (ww = (w * maxH) / h), (h = maxH)
    setPlacing({ kind: 'signature', src: s.src, w: ww, h })
    setSel(null)
  }
  const placeStamp = (text: string, color: string): void => {
    const h = 30
    const w = measure(text, h * 0.5, 'sans', true, false) / 0.86 + 10
    setPlacing({ kind: 'stamp', text, color, w, h })
    setPopup(null)
    setSel(null)
  }

  const onToolClick = (t: EdTool, el: HTMLElement): void => {
    if (t === 'image') {
      setTool('image')
      void pickPicture()
    } else if (t === 'sign' || t === 'initials') {
      setTool(t)
      const mine = signatures.filter((s) => !!s.initials === (t === 'initials'))
      if (mine.length === 1) placeSignature(mine[0])
      else setSigFor(t === 'sign' ? 'signature' : 'initials')
    } else if (t === 'shapes') setPopup({ kind: 'shapes', anchor: el })
    else if (t === 'stamp') {
      setTool('stamp')
      setPopup({ kind: 'stamp', anchor: el })
    } else setTool(t)
  }

  /* ----- Keys, pasting, dropping ----- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable="true"]') || saving || sigFor) return
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      if (ctrl && k === 'z' && !e.shiftKey) return e.preventDefault(), hist.undo()
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) return e.preventDefault(), hist.redo()
      if (ctrl && k === 's') return e.preventDefault(), void save()
      if (selObj) {
        if (e.key === 'Delete' || e.key === 'Backspace') return e.preventDefault(), remove(selObj.id)
        if (ctrl && k === 'd') return e.preventDefault(), duplicate(selObj)
        if (ctrl && k === 'c') return void (clip.current = selObj)
        if (selObj.type === 'text' && e.key === 'Enter') return e.preventDefault(), startEditing(selObj.id)
        if (selObj.type === 'text' && ctrl && (k === 'b' || k === 'i')) return e.preventDefault(), change(selObj.id, k === 'b' ? { bold: !selObj.bold } : { italic: !selObj.italic })
        const step = e.shiftKey ? 10 : 1
        const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
        if (d) {
          e.preventDefault()
          hist.update((s) => ({ ...s, objs: s.objs.map((o) => (o.id === selObj.id ? moveObj(o, d[0], d[1]) : o)) }))
          return
        }
      }
      if (ctrl && k === 'v' && clip.current) {
        e.preventDefault()
        const c = clip.current
        duplicate({ ...c, page: c.page === page ? c.page : page })
        return
      }
      if (e.key === 'Escape') {
        if (placing) return setPlacing(null), setGhost(null), setToolState('select')
        if (sel) return setSel(null)
        return setTool('select')
      }
      if (!ctrl && !e.altKey) {
        const byKey = Object.entries(TOOL_INFO).find(([name, info]) => info.key?.toLowerCase() === k && TOOLSETS[mode].includes(name as EdTool))
        if (byKey) setTool(byKey[0] as EdTool)
      }
    }
    const onPaste = (e: ClipboardEvent): void => {
      const t = e.target as HTMLElement
      if (t.closest?.('input, textarea')) return
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'))
      if (!f) return
      e.preventDefault()
      void f.arrayBuffer().then((b) => placePicture(new Uint8Array(b), f.name || `pasted.${f.type.split('/')[1]}`))
    }
    const forget = (): void => void (clip.current = null)
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    window.addEventListener('blur', forget)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('blur', forget)
    }
  })

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    const layer = (e.target as HTMLElement).closest<HTMLElement>('.ed-layer')
    const n = Number(layer?.parentElement?.dataset.page ?? page)
    const list = (await droppedFiles(e)).filter((f) => ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'].includes(extOf(f.name)))
    if (!list.length) return toast('Drop pictures here to put them on the page.', 'info')
    const p = layer ? toPage(layer, e) : { x: sizes[n].w / 2, y: sizes[n].h / 2 }
    for (const f of list) await placePicture(f.bytes, f.name, { page: n, ...p })
  }

  /* ----- Finding words ----- */

  useEffect(() => {
    const { q, regex } = query
    if (!q.trim()) {
      setHits([])
      setSearching(false)
      return
    }
    let re: RegExp
    try {
      re = new RegExp(regex ? q : escapeRe(q.trim()), 'gi')
    } catch {
      return
    }
    let live = true
    setSearching(true)
    const timer = setTimeout(async () => {
      const out: Hit[] = []
      for (let n = 0; n < pages && live; n++) {
        out.push(...findIn(await textOf(n), re, n))
        if (n % 15 === 14 && live) setHits(out.slice())
      }
      if (!live) return
      setHits(out)
      setHitIndex(0)
      setSearching(false)
      if (out.length) goPage(out[0].page, out[0].y - 80)
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
    // goPage changes with every render; the search runs again only for another query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, pages, textOf])

  const goHit = (i: number): void => {
    setHitIndex(i)
    const h = hits[i]
    if (h) goPage(h.page, h.y - 80)
  }
  const redactHits = (): void => {
    const list: Obj[] = hits.map((h) => ({ id: newObjId(), page: h.page, type: 'redact', x: h.x, y: h.y, w: h.w, h: h.h, color: '#000000' }))
    hist.update((s) => ({ ...s, objs: [...s.objs, ...list] }))
    toast(`${list.length} place${list.length === 1 ? '' : 's'} will be blacked out when you save.`, 'ok')
  }

  /* ----- The form ----- */

  const nextField = (): void => {
    const empty = fields
      .filter((f) => !f.readOnly && f.widgets.length)
      .filter((f) => {
        const v = values[f.name]
        return Array.isArray(v) ? !v.length : typeof v === 'boolean' ? !v : !String(v ?? '').trim()
      })
      .sort((a, b) => a.widgets[0].page - b.widgets[0].page || a.widgets[0].y - b.widgets[0].y || a.widgets[0].x - b.widgets[0].x)[0]
    if (!empty) return toast('Every field is filled in.', 'ok')
    const w = empty.widgets[0]
    goPage(w.page, w.y - 120)
    setTimeout(() => document.querySelector<HTMLElement>(`[data-field="${CSS.escape(empty.name)}"]`)?.focus({ preventScroll: true }), 350)
  }

  /* ----- Saving ----- */

  const save = async (): Promise<void> => {
    if (saving) return
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    setEditing(null)
    if (!dirty && !flatten) return toast('Nothing has been changed yet.', 'info')
    setSaving({ v: 0 })
    try {
      const live = objs.filter((o) => !(o.type === 'text' && !o.text.trim() && !o.cover) && !(o.type === 'link' && !o.url && !o.toPage))
      const data = await applyEdits(file, live, fields.length ? { fields, values, changed: formChanged, flatten } : null, (v, t) => setSaving({ v, t }))
      const pagesTouched = new Set(live.map((o) => o.page)).size
      const parts = [live.length ? `${live.length} change${live.length === 1 ? '' : 's'} on ${pagesTouched} page${pagesTouched === 1 ? '' : 's'}` : '', formChanged ? 'form filled in' : '', live.some((o) => o.type === 'redact') ? 'blacked out for good' : ''].filter(Boolean)
      setGuard?.(null)
      done([{ name: outName(file.name, SUFFIX[mode]), data, note: parts.join(' · ') }])
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setSaving(null)
    }
  }

  /* ----- Drawing it ----- */

  const toolset = TOOLSETS[mode]
  const shapeTool = SHAPES.includes(tool as Tool) ? (tool as Tool) : shape
  const changeSel = (patch: Partial<Obj>, live?: boolean): void => {
    if (!selObj) return
    change(selObj.id, patch, live ? 'live' : 'step')
    // The next ones look like this one.
    const p = patch as Partial<TextObj & { stroke: string; fill: string | null; width: number; color: string }>
    if (selObj.type === 'text') setStyle({ ...(p.font && { font: p.font }), ...(p.size && { size: p.size }), ...(p.bold !== undefined && { bold: p.bold }), ...(p.italic !== undefined && { italic: p.italic }), ...(p.color && { color: p.color }), ...(p.align && { align: p.align }) })
    if ((selObj.type === 'rect' || selObj.type === 'ellipse' || selObj.type === 'line' || selObj.type === 'arrow') && (p.stroke || p.width || p.fill !== undefined)) setStyle({ ...(p.stroke && { stroke: p.stroke }), ...(p.width && { width: p.width }), ...(p.fill !== undefined && { fill: p.fill }) })
    if (selObj.type === 'ink' && (p.stroke || p.width)) setStyle({ ...(p.stroke && { ink: p.stroke }), ...(p.width && { inkWidth: p.width }) })
    if (selObj.type === 'highlight' && p.color) setStyle({ highlight: p.color })
    if ((selObj.type === 'check' || selObj.type === 'cross') && p.color) setStyle({ mark: p.color })
  }
  const order = (front: boolean): void => {
    if (!selObj) return
    hist.update((s) => {
      const rest = s.objs.filter((o) => o.id !== selObj.id)
      return { ...s, objs: front ? [...rest, selObj] : [selObj, ...rest] }
    })
  }

  const ghostFor = (n: number): (Placing & { x: number; y: number }) | null => (placing && ghost && ghost.page === n ? { ...placing, x: ghost.x, y: ghost.y } : null)
  const changesOn = useMemo(() => new Set(objs.map((o) => o.page)), [objs])

  return (
    <div className="editor" onDragOver={(e) => e.dataTransfer.types.includes('Files') && (e.preventDefault(), e.stopPropagation())} onDrop={(e) => void onDrop(e)}>
      <div className="ed-bar">
        <IconButton icon={thumbs ? 'left_panel_close' : 'left_panel_open'} label={thumbs ? 'Hide pages' : 'Show pages'} onClick={() => setThumbs(!thumbs)} />
        <span className="ed-bar-sep" />
        <div className="ed-tools" role="toolbar" aria-label="Tools">
          {toolset.map((t, i) => {
            if (t === '|') return <span key={i} className="ed-bar-sep" />
            const name = t === 'shapes' ? shapeTool : t
            const info = TOOL_INFO[name]
            const on = t === 'shapes' ? SHAPES.includes(tool as Tool) : tool === t
            return (
              <button key={t} type="button" className={`ed-tool ${on ? 'on' : ''}`} title={`${info.label}${info.key ? ` (${info.key})` : ''}`} aria-pressed={on} onClick={(e) => (t === 'shapes' && !on ? setTool(shape) : onToolClick(t, e.currentTarget))} onContextMenu={(e) => t === 'shapes' && (e.preventDefault(), setPopup({ kind: 'shapes', anchor: e.currentTarget }))}>
                <Icon name={info.icon} size={20} />
                <span>{t === 'shapes' ? 'Shapes' : info.label}</span>
                {(t === 'shapes' || t === 'stamp') && (
                  <span
                    className="ed-tool-more"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPopup({ kind: t === 'shapes' ? 'shapes' : 'stamp', anchor: e.currentTarget.parentElement as HTMLElement })
                    }}
                  >
                    <Icon name="arrow_drop_down" size={16} />
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <span className="spacer" />
        <IconButton icon="undo" label="Undo (Ctrl+Z)" disabled={!hist.canUndo} onClick={hist.undo} />
        <IconButton icon="redo" label="Redo (Ctrl+Y)" disabled={!hist.canRedo} onClick={hist.redo} />
        <span className="ed-bar-sep" />
        <IconButton icon="zoom_out" label="Zoom out" onClick={() => zoomTo(zoom / 1.2)} />
        <button type="button" className="ed-zoom mono" title="Fit the width" onClick={() => (setFit(true), setZoom(fitZoom()))}>
          {Math.round(zoom * 100)}%
        </button>
        <IconButton icon="zoom_in" label="Zoom in" onClick={() => zoomTo(zoom * 1.2)} />
        <span className="ed-bar-sep" />
        <Button kind="accent" icon={mode === 'redact' ? 'visibility_off' : mode === 'sign' ? 'signature' : 'save'} style={{ '--accent': mode === 'redact' ? '#0f766e' : '#9333ea' } as React.CSSProperties} onClick={() => void save()}>
          {SAVE_LABEL[mode]}
        </Button>
      </div>

      <div className="ed-body">
        {thumbs && (
          <aside className="ed-thumbs scroll" aria-label="Pages">
            {sizes.map((_, i) => (
              <button key={i} type="button" className={`ed-thumb ${i === page ? 'on' : ''}`} onClick={() => goPage(i)}>
                <PageThumb doc={doc} n={i + 1} width={104} />
                <span className="ed-thumb-no">
                  {i + 1}
                  {changesOn.has(i) && <span className="ed-thumb-dot" title="Changed" />}
                </span>
              </button>
            ))}
          </aside>
        )}

        <div ref={scroller} className={`ed-pages scroll ${placing ? 'is-placing' : ''}`} onScroll={onScroll} onPointerLeave={() => setGhost(null)}>
          <div className="ed-pages-inner" style={{ padding: `${PAD}px ${PAD}px ${PAD * 2}px` }}>
            {sizes.map((s, n) => (
              <PageView
                key={n}
                doc={doc}
                n={n}
                w={s.w}
                h={s.h}
                zoom={zoom}
                tool={tool}
                objs={byPage.get(n)}
                selected={selObj?.page === n ? selObj : null}
                editing={editing && editingPage === n ? editing : null}
                widgets={widgetsByPage.get(n)}
                values={widgetsByPage.has(n) ? values : undefined}
                hits={hitsByPage.get(n)}
                hit={hits[hitIndex]?.page === n ? hits[hitIndex] : null}
                draft={draft?.page === n ? draft : null}
                ghost={ghostFor(n)}
                fieldsShown={fields.length > 0}
                style={style}
                api={api}
                textOf={textOf}
              />
            ))}
          </div>
        </div>

        <aside className="ed-side scroll">
          <div className="ed-file">
            <Icon name="picture_as_pdf" size={18} />
            <span className="ellipsis" title={file.name}>
              {file.name}
            </span>
            <span className="muted small">
              {page + 1} / {pages}
            </span>
          </div>
          {(mode === 'sign' || tool === 'sign' || tool === 'initials') && (
            <SignPanel
              signatures={signatures}
              onUse={placeSignature}
              onNew={(initials) => setSigFor(initials ? 'initials' : 'signature')}
              onForget={async (s) => {
                const all = (await savedSignatures()).filter((x) => x.id !== s.id)
                await kv.set('settings', 'signatures', all)
                setSignatures(all)
              }}
            />
          )}
          {fields.length > 0 && (mode === 'fill' || mode === 'sign' || !selObj) && <FormPanel fields={fields} values={values} changed={formChanged} flatten={flatten} setFlatten={setFlatten} onReset={() => hist.update((s) => ({ ...s, values: initial }))} onNext={nextField} />}
          <PropsPanel tool={tool} obj={selObj} change={changeSel} begin={hist.begin} style={style} setStyle={setStyle} onDelete={() => selObj && remove(selObj.id)} onCopy={() => selObj && duplicate(selObj)} onOrder={order} />
          {mode === 'redact' && (
            <p className="warn-text ed-warn">
              <Icon name="info" size={16} /> Black boxes are not just drawn over: when you save, the words, pictures and drawings under them are taken out of the file for good.
            </p>
          )}
          {(!selObj || mode === 'redact') && (
            <SearchPanel query={query.q} regex={query.regex} setQuery={(q, regex) => setQueryState({ q, regex })} busy={searching} count={hits.length} index={hitIndex} onGo={goHit} redact={mode === 'redact' || tool === 'redact'} onRedactAll={redactHits} prominent={mode === 'redact'} />
          )}
          {objs.length > 0 && !selObj && (
            <section className="ed-section">
              <h3>
                <Icon name="layers" size={17} /> Changes
              </h3>
              <div className="change-list">
                {objs.slice(-30).reverse().map((o) => (
                  <button key={o.id} type="button" className="change-item" onClick={() => (setToolState('select'), setSel(o.id), goPage(o.page, o.y - 80))}>
                    <span className="change-name">{o.type === 'text' ? `“${o.text.slice(0, 28) || '…'}”` : OBJ_NAMES[o.type]}</span>
                    <span className="muted small">p. {o.page + 1}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>

      {popup?.kind === 'shapes' && (
        <Popup anchor={popup.anchor} onClose={() => setPopup(null)} className="ed-popup">
          {SHAPES.map((t) => (
            <button
              key={t}
              type="button"
              className={`menu-item ${tool === t ? 'on' : ''}`}
              onClick={() => {
                setShape(t)
                setTool(t)
                setPopup(null)
              }}
            >
              <span className="menu-icon">
                <Icon name={TOOL_INFO[t].icon} size={17} />
              </span>
              <span className="menu-label">{TOOL_INFO[t].label}</span>
            </button>
          ))}
        </Popup>
      )}
      {popup?.kind === 'stamp' && (
        <Popup anchor={popup.anchor} onClose={() => setPopup(null)} className="ed-popup stamp-popup">
          <div className="stamp-grid">
            {STAMPS.map((s) => (
              <button key={s.text} type="button" className="stamp-pick" style={{ color: s.color, borderColor: s.color }} onClick={() => placeStamp(s.text, s.color)}>
                {s.text}
              </button>
            ))}
            <button type="button" className="stamp-pick" style={{ color: '#1a73e8', borderColor: '#1a73e8' }} onClick={() => placeStamp(today(), '#1a73e8')}>
              {today()}
            </button>
          </div>
          <form
            className="stamp-custom"
            onSubmit={(e) => {
              e.preventDefault()
              if (customStamp.trim()) placeStamp(customStamp.trim().toUpperCase(), '#d93025')
            }}
          >
            <TextInput placeholder="Your own words" value={customStamp} maxLength={30} onChange={(e) => setCustomStamp(e.target.value)} />
            <Button small kind="primary" type="submit" disabled={!customStamp.trim()}>
              Use
            </Button>
          </form>
        </Popup>
      )}
      {sigFor && (
        <SignatureModal
          initials={sigFor === 'initials'}
          onClose={() => setSigFor(null)}
          onPick={(s) => {
            setSigFor(null)
            void savedSignatures().then(setSignatures)
            placeSignature(s)
            toast('Click where it goes on the page.', 'info')
          }}
        />
      )}
      {saving && <Busy text={mode === 'redact' ? 'Blacking out…' : 'Saving…'} progress={saving.v} detail={saving.t} />}
    </div>
  )
}
