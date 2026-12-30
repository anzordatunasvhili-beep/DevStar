import type { PDFDocument, PDFRawStream } from '@cantoo/pdf-lib'
import { useEffect, useMemo, useState } from 'react'
import { formatSize } from '../../shared/files'
import { Icon } from '../../shared/Icon'
import { Field, Segmented, Slider, Toggle } from '../../shared/ui'
import { PageGrid } from '../common'
import { canvasBlob, FontSet, loadPdf, newPdf, openPdf, pageImage, pdflib, renderPage, savePdf } from '../engine'
import { addTextLayer, OCR_LANGS, ocrWorker, pageHasText, recognize } from '../ocr'
import { decodedStream, deflate, grayContent, grayOf, imageCanvas, libDoc, listImages, outName, prune, rasterPage, replaceWithGray, replaceWithJpeg, scaledCanvas } from '../ops'
import type { InFile, Output, Progress, ToolDef } from '../types'

/* Making PDFs smaller, mending them, reading scans, grey copies, blank pages out. */

const PDF_ONLY = ['.pdf']
const bytesOf = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer())

function resized(src: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, w, h)
  return c
}

/* ---------------- Compress ---------------- */

type Level = 'extreme' | 'recommended' | 'less'
const LEVELS: Record<Level, { max: number; quality: number; indexed: boolean }> = {
  extreme: { max: 1100, quality: 0.45, indexed: true },
  recommended: { max: 1700, quality: 0.62, indexed: false },
  less: { max: 2600, quality: 0.8, indexed: false }
}

/** Removes what a PDF can do without: thumbnails, private application data, and (if asked) its metadata. */
async function strip(doc: PDFDocument, metadata: boolean): Promise<void> {
  const { PDFName } = await pdflib()
  for (const page of doc.getPages()) {
    page.node.delete(PDFName.of('Thumb'))
    page.node.delete(PDFName.of('PieceInfo'))
  }
  doc.catalog.delete(PDFName.of('PieceInfo'))
  if (metadata) {
    doc.catalog.delete(PDFName.of('Metadata'))
    for (const page of doc.getPages()) page.node.delete(PDFName.of('Metadata'))
    doc.setTitle('')
    doc.setAuthor('')
    doc.setSubject('')
    doc.setKeywords([])
    doc.setCreator('')
  }
}

async function compressOne(f: InFile, level: Level, metadata: boolean, progress: Progress): Promise<Output> {
  const lib = await pdflib()
  const P = LEVELS[level]
  const doc = await libDoc(f)
  const images = await listImages(doc)
  const byRef = new Map(images.map((i) => [i.ref.tag, i]))
  let changed = 0
  for (const [k, img] of images.entries()) {
    progress((k / Math.max(1, images.length)) * 0.85, `Pictures: ${k + 1} of ${images.length}`)
    if (img.isMask || img.special || img.width * img.height < 150 * 150) continue
    if (img.space === 'indexed' && !P.indexed) continue
    const before = img.stream.contents.length
    const canvas = await imageCanvas(img)
    if (!canvas) continue
    const small = scaledCanvas(canvas, P.max, '#ffffff')
    const jpg = await bytesOf(await canvasBlob(small, 'image/jpeg', P.quality))
    if (jpg.length < before * 0.92) {
      await replaceWithJpeg(img, jpg, small.width, small.height)
      changed++
      // Its soft mask (transparency), made the same size.
      const mask = img.smask && byRef.get(img.smask.tag)
      if (mask && !mask.special && (mask.width !== small.width || mask.height !== small.height)) {
        const mc = await imageCanvas(mask)
        if (mc) {
          const ms = resized(mc, small.width, small.height)
          await replaceWithGray(mask, grayOf(ms), small.width, small.height)
          mc.width = ms.width = 0
        }
      }
    }
    canvas.width = small.width = 0
  }
  progress(0.88, 'Tidying up')
  // Streams stored without compression get some.
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof lib.PDFRawStream && !obj.dict.get(lib.PDFName.of('Filter')) && obj.contents.length > 512) {
      const z = await deflate(obj.contents)
      if (z.length < obj.contents.length * 0.9) {
        obj.updateContents(z)
        obj.dict.set(lib.PDFName.of('Filter'), lib.PDFName.of('FlateDecode'))
      }
    }
  }
  await strip(doc, metadata)
  await prune(doc)
  const out = await savePdf(doc)
  const pct = Math.round((1 - out.length / f.bytes.length) * 100)
  if (out.length >= f.bytes.length * 0.98) return { name: outName(f.name, 'compressed'), data: f.bytes, note: `Already as small as it gets (${formatSize(f.bytes.length)}): kept as it was.` }
  return { name: outName(f.name, 'compressed'), data: out, note: `${formatSize(f.bytes.length)} → ${formatSize(out.length)} · ${pct}% smaller${changed ? ` · ${changed} picture${changed === 1 ? '' : 's'} made lighter` : ''}` }
}

export const compress: ToolDef<{ level: Level; metadata: boolean }> = {
  id: 'compress',
  name: 'Compress PDF',
  desc: 'Make PDFs smaller while keeping them looking good.',
  icon: 'compress',
  cat: 'Optimize',
  action: 'Compress',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'reduce size smaller shrink optimize email',
  defaults: { level: 'recommended', metadata: false },
  Options: ({ options, set, files }) => (
    <>
      <div className="level-list" role="radiogroup">
        {(
          [
            ['extreme', 'Smallest file', 'Lower picture quality, the smallest size.'],
            ['recommended', 'Recommended', 'Good quality, a good deal smaller.'],
            ['less', 'Best quality', 'Pictures stay sharp; a little smaller.']
          ] as const
        ).map(([v, title, text]) => (
          <button key={v} type="button" role="radio" aria-checked={options.level === v} className={`level ${options.level === v ? 'on' : ''}`} onClick={() => set({ level: v })}>
            <span className="level-radio" />
            <span>
              <b>{title}</b>
              <span className="muted small">{text}</span>
            </span>
          </button>
        ))}
      </div>
      <Toggle label="Remove metadata" hint="Title, author and other details about the file." value={options.metadata} onChange={(metadata) => set({ metadata })} />
      <p className="muted small">{files.length > 1 ? `${files.length} files, ${formatSize(files.reduce((n, f) => n + f.bytes.length, 0))} in all.` : 'Text and drawings stay as they are; pictures are made smaller.'}</p>
    </>
  ),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    for (const [i, f] of files.entries()) outputs.push(await compressOne(f, options.level, options.metadata, (v, t) => progress((i + v) / files.length, files.length > 1 ? `${f.name}: ${t ?? ''}` : t)))
    return outputs
  }
}

/* ---------------- Repair ---------------- */

export const repair: ToolDef<Record<string, never>> = {
  id: 'repair',
  name: 'Repair PDF',
  desc: 'Mend damaged PDFs: the file’s structure is rebuilt, and what can be read is kept.',
  icon: 'healing',
  cat: 'Optimize',
  action: 'Repair',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'fix broken corrupt damaged recover',
  defaults: {},
  async run({ files }, progress) {
    const outputs: Output[] = []
    for (const [i, f] of files.entries()) {
      progress(i / files.length, f.name)
      try {
        const doc = await loadPdf(f.bytes, f.password)
        if (!doc.getPageCount()) throw new Error('no pages')
        const bytes = await savePdf(doc)
        const check = await openPdf(bytes)
        // Every page has to draw.
        for (let n = 1; n <= check.numPages; n++) await (await check.getPage(n)).getOperatorList()
        outputs.push({ name: outName(f.name, 'repaired'), data: bytes, note: `Structure rebuilt · ${check.numPages} pages` })
        continue
      } catch {
        // The engine that writes could not read it: the more forgiving reader rebuilds the pages as pictures.
      }
      try {
        const src = await openPdf(f.bytes, f.password)
        const out = await newPdf()
        for (let n = 1; n <= src.numPages; n++) {
          progress((i + n / src.numPages) / files.length, `Rebuilding page ${n}`)
          try {
            await rasterPage(out, src, n, { dpi: 170 })
          } catch {
            out.addPage()
          }
        }
        outputs.push({ name: outName(f.name, 'repaired'), data: await savePdf(out), note: 'Pages rebuilt as pictures (the text could not be kept). Use OCR to make it searchable again.' })
      } catch (e) {
        throw new Error(`${f.name} is too damaged to repair: ${(e as Error).message}`)
      }
    }
    return outputs
  }
}

/* ---------------- OCR ---------------- */

interface OcrOptions {
  langs: string[]
  dpi: '200' | '300'
  skipText: boolean
  text: boolean
}

export const ocr: ToolDef<OcrOptions> = {
  id: 'ocr',
  name: 'OCR PDF',
  desc: 'Make scanned PDFs searchable: the text in the pictures is read and can be found and copied.',
  icon: 'document_scanner',
  cat: 'Optimize',
  action: 'Read the text',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'scan searchable recognize text optical character recognition',
  defaults: { langs: ['eng'], dpi: '300', skipText: true, text: false },
  Options: ({ options, set }) => (
    <>
      <Field label="Languages in the document" hint="The first use of a language downloads its data (a few MB).">
        <div className="lang-chips">
          {OCR_LANGS.map((l) => {
            const on = options.langs.includes(l.code)
            return (
              <button key={l.code} type="button" className={`chip ${on ? 'chip-on' : ''}`} aria-pressed={on} onClick={() => set({ langs: on ? options.langs.filter((x) => x !== l.code) : [...options.langs, l.code] })}>
                {on && <Icon name="check" size={14} />}
                {l.label}
              </button>
            )
          })}
        </div>
      </Field>
      <Field label="Reading">
        <Segmented value={options.dpi} onChange={(dpi) => set({ dpi })} full options={[{ value: '200', label: 'Faster' }, { value: '300', label: 'More accurate' }]} />
      </Field>
      <Toggle label="Skip pages that already have text" value={options.skipText} onChange={(skipText) => set({ skipText })} />
      <Toggle label="Also save the text (.txt)" value={options.text} onChange={(text) => set({ text })} />
    </>
  ),
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : options.langs.length ? null : 'Pick a language.'),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    const worker = await ocrWorker(options.langs, (text, p) => progress(0, `${text}${p > 0 && p < 1 ? ` ${Math.round(p * 100)}%` : ''}`))
    const scale = Number(options.dpi) / 72
    for (const [fi, f] of files.entries()) {
      const doc = await libDoc(f)
      const fonts = new FontSet(doc)
      const n = f.doc!.numPages
      const texts: string[] = []
      let read = 0
      for (let i = 1; i <= n; i++) {
        progress((fi + (i - 1) / n) / files.length, `${files.length > 1 ? `${f.name}: ` : ''}page ${i} of ${n}`)
        if (options.skipText && (await pageHasText(f.doc!, i))) continue
        const canvas = await renderPage(await f.doc!.getPage(i), scale, { annotations: 'none' })
        const result = await recognize(worker, canvas)
        canvas.width = canvas.height = 0
        await addTextLayer(doc.getPage(i - 1), result.words, scale, fonts)
        texts.push(`— Page ${i} —\n${result.text.trim()}`)
        read++
      }
      outputs.push({ name: outName(f.name, 'ocr'), data: await savePdf(doc), note: read ? `${read} page${read === 1 ? '' : 's'} read` : 'Every page already had text: nothing to read.' })
      if (options.text) outputs.push({ name: outName(f.name, 'ocr', 'txt'), data: new Blob([texts.join('\n\n')], { type: 'text/plain' }) })
    }
    return outputs
  }
}

/* ---------------- Grayscale ---------------- */

async function grayOne(f: InFile, mode: 'convert' | 'pictures', progress: Progress): Promise<Uint8Array> {
  const lib = await pdflib()
  if (mode === 'pictures') {
    const out = await newPdf()
    for (let n = 1; n <= f.doc!.numPages; n++) {
      progress((n - 1) / f.doc!.numPages, `Page ${n}`)
      await rasterPage(out, f.doc!, n, { dpi: 200, gray: true })
    }
    return savePdf(out)
  }
  const doc = await libDoc(f)
  const { PDFName, PDFRawStream, PDFArray, PDFRef } = lib
  // Page contents and drawings used on pages (forms, appearances of notes and fields).
  const contents = new Set<string>()
  for (const page of doc.getPages()) {
    const c = page.node.get(PDFName.of('Contents'))
    if (c instanceof PDFRef) contents.add(c.tag)
    else if (c instanceof PDFArray) for (const r of c.asArray()) if (r instanceof PDFRef) contents.add(r.tag)
  }
  const streams = doc.context.enumerateIndirectObjects().filter(([ref, obj]) => obj instanceof PDFRawStream && (contents.has(ref.tag) || (obj.dict.lookup(PDFName.of('Subtype')) as { decodeText?(): string } | undefined)?.decodeText?.() === 'Form'))
  for (const [k, [, obj]] of streams.entries()) {
    progress((k / Math.max(1, streams.length)) * 0.4, 'Colours')
    const s = obj as PDFRawStream
    try {
      const plain = await decodedStream(s)
      s.updateContents(await deflate(grayContent(plain)))
      s.dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'))
      s.dict.delete(PDFName.of('DecodeParms'))
    } catch {
      // A stream in a form the engine can not read stays as it is.
    }
  }
  const images = await listImages(doc)
  for (const [k, img] of images.entries()) {
    progress(0.4 + (k / Math.max(1, images.length)) * 0.6, 'Pictures')
    if (img.isMask || img.special || img.space === 'gray') continue
    const canvas = await imageCanvas(img)
    if (!canvas) continue
    const gray = grayOf(canvas)
    if (img.filters.includes('DCTDecode')) {
      const ctx = canvas.getContext('2d')!
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height)
      for (let i = 0; i < gray.length; i++) px.data[i * 4] = px.data[i * 4 + 1] = px.data[i * 4 + 2] = gray[i]
      ctx.putImageData(px, 0, 0)
      await replaceWithJpeg(img, await bytesOf(await canvasBlob(canvas, 'image/jpeg', 0.88)), canvas.width, canvas.height)
    } else await replaceWithGray(img, gray, canvas.width, canvas.height)
    canvas.width = 0
  }
  await prune(doc)
  return savePdf(doc)
}

export const grayscale: ToolDef<{ mode: 'convert' | 'pictures' }> = {
  id: 'grayscale',
  name: 'Grayscale PDF',
  desc: 'Turn a colour PDF into black and white, ready to print without colour ink.',
  icon: 'contrast',
  cat: 'Optimize',
  action: 'Make it grey',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'black and white monochrome gray colour remove',
  defaults: { mode: 'convert' },
  Options: ({ options, set }) => (
    <>
      <Field label="How">
        <Segmented value={options.mode} onChange={(mode) => set({ mode })} full options={[{ value: 'convert', label: 'Keep text' }, { value: 'pictures', label: 'As pictures' }]} />
      </Field>
      <p className="muted small">{options.mode === 'convert' ? 'Text stays text. Rarely, a colour gradient may keep its colour: then choose “As pictures”.' : 'Every page becomes a grey picture: always grey, but the text can no longer be selected.'}</p>
    </>
  ),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    for (const [i, f] of files.entries()) outputs.push({ name: outName(f.name, 'grayscale'), data: await grayOne(f, options.mode, (v, t) => progress((i + v) / files.length, t)) })
    return outputs
  }
}

/* ---------------- Remove blank pages ---------------- */

interface BlankOptions {
  ink: number[] | null
  level: number
  removed: number[] | null
}

/** How much of a page is ink, 0 to 1, from a small picture of it. */
async function inkOf(f: InFile, n: number): Promise<number> {
  const blob = await pageImage(f.doc!, n, { width: 120, type: 'image/png' })
  const bmp = await createImageBitmap(blob)
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  const ctx = c.getContext('2d')!
  ctx.drawImage(bmp, 0, 0)
  const d = ctx.getImageData(0, 0, c.width, c.height).data
  let dark = 0
  // A margin is left out: scanners leave shadows at the edges.
  const m = Math.round(c.width * 0.04)
  let total = 0
  for (let y = m; y < c.height - m; y++)
    for (let x = m; x < c.width - m; x++) {
      const i = (y * c.width + x) * 4
      total++
      if (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < 200) dark++
    }
  return total ? dark / total : 0
}

const THRESHOLDS = [0.0005, 0.002, 0.006, 0.015]

export const blank: ToolDef<BlankOptions> = {
  id: 'blank',
  name: 'Remove blank pages',
  desc: 'Find empty pages (left by scanners and printers) and take them out.',
  icon: 'layers_clear',
  cat: 'Optimize',
  action: 'Remove pages',
  accept: PDF_ONLY,
  keywords: 'empty white pages scanner delete',
  defaults: { ink: null, level: 1, removed: null },
  Center: ({ files, options, set }) => {
    const f = files[0]
    const [busy, setBusy] = useState(false)
    useEffect(() => {
      if (!f?.doc || options.ink || busy) return
      setBusy(true)
      void (async () => {
        const ink: number[] = []
        for (let n = 1; n <= f.pages!; n++) ink.push(await inkOf(f, n))
        set({ ink })
        setBusy(false)
      })()
    }, [f, options.ink, busy, set])
    const removed = useMemo(() => new Set((options.removed ?? (options.ink ?? []).flatMap((v, i) => (v <= THRESHOLDS[options.level] ? [i + 1] : []))).map((n) => `p${n}`)), [options])
    const items = Array.from({ length: f?.pages ?? 0 }, (_, i) => ({ key: `p${i + 1}`, file: f.id, page: i + 1, rotation: 0 }))
    return (
      <>
        {busy && <p className="muted center">Looking for blank pages…</p>}
        <PageGrid
          items={items}
          docs={{ [f.id]: f.doc }}
          size={130}
          selected={removed}
          onSelect={(keys) => set({ removed: [...keys].map((k) => Number(k.slice(1))) })}
          mark={(p) => (removed.has(p.key) ? { crossed: true } : null)}
        />
      </>
    )
  },
  Options: ({ files, options, set }) => {
    const auto = (options.ink ?? []).flatMap((v, i) => (v <= THRESHOLDS[options.level] ? [i + 1] : []))
    const removed = options.removed ?? auto
    return (
      <>
        <Field label="Counts as blank" hint="Higher also takes pages with specks, stamps or a page number only.">
          <Slider value={options.level} min={0} max={3} onChange={(level) => set({ level, removed: null })} format={(v) => ['Empty only', 'Almost empty', 'A few marks', 'Very little'][v]} />
        </Field>
        <p className="muted">{options.ink ? `${removed.length} of ${files[0]?.pages ?? 0} pages will be removed. Click pages to change that.` : 'Looking…'}</p>
      </>
    )
  },
  ready: ({ files, options }) => {
    const removed = options.removed ?? (options.ink ?? []).flatMap((v, i) => (v <= THRESHOLDS[options.level] ? [i + 1] : []))
    if (!files.length) return 'Add a PDF.'
    if (!options.ink) return 'Looking for blank pages…'
    if (!removed.length) return 'No blank pages found.'
    return removed.length >= (files[0].pages ?? 0) ? 'Every page looks blank: lower the level.' : null
  },
  async run({ files, options }) {
    const removed = options.removed ?? (options.ink ?? []).flatMap((v, i) => (v <= THRESHOLDS[options.level] ? [i + 1] : []))
    const doc = await libDoc(files[0])
    for (const n of [...removed].sort((a, b) => b - a)) doc.removePage(n - 1)
    await prune(doc)
    return [{ name: outName(files[0].name, 'no-blanks'), data: await savePdf(doc), note: `${removed.length} blank page${removed.length === 1 ? '' : 's'} removed` }]
  }
}

