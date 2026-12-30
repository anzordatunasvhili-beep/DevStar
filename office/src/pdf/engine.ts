import type { PDFDocument, PDFFont, PDFPage, RGB } from '@cantoo/pdf-lib'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

/* The two PDF engines: PDF.js shows and reads PDFs (pages, text, pictures); pdf-lib writes them.
   Both load on first use. */

export const vendor = (path: string): string => new URL(`vendor/${path}`, document.baseURI).href

type PdfJs = typeof import('pdfjs-dist')
type PdfLib = typeof import('@cantoo/pdf-lib')

let jsLib: Promise<PdfJs> | null = null
export function pdfjs(): Promise<PdfJs> {
  return (jsLib ??= import('pdfjs-dist').then((m) => {
    m.GlobalWorkerOptions.workerSrc = vendor('pdfjs/pdf.worker.min.mjs')
    return m
  }))
}

let writeLib: Promise<PdfLib> | null = null
export const pdflib = (): Promise<PdfLib> => (writeLib ??= import('@cantoo/pdf-lib'))

/** The PDF needs a password (or the one given was wrong). */
export class NeedsPassword extends Error {
  constructor(public wrong: boolean) {
    super(wrong ? 'The password is not right.' : 'This PDF has a password.')
  }
}

const ids = new WeakMap<object, number>()
let nextId = 1
export const docId = (doc: object): number => {
  if (!ids.has(doc)) ids.set(doc, nextId++)
  return ids.get(doc)!
}

/** Opens a PDF for showing and reading. */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const lib = await pdfjs()
  const task = lib.getDocument({
    // PDF.js takes the bytes away to its worker: it gets its own copy.
    data: bytes.slice(),
    password,
    cMapUrl: vendor('pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: vendor('pdfjs/standard_fonts/'),
    wasmUrl: vendor('pdfjs/wasm/'),
    iccUrl: vendor('pdfjs/iccs/'),
    enableXfa: false
  })
  try {
    return await task.promise
  } catch (e) {
    const err = e as { name?: string; code?: number }
    if (err?.name === 'PasswordException') throw new NeedsPassword(err.code === 2)
    if (err?.name === 'InvalidPDFException') throw new Error('This file is not a PDF, or it is damaged. Try “Repair PDF”.')
    throw e
  }
}

/** Draws a page on a canvas. `scale` 1 is 72 dpi. */
export async function renderPage(page: PDFPageProxy, scale: number, o: { rotation?: number; canvas?: HTMLCanvasElement; background?: string; annotations?: 'all' | 'no-fields' | 'none'; noText?: boolean } = {}): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale, rotation: (page.rotate + (o.rotation ?? 0)) % 360 })
  const canvas = o.canvas ?? document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(viewport.width))
  canvas.height = Math.max(1, Math.floor(viewport.height))
  const lib = await pdfjs()
  const textOps = o.noText ? new Set([lib.OPS.showText, lib.OPS.showSpacedText, lib.OPS.nextLineShowText, lib.OPS.nextLineSetSpacingShowText]) : null
  await page.render({
    canvas,
    viewport,
    background: o.background ?? '#ffffff',
    // Form fields drawn as they look in the file, unless the editor puts its own over them.
    annotationMode: o.annotations === 'none' ? lib.AnnotationMode.DISABLE : o.annotations === 'no-fields' ? lib.AnnotationMode.ENABLE_FORMS : lib.AnnotationMode.ENABLE,
    operationsFilter: textOps ? (i, list) => !textOps.has(list.fnArray[i]) : undefined
  }).promise
  return canvas
}

export const canvasBlob = (canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be made.'))), type, quality))

/** A picture of a page, `width` pixels wide (or at `dpi`). */
export async function pageImage(doc: PDFDocumentProxy, n: number, o: { width?: number; dpi?: number; type?: string; quality?: number; rotation?: number } = {}): Promise<Blob> {
  const page = await doc.getPage(n)
  const base = page.getViewport({ scale: 1, rotation: (page.rotate + (o.rotation ?? 0)) % 360 })
  const scale = o.width ? o.width / base.width : (o.dpi ?? 150) / 72
  const canvas = await renderPage(page, scale, { rotation: o.rotation })
  const blob = await canvasBlob(canvas, o.type ?? 'image/png', o.quality)
  canvas.width = canvas.height = 0
  return blob
}

const thumbs = new Map<string, Promise<string>>()
/** A small picture of a page (kept for as long as the page is open). */
export function thumbnail(doc: PDFDocumentProxy, n: number, width = 180): Promise<string> {
  const key = `${docId(doc)}:${n}:${width}`
  if (!thumbs.has(key)) {
    thumbs.set(
      key,
      pageImage(doc, n, { width: width * Math.min(2, devicePixelRatio || 1), type: 'image/jpeg', quality: 0.82 }).then((b) => URL.createObjectURL(b))
    )
    // Not an endless pile: the oldest go.
    if (thumbs.size > 600) {
      const [first] = thumbs.keys()
      void thumbs.get(first)?.then((u) => URL.revokeObjectURL(u))
      thumbs.delete(first)
    }
  }
  return thumbs.get(key)!
}

/** Opens a PDF for changing it. */
export async function loadPdf(bytes: Uint8Array, password?: string): Promise<PDFDocument> {
  const lib = await pdflib()
  try {
    // An empty password opens files locked only against changes (no password to open them).
    const doc = await lib.PDFDocument.load(bytes, { password: password ?? '', updateMetadata: false, throwOnInvalidObject: false, ignoreEncryption: false })
    const { default: fontkit } = await import('@cantoo/fontkit')
    doc.registerFontkit(fontkit as never)
    return doc
  } catch (e) {
    const text = String((e as Error)?.message ?? e)
    if (/password|encrypt/i.test(text)) throw new NeedsPassword(!!password)
    throw new Error(`This PDF could not be read: ${text}. Try “Repair PDF”.`)
  }
}

export async function newPdf(): Promise<PDFDocument> {
  const lib = await pdflib()
  const doc = await lib.PDFDocument.create()
  const { default: fontkit } = await import('@cantoo/fontkit')
  doc.registerFontkit(fontkit as never)
  doc.setProducer('Dev Star Office')
  doc.setCreator('Dev Star Office')
  return doc
}

export async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
  doc.setProducer('Dev Star Office')
  doc.setModificationDate(new Date())
  return doc.save({ useObjectStreams: true })
}

/* ---------------- Fonts ---------------- */

export interface FontChoice {
  key: string
  label: string
  /** A CSS family to show it with. */
  css: string
}

export const FONTS: FontChoice[] = [
  { key: 'sans', label: 'Sans (Noto Sans)', css: "'Noto Sans PDF', 'Noto Sans Georgian PDF', 'Segoe UI', sans-serif" },
  { key: 'serif', label: 'Serif (Times)', css: "'Times New Roman', Times, serif" },
  { key: 'mono', label: 'Mono (Courier)', css: "'Courier New', Courier, monospace" },
  { key: 'dancing', label: 'Handwriting (Dancing Script)', css: "'Dancing Script PDF', cursive" },
  { key: 'vibes', label: 'Signature (Great Vibes)', css: "'Great Vibes PDF', cursive" },
  { key: 'caveat', label: 'Marker (Caveat)', css: "'Caveat PDF', cursive" }
]

const FONT_FILES: Record<string, string> = {
  sans: 'NotoSans-Regular.ttf',
  'sans-bold': 'NotoSans-Bold.ttf',
  'sans-italic': 'NotoSans-Italic.ttf',
  'sans-bold-italic': 'NotoSans-BoldItalic.ttf',
  georgian: 'NotoSansGeorgian-Regular.ttf',
  'georgian-bold': 'NotoSansGeorgian-Bold.ttf',
  dancing: 'DancingScript.ttf',
  vibes: 'GreatVibes.ttf',
  caveat: 'Caveat.ttf'
}

const fontBytes = new Map<string, Promise<Uint8Array>>()
export function loadFontFile(file: string): Promise<Uint8Array> {
  if (!fontBytes.has(file))
    fontBytes.set(
      file,
      fetch(vendor(`fonts/${file}`)).then(async (r) => {
        if (!r.ok) throw new Error(`The font ${file} is missing.`)
        return new Uint8Array(await r.arrayBuffer())
      })
    )
  return fontBytes.get(file)!
}

/** The handwriting fonts and Noto Sans in the page itself, for previews that look like the result. */
let cssFonts: Promise<void> | null = null
export function loadPreviewFonts(): Promise<void> {
  return (cssFonts ??= (async () => {
    const list: [string, string, FontFaceDescriptors?][] = [
      ['Noto Sans PDF', 'NotoSans-Regular.ttf'],
      ['Noto Sans PDF', 'NotoSans-Bold.ttf', { weight: '700' }],
      ['Noto Sans PDF', 'NotoSans-Italic.ttf', { style: 'italic' }],
      ['Noto Sans PDF', 'NotoSans-BoldItalic.ttf', { weight: '700', style: 'italic' }],
      ['Noto Sans Georgian PDF', 'NotoSansGeorgian-Regular.ttf'],
      ['Noto Sans Georgian PDF', 'NotoSansGeorgian-Bold.ttf', { weight: '700' }],
      ['Dancing Script PDF', 'DancingScript.ttf'],
      ['Great Vibes PDF', 'GreatVibes.ttf'],
      ['Caveat PDF', 'Caveat.ttf']
    ]
    await Promise.all(
      list.map(async ([family, file, desc]) => {
        const face = new FontFace(family, `url(${vendor(`fonts/${file}`)})`, desc)
        document.fonts.add(await face.load())
      })
    )
  })().catch(() => undefined))
}

/* Fonts the person has in Windows (Arial, Calibri, Sylfaen…), with their permission. */
interface LocalFont {
  family: string
  fullName: string
  postscriptName: string
  style: string
  blob(): Promise<Blob>
}
export async function systemFonts(): Promise<{ family: string; faces: LocalFont[] }[]> {
  const q = (window as unknown as { queryLocalFonts?(): Promise<LocalFont[]> }).queryLocalFonts
  if (!q) return []
  try {
    const all = await q()
    const map = new Map<string, LocalFont[]>()
    for (const f of all) map.set(f.family, [...(map.get(f.family) ?? []), f])
    return [...map].map(([family, faces]) => ({ family, faces })).sort((a, b) => a.family.localeCompare(b.family))
  } catch {
    return []
  }
}
const systemFaces = new Map<string, LocalFont>()
export const rememberSystemFace = (f: LocalFont): void => void systemFaces.set(`system:${f.postscriptName}`, f)

/** The fonts of one PDF being written, and text drawn with them. Characters a font lacks
    (Georgian in a Latin font…) are drawn with a font that has them. */
export class FontSet {
  private fonts = new Map<string, Promise<PDFFont>>()
  private chars = new Map<PDFFont, Set<number>>()
  constructor(private doc: PDFDocument) {}

  font(key: string, bold = false, italic = false): Promise<PDFFont> {
    const name = key === 'sans' ? `sans${bold && italic ? '-bold-italic' : bold ? '-bold' : italic ? '-italic' : ''}` : key === 'georgian' && bold ? 'georgian-bold' : key
    if (!this.fonts.has(name)) this.fonts.set(name, this.embed(name, bold, italic))
    return this.fonts.get(name)!
  }

  private async embed(name: string, bold: boolean, italic: boolean): Promise<PDFFont> {
    const lib = await pdflib()
    if (name === 'serif') return this.doc.embedFont(bold && italic ? lib.StandardFonts.TimesRomanBoldItalic : bold ? lib.StandardFonts.TimesRomanBold : italic ? lib.StandardFonts.TimesRomanItalic : lib.StandardFonts.TimesRoman)
    if (name === 'mono') return this.doc.embedFont(bold ? lib.StandardFonts.CourierBold : lib.StandardFonts.Courier)
    if (name.startsWith('system:')) {
      const face = systemFaces.get(name)
      if (face) return this.doc.embedFont(new Uint8Array(await (await face.blob()).arrayBuffer()), { subset: true, postscriptName: face.postscriptName })
      return this.font('sans', bold, italic)
    }
    return this.doc.embedFont(await loadFontFile(FONT_FILES[name] ?? FONT_FILES.sans), { subset: true })
  }

  private has(font: PDFFont, cp: number): boolean {
    let set = this.chars.get(font)
    if (!set) this.chars.set(font, (set = new Set(font.getCharacterSet())))
    return set.has(cp)
  }

  /** The text cut into pieces, each with a font that has its characters. */
  async runs(text: string, key: string, bold = false, italic = false): Promise<{ text: string; font: PDFFont }[]> {
    const chain = [await this.font(key, bold, italic)]
    const out: { text: string; font: PDFFont }[] = []
    for (const ch of text) {
      const cp = ch.codePointAt(0)!
      let font = chain.find((f) => this.has(f, cp))
      if (!font && /\s/.test(ch)) font = chain[0]
      if (!font) {
        // The fallbacks, loaded only when needed.
        for (const extra of ['sans', 'georgian'])
          if (!font) {
            const f = await this.font(extra, bold, italic)
            if (!chain.includes(f)) chain.push(f)
            if (this.has(f, cp)) font = f
          }
      }
      if (!font) continue
      const last = out[out.length - 1]
      if (last && last.font === font) last.text += ch
      else out.push({ text: ch, font })
    }
    return out
  }

  async width(text: string, size: number, key: string, bold = false, italic = false): Promise<number> {
    let w = 0
    for (const r of await this.runs(text, key, bold, italic)) w += r.font.widthOfTextAtSize(r.text, size)
    return w
  }

  /** One line of text from (x, y) on its baseline, at `angle` degrees. */
  async draw(page: PDFPage, text: string, o: { x: number; y: number; size: number; font: string; bold?: boolean; italic?: boolean; color: RGB; opacity?: number; angle?: number }): Promise<void> {
    const lib = await pdflib()
    const a = ((o.angle ?? 0) * Math.PI) / 180
    let { x, y } = o
    for (const r of await this.runs(text, o.font, o.bold, o.italic)) {
      page.drawText(r.text, { x, y, size: o.size, font: r.font, color: o.color, opacity: o.opacity, rotate: lib.degrees(o.angle ?? 0) })
      const w = r.font.widthOfTextAtSize(r.text, o.size)
      x += w * Math.cos(a)
      y += w * Math.sin(a)
    }
  }
}

/* ---------------- Colours and geometry ---------------- */

export async function rgbOf(hex: string): Promise<RGB> {
  const lib = await pdflib()
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) ?? ['', '00', '00', '00']
  return lib.rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255)
}

/**
 * Where things go on a page as one sees it (rotated, cropped), in points from its top left,
 * and the same place in the page's own coordinates, which pdf-lib draws in.
 */
export class PageFrame {
  readonly rotation: number
  readonly box: { x: number; y: number; width: number; height: number }
  /** The page as shown: width and height after its rotation. */
  readonly width: number
  readonly height: number
  constructor(page: PDFPage) {
    this.rotation = ((page.getRotation().angle % 360) + 360) % 360
    this.box = page.getCropBox()
    const turned = this.rotation === 90 || this.rotation === 270
    this.width = turned ? this.box.height : this.box.width
    this.height = turned ? this.box.width : this.box.height
  }

  /** A point seen at (left, top) to page coordinates. */
  point(left: number, top: number): { x: number; y: number } {
    const { x, y, width, height } = this.box
    switch (this.rotation) {
      case 90:
        return { x: x + top, y: y + left }
      case 180:
        return { x: x + width - left, y: y + top }
      case 270:
        return { x: x + width - top, y: y + height - left }
      default:
        return { x: x + left, y: y + height - top }
    }
  }

  /** Text and pictures upright as seen: their angle in page coordinates. */
  angle(seen = 0): number {
    return (seen + this.rotation) % 360
  }

  /** The other way: a point in page coordinates to where it is seen (left, top). */
  seen(x: number, y: number): { left: number; top: number } {
    const b = this.box
    switch (this.rotation) {
      case 90:
        return { left: y - b.y, top: x - b.x }
      case 180:
        return { left: b.x + b.width - x, top: y - b.y }
      case 270:
        return { left: b.y + b.height - y, top: b.x + b.width - x }
      default:
        return { left: x - b.x, top: b.y + b.height - y }
    }
  }

  /** A box seen upright at (left, top, w, h): where pdf-lib draws it (bottom-left corner) and its turn. */
  place(left: number, top: number, w: number, h: number): { x: number; y: number; angle: number } {
    const c = this.point(left + w / 2, top + h / 2)
    const angle = this.angle(0)
    const r = (angle * Math.PI) / 180
    return { x: c.x - (w / 2) * Math.cos(r) + (h / 2) * Math.sin(r), y: c.y - (w / 2) * Math.sin(r) - (h / 2) * Math.cos(r), angle }
  }

  /** A rectangle seen at (left, top, w, h) to a rectangle in page coordinates. */
  rect(left: number, top: number, w: number, h: number): { x: number; y: number; width: number; height: number } {
    const a = this.point(left, top)
    const b = this.point(left + w, top + h)
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
  }
}

/** "1-3, 5, 8-" in a document of `count` pages: the page numbers (1-based), in order. */
export function parseRanges(text: string, count: number): number[] {
  const out: number[] = []
  for (const part of text.split(/[,;]+/)) {
    const t = part.trim()
    if (!t) continue
    const m = /^(\d*)\s*[-–]\s*(\d*)$/.exec(t)
    if (m) {
      const a = m[1] ? Number(m[1]) : 1
      const b = m[2] ? Number(m[2]) : count
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (i >= 1 && i <= count) out.push(i)
    } else if (/^\d+$/.test(t)) {
      const n = Number(t)
      if (n >= 1 && n <= count) out.push(n)
    } else throw new Error(`“${t}” is not a page or a range of pages.`)
  }
  return out
}

/** Several ranges, one file each: "1-3, 4-6" → [[1,2,3],[4,5,6]]. */
export function parseRangeGroups(text: string, count: number): number[][] {
  return text
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => parseRanges(t, count))
    .filter((g) => g.length)
}

export const PAPER: Record<string, [number, number]> = {
  A3: [841.89, 1190.55],
  A4: [595.28, 841.89],
  A5: [419.53, 595.28],
  Letter: [612, 792],
  Legal: [612, 1008],
  Tabloid: [792, 1224]
}
