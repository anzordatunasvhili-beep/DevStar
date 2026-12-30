import type { PDFDocument, PDFNumber } from '@cantoo/pdf-lib'
import { Icon } from '../../shared/Icon'
import { Field, Segmented, Select, TextInput, Toggle } from '../../shared/ui'
import { invisibleText, readPage, rebuildText, tableOf, type PageText, type Para } from '../convert/layout'
import { canvasBlob, FontSet, newPdf, pageImage, parseRanges, pdflib, renderPage } from '../engine'
import { OCR_LANGS, ocrWorker, pageHasText, recognize } from '../ocr'
import { imageCanvas, libDoc, listImages, outName, rasterPage } from '../ops'
import type { InFile, Output, ToolDef } from '../types'

/* PDFs into pictures, Word, Excel, PowerPoint, text and PDF/A. */

const PDF_ONLY = ['.pdf']
const dataUrl = (b: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(b)
  })

function pagesWanted(f: InFile, range: string): number[] {
  const n = f.pages ?? 0
  if (!range.trim()) return Array.from({ length: n }, (_, i) => i + 1)
  return parseRanges(range, n)
}

function RangeField({ value, onChange }: { value: string; onChange(v: string): void }): React.JSX.Element {
  return (
    <Field label="Pages" hint="Empty for all pages; or e.g. 1-3, 8">
      <TextInput value={value} placeholder="All pages" onChange={(e) => onChange(e.target.value)} />
    </Field>
  )
}

/* ---------------- Pictures ---------------- */

interface JpgOptions {
  mode: 'pages' | 'images'
  format: 'jpg' | 'png' | 'webp'
  dpi: string
  range: string
}

export const pdfToJpg: ToolDef<JpgOptions> = {
  id: 'pdf-to-jpg',
  name: 'PDF to images',
  desc: 'Each page as a JPG or PNG picture, or the pictures inside the PDF taken out.',
  icon: 'photo_library',
  cat: 'Convert from PDF',
  action: 'Convert',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'jpg png image picture export extract images photos',
  defaults: { mode: 'pages', format: 'jpg', dpi: '150', range: '' },
  Options: ({ options, set }) => (
    <>
      <div className="level-list" role="radiogroup">
        {(
          [
            ['pages', 'Pages to pictures', 'Every page becomes a picture.'],
            ['images', 'Extract pictures', 'The pictures inside the PDF, as they are.']
          ] as const
        ).map(([v, t, d]) => (
          <button key={v} type="button" role="radio" aria-checked={options.mode === v} className={`level ${options.mode === v ? 'on' : ''}`} onClick={() => set({ mode: v })}>
            <span className="level-radio" />
            <span>
              <b>{t}</b>
              <span className="muted small">{d}</span>
            </span>
          </button>
        ))}
      </div>
      {options.mode === 'pages' && (
        <>
          <Field label="Format">
            <Segmented value={options.format} onChange={(format) => set({ format })} full options={[{ value: 'jpg', label: 'JPG' }, { value: 'png', label: 'PNG' }, { value: 'webp', label: 'WebP' }]} />
          </Field>
          <Field label="Quality">
            <Segmented value={options.dpi} onChange={(dpi) => set({ dpi })} full options={[{ value: '96', label: 'Screen' }, { value: '150', label: 'Normal' }, { value: '300', label: 'High' }, { value: '600', label: 'Print' }]} />
          </Field>
          <RangeField value={options.range} onChange={(range) => set({ range })} />
        </>
      )}
    </>
  ),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    for (const [fi, f] of files.entries()) {
      if (options.mode === 'pages') {
        const pages = pagesWanted(f, options.range)
        const mime = options.format === 'png' ? 'image/png' : options.format === 'webp' ? 'image/webp' : 'image/jpeg'
        for (const [k, n] of pages.entries()) {
          progress((fi + k / pages.length) / files.length, `Page ${n}`)
          const blob = await pageImage(f.doc!, n, { dpi: Number(options.dpi), type: mime, quality: 0.9 })
          outputs.push({ name: outName(f.name, `page-${String(n).padStart(String(f.pages).length, '0')}`, options.format), data: blob })
        }
      } else {
        const doc = await libDoc(f)
        const images = (await listImages(doc)).filter((i) => !i.isMask && i.width >= 32 && i.height >= 32)
        let skipped = 0
        for (const [k, img] of images.entries()) {
          progress((fi + k / images.length) / files.length, `Picture ${k + 1} of ${images.length}`)
          const name = (ext: string): string => outName(f.name, `image-${String(k + 1).padStart(3, '0')}`, ext)
          if (img.filters.length === 1 && img.filters[0] === 'DCTDecode') {
            outputs.push({ name: name('jpg'), data: img.stream.contents.slice(), note: `${img.width} × ${img.height}` })
            continue
          }
          const canvas = await imageCanvas(img)
          if (!canvas) {
            skipped++
            continue
          }
          outputs.push({ name: name('png'), data: await canvasBlob(canvas, 'image/png'), note: `${img.width} × ${img.height}` })
          canvas.width = 0
        }
        if (!images.length) throw new Error(`${f.name} has no pictures inside. To get pictures of its pages, choose “Pages to pictures”.`)
        if (skipped) outputs[outputs.length - 1] && (outputs[outputs.length - 1].note = `${skipped} picture${skipped === 1 ? '' : 's'} in a format that can not be taken out (JBIG2, JPEG 2000)`)
      }
    }
    return outputs
  }
}

/* ---------------- Word ---------------- */

interface WordOptions {
  ocr: boolean
  lang: string
  colors: boolean
}

type Docx = typeof import('docx')

/** One page's text, read from its picture when it has none (scans). */
async function pageTextOrOcr(f: InFile, n: number, o: { ocr: boolean; lang: string; colors?: boolean }, progress: (t: string) => void): Promise<PageText> {
  const page = await f.doc!.getPage(n)
  const text = await readPage(page, { colors: o.colors })
  if (text.spans.length || !o.ocr || (await pageHasText(f.doc!, n))) return text
  progress('Reading the scanned page')
  const worker = await ocrWorker([o.lang], (s) => progress(s))
  const scale = 300 / 72
  const canvas = await renderPage(page, scale, { annotations: 'none' })
  const result = await recognize(worker, canvas)
  canvas.width = canvas.height = 0
  // The words read, as spans of the page.
  for (const line of result.lines) {
    const size = ((line.y1 - line.y0) / scale) * 0.8
    for (const w of line.words)
      text.spans.push({ text: w.text, x: w.x0 / scale, y: w.y0 / scale, base: w.base / scale, w: (w.x1 - w.x0) / scale, size, font: 'Calibri', family: 'sans', bold: false, italic: false, color: '000000' })
  }
  return rebuildText(text)
}

function paragraph(d: Docx, p: Para, left: number): InstanceType<Docx['Paragraph']> {
  const runs: InstanceType<Docx['TextRun']>[] = []
  p.lines.forEach((line, li) => {
    line.spans.forEach((s, si) => {
      const prev = si > 0 ? line.spans[si - 1] : null
      let lead = ''
      if (prev) {
        const gap = s.x - (prev.x + prev.w)
        if (gap > s.size * 1.2) lead = '\t'
        else if (gap > s.size * 0.15 && !prev.text.endsWith(' ') && !s.text.startsWith(' ')) lead = ' '
      } else if (li > 0) lead = ' '
      const text = (li === 0 && si === 0 && p.kind === 'li' ? s.text.replace(/^\s*[•●▪■◦○‣∙·\-–—*]\s*/, '') : s.text)
      const children = lead === '\t' ? [new d.Tab(), text] : [lead + text]
      runs.push(
        new d.TextRun({
          children,
          bold: s.bold || undefined,
          italics: s.italic || undefined,
          size: Math.max(2, Math.round(s.size * 2)),
          font: s.font,
          color: s.color !== '000000' ? s.color : undefined
        })
      )
    })
  })
  const heading = p.kind === 'h1' ? d.HeadingLevel.HEADING_1 : p.kind === 'h2' ? d.HeadingLevel.HEADING_2 : p.kind === 'h3' ? d.HeadingLevel.HEADING_3 : undefined
  const twip = (v: number): number => Math.round(v * 20)
  const lineHeight = p.lines.length > 1 ? (p.h / p.lines.length) : p.size * 1.2
  return new d.Paragraph({
    children: runs,
    heading,
    bullet: p.kind === 'li' ? { level: 0 } : undefined,
    alignment: p.align === 'center' ? d.AlignmentType.CENTER : p.align === 'right' ? d.AlignmentType.RIGHT : p.align === 'justify' ? d.AlignmentType.JUSTIFIED : d.AlignmentType.LEFT,
    spacing: { before: twip(Math.min(p.before, 60)), after: 0, line: Math.round(Math.max(lineHeight, p.size) * 20), lineRule: d.LineRuleType.AT_LEAST },
    indent: p.kind === 'li' ? undefined : { left: twip(Math.max(0, p.x - left)), firstLine: p.indent > 1 ? twip(p.indent) : undefined },
    keepLines: p.kind.startsWith('h') || undefined
  })
}

/** The pictures drawn on a page, where they are (points from the top left). */
async function pagePictures(doc: PDFDocument, n: number): Promise<{ y: number; x: number; w: number; h: number; bytes: Uint8Array; type: 'jpg' | 'png' }[]> {
  const lib = await pdflib()
  const page = doc.getPage(n - 1)
  const box = page.getCropBox()
  try {
    return lib
      .extractPageContents(page.node)
      .flatMap((a) =>
        a.kind === 'image' && a.drawWidth > 24 && a.drawHeight > 24 && page.getRotation().angle % 360 === 0
          ? [{ x: a.x - box.x, y: box.y + box.height - (a.y + a.drawHeight), w: a.drawWidth, h: a.drawHeight, bytes: a.getBytes(), type: a.mimeType === 'image/png' ? ('png' as const) : ('jpg' as const) }]
          : []
      )
  } catch {
    return []
  }
}

export const pdfToWord: ToolDef<WordOptions> = {
  id: 'pdf-to-word',
  name: 'PDF to Word',
  desc: 'Turn PDFs into Word documents you can edit, with their paragraphs, headings and pictures.',
  icon: 'description',
  cat: 'Convert from PDF',
  action: 'Convert to Word',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'docx doc word editable convert',
  defaults: { ocr: true, lang: 'eng', colors: true },
  Options: ({ options, set }) => (
    <>
      <p className="muted">Paragraphs, headings, lists, fonts and pictures are rebuilt so the text flows and can be edited.</p>
      <Toggle label="Keep text colours" value={options.colors} onChange={(colors) => set({ colors })} />
      <Toggle label="Read scanned pages (OCR)" hint="Pages that are only pictures get their text read." value={options.ocr} onChange={(ocr) => set({ ocr })} />
      {options.ocr && (
        <Field label="Language of scans">
          <Select value={options.lang} onChange={(lang) => set({ lang })} options={OCR_LANGS.map((l) => ({ value: l.code, label: l.label }))} />
        </Field>
      )}
    </>
  ),
  async run({ files, options }, progress) {
    const d = await import('docx')
    const outputs: Output[] = []
    for (const [fi, f] of files.entries()) {
      const lib = await libDoc(f)
      const sections: { size: [number, number]; margins: number[]; children: InstanceType<Docx['Paragraph']>[] }[] = []
      for (let n = 1; n <= f.doc!.numPages; n++) {
        const step = (t: string): void => progress((fi + (n - 1) / f.doc!.numPages) / files.length, `Page ${n} of ${f.doc!.numPages}: ${t}`)
        step('reading')
        const text = await pageTextOrOcr(f, n, options, step)
        const pics = await pagePictures(lib, n)
        const left = Math.max(24, Math.min(110, Math.min(...text.paras.map((p) => p.x), text.width * 0.12)))
        const right = Math.max(24, Math.min(110, text.width - Math.max(...text.paras.map((p) => p.x + p.w), text.width * 0.88)))
        const top = Math.max(24, Math.min(100, Math.min(...text.paras.map((p) => p.y), 72)))
        const items: { y: number; el: InstanceType<Docx['Paragraph']> }[] = text.paras.map((p) => ({ y: p.y, el: paragraph(d, p, left) }))
        for (const pic of pics) {
          const max = text.width - left - right
          const s = Math.min(1, max / pic.w)
          items.push({
            y: pic.y,
            el: new d.Paragraph({
              alignment: Math.abs(pic.x + pic.w / 2 - text.width / 2) < text.width * 0.08 ? d.AlignmentType.CENTER : d.AlignmentType.LEFT,
              indent: Math.abs(pic.x + pic.w / 2 - text.width / 2) < text.width * 0.08 ? undefined : { left: Math.round(Math.max(0, pic.x - left) * 20) },
              children: [new d.ImageRun({ type: pic.type, data: pic.bytes, transformation: { width: Math.round(pic.w * s * (96 / 72)), height: Math.round(pic.h * s * (96 / 72)) } })]
            })
          })
        }
        items.sort((a, b) => a.y - b.y)
        const children = items.map((i) => i.el)
        if (!children.length) children.push(new d.Paragraph({ children: [] }))
        const size: [number, number] = [text.width, text.height]
        const last = sections[sections.length - 1]
        if (last && Math.abs(last.size[0] - size[0]) < 2 && Math.abs(last.size[1] - size[1]) < 2) {
          last.children.push(new d.Paragraph({ children: [new d.PageBreak()] }), ...children)
        } else sections.push({ size, margins: [top, right, 48, left], children })
      }
      const doc = new d.Document({
        creator: 'Dev Star Office',
        title: outName(f.name, '', 'docx').replace(/\.docx$/, ''),
        styles: { default: { document: { run: { font: 'Calibri' } } } },
        sections: sections.map((s) => ({
          properties: { page: { size: { width: Math.round(s.size[0] * 20), height: Math.round(s.size[1] * 20), orientation: s.size[0] > s.size[1] ? d.PageOrientation.LANDSCAPE : d.PageOrientation.PORTRAIT }, margin: { top: Math.round(s.margins[0] * 20), right: Math.round(s.margins[1] * 20), bottom: Math.round(s.margins[2] * 20), left: Math.round(s.margins[3] * 20) } } },
          children: s.children
        }))
      })
      outputs.push({ name: outName(f.name, '', 'docx'), data: await d.Packer.toBlob(doc), note: `${f.doc!.numPages} page${f.doc!.numPages === 1 ? '' : 's'}` })
    }
    return outputs
  }
}

/* ---------------- Excel ---------------- */

/** A cell's text as a number when it is one ("1,234.50", "12%", "(300)", "$ 9.99"). */
export function asNumber(t: string): { value: number; fmt?: string } | null {
  const s = t.trim()
  if (!s || s.length > 30) return null
  const neg = /^\(.*\)$/.test(s)
  const pct = s.endsWith('%')
  const currency = /^[$€£¥₾₽]/.exec(s)?.[0] ?? /[$€£¥₾₽]$/.exec(s)?.[0]
  const core = s.replace(/^\(|\)$/g, '').replace(/%$/, '').replace(/^[$€£¥₾₽]\s?|\s?[$€£¥₾₽]$/g, '').replace(/\s/g, '')
  let n: number
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(core) || /^-?\d+(\.\d+)?$/.test(core)) n = Number(core.replace(/,/g, ''))
  else if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(core) || /^-?\d+,\d+$/.test(core)) n = Number(core.replace(/\./g, '').replace(',', '.'))
  else return null
  if (!Number.isFinite(n)) return null
  if (neg) n = -n
  if (pct) return { value: n / 100, fmt: '0.##%' }
  const decimals = (/[.,](\d+)$/.exec(core)?.[1] ?? '').length
  const base = core.includes(',') || core.includes('.') ? `#,##0${decimals ? `.${'0'.repeat(decimals)}` : ''}` : undefined
  return { value: n, fmt: currency ? `"${currency}"${base ?? '#,##0.00'}` : base }
}

export const pdfToExcel: ToolDef<{ layout: 'sheets' | 'one'; range: string }> = {
  id: 'pdf-to-excel',
  name: 'PDF to Excel',
  desc: 'Pull the tables out of PDFs into spreadsheets, numbers as numbers.',
  icon: 'table_view',
  cat: 'Convert from PDF',
  action: 'Convert to Excel',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'xlsx spreadsheet table extract data csv',
  defaults: { layout: 'sheets', range: '' },
  Options: ({ options, set }) => (
    <>
      <Field label="Sheets">
        <Segmented value={options.layout} onChange={(layout) => set({ layout })} full options={[{ value: 'sheets', label: 'A sheet per page' }, { value: 'one', label: 'All on one sheet' }]} />
      </Field>
      <RangeField value={options.range} onChange={(range) => set({ range })} />
      <p className="muted small">Columns come from how the text lines up. Scanned pages need OCR first.</p>
    </>
  ),
  async run({ files, options }, progress) {
    const { default: ExcelJS } = await import('exceljs')
    const outputs: Output[] = []
    for (const [fi, f] of files.entries()) {
      const wb = new ExcelJS.Workbook()
      wb.creator = 'Dev Star Office'
      const pages = pagesWanted(f, options.range)
      let one: import('exceljs').Worksheet | null = null
      let row = 1
      for (const [k, n] of pages.entries()) {
        progress((fi + k / pages.length) / files.length, `Page ${n}`)
        const table = tableOf(await readPage(await f.doc!.getPage(n)))
        const ws = options.layout === 'one' ? (one ??= wb.addWorksheet(outName(f.name, '', 'x').replace(/\.x$/, '').slice(0, 31) || 'Sheet1')) : wb.addWorksheet(`Page ${n}`)
        if (options.layout === 'sheets') row = 1
        for (const cells of table) {
          const r = ws.getRow(row++)
          cells.forEach((t, c) => {
            const num = asNumber(t)
            const cell = r.getCell(c + 1)
            if (num) {
              cell.value = num.value
              if (num.fmt) cell.numFmt = num.fmt
            } else if (t) cell.value = t
          })
        }
        if (options.layout === 'one') row++
      }
      for (const ws of wb.worksheets) {
        ws.columns.forEach((col) => {
          let max = 6
          col.eachCell?.({ includeEmpty: false }, (cell) => {
            max = Math.max(max, String(cell.value ?? '').length)
          })
          col.width = Math.min(60, max + 2)
        })
        if (!ws.rowCount) ws.getCell('A1').value = '(no text on this page)'
      }
      outputs.push({ name: outName(f.name, '', 'xlsx'), data: new Uint8Array(await wb.xlsx.writeBuffer()), note: `${wb.worksheets.length} sheet${wb.worksheets.length === 1 ? '' : 's'}` })
    }
    return outputs
  }
}

/* ---------------- PowerPoint ---------------- */

export const pdfToPpt: ToolDef<{ mode: 'pictures' | 'editable' }> = {
  id: 'pdf-to-ppt',
  name: 'PDF to PowerPoint',
  desc: 'Turn PDF pages into slides: exactly as they look, or with text you can edit.',
  icon: 'co_present',
  cat: 'Convert from PDF',
  action: 'Convert to PowerPoint',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'pptx ppt slides presentation convert',
  defaults: { mode: 'editable' },
  Options: ({ options, set }) => (
    <div className="level-list" role="radiogroup">
      {(
        [
          ['editable', 'Editable text', 'Text boxes you can change over a picture of the rest of the page.'],
          ['pictures', 'Exact pictures', 'Each slide is a picture of its page: looks the same, text not editable.']
        ] as const
      ).map(([v, t, d]) => (
        <button key={v} type="button" role="radio" aria-checked={options.mode === v} className={`level ${options.mode === v ? 'on' : ''}`} onClick={() => set({ mode: v })}>
          <span className="level-radio" />
          <span>
            <b>{t}</b>
            <span className="muted small">{d}</span>
          </span>
        </button>
      ))}
    </div>
  ),
  async run({ files, options }, progress) {
    const { default: PptxGenJS } = await import('pptxgenjs')
    const outputs: Output[] = []
    for (const [fi, f] of files.entries()) {
      const pptx = new PptxGenJS()
      const first = (await f.doc!.getPage(1)).getViewport({ scale: 1 })
      pptx.defineLayout({ name: 'PDF', width: first.width / 72, height: first.height / 72 })
      pptx.layout = 'PDF'
      pptx.title = outName(f.name, '', 'x').replace(/\.x$/, '')
      for (let n = 1; n <= f.doc!.numPages; n++) {
        progress((fi + (n - 1) / f.doc!.numPages) / files.length, `Slide ${n}`)
        const page = await f.doc!.getPage(n)
        const vp = page.getViewport({ scale: 1 })
        const k = first.width / vp.width
        const canvas = await renderPage(page, 2, { noText: options.mode === 'editable' })
        const data = await dataUrl(await canvasBlob(canvas, 'image/jpeg', 0.88))
        canvas.width = canvas.height = 0
        const slide = pptx.addSlide()
        slide.addImage({ data, x: 0, y: 0, w: first.width / 72, h: first.height / 72 })
        if (options.mode === 'editable') {
          const text = await readPage(page, { colors: true })
          for (const line of text.lines) {
            const s = line.spans[0]
            slide.addText(
              line.spans.map((sp, i) => ({ text: (i > 0 && sp.x - (line.spans[i - 1].x + line.spans[i - 1].w) > sp.size * 0.15 ? ' ' : '') + sp.text, options: { bold: sp.bold, italic: sp.italic, color: sp.color, fontFace: sp.font, fontSize: Math.max(1, sp.size * k) } })),
              { x: (line.x * k) / 72, y: (line.y * k) / 72 - 0.02, w: Math.max(0.2, (line.w * k) / 72 + 0.15), h: (line.size * k * 1.25) / 72, margin: 0, valign: 'top', wrap: false, fontFace: s.font, fontSize: Math.max(1, s.size * k), color: s.color }
            )
          }
        }
      }
      const bytes = (await pptx.write({ outputType: 'uint8array' })) as Uint8Array
      outputs.push({ name: outName(f.name, '', 'pptx'), data: bytes, note: `${f.doc!.numPages} slide${f.doc!.numPages === 1 ? '' : 's'}` })
    }
    return outputs
  }
}

/* ---------------- Text ---------------- */

export const pdfToText: ToolDef<{ format: 'txt' | 'md' | 'layout'; range: string }> = {
  id: 'pdf-to-text',
  name: 'PDF to text',
  desc: 'Take the text out of PDFs as plain text or Markdown.',
  icon: 'article',
  cat: 'Convert from PDF',
  action: 'Get the text',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'txt markdown md extract copy text',
  defaults: { format: 'txt', range: '' },
  Options: ({ options, set }) => (
    <>
      <Field label="Format">
        <Segmented value={options.format} onChange={(format) => set({ format })} full options={[{ value: 'txt', label: 'Text' }, { value: 'md', label: 'Markdown' }, { value: 'layout', label: 'As laid out' }]} />
      </Field>
      <p className="muted small">{options.format === 'md' ? 'Headings and lists become Markdown.' : options.format === 'layout' ? 'Keeps columns and indents with spaces (best in a fixed-width font).' : 'Paragraphs joined, one blank line between them.'}</p>
      <RangeField value={options.range} onChange={(range) => set({ range })} />
    </>
  ),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    for (const [fi, f] of files.entries()) {
      const pages = pagesWanted(f, options.range)
      const parts: string[] = []
      for (const [k, n] of pages.entries()) {
        progress((fi + k / pages.length) / files.length, `Page ${n}`)
        const text = await readPage(await f.doc!.getPage(n))
        if (options.format === 'layout') {
          const cw = text.body * 0.5
          const rows: string[] = []
          let prevBase = -Infinity
          for (const line of [...text.lines].sort((a, b) => a.base - b.base || a.x - b.x)) {
            const same = Math.abs(line.base - prevBase) < line.size * 0.4
            if (!same && prevBase > -Infinity && line.base - prevBase > line.size * 2.2) rows.push('')
            const col = Math.max(0, Math.round(line.x / cw))
            if (same) {
              const cur = rows[rows.length - 1]
              rows[rows.length - 1] = cur.padEnd(Math.max(cur.length + 1, col)) + line.text
            } else rows.push(' '.repeat(col) + line.text)
            prevBase = line.base
          }
          parts.push(rows.join('\n'))
        } else {
          parts.push(
            text.paras
              .map((p) => {
                const t = p.lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').replace(/(\w)- (\w)/g, '$1$2')
                if (options.format !== 'md') return t
                if (p.kind === 'h1') return `# ${t}`
                if (p.kind === 'h2') return `## ${t}`
                if (p.kind === 'h3') return `### ${t}`
                if (p.kind === 'li') return t.replace(/^\s*[•●▪■◦○‣∙·\-–—*]\s*/, '- ')
                return t
              })
              .join('\n\n')
          )
        }
      }
      const ext = options.format === 'md' ? 'md' : 'txt'
      const sep = options.format === 'md' ? '\n\n---\n\n' : '\n\n\f\n\n'
      outputs.push({ name: outName(f.name, '', ext), data: new Blob([parts.join(sep)], { type: options.format === 'md' ? 'text/markdown' : 'text/plain' }) })
    }
    return outputs
  }
}

/* ---------------- PDF/A ---------------- */

/** What stands between a PDF and PDF/A: fonts not embedded, scripts, attachments. */
async function pdfaIssues(doc: PDFDocument): Promise<{ fonts: string[]; scripts: boolean; files: boolean }> {
  const lib = await pdflib()
  const { PDFName, PDFDict } = lib
  const fonts = new Set<string>()
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue
    if ((obj.lookup(PDFName.of('Type')) as { decodeText?(): string } | undefined)?.decodeText?.() !== 'Font') continue
    const sub = (obj.lookup(PDFName.of('Subtype')) as { decodeText?(): string } | undefined)?.decodeText?.()
    if (sub === 'Type3' || sub === 'Type0') continue
    const desc = obj.lookup(PDFName.of('FontDescriptor'))
    const embedded = desc instanceof PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => desc.get(PDFName.of(k)))
    if (!embedded) fonts.add((obj.lookup(PDFName.of('BaseFont')) as { decodeText?(): string } | undefined)?.decodeText?.() ?? 'unnamed')
  }
  const names = doc.catalog.lookup(PDFName.of('Names'))
  return { fonts: [...fonts], scripts: !!(names instanceof PDFDict && names.get(PDFName.of('JavaScript'))) || !!doc.catalog.get(PDFName.of('OpenAction')), files: !!(names instanceof PDFDict && names.get(PDFName.of('EmbeddedFiles'))) }
}

/** Takes out what PDF/A forbids: scripts, attachments (parts 1 and 2), hidden annotations. */
async function pdfaClean(doc: PDFDocument, level: string): Promise<void> {
  const { PDFName, PDFDict, PDFNumber, PDFArray } = await pdflib()
  const names = doc.catalog.lookup(PDFName.of('Names'))
  if (names instanceof PDFDict) {
    names.delete(PDFName.of('JavaScript'))
    if (level !== '3B') names.delete(PDFName.of('EmbeddedFiles'))
  }
  doc.catalog.delete(PDFName.of('OpenAction'))
  doc.catalog.delete(PDFName.of('AA'))
  const acro = doc.catalog.lookup(PDFName.of('AcroForm'))
  if (acro instanceof PDFDict) acro.delete(PDFName.of('XFA'))
  for (const page of doc.getPages()) {
    page.node.delete(PDFName.of('AA'))
    const annots = page.node.lookup(PDFName.of('Annots'))
    if (!(annots instanceof PDFArray)) continue
    for (const a of annots.asArray()) {
      const ann = doc.context.lookup(a)
      if (!(ann instanceof PDFDict)) continue
      const f = (ann.lookup(PDFName.of('F')) as PDFNumber | undefined)?.asNumber() ?? 0
      // Printable, not hidden or invisible.
      ann.set(PDFName.of('F'), PDFNumber.of((f | 4) & ~(1 | 2 | 32)))
      ann.delete(PDFName.of('A'))
      ann.delete(PDFName.of('AA'))
    }
  }
}

interface PdfaOptions {
  level: '1B' | '2B' | '3B'
  mode: 'keep' | 'rebuild'
}

export const pdfToPdfa: ToolDef<PdfaOptions> = {
  id: 'pdf-to-pdfa',
  name: 'PDF to PDF/A',
  desc: 'Make PDFs for long-term archiving (ISO 19005): PDF/A-1b, 2b or 3b.',
  icon: 'inventory_2',
  cat: 'Convert from PDF',
  action: 'Convert to PDF/A',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'archive archiving iso 19005 long-term pdfa',
  defaults: { level: '2B', mode: 'keep' },
  Options: ({ options, set }) => (
    <>
      <Field label="Standard">
        <Segmented value={options.level} onChange={(level) => set({ level })} full options={[{ value: '1B', label: 'PDF/A-1b' }, { value: '2B', label: 'PDF/A-2b' }, { value: '3B', label: 'PDF/A-3b' }]} />
      </Field>
      <div className="level-list" role="radiogroup">
        {(
          [
            ['keep', 'Keep the PDF as it is', 'Adds what PDF/A needs and removes what it forbids. Fonts that are not embedded are reported.'],
            ['rebuild', 'Rebuild the pages', 'Pages become pictures with their text kept invisibly in an embedded font: always meets the standard, larger files.']
          ] as const
        ).map(([v, t, d]) => (
          <button key={v} type="button" role="radio" aria-checked={options.mode === v} className={`level ${options.mode === v ? 'on' : ''}`} onClick={() => set({ mode: v })}>
            <span className="level-radio" />
            <span>
              <b>{t}</b>
              <span className="muted small">{d}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="muted small">
        <Icon name="info" size={13} /> For a formal check, open the result in a validator such as veraPDF.
      </p>
    </>
  ),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    for (const [fi, f] of files.entries()) {
      progress(fi / files.length, f.name)
      let doc: PDFDocument
      let note: string
      if (options.mode === 'rebuild') {
        doc = await newPdf()
        const fonts = new FontSet(doc)
        for (let n = 1; n <= f.doc!.numPages; n++) {
          progress((fi + (n - 1) / f.doc!.numPages) / files.length, `Page ${n}`)
          const page = await rasterPage(doc, f.doc!, n, { dpi: 200, quality: 0.88 })
          const text = await readPage(await f.doc!.getPage(n))
          await invisibleText(page, text.spans, fonts)
        }
        const src = await libDoc(f)
        doc.setTitle(src.getTitle() ?? outName(f.name, '', 'x').replace(/\.x$/, ''))
        if (src.getAuthor()) doc.setAuthor(src.getAuthor()!)
        note = 'Pages rebuilt; text kept searchable'
      } else {
        doc = await libDoc(f)
        await pdfaClean(doc, options.level)
        const issues = await pdfaIssues(doc)
        note = issues.fonts.length ? `Fonts not embedded: ${issues.fonts.slice(0, 4).join(', ')}${issues.fonts.length > 4 ? '…' : ''}. Choose “Rebuild the pages” for full compliance.` : 'Fonts are embedded; scripts and hidden content removed'
      }
      if (!doc.getTitle()) doc.setTitle(outName(f.name, '', 'x').replace(/\.x$/, ''))
      doc.setProducer('Dev Star Office')
      doc.setModificationDate(new Date())
      doc.convertToPDFA({ conformance: options.level })
      // PDF/A-1 is PDF 1.4: no compressed object streams.
      const bytes = await doc.save({ useObjectStreams: options.level !== '1B' })
      outputs.push({ name: outName(f.name, `pdfa-${options.level.toLowerCase()}`), data: bytes, note })
    }
    return outputs
  }
}

