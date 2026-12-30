import type { PDFPage } from '@cantoo/pdf-lib'
import type { PDFPageProxy } from 'pdfjs-dist'
import { FontSet, PageFrame, pdfjs, pdflib, renderPage } from '../engine'

/* The text of a page with its places, sizes and looks, put back into lines and paragraphs:
   what PDF to Word, Excel, PowerPoint and Text are built from. Points from the top left of the
   page as it is seen. */

export interface Span {
  text: string
  x: number
  /** Top of the text and its baseline. */
  y: number
  base: number
  w: number
  /** Font size. */
  size: number
  font: string
  /** The font's own name (PostScript), without the subset tag. */
  ps?: string
  family: 'serif' | 'sans' | 'mono'
  bold: boolean
  italic: boolean
  color: string
}

export interface Line {
  spans: Span[]
  x: number
  y: number
  w: number
  size: number
  base: number
  text: string
}

export type ParaKind = 'p' | 'h1' | 'h2' | 'h3' | 'li'

export interface Para {
  lines: Line[]
  x: number
  y: number
  w: number
  h: number
  size: number
  align: 'left' | 'center' | 'right' | 'justify'
  kind: ParaKind
  /** Space above it, in points. */
  before: number
  /** First-line indent relative to the rest. */
  indent: number
}

export interface PageText {
  width: number
  height: number
  spans: Span[]
  lines: Line[]
  paras: Para[]
  /** The usual text size on the page. */
  body: number
}

const PS_NAMES: [RegExp, string][] = [
  [/^Arial|^Helvetica/i, 'Arial'],
  [/^TimesNewRoman|^Times/i, 'Times New Roman'],
  [/^CourierNew|^Courier/i, 'Courier New'],
  [/^Calibri/i, 'Calibri'],
  [/^Cambria/i, 'Cambria'],
  [/^Georgia/i, 'Georgia'],
  [/^Verdana/i, 'Verdana'],
  [/^Tahoma/i, 'Tahoma'],
  [/^SegoeUI/i, 'Segoe UI'],
  [/^Garamond/i, 'Garamond'],
  [/^BookAntiqua/i, 'Book Antiqua'],
  [/^Sylfaen/i, 'Sylfaen'],
  [/^Symbol/i, 'Symbol']
]

/** A font's family as Word knows it: "ABCDEF+TimesNewRomanPS-BoldMT" → "Times New Roman". */
export function familyName(ps: string): string {
  const bare = ps.replace(/^[A-Z]{6}\+/, '')
  for (const [re, name] of PS_NAMES) if (re.test(bare)) return name
  const base = bare
    .split(/[-,]/)[0]
    .replace(/(PS|MT|PSMT|Std|Pro)$/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
  return base || 'Calibri'
}

interface FontInfo {
  name?: string
  bold?: boolean
  black?: boolean
  italic?: boolean
}

/** A colour picker for text: the inkiest pixels under each span of a picture of the page. */
function inkSampler(canvas: HTMLCanvasElement, scale: number): (s: Span) => string {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const { width, height } = canvas
  const data = ctx.getImageData(0, 0, width, height).data
  return (s) => {
    const x0 = Math.max(0, Math.floor(s.x * scale))
    const x1 = Math.min(width, Math.ceil((s.x + s.w) * scale))
    const y0 = Math.max(0, Math.floor(s.y * scale))
    const y1 = Math.min(height, Math.ceil(s.base * scale))
    const px: [number, number, number, number][] = []
    for (let y = y0; y < y1; y += 1)
      for (let x = x0; x < x1; x += 1) {
        const i = (y * width + x) * 4
        const r = data[i]
        const g = data[i + 1]
        const b = data[i + 2]
        px.push([r, g, b, r * 0.299 + g * 0.587 + b * 0.114])
      }
    if (!px.length) return '000000'
    // The background is the lightest; ink is far from it.
    px.sort((a, b) => a[3] - b[3])
    const take = px.slice(0, Math.max(1, Math.floor(px.length * 0.15)))
    const avg = [0, 1, 2].map((k) => take.reduce((n, p) => n + p[k], 0) / take.length)
    const sat = Math.max(...avg) - Math.min(...avg)
    if (sat < 28 && avg[0] < 90) return '000000'
    return avg.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
  }
}

/** The text of a page in reading order, with lines and paragraphs. */
export async function readPage(page: PDFPageProxy, o: { colors?: boolean } = {}): Promise<PageText> {
  const lib = await pdfjs()
  const vp = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  // Fonts are known once the page has been gone through.
  await page.getOperatorList()
  const spans: Span[] = []
  for (const item of content.items) {
    if (!('str' in item) || !item.str) continue
    const m = lib.Util.transform(vp.transform, item.transform) as number[]
    const size = Math.hypot(m[2], m[3])
    if (size < 1 || Math.abs(m[1]) > Math.abs(m[0]) * 0.05) continue // turned text is left out
    const style = content.styles[item.fontName] ?? { fontFamily: 'sans-serif', ascent: 0.8 }
    let info: FontInfo = {}
    try {
      if (page.commonObjs.has(item.fontName)) info = page.commonObjs.get(item.fontName) as FontInfo
    } catch {
      info = {}
    }
    const name = info.name ?? ''
    const fam = style.fontFamily ?? ''
    const family = /mono|courier/i.test(fam + name) ? 'mono' : /serif/i.test(fam) && !/sans/i.test(fam) ? 'serif' : /times|georgia|garamond|cambria|book|roman/i.test(name) ? 'serif' : 'sans'
    const ascent = style.ascent && style.ascent > 0.4 && style.ascent < 1.3 ? style.ascent : 0.8
    const text = item.str
    if (!text.trim() && spans.length && Math.abs(spans[spans.length - 1].base - m[5]) < size * 0.3) {
      // A space: the gap is enough to know it is there.
      continue
    }
    spans.push({
      text,
      x: m[4],
      base: m[5],
      y: m[5] - size * ascent,
      w: item.width,
      size,
      font: name ? familyName(name) : family === 'serif' ? 'Times New Roman' : family === 'mono' ? 'Courier New' : 'Arial',
      ps: name ? name.replace(/^[A-Z]{6}\+/, '') : undefined,
      family,
      bold: !!info.bold || !!info.black || /bold|black|heavy|semibold|demi/i.test(name),
      italic: !!info.italic || /italic|oblique/i.test(name),
      color: '000000'
    })
  }
  if (o.colors && spans.length) {
    const scale = 1.5
    const canvas = await renderPage(page, scale, { annotations: 'none' })
    const ink = inkSampler(canvas, scale)
    for (const s of spans) s.color = ink(s)
    canvas.width = canvas.height = 0
  }
  const lines = buildLines(spans)
  const body = bodySize(lines)
  return { width: vp.width, height: vp.height, spans, lines, paras: buildParas(lines, vp.width, body), body }
}

function bodySize(lines: Line[]): number {
  const counts = new Map<number, number>()
  for (const l of lines) for (const s of l.spans) counts.set(Math.round(s.size * 2) / 2, (counts.get(Math.round(s.size * 2) / 2) ?? 0) + s.text.length)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11
}

/** Spans into lines: the same baseline, left to right; a wide gap starts another line (a column). */
function buildLines(spans: Span[]): Line[] {
  const sorted = [...spans].sort((a, b) => a.base - b.base || a.x - b.x)
  const rows: Span[][] = []
  for (const s of sorted) {
    const row = rows[rows.length - 1]
    if (row && Math.abs(row[0].base - s.base) < Math.min(row[0].size, s.size) * 0.4) row.push(s)
    else rows.push([s])
  }
  const lines: Line[] = []
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x)
    let cur: Span[] = []
    const flush = (): void => {
      if (!cur.length) return
      const x = cur[0].x
      const end = Math.max(...cur.map((s) => s.x + s.w))
      const size = Math.max(...cur.map((s) => s.size))
      let text = ''
      cur.forEach((s, i) => {
        if (i > 0) {
          const prev = cur[i - 1]
          const gap = s.x - (prev.x + prev.w)
          if (gap > size * 1.2) text += '\t'
          else if (gap > size * 0.15 && !text.endsWith(' ') && !s.text.startsWith(' ')) text += ' '
        }
        text += s.text
      })
      lines.push({ spans: cur, x, y: Math.min(...cur.map((s) => s.y)), w: end - x, size, base: cur[0].base, text: text.replace(/\s+$/, '') })
      cur = []
    }
    for (const s of row) {
      const prev = cur[cur.length - 1]
      if (prev && s.x - (prev.x + prev.w) > Math.max(prev.size, s.size) * 4) flush()
      cur.push(s)
    }
    flush()
  }
  return lines.filter((l) => l.text.trim())
}

const BULLET = /^\s*([•●▪■◦○‣∙·\-–—*]|\d{1,3}[.)]|[a-zA-Z][.)])\s+/

/** Lines into blocks (columns kept apart) and paragraphs, in reading order. */
function buildParas(lines: Line[], pageWidth: number, body: number): Para[] {
  const blocks: Line[][] = []
  for (const l of [...lines].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const fit = blocks.find((b) => {
      const last = b[b.length - 1]
      const gap = l.y - (last.y + last.size)
      const left = Math.min(...b.map((x) => x.x))
      const right = Math.max(...b.map((x) => x.x + x.w))
      const overlap = Math.min(right, l.x + l.w) - Math.max(left, l.x)
      return gap < Math.max(last.size, l.size) * 1.3 && gap > -last.size * 0.5 && overlap > Math.min(right - left, l.w) * 0.3 && Math.max(l.size, last.size) / Math.min(l.size, last.size) < 1.3
    })
    if (fit) fit.push(l)
    else blocks.push([l])
  }
  // Reading order: top to bottom, but a block beside another (a column) after the one on its left.
  const box = (b: Line[]): { x: number; y: number; r: number; bottom: number } => ({ x: Math.min(...b.map((l) => l.x)), y: b[0].y, r: Math.max(...b.map((l) => l.x + l.w)), bottom: b[b.length - 1].y + b[b.length - 1].size })
  blocks.sort((a, b) => {
    const A = box(a)
    const B = box(b)
    const sideBySide = A.r < B.x || B.r < A.x
    const overlapV = Math.min(A.bottom, B.bottom) - Math.max(A.y, B.y) > 0
    return sideBySide && overlapV ? A.x - B.x : A.y - B.y
  })
  const paras: Para[] = []
  let prevBottom = 0
  for (const b of blocks) {
    const B = box(b)
    const width = B.r - B.x
    let cur: Line[] = []
    const flush = (): void => {
      if (!cur.length) return
      const first = cur[0]
      const size = Math.max(...cur.map((l) => l.size))
      const x = Math.min(...cur.map((l) => l.x))
      const r = Math.max(...cur.map((l) => l.x + l.w))
      const y = first.y
      const h = cur[cur.length - 1].y + cur[cur.length - 1].size - y
      let align: Para['align'] = 'left'
      if (cur.length > 1) {
        const lefts = cur.map((l) => l.x - B.x)
        const rights = cur.slice(0, -1).map((l) => B.r - (l.x + l.w))
        const centres = cur.map((l) => Math.abs(l.x + l.w / 2 - (B.x + width / 2)))
        if (lefts.every((v) => v < size * 1.5) && rights.every((v) => v < size * 1.2) && rights.length >= 1) align = 'justify'
        else if (centres.every((v) => v < size) && lefts.some((v) => v > size * 2)) align = 'center'
        else if (cur.every((l) => B.r - (l.x + l.w) < size) && lefts.some((v) => v > size * 2)) align = 'right'
      } else {
        const mid = first.x + first.w / 2
        if (Math.abs(mid - pageWidth / 2) < pageWidth * 0.03 && first.w < pageWidth * 0.7 && first.x > pageWidth * 0.15) align = 'center'
        else if (first.x > pageWidth * 0.5 && first.x + first.w > pageWidth * 0.8) align = 'right'
      }
      const text = cur.map((l) => l.text).join(' ')
      const bold = cur.every((l) => l.spans.every((s) => s.bold))
      let kind: ParaKind = 'p'
      if (size >= body * 1.6 && text.length < 200) kind = 'h1'
      else if (size >= body * 1.3 && text.length < 200) kind = 'h2'
      else if ((size >= body * 1.12 || (bold && cur.length === 1)) && text.length < 120 && !/[.:,;]$/.test(text.trim())) kind = size >= body * 1.12 || bold ? 'h3' : 'p'
      if (BULLET.test(first.text) && kind === 'p') kind = 'li'
      if (kind === 'h3' && !(size >= body * 1.12) && cur.length === 1 && text.length > 60) kind = 'p'
      paras.push({ lines: cur, x, y, w: r - x, h, size, align, kind, before: Math.max(0, y - prevBottom), indent: cur.length > 1 ? first.x - cur[1].x : 0 })
      prevBottom = y + h
      cur = []
    }
    for (const [i, l] of b.entries()) {
      const prev = b[i - 1]
      if (prev) {
        const gap = l.y - (prev.y + prev.size)
        const lineGap = i > 1 ? b[i - 1].y - (b[i - 2].y + b[i - 2].size) : prev.size * 0.35
        const short = B.r - (prev.x + prev.w) > Math.max(width * 0.18, prev.size * 4)
        const indented = l.x - B.x > l.size * 1.2 && prev.x - B.x < l.size * 0.5
        const sizeChange = Math.abs(l.size - prev.size) > prev.size * 0.12
        if (gap > Math.max(lineGap * 1.6, prev.size * 0.6) || BULLET.test(l.text) || sizeChange || (short && (indented || /[.!?:…"”»]$/.test(prev.text.trim()))) || (indented && !short && i > 0 && cur.length > 1)) flush()
      }
      cur.push(l)
    }
    flush()
  }
  return paras
}

/** Lines and paragraphs again, after spans were added (words read from a scan). */
export function rebuildText(text: PageText): PageText {
  const lines = buildLines(text.spans)
  const body = bodySize(lines)
  return { ...text, lines, paras: buildParas(lines, text.width, body), body }
}

/** Puts the page's own text on a page rebuilt as a picture, invisible, so it stays searchable. */
export async function invisibleText(page: PDFPage, spans: Span[], fonts: FontSet): Promise<void> {
  const lib = await pdflib()
  const frame = new PageFrame(page)
  const black = lib.rgb(0, 0, 0)
  page.pushOperators(lib.pushGraphicsState(), lib.setTextRenderingMode(lib.TextRenderingMode.Invisible))
  for (const s of spans) {
    if (!s.text.trim()) continue
    const natural = await fonts.width(s.text, s.size, 'sans')
    page.pushOperators(lib.setCharacterSqueeze(natural > 0 ? Math.max(10, Math.min(400, (s.w / natural) * 100)) : 100))
    const p = frame.point(s.x, s.base)
    await fonts.draw(page, s.text, { x: p.x, y: p.y, size: s.size, font: 'sans', color: black, angle: frame.angle(0) })
  }
  page.pushOperators(lib.setCharacterSqueeze(100), lib.popGraphicsState())
}

/** Cells of a page, for spreadsheets: rows from lines, columns from where the text lines up. */
export function tableOf(text: PageText): string[][] {
  // Rows: lines on the same baseline, whatever their columns.
  const rows: Span[][] = []
  for (const s of [...text.spans].sort((a, b) => a.base - b.base || a.x - b.x)) {
    const row = rows[rows.length - 1]
    if (row && Math.abs(row[0].base - s.base) < Math.min(row[0].size, s.size) * 0.45) row.push(s)
    else rows.push([s])
  }
  // Cells: spans close together on a row.
  const cellRows = rows.map((row) => {
    row.sort((a, b) => a.x - b.x)
    const cells: { x: number; r: number; text: string }[] = []
    for (const s of row) {
      const last = cells[cells.length - 1]
      if (last && s.x - last.r < s.size * 0.9) {
        last.text += (s.x - last.r > s.size * 0.15 && !last.text.endsWith(' ') ? ' ' : '') + s.text
        last.r = Math.max(last.r, s.x + s.w)
      } else cells.push({ x: s.x, r: s.x + s.w, text: s.text })
    }
    return cells
  })
  // Columns: the stretches across the page that rows with several cells leave empty divide them.
  const multi = cellRows.filter((c) => c.length > 1)
  const bounds: [number, number][] = []
  for (const c of (multi.length ? multi : cellRows).flat().sort((a, b) => a.x - b.x)) {
    const last = bounds[bounds.length - 1]
    if (last && c.x <= last[1] + 2) last[1] = Math.max(last[1], c.r)
    else bounds.push([c.x, c.r])
  }
  const colOf = (cell: { x: number; r: number }): number => {
    let best = 0
    let bestOverlap = -Infinity
    bounds.forEach(([a, b], i) => {
      const ov = Math.min(b, cell.r) - Math.max(a, cell.x)
      if (ov > bestOverlap) {
        bestOverlap = ov
        best = i
      }
    })
    return best
  }
  const out: string[][] = []
  let prevBase = -Infinity
  rows.forEach((row, i) => {
    // A wide gap between rows is kept as an empty row.
    if (prevBase > -Infinity && row[0].base - prevBase > row[0].size * 2.6) out.push([])
    prevBase = row[0].base
    const line: string[] = []
    for (const cell of cellRows[i]) {
      let c = cellRows[i].length === 1 ? 0 : colOf(cell)
      while (line[c] !== undefined) c++
      line[c] = cell.text.trim()
    }
    out.push(Array.from({ length: line.length }, (_, k) => line[k] ?? ''))
  })
  return out
}
