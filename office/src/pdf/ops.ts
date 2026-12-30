import type { PDFBool, PDFDocument, PDFNumber, PDFPage, PDFRawStream, PDFRef } from '@cantoo/pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { baseName, extOf } from '../shared/files'
import { canvasBlob, loadPdf, pdflib, renderPage } from './engine'
import type { InFile, Output, Progress } from './types'

/* Work shared by the tools: names, loading, pictures, pages turned into pictures, tidying. */

export const outName = (name: string, suffix: string, ext = 'pdf'): string => `${baseName(name) || 'document'}${suffix ? `-${suffix}` : ''}.${ext}`

export const libDoc = (f: InFile): Promise<PDFDocument> => loadPdf(f.bytes, f.password)

/** Stops the work when the person cancels. */
export class Cancelled extends Error {
  constructor() {
    super('Cancelled.')
  }
}

export const isImageName = (name: string): boolean => ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif'].includes(extOf(name))

/* ---------------- Pictures ---------------- */

/** The EXIF turn of a JPEG (1 = upright). */
export function jpegOrientation(b: Uint8Array): number {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1
  let i = 2
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) return 1
    const marker = b[i + 1]
    const len = (b[i + 2] << 8) | b[i + 3]
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const t = i + 10
      const little = b[t] === 0x49
      const u16 = (o: number): number => (little ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1])
      const u32 = (o: number): number => (little ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0)
      const ifd = t + u32(t + 4)
      const count = u16(ifd)
      for (let n = 0; n < count; n++) {
        const e = ifd + 2 + n * 12
        if (u16(e) === 0x0112) return u16(e + 8) || 1
      }
      return 1
    }
    if (marker === 0xda) return 1
    i += 2 + len
  }
  return 1
}

async function loadBitmap(bytes: Uint8Array, mime: string): Promise<ImageBitmap | HTMLImageElement> {
  const blob = new Blob([bytes as BlobPart], { type: mime })
  if (mime !== 'image/svg+xml') return createImageBitmap(blob)
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

/** A picture file as something pdf-lib can put in a PDF (JPEG or PNG), upright. */
export async function pictureForPdf(bytes: Uint8Array, name: string): Promise<{ bytes: Uint8Array; kind: 'jpg' | 'png'; width: number; height: number }> {
  const ext = extOf(name)
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : `image/${ext || 'png'}`
  const bmp = await loadBitmap(bytes, mime)
  const width = 'naturalWidth' in bmp ? bmp.naturalWidth : bmp.width
  const height = 'naturalHeight' in bmp ? bmp.naturalHeight : bmp.height
  if (mime === 'image/jpeg' && jpegOrientation(bytes) === 1) return { bytes, kind: 'jpg', width, height }
  if (ext === 'png') return { bytes, kind: 'png', width, height }
  // Anything else is drawn once and saved again (SVG at twice its size, to stay sharp).
  const scale = mime === 'image/svg+xml' ? 2 : 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  const png = mime !== 'image/jpeg' && mime !== 'image/bmp'
  const out = new Uint8Array(await (await canvasBlob(canvas, png ? 'image/png' : 'image/jpeg', 0.92)).arrayBuffer())
  canvas.width = canvas.height = 0
  return { bytes: out, kind: png ? 'png' : 'jpg', width: width, height: height }
}

export async function embedPicture(doc: PDFDocument, bytes: Uint8Array, name: string): Promise<{ image: Awaited<ReturnType<PDFDocument['embedPng']>>; width: number; height: number }> {
  const p = await pictureForPdf(bytes, name)
  const image = p.kind === 'jpg' ? await doc.embedJpg(p.bytes) : await doc.embedPng(p.bytes)
  return { image, width: p.width, height: p.height }
}

/* ---------------- Pages as pictures ---------------- */

/** Adds a picture of page `n` of `src` to `doc`, the same size as it is seen. `paint` draws over it first (redactions). */
export async function rasterPage(doc: PDFDocument, src: PDFDocumentProxy, n: number, o: { dpi?: number; quality?: number; gray?: boolean; paint?(ctx: CanvasRenderingContext2D, scale: number): void; at?: number } = {}): Promise<PDFPage> {
  const page = await src.getPage(n)
  const scale = (o.dpi ?? 150) / 72
  const canvas = await renderPage(page, scale)
  const ctx = canvas.getContext('2d')!
  o.paint?.(ctx, scale)
  if (o.gray) {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const d = img.data
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114)
    ctx.putImageData(img, 0, 0)
  }
  const jpg = new Uint8Array(await (await canvasBlob(canvas, 'image/jpeg', o.quality ?? 0.85)).arrayBuffer())
  const w = canvas.width / scale
  const h = canvas.height / scale
  canvas.width = canvas.height = 0
  const image = await doc.embedJpg(jpg)
  const out = o.at === undefined ? doc.addPage([w, h]) : doc.insertPage(o.at, [w, h])
  out.drawImage(image, { x: 0, y: 0, width: w, height: h })
  return out
}

/* ---------------- Tidying ---------------- */

/** Drops objects nothing points to any more (pages taken out, pictures replaced). */
export async function prune(doc: PDFDocument): Promise<void> {
  const { PDFRef, PDFDict, PDFArray, PDFStream } = await pdflib()
  const ctx = doc.context
  const seen = new Set<string>()
  const stack: unknown[] = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt, ctx.trailerInfo.ID]
  while (stack.length) {
    const o = stack.pop()
    if (!o) continue
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) continue
      seen.add(o.tag)
      stack.push(ctx.lookup(o))
    } else if (o instanceof PDFDict) for (const [, v] of o.entries()) stack.push(v)
    else if (o instanceof PDFArray) for (const v of o.asArray()) stack.push(v)
    else if (o instanceof PDFStream) stack.push(o.dict)
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.tag)) ctx.delete(ref)
}

/** zlib (FlateDecode) compression, with the browser's own deflate. */
export async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Bookmarks: a tree of titles pointing at pages. */
export interface OutlineItem {
  title: string
  page: PDFPage
  children?: OutlineItem[]
}

export async function setOutline(doc: PDFDocument, items: OutlineItem[]): Promise<void> {
  const { PDFName, PDFHexString, PDFNull, PDFNumber } = await pdflib()
  const ctx = doc.context
  const root = ctx.nextRef()
  const build = (list: OutlineItem[], parent: PDFRef): { first: PDFRef; last: PDFRef; count: number } | null => {
    if (!list.length) return null
    const refs = list.map(() => ctx.nextRef())
    let count = 0
    list.forEach((item, i) => {
      const dict = ctx.obj({}) as import('@cantoo/pdf-lib').PDFDict
      dict.set(PDFName.of('Title'), PDFHexString.fromText(item.title))
      dict.set(PDFName.of('Parent'), parent)
      dict.set(PDFName.of('Dest'), ctx.obj([item.page.ref, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull]))
      if (i > 0) dict.set(PDFName.of('Prev'), refs[i - 1])
      if (i < list.length - 1) dict.set(PDFName.of('Next'), refs[i + 1])
      const kids = build(item.children ?? [], refs[i])
      if (kids) {
        dict.set(PDFName.of('First'), kids.first)
        dict.set(PDFName.of('Last'), kids.last)
        dict.set(PDFName.of('Count'), PDFNumber.of(kids.count))
      }
      count += 1 + (kids?.count ?? 0)
      ctx.assign(refs[i], dict)
    })
    return { first: refs[0], last: refs[refs.length - 1], count }
  }
  const top = build(items, root)
  const outlines = ctx.obj({ Type: 'Outlines' }) as import('@cantoo/pdf-lib').PDFDict
  if (top) {
    outlines.set(PDFName.of('First'), top.first)
    outlines.set(PDFName.of('Last'), top.last)
    outlines.set(PDFName.of('Count'), PDFNumber.of(top.count))
  }
  ctx.assign(root, outlines)
  doc.catalog.set(PDFName.of('Outlines'), root)
  if (top) doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'))
}

/* ---------------- Pictures inside a PDF ---------------- */

export interface PdfImage {
  ref: PDFRef
  stream: PDFRawStream
  width: number
  height: number
  bpc: number
  filters: string[]
  /** The colour space, simplified. */
  space: 'rgb' | 'gray' | 'cmyk' | 'indexed' | 'other'
  /** For indexed pictures: the palette as RGB bytes and its base. */
  palette?: Uint8Array
  /** A stencil or colour-key mask, or a decode array: left alone. */
  special: boolean
  smask?: PDFRef
  /** It is itself the soft mask of another picture. */
  isMask: boolean
}

/** Every picture in the document, once each. */
export async function listImages(doc: PDFDocument): Promise<PdfImage[]> {
  const lib = await pdflib()
  const { PDFName, PDFArray, PDFRawStream, PDFBool, PDFRef, PDFStream, PDFString, PDFHexString, decodePDFRawStream } = lib
  const ctx = doc.context
  const masks = new Set<string>()
  const found: PdfImage[] = []
  const name = (o: unknown): string => (o instanceof PDFName ? o.decodeText() : '')
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || name(obj.dict.lookup(PDFName.of('Subtype'))) !== 'Image') continue
    const d = obj.dict
    const smask = d.get(PDFName.of('SMask'))
    if (smask instanceof PDFRef) masks.add(smask.tag)
    const f = d.lookup(PDFName.of('Filter'))
    const filters = f instanceof PDFArray ? f.asArray().map((x) => name(ctx.lookup(x))) : f ? [name(f)] : []
    const cs = d.lookup(PDFName.of('ColorSpace'))
    let space: PdfImage['space'] = 'other'
    let palette: Uint8Array | undefined
    const simple = (c: unknown): PdfImage['space'] => {
      const n = name(c)
      if (n === 'DeviceRGB' || n === 'CalRGB') return 'rgb'
      if (n === 'DeviceGray' || n === 'CalGray') return 'gray'
      if (n === 'DeviceCMYK') return 'cmyk'
      if (c instanceof PDFArray) {
        const kind = name(c.lookup(0))
        if (kind === 'ICCBased') {
          const icc = c.lookup(1)
          const comps = icc instanceof PDFStream ? (icc.dict.lookup(PDFName.of('N')) as PDFNumber | undefined)?.asNumber() : 0
          return comps === 3 ? 'rgb' : comps === 1 ? 'gray' : comps === 4 ? 'cmyk' : 'other'
        }
        if (kind === 'CalRGB') return 'rgb'
        if (kind === 'CalGray') return 'gray'
      }
      return 'other'
    }
    if (cs instanceof PDFArray && name(cs.lookup(0)) === 'Indexed') {
      const base = simple(cs.lookup(1))
      const lookup = cs.lookup(3)
      let bytes: Uint8Array | undefined
      if (lookup instanceof PDFString || lookup instanceof PDFHexString) bytes = lookup.asBytes()
      else if (lookup instanceof PDFRawStream) bytes = decodePDFRawStream(lookup).decode()
      if (bytes && (base === 'rgb' || base === 'gray')) {
        space = 'indexed'
        palette = base === 'rgb' ? bytes : Uint8Array.from([...bytes].flatMap((g) => [g, g, g]))
      }
    } else space = simple(cs)
    const isStencil = d.lookup(PDFName.of('ImageMask')) instanceof PDFBool && (d.lookup(PDFName.of('ImageMask')) as PDFBool).asBoolean()
    found.push({
      ref,
      stream: obj,
      width: (d.lookup(PDFName.of('Width')) as PDFNumber)?.asNumber() ?? 0,
      height: (d.lookup(PDFName.of('Height')) as PDFNumber)?.asNumber() ?? 0,
      bpc: (d.lookup(PDFName.of('BitsPerComponent')) as PDFNumber | undefined)?.asNumber() ?? 8,
      filters,
      space,
      palette,
      special: isStencil || !!d.get(PDFName.of('Mask')) || !!d.get(PDFName.of('Decode')),
      smask: smask instanceof PDFRef ? smask : undefined,
      isMask: false
    })
  }
  for (const img of found) img.isMask = masks.has(img.ref.tag)
  return found
}

const DECODABLE = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode'])

/** Undoes PNG row filters (a /Predictor of 10 or more). */
function unpredict(data: Uint8Array, columns: number, colors: number, bpc: number): Uint8Array {
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8))
  const row = Math.ceil((columns * colors * bpc) / 8)
  const rows = Math.floor(data.length / (row + 1))
  const out = new Uint8Array(rows * row)
  for (let y = 0; y < rows; y++) {
    const type = data[y * (row + 1)]
    const src = y * (row + 1) + 1
    const dst = y * row
    for (let x = 0; x < row; x++) {
      const raw = data[src + x]
      const a = x >= bpp ? out[dst + x - bpp] : 0
      const b = y > 0 ? out[dst - row + x] : 0
      const c = x >= bpp && y > 0 ? out[dst - row + x - bpp] : 0
      let v = raw
      if (type === 1) v = raw + a
      else if (type === 2) v = raw + b
      else if (type === 3) v = raw + ((a + b) >> 1)
      else if (type === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
      }
      out[dst + x] = v & 255
    }
  }
  return out
}

/** A picture's pixels on a canvas, or null for kinds left alone (JBIG2, JPEG 2000, CMYK…). */
export async function imageCanvas(img: PdfImage): Promise<HTMLCanvasElement | null> {
  if (!img.width || !img.height || img.width * img.height > 60_000_000) return null
  const lib = await pdflib()
  const canvas = document.createElement('canvas')
  canvas.width = img.width
  canvas.height = img.height
  const ctx = canvas.getContext('2d')!
  if (img.filters.length === 1 && img.filters[0] === 'DCTDecode') {
    if (img.space === 'cmyk' || img.space === 'other') return null
    try {
      const bmp = await createImageBitmap(new Blob([img.stream.contents as BlobPart], { type: 'image/jpeg' }))
      ctx.drawImage(bmp, 0, 0, img.width, img.height)
      bmp.close()
      return canvas
    } catch {
      return null
    }
  }
  if (!img.filters.every((f) => DECODABLE.has(f))) return null
  if (img.space === 'cmyk' || img.space === 'other') return null
  let data: Uint8Array
  try {
    data = lib.decodePDFRawStream(img.stream).decode()
  } catch {
    return null
  }
  const parms = img.stream.dict.lookup(lib.PDFName.of('DecodeParms'))
  const colors = img.space === 'rgb' ? 3 : 1
  if (parms instanceof lib.PDFDict) {
    const predictor = (parms.lookup(lib.PDFName.of('Predictor')) as PDFNumber | undefined)?.asNumber() ?? 1
    if (predictor >= 10) data = unpredict(data, img.width, colors, img.bpc)
    else if (predictor === 2) return null
  }
  const out = ctx.createImageData(img.width, img.height)
  const px = out.data
  const n = img.width * img.height
  const rowBytes = Math.ceil((img.width * colors * img.bpc) / 8)
  if (data.length < rowBytes * img.height) return null
  const sample = (y: number, i: number): number => {
    // The i-th sample of row y, for 1, 2, 4 or 8 bits.
    if (img.bpc === 8) return data[y * rowBytes + i]
    const bit = i * img.bpc
    const byte = data[y * rowBytes + (bit >> 3)]
    return (byte >> (8 - img.bpc - (bit & 7))) & ((1 << img.bpc) - 1)
  }
  if (img.bpc !== 8 && img.bpc !== 1 && img.bpc !== 2 && img.bpc !== 4) return null
  const max = (1 << img.bpc) - 1
  for (let p = 0; p < n; p++) {
    const y = Math.floor(p / img.width)
    const x = p - y * img.width
    const o = p * 4
    if (img.space === 'indexed' && img.palette) {
      const k = sample(y, x) * 3
      px[o] = img.palette[k] ?? 0
      px[o + 1] = img.palette[k + 1] ?? 0
      px[o + 2] = img.palette[k + 2] ?? 0
    } else if (colors === 3) {
      if (img.bpc !== 8) return null
      px[o] = sample(y, x * 3)
      px[o + 1] = sample(y, x * 3 + 1)
      px[o + 2] = sample(y, x * 3 + 2)
    } else {
      const g = Math.round((sample(y, x) * 255) / max)
      px[o] = px[o + 1] = px[o + 2] = g
    }
    px[o + 3] = 255
  }
  ctx.putImageData(out, 0, 0)
  return canvas
}

/** Puts a JPEG in place of a picture's data. */
export async function replaceWithJpeg(img: PdfImage, jpg: Uint8Array, width: number, height: number, gray = false): Promise<void> {
  const { PDFName, PDFNumber } = await pdflib()
  const d = img.stream.dict
  img.stream.updateContents(jpg)
  d.set(PDFName.of('Filter'), PDFName.of('DCTDecode'))
  d.delete(PDFName.of('DecodeParms'))
  d.set(PDFName.of('Width'), PDFNumber.of(width))
  d.set(PDFName.of('Height'), PDFNumber.of(height))
  d.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8))
  d.set(PDFName.of('ColorSpace'), PDFName.of(gray ? 'DeviceGray' : 'DeviceRGB'))
}

/** Puts 8-bit grey pixels, deflated, in place of a picture's data (soft masks, grey pictures). */
export async function replaceWithGray(img: PdfImage, gray: Uint8Array, width: number, height: number): Promise<void> {
  const { PDFName, PDFNumber } = await pdflib()
  const d = img.stream.dict
  img.stream.updateContents(await deflate(gray))
  d.set(PDFName.of('Filter'), PDFName.of('FlateDecode'))
  d.delete(PDFName.of('DecodeParms'))
  d.set(PDFName.of('Width'), PDFNumber.of(width))
  d.set(PDFName.of('Height'), PDFNumber.of(height))
  d.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8))
  if (!img.isMask) d.set(PDFName.of('ColorSpace'), PDFName.of('DeviceGray'))
}

/** A canvas scaled to fit within `max` pixels on its long side. */
export function scaledCanvas(src: HTMLCanvasElement, max: number, background?: string): HTMLCanvasElement {
  const scale = Math.min(1, max / Math.max(src.width, src.height))
  if (scale === 1 && !background) return src
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(src.width * scale))
  c.height = Math.max(1, Math.round(src.height * scale))
  const ctx = c.getContext('2d')!
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, c.width, c.height)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, c.width, c.height)
  return c
}

export const grayOf = (canvas: HTMLCanvasElement): Uint8Array => {
  const d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
  const out = new Uint8Array(canvas.width * canvas.height)
  for (let i = 0; i < out.length; i++) out[i] = Math.round(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114)
  return out
}

/* ---------------- Colours in page content (Grayscale) ---------------- */

/** Rewrites a content stream so its colours are greys: rg/RG/k/K become g/G, sc/scn values become grey. */
export function grayContent(bytes: Uint8Array): Uint8Array {
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  const out: string[] = []
  let last = 0
  const nums: { start: number; value: number }[] = []
  const isWhite = (c: string): boolean => c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f' || c === '\0'
  const isDelim = (c: string): boolean => '()<>[]{}/%'.includes(c)
  const gray = (r: number, g: number, b: number): number => Math.round((r * 0.299 + g * 0.587 + b * 0.114) * 1000) / 1000
  let i = 0
  const n = s.length
  while (i < n) {
    const c = s[i]
    if (isWhite(c)) {
      i++
      continue
    }
    if (c === '%') {
      while (i < n && s[i] !== '\n' && s[i] !== '\r') i++
      continue
    }
    if (c === '(') {
      let depth = 1
      i++
      while (i < n && depth) {
        if (s[i] === '\\') i++
        else if (s[i] === '(') depth++
        else if (s[i] === ')') depth--
        i++
      }
      nums.length = 0
      continue
    }
    if (c === '<') {
      if (s[i + 1] === '<') i += 2
      else {
        while (i < n && s[i] !== '>') i++
        i++
      }
      nums.length = 0
      continue
    }
    if (c === '>' || c === '[' || c === ']' || c === '{' || c === '}') {
      i++
      if (c === '>' && s[i] === '>') i++
      nums.length = 0
      continue
    }
    if (c === '/') {
      i++
      while (i < n && !isWhite(s[i]) && !isDelim(s[i])) i++
      nums.length = 0
      continue
    }
    const start = i
    while (i < n && !isWhite(s[i]) && !isDelim(s[i])) i++
    const word = s.slice(start, i)
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      nums.push({ start, value: Number(word) })
      if (nums.length > 8) nums.shift()
      continue
    }
    if (word === 'BI') {
      // An inline picture: skip its data, up to EI.
      const id = s.indexOf('ID', i)
      let end = id < 0 ? n : id + 3
      while (end < n) {
        const e = s.indexOf('EI', end)
        if (e < 0) {
          end = n
          break
        }
        if (isWhite(s[e - 1]) && (e + 2 >= n || isWhite(s[e + 2]))) {
          end = e + 2
          break
        }
        end = e + 2
      }
      i = end
      nums.length = 0
      continue
    }
    const take = (count: number): number[] | null => (nums.length >= count ? nums.slice(-count).map((x) => x.value) : null)
    const replace = (count: number, text: string): void => {
      const from = nums[nums.length - count].start
      out.push(s.slice(last, from), text)
      last = i
    }
    if (word === 'rg' || word === 'RG') {
      const v = take(3)
      if (v) replace(3, `${gray(v[0], v[1], v[2])} ${word === 'rg' ? 'g' : 'G'}`)
    } else if (word === 'k' || word === 'K') {
      const v = take(4)
      if (v) replace(4, `${Math.round(Math.max(0, 1 - Math.min(1, 0.3 * v[0] + 0.59 * v[1] + 0.11 * v[2] + v[3])) * 1000) / 1000} ${word === 'k' ? 'g' : 'G'}`)
    } else if (word === 'sc' || word === 'scn' || word === 'SC' || word === 'SCN') {
      // The colour space stays: three values (RGB-like) become one grey three times, four (CMYK-like)
      // become black ink only. A pattern name before the operator leaves it alone (nums is empty then).
      if (nums.length === 3) {
        const v = take(3)!
        const g = gray(v[0], v[1], v[2])
        replace(3, `${g} ${g} ${g} ${word}`)
      } else if (nums.length === 4) {
        const v = take(4)!
        replace(4, `0 0 0 ${Math.round(Math.min(1, 0.3 * v[0] + 0.59 * v[1] + 0.11 * v[2] + v[3]) * 1000) / 1000} ${word}`)
      }
    }
    nums.length = 0
  }
  out.push(s.slice(last))
  const text = out.join('')
  const result = new Uint8Array(text.length)
  for (let k = 0; k < text.length; k++) result[k] = text.charCodeAt(k) & 255
  return result
}

/** The bytes of a page's content, all its streams joined. */
export async function decodedStream(stream: PDFRawStream): Promise<Uint8Array> {
  const { decodePDFRawStream } = await pdflib()
  return decodePDFRawStream(stream).decode()
}

/* ---------------- Outputs ---------------- */

export const sizeOf = (o: Output): number => (o.data instanceof Blob ? o.data.size : o.data.length)

/** Runs `fn` for each item with progress from `from` to `to`. */
export async function each<T>(list: T[], progress: Progress, fn: (item: T, i: number) => Promise<void>, label?: (item: T, i: number) => string, from = 0, to = 1): Promise<void> {
  for (let i = 0; i < list.length; i++) {
    progress(from + ((to - from) * i) / list.length, label?.(list[i], i))
    await fn(list[i], i)
  }
  progress(to)
}
