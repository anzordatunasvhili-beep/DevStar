import { extOf } from '../../shared/files'

/* Office files as HTML pages for Chromium to print into PDFs (text stays text). */

export const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const page = (head: string, body: string): string => `<!DOCTYPE html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`

/* ---------------- Word ---------------- */

/** A .docx drawn by docx-preview, with the document's own page size and margins. */
export async function docxToHtml(bytes: Uint8Array): Promise<string> {
  const { renderAsync } = await import('docx-preview')
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1200px;visibility:hidden;pointer-events:none'
  document.body.append(host)
  try {
    await renderAsync(bytes, host, host, {
      className: 'docx',
      inWrapper: false,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      ignoreLastRenderedPageBreak: true,
      experimental: true,
      useBase64URL: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true
    })
    const first = host.querySelector<HTMLElement>('section.docx')
    const st = first?.style
    const width = st?.width || '595.3pt'
    const height = st?.minHeight || '841.9pt'
    const pad = (v: string | undefined, d: string): string => (v && v !== '0px' ? v : d)
    // The browser makes the pages: the document's margins go to @page, so every page has them.
    const margins = `${pad(st?.paddingTop, '72pt')} ${pad(st?.paddingRight, '72pt')} ${pad(st?.paddingBottom, '72pt')} ${pad(st?.paddingLeft, '72pt')}`
    const css = `<style>
@page { size: ${width} ${height}; margin: ${margins}; }
html, body { margin: 0; padding: 0; background: #fff; }
section.docx { margin: 0 !important; padding: 0 !important; width: auto !important; min-height: 0 !important; box-shadow: none !important; background: transparent !important; break-after: page; }
section.docx:last-of-type { break-after: auto; }
section.docx > header, section.docx > footer { display: none; }
img { max-width: 100%; }
</style>`
    return page(css, host.innerHTML)
  } finally {
    host.remove()
  }
}

/* ---------------- Markdown and text ---------------- */

export type TextLook = 'document' | 'clean' | 'code'

const LOOKS: Record<TextLook, string> = {
  document: "font-family: Georgia, 'Times New Roman', serif; font-size: 11.5pt; line-height: 1.55;",
  clean: "font-family: 'Segoe UI', Arial, sans-serif; font-size: 11pt; line-height: 1.55;",
  code: "font-family: Consolas, 'Courier New', monospace; font-size: 9.5pt; line-height: 1.45;"
}

const TEXT_CSS = (look: TextLook, paper: string, margin: number): string => `<style>
@page { size: ${paper}; margin: ${margin}mm; }
body { ${LOOKS[look]} color: #1a1a1a; margin: 0; }
h1, h2, h3, h4 { font-family: 'Segoe UI', Arial, sans-serif; line-height: 1.25; margin: 1.2em 0 0.45em; break-after: avoid; }
h1 { font-size: 22pt; } h2 { font-size: 16pt; } h3 { font-size: 13pt; }
p { margin: 0 0 0.7em; }
a { color: #1d57d1; }
code { font-family: Consolas, monospace; font-size: 0.92em; background: #f3f3f3; padding: 0.1em 0.3em; border-radius: 3px; }
pre { background: #f6f7f9; border: 1px solid #e3e5e8; border-radius: 6px; padding: 10px 12px; white-space: pre-wrap; word-break: break-word; font-size: 9.5pt; }
pre code { background: none; padding: 0; }
blockquote { margin: 0 0 0.8em; padding: 0.2em 1em; border-left: 3px solid #c8ccd2; color: #555; }
table { border-collapse: collapse; margin: 0 0 1em; width: 100%; }
th, td { border: 1px solid #d0d4da; padding: 5px 8px; text-align: left; vertical-align: top; }
th { background: #f1f3f5; }
img { max-width: 100%; }
hr { border: 0; border-top: 1px solid #d0d4da; margin: 1.2em 0; }
.plain { white-space: pre-wrap; word-break: break-word; margin: 0; font: inherit; }
</style>`

export async function textToHtml(text: string, name: string, o: { look: TextLook; paper: string; margin: number }): Promise<string> {
  const ext = extOf(name)
  let body: string
  if (ext === 'md' || ext === 'markdown') {
    const { marked } = await import('marked')
    body = await marked.parse(text, { gfm: true, breaks: false })
  } else body = `<pre class="plain">${escapeHtml(text)}</pre>`
  return page(`<title>${escapeHtml(name)}</title>${TEXT_CSS(o.look, o.paper, o.margin)}`, body)
}

/* ---------------- Excel and CSV ---------------- */

/** CSV (or TSV) text as rows, quotes understood. */
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '')
  const first = t.split(/\r?\n/, 1)[0] ?? ''
  const counts = [',', ';', '\t'].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])
  const sep = counts[0][1] > 1 ? counts[0][0] : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

/* Excel's built-in theme colours (Office theme), for colours given by theme number. */
const THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47']

interface XColor {
  argb?: string
  theme?: number
  tint?: number
}
function cssColor(c: XColor | undefined): string | null {
  if (!c) return null
  let hex = c.argb ? c.argb.slice(-6) : c.theme !== undefined ? THEME[c.theme] : null
  if (!hex) return null
  if (c.tint) {
    const t = c.tint
    const ch = [0, 2, 4].map((i) => parseInt(hex!.slice(i, i + 2), 16)).map((v) => Math.round(t < 0 ? v * (1 + t) : v + (255 - v) * t))
    hex = ch.map((v) => v.toString(16).padStart(2, '0')).join('')
  }
  return `#${hex}`
}

const BORDER: Record<string, string> = { thin: '1px solid', hair: '0.5px solid', medium: '2px solid', thick: '3px solid', dashed: '1px dashed', dotted: '1px dotted', double: '3px double', mediumDashed: '2px dashed', dashDot: '1px dashed', slantDashDot: '1px dashed' }

/** A number as its cell format shows it, for the common formats. */
export function formatNumber(n: number, fmt: string | undefined): string {
  const f = (fmt ?? 'General').split(';')[0]
  if (!fmt || f === 'General' || f === '@') return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(10)))
  if (/[dmyhs]/i.test(f.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, ''))) {
    // A date: Excel counts days from 1900.
    const d = new Date(Math.round((n - 25569) * 86400000))
    const time = /h/i.test(f)
    const date = /[dy]/i.test(f) || /m{3,}/i.test(f)
    return d.toLocaleString(undefined, { timeZone: 'UTC', ...(date ? { year: 'numeric', month: /mmm/i.test(f) ? 'short' : '2-digit', day: '2-digit' } : {}), ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) })
  }
  const decimals = (/0\.(0+)/.exec(f)?.[1] ?? '').length
  const pct = f.includes('%')
  const grouped = f.includes(',')
  const v = pct ? n * 100 : n
  let text = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped })
  const currency = /"([^"]+)"|\[\$([^\]-]+)/.exec(f)
  const symbol = currency ? currency[1] ?? currency[2] : /[$€£¥₾₽]/.exec(f)?.[0] ?? ''
  if (symbol) text = f.trim().startsWith(symbol) || f.indexOf(symbol) < f.indexOf('0') ? `${symbol}${text}` : `${text} ${symbol}`
  if (pct) text += '%'
  return v < 0 ? (fmt.includes('(') ? `(${text})` : `-${text}`) : text
}

export interface SheetPrint {
  landscape: boolean
  fit: boolean
  grid: boolean
  sheets: 'all' | 'first'
  paper: string
}

const SHEET_CSS = (o: SheetPrint): string => `<style>
@page { size: ${o.paper} ${o.landscape ? 'landscape' : 'portrait'}; margin: 10mm; }
body { margin: 0; font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 11pt; color: #000; }
.sheet { break-after: page; }
.sheet:last-child { break-after: auto; }
.sheet-name { font: 600 10pt 'Segoe UI', Arial, sans-serif; color: #444; margin: 0 0 6px; }
table { border-collapse: collapse; table-layout: fixed; }
td { padding: 1px 4px; overflow: hidden; white-space: nowrap; vertical-align: bottom; ${o.grid ? 'border: 0.5px solid #d4d4d4;' : ''} }
td.wrap { white-space: pre-wrap; word-break: break-word; }
tr { break-inside: avoid; }
</style>`

/** An Excel workbook (or CSV) as printable tables, one sheet after another. */
export async function sheetToHtml(bytes: Uint8Array, name: string, o: SheetPrint): Promise<string> {
  // The printable width in CSS pixels, to shrink wide sheets to fit.
  const paperMm: Record<string, [number, number]> = { A4: [210, 297], A3: [297, 420], Letter: [215.9, 279.4], Legal: [215.9, 355.6] }
  const [pw, ph] = paperMm[o.paper] ?? paperMm.A4
  const printable = (((o.landscape ? ph : pw) - 20) / 25.4) * 96
  const sheets: string[] = []
  const fit = (html: string, width: number): string => (o.fit && width > printable ? `<div style="zoom:${(printable / width).toFixed(4)}">${html}</div>` : html)

  if (extOf(name) === 'csv' || extOf(name) === 'tsv' || extOf(name) === 'txt') {
    const rows = parseCsv(new TextDecoder().decode(bytes))
    const cols = Math.max(0, ...rows.map((r) => r.length))
    const widths = Array.from({ length: cols }, (_, c) => Math.min(320, Math.max(48, ...rows.slice(0, 500).map((r) => (r[c] ?? '').length * 7.5 + 10))))
    const body = rows.map((r) => `<tr>${Array.from({ length: cols }, (_, c) => `<td${/^-?[\d.,]+%?$/.test(r[c] ?? '') ? ' style="text-align:right"' : ''}>${escapeHtml(r[c] ?? '')}</td>`).join('')}</tr>`).join('')
    const width = widths.reduce((a, b) => a + b, 0)
    sheets.push(`<div class="sheet">${fit(`<table style="width:${width}px"><colgroup>${widths.map((w) => `<col style="width:${w}px">`).join('')}</colgroup>${body}</table>`, width)}</div>`)
    return page(SHEET_CSS({ ...o, grid: true }), sheets.join(''))
  }

  const { default: ExcelJS } = await import('exceljs')
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
  const list = wb.worksheets.filter((ws) => ws.state !== 'hidden' && ws.state !== 'veryHidden')
  for (const ws of o.sheets === 'first' ? list.slice(0, 1) : list) {
    const rowCount = ws.actualRowCount ? ws.rowCount : 0
    const colCount = ws.actualColumnCount ? ws.columnCount : 0
    if (!rowCount || !colCount) continue
    // Merged cells: the top-left one spans, the others are left out.
    const spans = new Map<string, { rows: number; cols: number }>()
    const covered = new Set<string>()
    const merges = ((ws.model as unknown as { merges?: string[] }).merges ?? []) as string[]
    for (const m of merges) {
      const [a, b] = m.split(':').map((ref) => ws.getCell(ref))
      if (!a || !b) continue
      const r1 = Number(a.row)
      const c1 = Number(a.col)
      const r2 = Number(b.row)
      const c2 = Number(b.col)
      spans.set(`${r1}:${c1}`, { rows: r2 - r1 + 1, cols: c2 - c1 + 1 })
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) covered.add(`${r}:${c}`)
    }
    const widths = Array.from({ length: colCount }, (_, i) => {
      const col = ws.getColumn(i + 1)
      return col.hidden ? 0 : Math.round(((col.width ?? 8.43) * 7 + 5) * 1)
    })
    const rows: string[] = []
    for (let r = 1; r <= rowCount; r++) {
      const row = ws.getRow(r)
      if (row.hidden) continue
      const cells: string[] = []
      for (let c = 1; c <= colCount; c++) {
        if (covered.has(`${r}:${c}`) || !widths[c - 1]) continue
        const cell = row.getCell(c)
        const span = spans.get(`${r}:${c}`)
        const st: string[] = []
        const font = cell.font ?? {}
        if (font.bold) st.push('font-weight:700')
        if (font.italic) st.push('font-style:italic')
        if (font.underline) st.push('text-decoration:underline')
        if (font.strike) st.push('text-decoration:line-through')
        if (font.size) st.push(`font-size:${font.size}pt`)
        if (font.name) st.push(`font-family:'${font.name}',Calibri,sans-serif`)
        const fc = cssColor(font.color as XColor)
        if (fc && fc !== '#000000') st.push(`color:${fc}`)
        const fill = cell.fill as { type?: string; pattern?: string; fgColor?: XColor } | undefined
        if (fill?.type === 'pattern' && fill.pattern === 'solid') {
          const bg = cssColor(fill.fgColor)
          if (bg) st.push(`background:${bg}`)
        }
        const al = cell.alignment ?? {}
        let value = ''
        let numeric = false
        const v = cell.value as unknown
        const show = (x: unknown): string => {
          if (x === null || x === undefined) return ''
          if (typeof x === 'number') {
            numeric = true
            return formatNumber(x, cell.numFmt)
          }
          if (x instanceof Date) return x.toLocaleDateString(undefined, { timeZone: 'UTC' })
          if (typeof x === 'boolean') return x ? 'TRUE' : 'FALSE'
          if (typeof x === 'object') {
            const o2 = x as { richText?: { text: string }[]; text?: string; result?: unknown; error?: string; hyperlink?: string }
            if (o2.richText) return o2.richText.map((t) => t.text).join('')
            if ('result' in o2) return show(o2.result)
            if (o2.text !== undefined) return String(o2.text)
            if (o2.error) return o2.error
          }
          return String(x)
        }
        value = show(v)
        const h = al.horizontal ?? (numeric ? 'right' : undefined)
        if (h) st.push(`text-align:${h === 'centerContinuous' ? 'center' : h === 'fill' || h === 'distributed' ? 'justify' : h}`)
        if (al.vertical) st.push(`vertical-align:${al.vertical === 'middle' ? 'middle' : al.vertical === 'top' ? 'top' : 'bottom'}`)
        if (al.indent) st.push(`padding-left:${4 + al.indent * 9}px`)
        const b = cell.border ?? {}
        for (const side of ['top', 'right', 'bottom', 'left'] as const) {
          const s = b[side] as { style?: string; color?: XColor } | undefined
          if (s?.style) st.push(`border-${side}:${BORDER[s.style] ?? '1px solid'} ${cssColor(s.color) ?? '#000'}`)
        }
        const attrs = `${span?.cols && span.cols > 1 ? ` colspan="${span.cols}"` : ''}${span?.rows && span.rows > 1 ? ` rowspan="${span.rows}"` : ''}${al.wrapText ? ' class="wrap"' : ''}${st.length ? ` style="${st.join(';')}"` : ''}`
        cells.push(`<td${attrs}>${escapeHtml(value)}</td>`)
      }
      rows.push(`<tr${row.height ? ` style="height:${row.height}pt"` : ''}>${cells.join('')}</tr>`)
    }
    const shown = widths.filter(Boolean)
    const width = shown.reduce((a, b) => a + b, 0)
    const table = `<table style="width:${width}px"><colgroup>${shown.map((w) => `<col style="width:${w}px">`).join('')}</colgroup>${rows.join('')}</table>`
    sheets.push(`<div class="sheet">${list.length > 1 && o.sheets === 'all' ? `<div class="sheet-name">${escapeHtml(ws.name)}</div>` : ''}${fit(table, width)}</div>`)
  }
  if (!sheets.length) throw new Error('The workbook has no cells to print.')
  return page(SHEET_CSS(o), sheets.join(''))
}
