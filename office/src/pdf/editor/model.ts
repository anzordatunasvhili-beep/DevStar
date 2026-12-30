import type { PDFDocument, PDFFont, PDFImage, PDFPage } from '@cantoo/pdf-lib'
import { canvasBlob, FontSet, loadPdf, openPdf, PageFrame, pdflib, renderPage, rgbOf, savePdf } from '../engine'
import { invisibleText, readPage, type Span } from '../convert/layout'
import { libDoc, prune } from '../ops'
import type { InFile } from '../types'

/* What the editor puts on pages, and writing it into the PDF. Places are in points from the top
   left of a page as it is seen. */

export type Tool = 'select' | 'text' | 'edit-text' | 'image' | 'sign' | 'draw' | 'highlight' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'whiteout' | 'redact' | 'note' | 'link' | 'check' | 'cross' | 'stamp'

interface Base {
  id: string
  page: number
  x: number
  y: number
  w: number
  h: number
}

export interface TextObj extends Base {
  type: 'text'
  text: string
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: string
  align: 'left' | 'center' | 'right'
  /** Wraps at its width (once resized); otherwise one line per line typed. */
  wrap: boolean
  background?: string
  /** Where its baseline is under the top of a line, as a part of the size (as the editor shows it). */
  baseline?: number
  /** Text that replaces text of the page: the original is covered. */
  cover?: { x: number; y: number; w: number; h: number; color: string }
}
export interface ImageObj extends Base {
  type: 'image'
  src: string
  opacity: number
  signature?: boolean
}
export interface ShapeObj extends Base {
  type: 'rect' | 'ellipse'
  stroke: string | null
  fill: string | null
  width: number
  opacity: number
}
export interface LineObj extends Base {
  type: 'line' | 'arrow'
  /** Ends, in page points. */
  a: [number, number]
  b: [number, number]
  stroke: string
  width: number
  opacity: number
}
export interface InkObj extends Base {
  type: 'ink'
  strokes: [number, number][][]
  stroke: string
  width: number
  opacity: number
}
export interface AreaObj extends Base {
  type: 'highlight' | 'whiteout' | 'redact'
  color: string
}
export interface NoteObj extends Base {
  type: 'note'
  text: string
  color: string
}
export interface LinkObj extends Base {
  type: 'link'
  url: string
  toPage: number
}
export interface MarkObj extends Base {
  type: 'check' | 'cross'
  color: string
}
export interface StampObj extends Base {
  type: 'stamp'
  text: string
  color: string
}

export type Obj = TextObj | ImageObj | ShapeObj | LineObj | InkObj | AreaObj | NoteObj | LinkObj | MarkObj | StampObj

export const newObjId = (): string => Math.random().toString(36).slice(2, 10)

/** A box around points, with room for the stroke. */
export function boundsOf(points: [number, number][], pad: number): { x: number; y: number; w: number; h: number } {
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const x = Math.min(...xs) - pad
  const y = Math.min(...ys) - pad
  return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y }
}

/** Moves an object by (dx, dy), its points too. */
export function moveObj(o: Obj, dx: number, dy: number): Obj {
  const base = { ...o, x: o.x + dx, y: o.y + dy }
  if (o.type === 'line' || o.type === 'arrow') return { ...base, a: [o.a[0] + dx, o.a[1] + dy], b: [o.b[0] + dx, o.b[1] + dy] } as Obj
  if (o.type === 'ink') return { ...base, strokes: o.strokes.map((s) => s.map(([x, y]) => [x + dx, y + dy] as [number, number])) } as Obj
  if (o.type === 'text' && o.cover) return { ...base, cover: o.cover } as Obj
  return base as Obj
}

/** Resizes an object to a new box, scaling its points. */
export function resizeObj(o: Obj, box: { x: number; y: number; w: number; h: number }): Obj {
  const sx = o.w ? box.w / o.w : 1
  const sy = o.h ? box.h / o.h : 1
  const map = ([x, y]: [number, number]): [number, number] => [box.x + (x - o.x) * sx, box.y + (y - o.y) * sy]
  if (o.type === 'line' || o.type === 'arrow') return { ...o, ...box, a: map(o.a), b: map(o.b) }
  if (o.type === 'ink') return { ...o, ...box, strokes: o.strokes.map((s) => s.map(map)) }
  if (o.type === 'text') return { ...o, ...box, wrap: true }
  return { ...o, ...box } as Obj
}

export const LINE_HEIGHT = 1.25

/** Lines of a text box as they are drawn: typed lines, wrapped at the width when it wraps. */
export async function textLines(o: TextObj, measure: (s: string) => Promise<number>): Promise<string[]> {
  const typed = o.text.split('\n')
  if (!o.wrap) return typed
  const out: string[] = []
  for (const para of typed) {
    const words = para.split(/(\s+)/)
    let line = ''
    for (const w of words) {
      const next = line + w
      if (line && (await measure(next.trimEnd())) > o.w + 0.5) {
        out.push(line.trimEnd())
        line = w.trimStart()
      } else line = next
    }
    out.push(line)
  }
  return out
}

/** Text shown in a page for a mark: a check or a cross, as a path in a 24-unit box. */
export const MARK_PATHS: Record<'check' | 'cross', string> = {
  check: 'M4 12.5 L9.5 18 L20 6',
  cross: 'M5 5 L19 19 M19 5 L5 19'
}

/* ---------------- Form fields ---------------- */

export interface FieldInfo {
  name: string
  kind: 'text' | 'multiline' | 'check' | 'radio' | 'dropdown' | 'list'
  options: string[]
  widgets: { page: number; x: number; y: number; w: number; h: number; option?: string }[]
  readOnly: boolean
  maxLength?: number
}
export type FieldValues = Record<string, string | boolean | string[]>

/** The fill-in fields of the PDF, with where their boxes are and what is in them. */
export async function readFields(f: InFile): Promise<{ fields: FieldInfo[]; values: FieldValues }> {
  const lib = await pdflib()
  const doc = await libDoc(f)
  const fields: FieldInfo[] = []
  const values: FieldValues = {}
  let form
  try {
    form = doc.getForm()
  } catch {
    return { fields, values }
  }
  const pages = doc.getPages()
  const pageOf = new Map<unknown, number>()
  pages.forEach((p, i) => {
    const annots = p.node.lookup(lib.PDFName.of('Annots'))
    if (annots instanceof lib.PDFArray) for (const ref of annots.asArray()) pageOf.set(doc.context.lookup(ref), i)
  })
  for (const field of form.getFields()) {
    let kind: FieldInfo['kind'] | null = null
    let options: string[] = []
    const name = field.getName()
    if (field instanceof lib.PDFTextField) {
      kind = field.isMultiline() ? 'multiline' : 'text'
      values[name] = field.getText() ?? ''
    } else if (field instanceof lib.PDFCheckBox) {
      kind = 'check'
      values[name] = field.isChecked()
    } else if (field instanceof lib.PDFRadioGroup) {
      kind = 'radio'
      options = field.getOptions()
      values[name] = field.getSelected() ?? ''
    } else if (field instanceof lib.PDFDropdown) {
      kind = 'dropdown'
      options = field.getOptions()
      values[name] = field.getSelected()[0] ?? ''
    } else if (field instanceof lib.PDFOptionList) {
      kind = 'list'
      options = field.getOptions()
      values[name] = field.getSelected()
    }
    if (!kind) continue
    const widgets: FieldInfo['widgets'] = []
    field.acroField.getWidgets().forEach((w, i) => {
      const page = pageOf.get(w.dict) ?? 0
      const r = w.getRectangle()
      const frame = new PageFrame(pages[page])
      const a = frame.seen(r.x, r.y)
      const b = frame.seen(r.x + r.width, r.y + r.height)
      widgets.push({ page, x: Math.min(a.left, b.left), y: Math.min(a.top, b.top), w: Math.abs(a.left - b.left), h: Math.abs(a.top - b.top), option: kind === 'radio' ? options[i] : undefined })
    })
    fields.push({ name, kind, options, widgets, readOnly: field.isReadOnly(), maxLength: field instanceof lib.PDFTextField ? field.getMaxLength() : undefined })
  }
  return { fields, values }
}

const GEORGIAN = /[\u10A0-\u10FF\u1C90-\u1CBF\u2D00-\u2D2F]/

/* ---------------- Writing ---------------- */

/** Stamps' look: a rounded frame with the word inside. */
function roundedRect(x: number, y: number, w: number, h: number, r: number): string {
  return `M${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} L${x + r},${y + h} Q${x},${y + h} ${x},${y + h - r} L${x},${y + r} Q${x},${y} ${x + r},${y} Z`
}

/** Field values written into the PDF, in a pass of their own (its fonts are embedded when it is saved). */
async function writeForm(file: InFile, form: { fields: FieldInfo[]; values: FieldValues; flatten: boolean }): Promise<Uint8Array> {
  const lib = await pdflib()
  const doc = await libDoc(file)
  const fonts = new FontSet(doc)
  const pdfForm = doc.getForm()
  for (const info of form.fields) {
    if (info.readOnly) continue
    const v = form.values[info.name]
    try {
      const field = pdfForm.getField(info.name)
      if (field instanceof lib.PDFTextField) {
        const text = String(v ?? '')
        field.setText(text)
        field.updateAppearances(await fonts.font(GEORGIAN.test(text) ? 'georgian' : 'sans'))
      } else if (field instanceof lib.PDFCheckBox) {
        if (v) field.check()
        else field.uncheck()
      } else if (field instanceof lib.PDFRadioGroup) {
        if (v) field.select(String(v))
        else field.clear()
      } else if (field instanceof lib.PDFDropdown) {
        if (v) field.select(String(v))
        else field.clear()
        field.updateAppearances(await fonts.font(GEORGIAN.test(String(v ?? '')) ? 'georgian' : 'sans'))
      } else if (field instanceof lib.PDFOptionList) {
        field.select(Array.isArray(v) ? v : v ? [String(v)] : [])
        field.updateAppearances(await fonts.font('sans'))
      }
    } catch {
      // A field the engine can not write keeps its value.
    }
  }
  if (form.flatten) pdfForm.flatten({ updateFieldAppearances: false })
  return savePdf(doc)
}

/** Words of the page's text that are not under a black box, for the text kept with a blacked-out page. */
function textOutside(spans: Span[], boxes: { x: number; y: number; w: number; h: number }[]): Span[] {
  const out: Span[] = []
  for (const s of spans) {
    const per = s.w / Math.max(1, [...s.text].length)
    let i = 0
    for (const part of s.text.split(/(\s+)/)) {
      const len = [...part].length
      if (part.trim()) {
        const x = s.x + i * per
        const w = len * per
        if (!boxes.some((b) => x < b.x + b.w && x + w > b.x && s.y < b.y + b.h && s.base > b.y)) out.push({ ...s, text: part, x, w })
      }
      i += len
    }
  }
  return out
}

/**
 * Blacks out areas for good: each page with black boxes becomes a picture of itself with the
 * boxes burned in, and its text, drawings, pictures, fields and hidden copies (thumbnail, tags)
 * go. The words outside the boxes are put back as invisible text, so the page can still be
 * searched and copied from.
 */
async function redact(doc: PDFDocument, bytes: Uint8Array, password: string | undefined, objs: Obj[], fonts: FontSet, progress: (v: number, t?: string) => void): Promise<void> {
  const lib = await pdflib()
  const { PDFName, PDFDict, PDFArray } = lib
  const pages = [...new Set(objs.filter((o) => o.type === 'redact').map((o) => o.page))].sort((a, b) => a - b)
  if (!pages.length) return
  const view = await openPdf(bytes, password)
  try {
    const hasForm = !!doc.catalog.get(PDFName.of('AcroForm'))
    for (const [k, n] of pages.entries()) {
      progress(0.1 + (0.3 * k) / pages.length, `Blacking out page ${n + 1}`)
      const boxes = objs.filter((o) => o.type === 'redact' && o.page === n)
      const src = await view.getPage(n + 1)
      const kept = textOutside((await readPage(src)).spans, boxes)
      const scale = 200 / 72
      const canvas = await renderPage(src, scale)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#000'
      for (const b of boxes) ctx.fillRect(Math.floor(b.x * scale), Math.floor(b.y * scale), Math.ceil(b.w * scale) + 1, Math.ceil(b.h * scale) + 1)
      const jpg = new Uint8Array(await (await canvasBlob(canvas, 'image/jpeg', 0.9)).arrayBuffer())
      canvas.width = canvas.height = 0

      const page = doc.getPage(n)
      const frame = new PageFrame(page)
      const node = page.node
      // Fields only on this page go (their values are in the picture).
      const annots = node.lookup(PDFName.of('Annots'))
      const here = new Set<unknown>(annots instanceof PDFArray ? annots.asArray().map((r) => doc.context.lookup(r)) : [])
      if (hasForm) {
        const form = doc.getForm()
        for (const field of form.getFields()) {
          const ws = field.acroField.getWidgets()
          if (ws.length && ws.every((w) => here.has(w.dict))) {
            try {
              form.removeField(field)
            } catch {
              // Its widgets are dropped with the page's other annotations below.
            }
          }
        }
      }
      // Links outside the boxes stay clickable; every other annotation is in the picture.
      const keep = (annots instanceof PDFArray ? annots.asArray() : []).filter((ref) => {
        const a = doc.context.lookup(ref)
        if (!(a instanceof PDFDict) || a.get(PDFName.of('Subtype'))?.toString() !== '/Link') return false
        const r = a.lookup(PDFName.of('Rect'))
        if (!(r instanceof PDFArray) || r.size() < 4) return false
        const [x1, y1, x2, y2] = r.asArray().map((v) => Number((v as { asNumber?(): number }).asNumber?.() ?? 0))
        const p = frame.seen(x1, y1)
        const q = frame.seen(x2, y2)
        const L = Math.min(p.left, q.left)
        const T = Math.min(p.top, q.top)
        const R = Math.max(p.left, q.left)
        const B = Math.max(p.top, q.top)
        return !boxes.some((b) => L < b.x + b.w && R > b.x && T < b.y + b.h && B > b.y)
      })
      node.set(PDFName.of('Annots'), doc.context.obj(keep))
      node.set(PDFName.of('Contents'), doc.context.obj([]))
      node.set(PDFName.of('Resources'), doc.context.obj({ Font: {}, XObject: {}, ExtGState: {} }))
      for (const key of ['Thumb', 'PieceInfo', 'Metadata', 'StructParents', 'Group']) node.delete(PDFName.of(key))
      const img = await doc.embedJpg(jpg)
      const at = frame.place(0, 0, frame.width, frame.height)
      page.drawImage(img, { x: at.x, y: at.y, width: frame.width, height: frame.height, rotate: lib.degrees(at.angle) })
      await invisibleText(page, kept, fonts)
    }
  } finally {
    void view.loadingTask.destroy()
  }
  // Tags can hold the words of the page (alternate text): they go with the blacked-out text.
  doc.catalog.delete(PDFName.of('StructTreeRoot'))
  doc.catalog.delete(PDFName.of('MarkInfo'))
}

/** Writes the objects and field values into the PDF. */
export async function applyEdits(file: InFile, objs: Obj[], form: { fields: FieldInfo[]; values: FieldValues; changed: boolean; flatten: boolean } | null, progress: (v: number, t?: string) => void): Promise<Uint8Array> {
  const lib = await pdflib()
  let bytes = file.bytes
  let password = file.password
  if (form && form.fields.length && (form.changed || form.flatten)) {
    progress(0.04, 'Form fields')
    bytes = await writeForm(file, form)
    password = undefined
  }
  const doc = await loadPdf(bytes, password)
  const fonts = new FontSet(doc)
  const images = new Map<string, Promise<PDFImage>>()
  const image = (src: string): Promise<PDFImage> => {
    if (!images.has(src)) {
      images.set(
        src,
        (async () => {
          const data = new Uint8Array(await (await fetch(src)).arrayBuffer())
          return src.startsWith('data:image/jpeg') ? doc.embedJpg(data) : doc.embedPng(data)
        })()
      )
    }
    return images.get(src)!
  }

  const redacted = objs.some((o) => o.type === 'redact')
  if (redacted) await redact(doc, bytes, password, objs, fonts, progress)

  const fontFor = async (o: TextObj): Promise<PDFFont> => fonts.font(o.font, o.bold, o.italic)
  const total = objs.length
  for (const [k, o] of objs.entries()) {
    if (o.type === 'redact') continue
    progress(0.3 + (0.6 * k) / Math.max(1, total), 'Writing')
    const page: PDFPage = doc.getPage(o.page)
    const frame = new PageFrame(page)
    const angle = frame.angle(0)
    const rot = lib.degrees(angle)
    const box = (x: number, y: number, w: number, h: number): { x: number; y: number; width: number; height: number; rotate: ReturnType<typeof lib.degrees> } => {
      const p = frame.place(x, y, w, h)
      return { x: p.x, y: p.y, width: w, height: h, rotate: rot }
    }
    switch (o.type) {
      case 'text': {
        if (o.cover) page.drawRectangle({ ...box(o.cover.x, o.cover.y, o.cover.w, o.cover.h), color: await rgbOf(o.cover.color) })
        if (o.background) page.drawRectangle({ ...box(o.x, o.y, o.w, o.h), color: await rgbOf(o.background) })
        const font = await fontFor(o)
        const lines = await textLines(o, (s) => fonts.width(s, o.size, o.font, o.bold, o.italic))
        const lh = o.size * LINE_HEIGHT
        const H = font.heightAtSize(o.size)
        const A = font.heightAtSize(o.size, { descender: false })
        const color = await rgbOf(o.color)
        for (const [i, line] of lines.entries()) {
          if (!line) continue
          const lw = await fonts.width(line, o.size, o.font, o.bold, o.italic)
          const left = o.align === 'center' ? o.x + (o.w - lw) / 2 : o.align === 'right' ? o.x + o.w - lw : o.x
          const base = o.y + i * lh + (o.baseline !== undefined ? o.baseline * o.size : (lh - H) / 2 + A)
          const p = frame.point(left, base)
          await fonts.draw(page, line, { x: p.x, y: p.y, size: o.size, font: o.font, bold: o.bold, italic: o.italic, color, angle })
        }
        break
      }
      case 'image':
        page.drawImage(await image(o.src), { ...box(o.x, o.y, o.w, o.h), opacity: o.opacity })
        break
      case 'rect':
        page.drawRectangle({ ...box(o.x, o.y, o.w, o.h), color: o.fill ? await rgbOf(o.fill) : undefined, borderColor: o.stroke ? await rgbOf(o.stroke) : undefined, borderWidth: o.stroke ? o.width : 0, opacity: o.opacity, borderOpacity: o.opacity })
        break
      case 'ellipse': {
        const c = frame.point(o.x + o.w / 2, o.y + o.h / 2)
        page.drawEllipse({ x: c.x, y: c.y, xScale: o.w / 2, yScale: o.h / 2, rotate: rot, color: o.fill ? await rgbOf(o.fill) : undefined, borderColor: o.stroke ? await rgbOf(o.stroke) : undefined, borderWidth: o.stroke ? o.width : 0, opacity: o.opacity, borderOpacity: o.opacity })
        break
      }
      case 'line':
      case 'arrow': {
        const color = await rgbOf(o.stroke)
        const seg = (a: [number, number], b: [number, number]): void => page.drawLine({ start: frame.point(a[0], a[1]), end: frame.point(b[0], b[1]), thickness: o.width, color, opacity: o.opacity, lineCap: lib.LineCapStyle.Round })
        seg(o.a, o.b)
        if (o.type === 'arrow') {
          const ang = Math.atan2(o.b[1] - o.a[1], o.b[0] - o.a[0])
          const len = Math.max(8, o.width * 4)
          for (const s of [-1, 1]) seg(o.b, [o.b[0] - len * Math.cos(ang + s * 0.45), o.b[1] - len * Math.sin(ang + s * 0.45)])
        }
        break
      }
      case 'ink': {
        const color = await rgbOf(o.stroke)
        for (const s of o.strokes) {
          if (!s.length) continue
          const pts = s.map(([x, y]) => frame.point(x, y))
          const d = pts.length === 1 ? `M${pts[0].x},${-pts[0].y} L${pts[0].x + 0.01},${-pts[0].y}` : `M${pts.map((p) => `${p.x},${-p.y}`).join(' L')}`
          page.drawSvgPath(d, { x: 0, y: 0, borderColor: color, borderWidth: o.width, borderOpacity: o.opacity, borderLineCap: lib.LineCapStyle.Round })
        }
        break
      }
      case 'highlight':
        page.drawRectangle({ ...box(o.x, o.y, o.w, o.h), color: await rgbOf(o.color), opacity: 0.4, blendMode: lib.BlendMode.Multiply })
        break
      case 'whiteout':
        page.drawRectangle({ ...box(o.x, o.y, o.w, o.h), color: await rgbOf(o.color) })
        break
      case 'check':
      case 'cross': {
        const color = await rgbOf(o.color)
        const s = Math.min(o.w, o.h) / 24
        const pts = MARK_PATHS[o.type]
          .split(/(?=[ML])/)
          .map((cmd) => {
            const [x, y] = cmd.slice(1).trim().split(/\s+/).map(Number)
            const p = frame.point(o.x + x * s, o.y + y * s)
            return `${cmd[0]}${p.x},${-p.y}`
          })
          .join(' ')
        page.drawSvgPath(pts, { x: 0, y: 0, borderColor: color, borderWidth: Math.max(1.2, s * 2.4), borderLineCap: lib.LineCapStyle.Round })
        break
      }
      case 'stamp': {
        const color = await rgbOf(o.color)
        const r = Math.min(o.h * 0.22, 8)
        const corners = roundedRect(o.x, o.y, o.w, o.h, r)
        const d = corners.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, x: string, y: string) => {
          const p = frame.point(Number(x), Number(y))
          return `${p.x},${-p.y}`
        })
        page.drawSvgPath(d, { x: 0, y: 0, borderColor: color, borderWidth: Math.max(1.5, o.h * 0.06) })
        const size = o.h * 0.5
        const tw = await fonts.width(o.text, size, 'sans', true)
        const s2 = Math.min(size, (size * (o.w * 0.86)) / Math.max(1, tw))
        const tw2 = await fonts.width(o.text, s2, 'sans', true)
        const p = frame.point(o.x + (o.w - tw2) / 2, o.y + o.h / 2 + s2 * 0.36)
        await fonts.draw(page, o.text, { x: p.x, y: p.y, size: s2, font: 'sans', bold: true, color, angle })
        break
      }
      case 'note': {
        const c = await rgbOf(o.color)
        const p = frame.point(o.x, o.y)
        const annot = doc.context.obj({
          Type: 'Annot',
          Subtype: 'Text',
          Rect: [p.x, p.y - 22, p.x + 22, p.y],
          Contents: lib.PDFHexString.fromText(o.text),
          Name: 'Comment',
          C: [c.red, c.green, c.blue],
          F: 4,
          M: lib.PDFString.fromDate(new Date()),
          Open: false
        })
        page.node.addAnnot(doc.context.register(annot))
        break
      }
      case 'link': {
        const r = frame.rect(o.x, o.y, o.w, o.h)
        const target = o.url
          ? { A: { Type: 'Action', S: 'URI', URI: lib.PDFString.of(/^[a-z]+:/i.test(o.url) ? o.url : `https://${o.url}`) } }
          : { Dest: [doc.getPage(Math.max(0, Math.min(doc.getPageCount() - 1, o.toPage - 1))).ref, 'XYZ', null, null, null] }
        const annot = doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [r.x, r.y, r.x + r.width, r.y + r.height], Border: [0, 0, 0], F: 4, ...target })
        page.node.addAnnot(doc.context.register(annot))
        break
      }
    }
  }
  // What was under the black boxes must not stay in the file as objects nobody points to.
  if (redacted) await prune(doc)
  progress(0.95, 'Saving')
  return savePdf(doc)
}

