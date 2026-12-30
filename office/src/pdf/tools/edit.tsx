import type { PDFDict, PDFDocument, PDFName, PDFNumber, PDFPage, PDFRef } from '@cantoo/pdf-lib'
import { useEffect, useRef, useState } from 'react'
import { baseName, formatSize, mimeOf, openFiles, type OpenedFile } from '../../shared/files'
import { Icon } from '../../shared/Icon'
import { Button, ColorPicker, Field, IconButton, NumberInput, Segmented, Select, Slider, TextInput, Toggle } from '../../shared/ui'
import { PagePreview, SpotPicker, spotPlace, type Spot } from '../common'
import { FONTS, FontSet, loadPdf, loadPreviewFonts, newPdf, PageFrame, parseRanges, pdflib, pageImage, rgbOf, savePdf } from '../engine'
import { embedPicture, libDoc, outName, rasterPage } from '../ops'
import type { InFile, Output, ToolContext, ToolDef } from '../types'

/* Watermarks, page numbers, headers and footers, cropping, flattening, details, bookmarks, attachments. */

const PDF_ONLY = ['.pdf']

function targets(f: InFile, range: string): Set<number> {
  const n = f.pages ?? 0
  try {
    return new Set(range.trim() ? parseRanges(range, n) : Array.from({ length: n }, (_, i) => i + 1))
  } catch {
    return new Set()
  }
}

/** Moves what was just drawn on a page under its content (watermarks "behind"). */
async function sendToBack(page: PDFPage): Promise<void> {
  const { PDFName, PDFArray } = await pdflib()
  const contents = page.node.lookup(PDFName.of('Contents'))
  if (contents instanceof PDFArray && contents.size() > 1) {
    const last = contents.get(contents.size() - 1)
    contents.remove(contents.size() - 1)
    contents.insert(0, last)
  }
}

function FontFields({ o, set }: { o: { font: string; size: number; bold: boolean; italic: boolean; color: string }; set(p: Partial<{ font: string; size: number; bold: boolean; italic: boolean; color: string }>): void }): React.JSX.Element {
  useEffect(() => void loadPreviewFonts(), [])
  return (
    <>
      <Field label="Font">
        <Select value={o.font} onChange={(font) => set({ font })} options={FONTS.map((f) => ({ value: f.key, label: f.label }))} />
      </Field>
      <div className="row-gap">
        <Field label="Size">
          <NumberInput value={o.size} min={4} max={300} suffix="pt" onChange={(size) => set({ size })} />
        </Field>
        <Field label="Style">
          <div className="row-gap">
            <IconButton icon="format_bold" label="Bold" active={o.bold} onClick={() => set({ bold: !o.bold })} />
            <IconButton icon="format_italic" label="Italic" active={o.italic} onClick={() => set({ italic: !o.italic })} />
          </div>
        </Field>
      </div>
      <Field label="Colour">
        <ColorPicker value={o.color} onChange={(color) => set({ color })} />
      </Field>
    </>
  )
}

const cssFont = (key: string): string => FONTS.find((f) => f.key === key)?.css ?? 'sans-serif'

/* ---------------- Watermark ---------------- */

interface WatermarkOptions {
  kind: 'text' | 'image'
  text: string
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: string
  opacity: number
  angle: number
  spot: Spot
  mosaic: boolean
  layer: 'over' | 'under'
  range: string
  image: OpenedFile | null
  imageScale: number
}

/** Where a watermark goes on a page of seen size (W, H): centres of its copies. */
function watermarkCentres(o: WatermarkOptions, W: number, H: number, bw: number, bh: number): { x: number; y: number }[] {
  if (!o.mosaic) {
    const p = spotPlace(o.spot, W, H, bw, bh, 36)
    return [{ x: p.left + bw / 2, y: p.top + bh / 2 }]
  }
  const out: { x: number; y: number }[] = []
  const sx = bw + Math.max(40, bw * 0.4)
  const sy = bh + Math.max(60, bh * 1.2)
  let row = 0
  for (let y = sy / 2; y < H + sy / 2; y += sy, row++) for (let x = (row % 2 ? sx : sx / 2) - sx / 2; x < W + sx; x += sx) out.push({ x, y })
  return out
}

function WatermarkPreview({ files, options }: ToolContext<WatermarkOptions>): React.JSX.Element {
  const [img, setImg] = useState<{ url: string; w: number; h: number } | null>(null)
  useEffect(() => {
    if (!options.image) return setImg(null)
    const url = URL.createObjectURL(new Blob([options.image.bytes as BlobPart], { type: mimeOf(options.image.name) }))
    const el = new Image()
    el.onload = () => setImg({ url, w: el.naturalWidth, h: el.naturalHeight })
    el.src = url
    return () => URL.revokeObjectURL(url)
  }, [options.image])
  return (
    <div className="preview-center">
      <PagePreview doc={files[0]?.doc} width={420}>
        {({ w: W, h: H, scale }) => {
          let bw: number
          let bh: number
          let content: React.ReactNode
          if (options.kind === 'image') {
            if (!img) return null
            bw = W * (options.imageScale / 100)
            bh = (bw * img.h) / img.w
            content = <img src={img.url} alt="" style={{ width: '100%', height: '100%' }} />
          } else {
            bw = options.text.length * options.size * 0.56
            bh = options.size * 1.2
            content = <span style={{ fontFamily: cssFont(options.font), fontSize: options.size * scale, fontWeight: options.bold ? 700 : 400, fontStyle: options.italic ? 'italic' : 'normal', color: options.color, whiteSpace: 'nowrap', lineHeight: 1.2 }}>{options.text}</span>
          }
          const a = (options.angle * Math.PI) / 180
          const rw = Math.abs(bw * Math.cos(a)) + Math.abs(bh * Math.sin(a))
          const rh = Math.abs(bw * Math.sin(a)) + Math.abs(bh * Math.cos(a))
          return watermarkCentres(options, W, H, rw, rh).map((c, i) => (
            <div key={i} className="wm" style={{ left: c.x * scale, top: c.y * scale, opacity: options.opacity, transform: `translate(-50%, -50%) rotate(${-options.angle}deg)`, width: options.kind === 'image' ? bw * scale : undefined, height: options.kind === 'image' ? bh * scale : undefined }}>
              {content}
            </div>
          ))
        }}
      </PagePreview>
    </div>
  )
}

export const watermark: ToolDef<WatermarkOptions> = {
  id: 'watermark',
  name: 'Watermark',
  desc: 'Stamp text or a picture over (or under) the pages: “Draft”, “Confidential”, a logo.',
  icon: 'branding_watermark',
  cat: 'Edit',
  action: 'Add watermark',
  accept: PDF_ONLY,
  keywords: 'stamp draft confidential logo copyright',
  defaults: { kind: 'text', text: 'CONFIDENTIAL', font: 'sans', size: 64, bold: true, italic: false, color: '#d93025', opacity: 0.25, angle: 45, spot: 'mc', mosaic: false, layer: 'over', range: '', image: null, imageScale: 40 },
  Center: WatermarkPreview,
  Options: ({ options, set }) => (
    <>
      <Segmented value={options.kind} onChange={(kind) => set({ kind })} full options={[{ value: 'text', label: 'Text', icon: 'title' }, { value: 'image', label: 'Picture', icon: 'image' }]} />
      {options.kind === 'text' ? (
        <>
          <Field label="Text">
            <TextInput value={options.text} onChange={(e) => set({ text: e.target.value })} />
          </Field>
          <FontFields o={options} set={set} />
        </>
      ) : (
        <>
          <Button
            icon="add_photo_alternate"
            onClick={async () => {
              const [f] = await openFiles({ accept: ['.png', '.jpg', '.jpeg', '.webp', '.svg'] })
              if (f) set({ image: f })
            }}
          >
            {options.image ? options.image.name : 'Choose a picture'}
          </Button>
          <Field label="Size">
            <Slider value={options.imageScale} min={5} max={100} onChange={(imageScale) => set({ imageScale })} format={(v) => `${v}%`} />
          </Field>
        </>
      )}
      <Field label="Transparency">
        <Slider value={Math.round((1 - options.opacity) * 100)} min={0} max={95} step={5} onChange={(v) => set({ opacity: 1 - v / 100 })} format={(v) => `${v}%`} />
      </Field>
      <Field label="Angle">
        <Segmented value={String(options.angle)} onChange={(v) => set({ angle: Number(v) })} full options={['0', '45', '90', '-45'].map((v) => ({ value: v, label: `${v}°` }))} />
      </Field>
      <Field label="Place">
        <div className="row-gap">
          <SpotPicker value={options.spot} onChange={(spot) => set({ spot, mosaic: false })} />
          <Toggle label="Repeat across the page" value={options.mosaic} onChange={(mosaic) => set({ mosaic })} />
        </div>
      </Field>
      <Field label="Layer">
        <Segmented value={options.layer} onChange={(layer) => set({ layer })} full options={[{ value: 'over', label: 'Over the content' }, { value: 'under', label: 'Under the content' }]} />
      </Field>
      <Field label="Pages" hint="Empty for every page">
        <TextInput value={options.range} placeholder="All pages" onChange={(e) => set({ range: e.target.value })} />
      </Field>
    </>
  ),
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : options.kind === 'text' ? (options.text.trim() ? null : 'Type the text.') : options.image ? null : 'Choose a picture.'),
  async run({ files, options }, progress) {
    const lib = await pdflib()
    const f = files[0]
    const doc = await libDoc(f)
    const fonts = new FontSet(doc)
    const color = await rgbOf(options.color)
    const pic = options.kind === 'image' && options.image ? await embedPicture(doc, options.image.bytes, options.image.name) : null
    const wanted = targets(f, options.range)
    const pages = doc.getPages()
    for (const [i, page] of pages.entries()) {
      if (!wanted.has(i + 1)) continue
      progress(i / pages.length)
      const frame = new PageFrame(page)
      const phi = frame.angle(options.angle)
      const r = (phi * Math.PI) / 180
      const turn = (x: number, y: number): [number, number] => [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)]
      let bw: number
      let bh: number
      if (pic) {
        bw = frame.width * (options.imageScale / 100)
        bh = (bw * pic.height) / pic.width
      } else {
        bw = await fonts.width(options.text, options.size, options.font, options.bold, options.italic)
        bh = options.size
      }
      const a = (options.angle * Math.PI) / 180
      const rw = Math.abs(bw * Math.cos(a)) + Math.abs(bh * Math.sin(a))
      const rh = Math.abs(bw * Math.sin(a)) + Math.abs(bh * Math.cos(a))
      for (const c of watermarkCentres(options, frame.width, frame.height, rw, rh)) {
        const centre = frame.point(c.x, c.y)
        if (pic) {
          const [dx, dy] = turn(bw / 2, bh / 2)
          page.drawImage(pic.image, { x: centre.x - dx, y: centre.y - dy, width: bw, height: bh, rotate: lib.degrees(phi), opacity: options.opacity })
        } else {
          const [dx, dy] = turn(bw / 2, bh * 0.35)
          await fonts.draw(page, options.text, { x: centre.x - dx, y: centre.y - dy, size: options.size, font: options.font, bold: options.bold, italic: options.italic, color, opacity: options.opacity, angle: phi })
        }
      }
      if (options.layer === 'under') await sendToBack(page)
    }
    return [{ name: outName(f.name, 'watermarked'), data: await savePdf(doc) }]
  }
}

/* ---------------- Page numbers and headers ---------------- */

interface NumberOptions {
  spot: Spot
  facing: boolean
  margin: number
  start: number
  from: number
  to: number
  template: string
  custom: string
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: string
}

const TEMPLATES = [
  { value: '{n}', label: '1' },
  { value: 'Page {n}', label: 'Page 1' },
  { value: '{n} / {total}', label: '1 / 10' },
  { value: 'Page {n} of {total}', label: 'Page 1 of 10' },
  { value: '- {n} -', label: '- 1 -' },
  { value: 'custom', label: 'My own…' }
]

const fill = (t: string, vars: Record<string, string>): string => t.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m)

/** A page's spot, mirrored on even pages for books (left and right swap). */
const mirrored = (spot: Spot, even: boolean): Spot => (even ? ((spot[0] + (spot[1] === 'l' ? 'r' : spot[1] === 'r' ? 'l' : 'c')) as Spot) : spot)

export const pageNumbers: ToolDef<NumberOptions> = {
  id: 'page-numbers',
  name: 'Page numbers',
  desc: 'Number the pages: where you like, in the style you like.',
  icon: 'format_list_numbered',
  cat: 'Edit',
  action: 'Add numbers',
  accept: PDF_ONLY,
  keywords: 'numbering paginate page number footer',
  defaults: { spot: 'bc', facing: false, margin: 28, start: 1, from: 1, to: 0, template: '{n}', custom: 'Page {n}', font: 'sans', size: 11, bold: false, italic: false, color: '#000000' },
  Center: ({ files, options }) => (
    <div className="preview-center">
      {[1, 2].filter((n) => n <= (files[0]?.pages ?? 1)).map((n) => (
        <PagePreview key={n} doc={files[0]?.doc} n={n} width={300}>
          {({ w: W, h: H, scale }) => {
            if (n < options.from || (options.to && n > options.to)) return null
            const text = fill(options.template === 'custom' ? options.custom : options.template, { n: String(options.start + n - options.from), total: String((options.to || files[0]?.pages || 1) - options.from + options.start) })
            const tw = text.length * options.size * 0.55
            const p = spotPlace(options.facing ? mirrored(options.spot, n % 2 === 0) : options.spot, W, H, tw, options.size, options.margin)
            return (
              <span className="pn" style={{ left: p.left * scale, top: p.top * scale, fontSize: options.size * scale, fontFamily: cssFont(options.font), fontWeight: options.bold ? 700 : 400, fontStyle: options.italic ? 'italic' : 'normal', color: options.color }}>
                {text}
              </span>
            )
          }}
        </PagePreview>
      ))}
    </div>
  ),
  Options: ({ options, set, files }) => (
    <>
      <Field label="Position">
        <div className="row-gap">
          <SpotPicker value={options.spot} onChange={(spot) => set({ spot })} allowed={['tl', 'tc', 'tr', 'bl', 'bc', 'br']} />
          <Toggle label="Facing pages (book)" hint="Left and right swap on even pages." value={options.facing} onChange={(facing) => set({ facing })} />
        </div>
      </Field>
      <Field label="Margin">
        <Segmented value={String(options.margin)} onChange={(v) => set({ margin: Number(v) })} full options={[{ value: '16', label: 'Small' }, { value: '28', label: 'Medium' }, { value: '44', label: 'Big' }]} />
      </Field>
      <Field label="Text">
        <Select value={options.template} onChange={(template) => set({ template })} options={TEMPLATES} />
      </Field>
      {options.template === 'custom' && (
        <Field label="Your text" hint="{n} is the page number, {total} the number of pages.">
          <TextInput value={options.custom} onChange={(e) => set({ custom: e.target.value })} />
        </Field>
      )}
      <div className="row-gap">
        <Field label="First number">
          <NumberInput value={options.start} min={0} max={99999} onChange={(start) => set({ start })} />
        </Field>
        <Field label="From page">
          <NumberInput value={options.from} min={1} max={files[0]?.pages ?? 1} onChange={(from) => set({ from })} />
        </Field>
        <Field label="To page">
          <NumberInput value={options.to || files[0]?.pages || 1} min={1} max={files[0]?.pages ?? 1} onChange={(to) => set({ to })} />
        </Field>
      </div>
      <FontFields o={options} set={set} />
    </>
  ),
  async run({ files, options }, progress) {
    const f = files[0]
    const doc = await libDoc(f)
    const fonts = new FontSet(doc)
    const color = await rgbOf(options.color)
    const pages = doc.getPages()
    const last = options.to || pages.length
    const total = last - options.from + options.start
    for (const [i, page] of pages.entries()) {
      const n = i + 1
      if (n < options.from || n > last) continue
      progress(i / pages.length)
      const text = fill(options.template === 'custom' ? options.custom : options.template, { n: String(options.start + n - options.from), total: String(total) })
      const frame = new PageFrame(page)
      const tw = await fonts.width(text, options.size, options.font, options.bold, options.italic)
      const spot = options.facing ? mirrored(options.spot, n % 2 === 0) : options.spot
      const p = spotPlace(spot, frame.width, frame.height, tw, options.size, options.margin)
      const at = frame.point(p.left, p.top + options.size * 0.8)
      await fonts.draw(page, text, { x: at.x, y: at.y, size: options.size, font: options.font, bold: options.bold, italic: options.italic, color, angle: frame.angle(0) })
    }
    return [{ name: outName(f.name, 'numbered'), data: await savePdf(doc) }]
  }
}

interface HeaderOptions {
  texts: Record<'hl' | 'hc' | 'hr' | 'fl' | 'fc' | 'fr', string>
  margin: number
  skipFirst: boolean
  range: string
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: string
}

const SLOTS: { key: keyof HeaderOptions['texts']; label: string; spot: Spot }[] = [
  { key: 'hl', label: 'Header left', spot: 'tl' },
  { key: 'hc', label: 'Header centre', spot: 'tc' },
  { key: 'hr', label: 'Header right', spot: 'tr' },
  { key: 'fl', label: 'Footer left', spot: 'bl' },
  { key: 'fc', label: 'Footer centre', spot: 'bc' },
  { key: 'fr', label: 'Footer right', spot: 'br' }
]

export const headerFooter: ToolDef<HeaderOptions> = {
  id: 'header-footer',
  name: 'Header & footer',
  desc: 'Put a line of text at the top or bottom of every page: titles, dates, page numbers.',
  icon: 'vertical_align_top',
  cat: 'Edit',
  action: 'Add header & footer',
  accept: PDF_ONLY,
  keywords: 'header footer title date running head',
  defaults: { texts: { hl: '{title}', hc: '', hr: '{date}', fl: '', fc: '', fr: 'Page {n} of {total}' }, margin: 24, skipFirst: false, range: '', font: 'sans', size: 9, bold: false, italic: false, color: '#555555' },
  Center: ({ files, options }) => {
    const vars = { n: '1', total: String(files[0]?.pages ?? 1), date: new Date().toLocaleDateString(), title: baseName(files[0]?.name ?? ''), file: files[0]?.name ?? '' }
    return (
      <div className="preview-center">
        <PagePreview doc={files[0]?.doc} width={420}>
          {({ w: W, h: H, scale }) =>
            options.skipFirst
              ? null
              : SLOTS.map((s) => {
                  const text = fill(options.texts[s.key], vars)
                  if (!text) return null
                  const tw = text.length * options.size * 0.52
                  const p = spotPlace(s.spot, W, H, tw, options.size, options.margin)
                  return (
                    <span key={s.key} className="pn" style={{ left: p.left * scale, top: p.top * scale, fontSize: options.size * scale, fontFamily: cssFont(options.font), fontWeight: options.bold ? 700 : 400, fontStyle: options.italic ? 'italic' : 'normal', color: options.color }}>
                      {text}
                    </span>
                  )
                })
          }
        </PagePreview>
      </div>
    )
  },
  Options: ({ options, set }) => (
    <>
      <p className="muted small">Use {'{n}'} for the page number, {'{total}'} for the page count, {'{date}'}, {'{title}'} and {'{file}'}.</p>
      <div className="slot-grid">
        {SLOTS.map((s) => (
          <Field key={s.key} label={s.label}>
            <TextInput value={options.texts[s.key]} onChange={(e) => set({ texts: { ...options.texts, [s.key]: e.target.value } })} />
          </Field>
        ))}
      </div>
      <Field label="Margin" row>
        <NumberInput value={options.margin} min={6} max={100} suffix="pt" onChange={(margin) => set({ margin })} />
      </Field>
      <Toggle label="Not on the first page" value={options.skipFirst} onChange={(skipFirst) => set({ skipFirst })} />
      <Field label="Pages" hint="Empty for every page">
        <TextInput value={options.range} placeholder="All pages" onChange={(e) => set({ range: e.target.value })} />
      </Field>
      <FontFields o={options} set={set} />
    </>
  ),
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : Object.values(options.texts).some((t) => t.trim()) ? null : 'Type a header or a footer.'),
  async run({ files, options }, progress) {
    const f = files[0]
    const doc = await libDoc(f)
    const fonts = new FontSet(doc)
    const color = await rgbOf(options.color)
    const wanted = targets(f, options.range)
    const pages = doc.getPages()
    const title = doc.getTitle() || baseName(f.name)
    for (const [i, page] of pages.entries()) {
      const n = i + 1
      if (!wanted.has(n) || (options.skipFirst && n === 1)) continue
      progress(i / pages.length)
      const frame = new PageFrame(page)
      for (const s of SLOTS) {
        const text = fill(options.texts[s.key], { n: String(n), total: String(pages.length), date: new Date().toLocaleDateString(), title, file: f.name })
        if (!text.trim()) continue
        const tw = await fonts.width(text, options.size, options.font, options.bold, options.italic)
        const p = spotPlace(s.spot, frame.width, frame.height, tw, options.size, options.margin)
        const at = frame.point(p.left, p.top + options.size * 0.8)
        await fonts.draw(page, text, { x: at.x, y: at.y, size: options.size, font: options.font, bold: options.bold, italic: options.italic, color, angle: frame.angle(0) })
      }
    }
    return [{ name: outName(f.name, 'header-footer'), data: await savePdf(doc) }]
  }
}

/* ---------------- Crop ---------------- */

interface CropOptions {
  /** Points cut from each side of the page as seen. */
  cut: { top: number; right: number; bottom: number; left: number }
  apply: 'all' | 'this'
  page: number
}

/** The edges of what is printed on a page: the part to keep when cropping white margins. */
async function contentBox(f: InFile, n: number): Promise<CropOptions['cut'] | null> {
  const page = await f.doc!.getPage(n)
  const vp = page.getViewport({ scale: 1 })
  const blob = await pageImage(f.doc!, n, { width: 400, type: 'image/png' })
  const bmp = await createImageBitmap(blob)
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  const ctx = c.getContext('2d')!
  ctx.drawImage(bmp, 0, 0)
  const d = ctx.getImageData(0, 0, c.width, c.height).data
  let x0 = c.width
  let y0 = c.height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4
      if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  if (x1 < 0) return null
  const s = vp.width / c.width
  const pad = 6
  return { left: Math.max(0, x0 * s - pad), top: Math.max(0, y0 * s - pad), right: Math.max(0, vp.width - (x1 + 1) * s - pad), bottom: Math.max(0, vp.height - (y1 + 1) * s - pad) }
}

function CropCenter({ files, options, set }: ToolContext<CropOptions>): React.JSX.Element {
  const f = files[0]
  const drag = useRef<{ edge: string; x: number; y: number; cut: CropOptions['cut']; scale: number } | null>(null)
  const n = Math.min(options.page, f?.pages ?? 1)
  return (
    <div className="crop">
      <div className="crop-nav">
        <IconButton icon="chevron_left" label="Previous page" disabled={n <= 1} onClick={() => set({ page: n - 1 })} />
        <span className="muted small">
          Page {n} of {f?.pages ?? 1}
        </span>
        <IconButton icon="chevron_right" label="Next page" disabled={n >= (f?.pages ?? 1)} onClick={() => set({ page: n + 1 })} />
      </div>
      <PagePreview doc={f?.doc} n={n} width={460} className="crop-page">
        {({ w, h, scale }) => {
          const c = options.cut
          const start = (edge: string) => (e: React.PointerEvent) => {
            e.preventDefault()
            ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
            drag.current = { edge, x: e.clientX, y: e.clientY, cut: { ...c }, scale }
          }
          const move = (e: React.PointerEvent): void => {
            const d = drag.current
            if (!d) return
            const dx = (e.clientX - d.x) / d.scale
            const dy = (e.clientY - d.y) / d.scale
            const next = { ...d.cut }
            const clamp = (v: number, max: number): number => Math.max(0, Math.min(max, v))
            if (d.edge.includes('l')) next.left = clamp(d.cut.left + dx, w - next.right - 20)
            if (d.edge.includes('r')) next.right = clamp(d.cut.right - dx, w - next.left - 20)
            if (d.edge.includes('t')) next.top = clamp(d.cut.top + dy, h - next.bottom - 20)
            if (d.edge.includes('b')) next.bottom = clamp(d.cut.bottom - dy, h - next.top - 20)
            if (d.edge === 'move') {
              const mx = Math.max(-d.cut.left, Math.min(d.cut.right, dx))
              const my = Math.max(-d.cut.top, Math.min(d.cut.bottom, dy))
              Object.assign(next, { left: d.cut.left + mx, right: d.cut.right - mx, top: d.cut.top + my, bottom: d.cut.bottom - my })
            }
            set({ cut: next })
          }
          return (
            <div className="crop-layer" onPointerMove={move} onPointerUp={() => (drag.current = null)}>
              <div className="crop-shade" style={{ clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${c.left * scale}px ${c.top * scale}px, ${c.left * scale}px ${(h - c.bottom) * scale}px, ${(w - c.right) * scale}px ${(h - c.bottom) * scale}px, ${(w - c.right) * scale}px ${c.top * scale}px, ${c.left * scale}px ${c.top * scale}px)` }} />
              <div className="crop-box" style={{ left: c.left * scale, top: c.top * scale, width: (w - c.left - c.right) * scale, height: (h - c.top - c.bottom) * scale }} onPointerDown={start('move')}>
                {['tl', 't', 'tr', 'r', 'br', 'b', 'bl', 'l'].map((edge) => (
                  <span key={edge} className={`crop-handle h-${edge}`} onPointerDown={(e) => (e.stopPropagation(), start(edge)(e))} />
                ))}
              </div>
            </div>
          )
        }}
      </PagePreview>
    </div>
  )
}

export const crop: ToolDef<CropOptions> = {
  id: 'crop',
  name: 'Crop PDF',
  desc: 'Cut the margins off pages, or keep only part of them: drag the frame or crop white edges.',
  icon: 'crop',
  cat: 'Edit',
  action: 'Crop',
  accept: PDF_ONLY,
  keywords: 'trim margins cut edges',
  defaults: { cut: { top: 36, right: 36, bottom: 36, left: 36 }, apply: 'all', page: 1 },
  Center: CropCenter,
  Options: ({ options, set, files }) => {
    const mm = 25.4 / 72
    const field = (k: keyof CropOptions['cut'], label: string): React.JSX.Element => (
      <Field label={label}>
        <NumberInput value={Math.round(options.cut[k] * mm)} min={0} max={500} suffix="mm" onChange={(v) => set({ cut: { ...options.cut, [k]: v / mm } })} />
      </Field>
    )
    return (
      <>
        <p className="muted">Drag the frame or its handles. Everything outside it is cut off.</p>
        <div className="slot-grid">
          {field('top', 'Top')}
          {field('bottom', 'Bottom')}
          {field('left', 'Left')}
          {field('right', 'Right')}
        </div>
        <Button
          icon="fit_page"
          onClick={async () => {
            const box = files[0] && (await contentBox(files[0], options.page))
            if (box) set({ cut: box })
          }}
        >
          Crop the white margins
        </Button>
        <Field label="Crop">
          <Segmented value={options.apply} onChange={(apply) => set({ apply })} full options={[{ value: 'all', label: 'Every page' }, { value: 'this', label: 'This page only' }]} />
        </Field>
        <p className="muted small">The cut part is hidden, not deleted: “Flatten” with pictures removes it for good.</p>
      </>
    )
  },
  async run({ files, options }) {
    const f = files[0]
    const doc = await libDoc(f)
    doc.getPages().forEach((page, i) => {
      if (options.apply === 'this' && i + 1 !== options.page) return
      const frame = new PageFrame(page)
      const c = options.cut
      const r = frame.rect(c.left, c.top, Math.max(10, frame.width - c.left - c.right), Math.max(10, frame.height - c.top - c.bottom))
      page.setCropBox(r.x, r.y, r.width, r.height)
      page.setTrimBox(r.x, r.y, r.width, r.height)
      page.setArtBox(r.x, r.y, r.width, r.height)
      page.setBleedBox(r.x, r.y, r.width, r.height)
    })
    return [{ name: outName(f.name, 'cropped'), data: await savePdf(doc) }]
  }
}

/* ---------------- Flatten ---------------- */

/** Draws each annotation's appearance into its page and removes the annotation. */
export async function flattenAnnotations(doc: PDFDocument, keepLinks: boolean): Promise<number> {
  const lib = await pdflib()
  const { PDFName, PDFDict, PDFArray, PDFStream } = lib
  let count = 0
  const nums = (a: unknown): number[] => (a instanceof PDFArray ? a.asArray().map((x) => (doc.context.lookup(x) as PDFNumber)?.asNumber?.() ?? 0) : [])
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(PDFName.of('Annots'))
    if (!(annots instanceof PDFArray)) continue
    const keep: unknown[] = []
    for (const ref of annots.asArray()) {
      const a = doc.context.lookup(ref)
      if (!(a instanceof PDFDict)) continue
      const sub = (a.lookup(PDFName.of('Subtype')) as { decodeText?(): string } | undefined)?.decodeText?.() ?? ''
      if ((sub === 'Link' && keepLinks) || sub === 'Popup') {
        if (sub === 'Link') keep.push(ref)
        continue
      }
      const flags = (a.lookup(PDFName.of('F')) as PDFNumber | undefined)?.asNumber() ?? 0
      let ap = (a.lookup(PDFName.of('AP')) as PDFDict | undefined)?.get(PDFName.of('N'))
      let apObj = ap ? doc.context.lookup(ap) : undefined
      if (apObj instanceof PDFDict && !(apObj instanceof PDFStream)) {
        const state = a.lookup(PDFName.of('AS'))
        ap = state ? apObj.get(state as PDFName) : undefined
        apObj = ap ? doc.context.lookup(ap) : undefined
      }
      if (!(flags & 2) && apObj instanceof PDFStream && ap) {
        const rect = nums(a.lookup(PDFName.of('Rect')))
        const bbox = nums(apObj.dict.lookup(PDFName.of('BBox')))
        const m = nums(apObj.dict.lookup(PDFName.of('Matrix')))
        const M = m.length === 6 ? m : [1, 0, 0, 1, 0, 0]
        if (rect.length === 4 && bbox.length === 4) {
          const pts = [
            [bbox[0], bbox[1]],
            [bbox[2], bbox[1]],
            [bbox[0], bbox[3]],
            [bbox[2], bbox[3]]
          ].map(([x, y]) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]])
          const tx0 = Math.min(...pts.map((p) => p[0]))
          const ty0 = Math.min(...pts.map((p) => p[1]))
          const tx1 = Math.max(...pts.map((p) => p[0]))
          const ty1 = Math.max(...pts.map((p) => p[1]))
          const [rx0, ry0, rx1, ry1] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])]
          const sx = tx1 - tx0 ? (rx1 - rx0) / (tx1 - tx0) : 1
          const sy = ty1 - ty0 ? (ry1 - ry0) / (ty1 - ty0) : 1
          const name = page.node.newXObject('Flat', ap as PDFRef)
          page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(sx, 0, 0, sy, rx0 - tx0 * sx, ry0 - ty0 * sy), lib.drawObject(name), lib.popGraphicsState())
          count++
        }
      }
    }
    if (keep.length) page.node.set(PDFName.of('Annots'), doc.context.obj(keep as never[]))
    else page.node.delete(PDFName.of('Annots'))
  }
  return count
}

interface FlattenOptions {
  mode: 'keep' | 'pictures'
  forms: boolean
  annotations: boolean
}

export const flatten: ToolDef<FlattenOptions> = {
  id: 'flatten',
  name: 'Flatten PDF',
  desc: 'Make form fields, comments and drawings part of the page, so they can no longer be changed.',
  icon: 'layers',
  cat: 'Edit',
  action: 'Flatten',
  accept: PDF_ONLY,
  multiple: true,
  keywords: 'forms annotations comments lock merge layers',
  defaults: { mode: 'keep', forms: true, annotations: true },
  Options: ({ options, set }) => (
    <>
      <Field label="How">
        <Segmented value={options.mode} onChange={(mode) => set({ mode })} full options={[{ value: 'keep', label: 'Keep text' }, { value: 'pictures', label: 'Pages as pictures' }]} />
      </Field>
      {options.mode === 'keep' ? (
        <>
          <Toggle label="Form fields" value={options.forms} onChange={(forms) => set({ forms })} />
          <Toggle label="Comments, stamps and drawings" hint="Links keep working." value={options.annotations} onChange={(annotations) => set({ annotations })} />
        </>
      ) : (
        <p className="muted small">Every page becomes one picture: nothing can be selected or changed, and hidden content is gone.</p>
      )}
    </>
  ),
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : options.mode === 'pictures' || options.forms || options.annotations ? null : 'Choose what to flatten.'),
  async run({ files, options }, progress) {
    const outputs: Output[] = []
    for (const [i, f] of files.entries()) {
      progress(i / files.length, f.name)
      if (options.mode === 'pictures') {
        const out = await newPdf()
        for (let n = 1; n <= f.doc!.numPages; n++) {
          progress((i + n / f.doc!.numPages) / files.length, `Page ${n}`)
          await rasterPage(out, f.doc!, n, { dpi: 200 })
        }
        outputs.push({ name: outName(f.name, 'flat'), data: await savePdf(out) })
        continue
      }
      const doc = await libDoc(f)
      let fields = 0
      if (options.forms) {
        const form = doc.getForm()
        fields = form.getFields().length
        if (fields) {
          try {
            const fonts = new FontSet(doc)
            form.updateFieldAppearances(await fonts.font('sans'))
          } catch {
            // Fields keep the look they have.
          }
          form.flatten({ updateFieldAppearances: false })
        }
      }
      const notes = options.annotations ? await flattenAnnotations(doc, true) : 0
      outputs.push({ name: outName(f.name, 'flat'), data: await savePdf(doc), note: fields || notes ? `${fields} field${fields === 1 ? '' : 's'}, ${notes} annotation${notes === 1 ? '' : 's'} flattened` : 'It had no form fields or annotations to flatten' })
    }
    return outputs
  }
}

/* ---------------- Details (metadata) ---------------- */

interface MetaOptions {
  loaded: boolean
  title: string
  author: string
  subject: string
  keywords: string
  creator: string
  producer: string
  language: string
  created: string
  modified: string
  wipe: boolean
}

export const metadata: ToolDef<MetaOptions> = {
  id: 'metadata',
  name: 'Edit details',
  desc: 'See and change a PDF’s title, author, subject and keywords, or remove them all.',
  icon: 'info',
  cat: 'Edit',
  action: 'Save details',
  accept: PDF_ONLY,
  keywords: 'metadata properties title author keywords privacy',
  defaults: { loaded: false, title: '', author: '', subject: '', keywords: '', creator: '', producer: '', language: '', created: '', modified: '', wipe: false },
  Options: ({ files, options, set }) => {
    const f = files[0]
    useEffect(() => {
      if (!f || options.loaded) return
      void Promise.all([loadPdf(f.bytes, f.password), pdflib()]).then(([doc, lib]) => {
        const lang = doc.catalog.lookup(lib.PDFName.of('Lang'))
        set({
          language: lang instanceof lib.PDFString || lang instanceof lib.PDFHexString ? lang.decodeText() : '',
          loaded: true,
          title: doc.getTitle() ?? '',
          author: doc.getAuthor() ?? '',
          subject: doc.getSubject() ?? '',
          keywords: doc.getKeywords() ?? '',
          creator: doc.getCreator() ?? '',
          producer: doc.getProducer() ?? '',
          created: doc.getCreationDate()?.toLocaleString() ?? '',
          modified: doc.getModificationDate()?.toLocaleString() ?? ''
        })
      })
    }, [f, options.loaded, set])
    const text = (k: 'title' | 'author' | 'subject' | 'keywords' | 'creator' | 'producer' | 'language', label: string, hint?: string): React.JSX.Element => (
      <Field label={label} hint={hint}>
        <TextInput value={options[k]} disabled={options.wipe} onChange={(e) => set({ [k]: e.target.value })} />
      </Field>
    )
    return (
      <>
        {text('title', 'Title')}
        {text('author', 'Author')}
        {text('subject', 'Subject')}
        {text('keywords', 'Keywords', 'Separated by commas')}
        {text('creator', 'Made with')}
        {text('producer', 'PDF made by')}
        {text('language', 'Language', 'For example en-US or ka-GE')}
        {(options.created || options.modified) && (
          <p className="muted small">
            {options.created && `Created ${options.created}. `}
            {options.modified && `Changed ${options.modified}.`}
          </p>
        )}
        <Toggle label="Remove all details" hint="Leaves nothing about who made the file or with what." value={options.wipe} onChange={(wipe) => set({ wipe })} />
      </>
    )
  },
  async run({ files, options }) {
    const { PDFName } = await pdflib()
    const f = files[0]
    const doc = await libDoc(f)
    if (options.wipe) {
      const info = doc.context.lookup(doc.context.trailerInfo.Info)
      if (info) doc.context.trailerInfo.Info = doc.context.register(doc.context.obj({}))
      doc.catalog.delete(PDFName.of('Metadata'))
      const bytes = await doc.save({ useObjectStreams: true })
      return [{ name: outName(f.name, 'clean'), data: bytes, note: 'All details removed' }]
    }
    doc.setTitle(options.title, { showInWindowTitleBar: !!options.title })
    doc.setAuthor(options.author)
    doc.setSubject(options.subject)
    doc.setKeywords(options.keywords.split(',').map((k) => k.trim()).filter(Boolean))
    doc.setCreator(options.creator)
    if (options.language) doc.setLanguage(options.language)
    doc.setModificationDate(new Date())
    // The producer typed is kept (savePdf would write its own).
    doc.setProducer(options.producer)
    return [{ name: f.name, data: await doc.save({ useObjectStreams: true }) }]
  }
}

/* ---------------- Bookmarks ---------------- */

interface Mark {
  id: string
  title: string
  page: number
  level: number
}

interface BookmarkOptions {
  marks: Mark[] | null
}

async function readOutline(f: InFile): Promise<Mark[]> {
  const out: Mark[] = []
  const walk = async (items: Awaited<ReturnType<NonNullable<InFile['doc']>['getOutline']>>, level: number): Promise<void> => {
    for (const item of items ?? []) {
      let page = 1
      try {
        const dest = typeof item.dest === 'string' ? await f.doc!.getDestination(item.dest) : item.dest
        if (dest && typeof dest[0] === 'object' && dest[0]) page = (await f.doc!.getPageIndex(dest[0] as never)) + 1
        else if (dest && typeof dest[0] === 'number') page = dest[0] + 1
      } catch {
        page = 1
      }
      out.push({ id: Math.random().toString(36).slice(2), title: item.title, page, level })
      await walk(item.items, level + 1)
    }
  }
  await walk(await f.doc!.getOutline(), 0)
  return out
}

export const bookmarks: ToolDef<BookmarkOptions> = {
  id: 'bookmarks',
  name: 'Bookmarks',
  desc: 'Add, rename, reorder and nest the bookmarks (table of contents) that viewers show beside a PDF.',
  icon: 'bookmarks',
  cat: 'Edit',
  action: 'Save bookmarks',
  accept: PDF_ONLY,
  keywords: 'outline table of contents toc chapters navigation',
  defaults: { marks: null },
  Center: ({ files, options, set }) => {
    const f = files[0]
    useEffect(() => {
      if (f && !options.marks) void readOutline(f).then((marks) => set({ marks }))
    }, [f, options.marks, set])
    const marks = options.marks ?? []
    const update = (id: string, patch: Partial<Mark>): void => set({ marks: marks.map((m) => (m.id === id ? { ...m, ...patch } : m)) })
    const move = (i: number, by: number): void => {
      const list = [...marks]
      const [m] = list.splice(i, 1)
      list.splice(Math.max(0, Math.min(list.length, i + by)), 0, m)
      set({ marks: list })
    }
    return (
      <div className="marks">
        {!marks.length && <p className="muted center">{options.marks ? 'This PDF has no bookmarks yet. Add the first one.' : 'Reading the bookmarks…'}</p>}
        {marks.map((m, i) => (
          <div key={m.id} className="mark-row" style={{ paddingLeft: 10 + m.level * 22 }}>
            <Icon name={m.level ? 'subdirectory_arrow_right' : 'bookmark'} size={16} className="muted" />
            <TextInput value={m.title} onChange={(e) => update(m.id, { title: e.target.value })} />
            <span className="muted small">page</span>
            <NumberInput value={m.page} min={1} max={f?.pages ?? 1} width={70} onChange={(page) => update(m.id, { page })} />
            <IconButton icon="format_indent_decrease" label="Less nested" disabled={m.level === 0} onClick={() => update(m.id, { level: m.level - 1 })} />
            <IconButton icon="format_indent_increase" label="More nested" disabled={i === 0 || m.level > marks[i - 1].level} onClick={() => update(m.id, { level: m.level + 1 })} />
            <IconButton icon="arrow_upward" label="Up" disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon="arrow_downward" label="Down" disabled={i === marks.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon="delete" label="Delete" onClick={() => set({ marks: marks.filter((x) => x.id !== m.id) })} />
          </div>
        ))}
        <Button icon="bookmark_add" onClick={() => set({ marks: [...marks, { id: Math.random().toString(36).slice(2), title: `Bookmark ${marks.length + 1}`, page: Math.min(f?.pages ?? 1, (marks[marks.length - 1]?.page ?? 0) + 1), level: 0 }] })}>
          Add a bookmark
        </Button>
      </div>
    )
  },
  Options: ({ options }) => <p className="muted">{options.marks ? `${options.marks.length} bookmark${options.marks.length === 1 ? '' : 's'}. Indent them to nest chapters and sections.` : ''}</p>,
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : options.marks ? null : 'Reading…'),
  async run({ files, options }) {
    const { setOutline } = await import('../ops')
    const doc = await libDoc(files[0])
    const pages = doc.getPages()
    type Item = { title: string; page: PDFPage; children: Item[] }
    const root: Item[] = []
    const stack: { level: number; list: Item[] }[] = [{ level: -1, list: root }]
    for (const m of options.marks ?? []) {
      while (stack.length > 1 && stack[stack.length - 1].level >= m.level) stack.pop()
      const item: Item = { title: m.title || 'Untitled', page: pages[Math.max(0, Math.min(pages.length - 1, m.page - 1))], children: [] }
      stack[stack.length - 1].list.push(item)
      stack.push({ level: m.level, list: item.children })
    }
    await setOutline(doc, root)
    return [{ name: files[0].name, data: await savePdf(doc), note: `${(options.marks ?? []).length} bookmarks` }]
  }
}

/* ---------------- Attachments ---------------- */

interface AttachOptions {
  mode: 'add' | 'extract'
  adding: OpenedFile[]
}

export const attachments: ToolDef<AttachOptions> = {
  id: 'attachments',
  name: 'Attachments',
  desc: 'Attach files to a PDF (spreadsheets, sources, anything) or take out the ones it carries.',
  icon: 'attach_file',
  cat: 'Edit',
  action: 'Done',
  accept: PDF_ONLY,
  keywords: 'attach embed files extract embedded portfolio',
  defaults: { mode: 'add', adding: [] },
  Options: ({ options, set }) => (
    <>
      <Segmented value={options.mode} onChange={(mode) => set({ mode })} full options={[{ value: 'add', label: 'Attach files', icon: 'attach_file' }, { value: 'extract', label: 'Take them out', icon: 'download' }]} />
      {options.mode === 'add' ? (
        <>
          {options.adding.map((f) => (
            <div key={f.name} className="attach-row">
              <Icon name="draft" size={16} />
              <span className="ellipsis">{f.name}</span>
              <span className="muted small">{formatSize(f.bytes.length)}</span>
              <IconButton icon="close" label="Remove" className="small" onClick={() => set({ adding: options.adding.filter((x) => x !== f) })} />
            </div>
          ))}
          <Button icon="add" onClick={async () => set({ adding: [...options.adding, ...(await openFiles({ accept: ['*'], multiple: true }))] })}>
            Choose files to attach
          </Button>
        </>
      ) : (
        <p className="muted">Every file attached to the PDF is saved.</p>
      )}
    </>
  ),
  ready: ({ files, options }) => (!files.length ? 'Add a PDF.' : options.mode === 'add' && !options.adding.length ? 'Choose files to attach.' : null),
  async run({ files, options }) {
    const doc = await libDoc(files[0])
    if (options.mode === 'extract') {
      const list = doc.getAttachments()
      if (!list.length) throw new Error('This PDF has no attached files.')
      return list.map((a) => ({ name: a.name, data: (a as { data: Uint8Array }).data }))
    }
    for (const f of options.adding) await doc.attach(f.bytes, f.name, { mimeType: f.type || mimeOf(f.name), creationDate: new Date(), modificationDate: new Date(), description: f.name })
    return [{ name: files[0].name, data: await savePdf(doc), note: `${options.adding.length} file${options.adding.length === 1 ? '' : 's'} attached` }]
  }
}

