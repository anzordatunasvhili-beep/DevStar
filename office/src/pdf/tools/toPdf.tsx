import { useEffect, useRef, useState } from 'react'
import { openFiles } from '../../shared/files'
import { Icon } from '../../shared/Icon'
import { inDevStar, printToPdf, type PdfJob } from '../../shared/native'
import { Button, Field, IconButton, NumberInput, Segmented, Select, TextInput, Toggle } from '../../shared/ui'
import { docxToHtml, sheetToHtml, textToHtml, type TextLook } from '../convert/html'
import { pptxToHtml } from '../convert/pptx'
import { canvasBlob, newPdf, PAPER, savePdf } from '../engine'
import { embedPicture, outName } from '../ops'
import type { Output, ToolContext, ToolDef } from '../types'

/* Pictures, Word, Excel, PowerPoint, web pages, Markdown and the camera, into PDFs. */

const IMAGES = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.svg']

/** A note shown when the office is opened outside Dev Star (printing needs Dev Star's engine). */
function NativeNote(): React.JSX.Element | null {
  const [ok, setOk] = useState(true)
  useEffect(() => void inDevStar().then(setOk), [])
  return ok ? null : <p className="warn-text small">Outside Dev Star this opens the print dialog: choose “Save as PDF” there.</p>
}

/* ---------------- Pictures ---------------- */

interface ImageOptions {
  orientation: 'auto' | 'portrait' | 'landscape'
  size: 'fit' | 'A4' | 'Letter'
  margin: 'none' | 'small' | 'big'
  each: boolean
}

export const jpgToPdf: ToolDef<ImageOptions> = {
  id: 'jpg-to-pdf',
  name: 'Images to PDF',
  desc: 'Turn JPG, PNG and other pictures into a PDF, one picture per page.',
  icon: 'image',
  cat: 'Convert to PDF',
  action: 'Make PDF',
  accept: IMAGES,
  multiple: true,
  keywords: 'jpg png photo picture image convert',
  defaults: { orientation: 'auto', size: 'A4', margin: 'none', each: false },
  Options: ({ options, set, files }) => (
    <>
      <Field label="Page size">
        <Segmented value={options.size} onChange={(size) => set({ size })} full options={[{ value: 'A4', label: 'A4' }, { value: 'Letter', label: 'Letter' }, { value: 'fit', label: 'Same as picture' }]} />
      </Field>
      {options.size !== 'fit' && (
        <Field label="Orientation">
          <Segmented value={options.orientation} onChange={(orientation) => set({ orientation })} full options={[{ value: 'auto', label: 'Auto' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} />
        </Field>
      )}
      <Field label="Margin">
        <Segmented value={options.margin} onChange={(margin) => set({ margin })} full options={[{ value: 'none', label: 'None' }, { value: 'small', label: 'Small' }, { value: 'big', label: 'Big' }]} />
      </Field>
      {files.length > 1 && <Toggle label="A separate PDF for each picture" value={options.each} onChange={(each) => set({ each })} />}
    </>
  ),
  async run({ files, options }, progress) {
    const margin = { none: 0, small: 20, big: 50 }[options.margin]
    const outputs: Output[] = []
    let doc = await newPdf()
    for (const [i, f] of files.entries()) {
      progress(i / files.length, f.name)
      const { image, width, height } = await embedPicture(doc, f.bytes, f.name)
      let W: number
      let H: number
      if (options.size === 'fit') {
        // The picture at 96 dpi, kept within a large poster.
        const s = Math.min(0.75, 1600 / Math.max(width, height))
        W = width * s + 2 * margin
        H = height * s + 2 * margin
      } else {
        const [a, b] = PAPER[options.size]
        const landscape = options.orientation === 'landscape' || (options.orientation === 'auto' && width > height)
        ;[W, H] = landscape ? [b, a] : [a, b]
      }
      const s = Math.min((W - 2 * margin) / width, (H - 2 * margin) / height)
      const page = doc.addPage([W, H])
      page.drawImage(image, { x: (W - width * s) / 2, y: (H - height * s) / 2, width: width * s, height: height * s })
      if (options.each) {
        outputs.push({ name: outName(f.name, '', 'pdf'), data: await savePdf(doc) })
        doc = await newPdf()
      }
    }
    if (!options.each) outputs.push({ name: files.length === 1 ? outName(files[0].name, '', 'pdf') : 'images.pdf', data: await savePdf(doc), note: `${files.length} page${files.length === 1 ? '' : 's'}` })
    return outputs
  }
}

/* ---------------- Office files through Chromium's printing ---------------- */

async function printAll(files: { name: string; bytes: Uint8Array }[], progress: (v: number, t?: string) => void, toHtml: (f: { name: string; bytes: Uint8Array }) => Promise<string>, job: Omit<PdfJob, 'html'> = {}): Promise<Output[]> {
  const outputs: Output[] = []
  for (const [i, f] of files.entries()) {
    progress(i / files.length, `${f.name}: laying out pages`)
    const html = await toHtml(f)
    progress((i + 0.5) / files.length, `${f.name}: making the PDF`)
    const pdf = await printToPdf({ html, preferCss: true, background: true, margin: { top: 0, right: 0, bottom: 0, left: 0 }, ...job })
    outputs.push({ name: outName(f.name, '', 'pdf'), data: pdf })
  }
  return outputs
}

export const wordToPdf: ToolDef<Record<string, never>> = {
  id: 'word-to-pdf',
  name: 'Word to PDF',
  desc: 'Turn Word documents (.docx) into PDFs that look the same and keep their text.',
  icon: 'description',
  cat: 'Convert to PDF',
  action: 'Convert',
  accept: ['.docx'],
  multiple: true,
  keywords: 'docx doc document convert',
  defaults: {},
  Options: () => (
    <>
      <p className="muted">Fonts, tables, pictures and page sizes come from the document. Fonts not on this computer are replaced by similar ones.</p>
      <NativeNote />
    </>
  ),
  run: ({ files }, progress) => printAll(files, progress, (f) => docxToHtml(f.bytes))
}

interface SheetOptions {
  landscape: boolean
  fit: boolean
  grid: boolean
  sheets: 'all' | 'first'
  paper: string
}

export const excelToPdf: ToolDef<SheetOptions> = {
  id: 'excel-to-pdf',
  name: 'Excel to PDF',
  desc: 'Turn spreadsheets (.xlsx, .csv) into PDFs, wide sheets scaled to fit.',
  icon: 'table_chart',
  cat: 'Convert to PDF',
  action: 'Convert',
  accept: ['.xlsx', '.csv'],
  multiple: true,
  keywords: 'xlsx xls spreadsheet sheet csv convert',
  defaults: { landscape: false, fit: true, grid: false, sheets: 'all', paper: 'A4' },
  Options: ({ options, set }) => (
    <>
      <Field label="Paper">
        <Segmented value={options.paper} onChange={(paper) => set({ paper })} full options={['A4', 'Letter', 'A3', 'Legal'].map((v) => ({ value: v, label: v }))} />
      </Field>
      <Field label="Orientation">
        <Segmented value={options.landscape ? 'l' : 'p'} onChange={(v) => set({ landscape: v === 'l' })} full options={[{ value: 'p', label: 'Portrait' }, { value: 'l', label: 'Landscape' }]} />
      </Field>
      <Field label="Sheets">
        <Segmented value={options.sheets} onChange={(sheets) => set({ sheets })} full options={[{ value: 'all', label: 'All sheets' }, { value: 'first', label: 'First sheet' }]} />
      </Field>
      <Toggle label="Fit to page width" hint="Wide sheets are shrunk rather than cut." value={options.fit} onChange={(fit) => set({ fit })} />
      <Toggle label="Show gridlines" value={options.grid} onChange={(grid) => set({ grid })} />
      <NativeNote />
    </>
  ),
  run: ({ files, options }, progress) => printAll(files, progress, (f) => sheetToHtml(f.bytes, f.name, options))
}

export const pptxToPdf: ToolDef<Record<string, never>> = {
  id: 'pptx-to-pdf',
  name: 'PowerPoint to PDF',
  desc: 'Turn presentations (.pptx) into PDFs, one slide per page.',
  icon: 'slideshow',
  cat: 'Convert to PDF',
  action: 'Convert',
  accept: ['.pptx'],
  multiple: true,
  keywords: 'ppt pptx slides presentation convert',
  defaults: {},
  Options: () => (
    <>
      <p className="muted">Text, shapes, pictures, tables and backgrounds are kept. Charts, SmartArt, videos and animations are left out.</p>
      <NativeNote />
    </>
  ),
  run: ({ files }, progress) => printAll(files, progress, async (f) => (await pptxToHtml(f.bytes)).html)
}

/* ---------------- Web pages ---------------- */

interface HtmlOptions {
  source: 'url' | 'code'
  url: string
  code: string
  paper: string
  landscape: boolean
  margin: number
  background: boolean
  file: string
}

export const htmlToPdf: ToolDef<HtmlOptions> = {
  id: 'html-to-pdf',
  name: 'Web page to PDF',
  desc: 'Save a web page, or your own HTML, as a PDF.',
  icon: 'language',
  cat: 'Convert to PDF',
  action: 'Make PDF',
  accept: ['.html', '.htm'],
  noInput: true,
  keywords: 'html url website web page link save',
  defaults: { source: 'url', url: '', code: '', paper: 'A4', landscape: false, margin: 10, background: true, file: '' },
  Center: (ctx) => <HtmlSource {...ctx} />,
  Options: ({ options, set }) => (
    <>
      <Field label="Paper">
        <Segmented value={options.paper} onChange={(paper) => set({ paper })} full options={['A4', 'Letter', 'A3', 'Legal'].map((v) => ({ value: v, label: v }))} />
      </Field>
      <Field label="Orientation">
        <Segmented value={options.landscape ? 'l' : 'p'} onChange={(v) => set({ landscape: v === 'l' })} full options={[{ value: 'p', label: 'Portrait' }, { value: 'l', label: 'Landscape' }]} />
      </Field>
      <Field label="Margin" row>
        <NumberInput value={options.margin} min={0} max={40} suffix="mm" onChange={(margin) => set({ margin })} />
      </Field>
      <Toggle label="Background colours and pictures" value={options.background} onChange={(background) => set({ background })} />
      <NativeNote />
    </>
  ),
  ready: ({ options }) => (options.source === 'url' ? (/^\s*(https?:\/\/)?[\w-]+(\.[\w-]+)+/i.test(options.url) ? null : 'Enter a web address.') : options.code.trim() ? null : 'Paste some HTML.'),
  async run({ options }, progress) {
    progress(0.1, options.source === 'url' ? 'Opening the page' : 'Laying out')
    const mm = 1 / 25.4
    const [w, h] = PAPER[options.paper]
    const paper = options.landscape ? { width: h / 72, height: w / 72 } : { width: w / 72, height: h / 72 }
    const m = options.margin * mm
    const url = options.url.trim()
    const job: PdfJob = { paper, margin: { top: m, right: m, bottom: m, left: m }, background: options.background, preferCss: false, wait: 1200 }
    const pdf = options.source === 'url' ? await printToPdf({ ...job, url: /^https?:\/\//i.test(url) ? url : `https://${url}` }) : await printToPdf({ ...job, html: options.code })
    const name = options.source === 'url' ? `${new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')}.pdf` : options.file ? outName(options.file, '', 'pdf') : 'page.pdf'
    return [{ name, data: pdf }]
  }
}

/** Where the page comes from: an address, or HTML typed or opened, also an HTML file given to the tool. */
function HtmlSource({ files, setFiles, options, set }: ToolContext<HtmlOptions>): React.JSX.Element {
  useEffect(() => {
    const f = files.find((x) => /\.html?$/i.test(x.name))
    if (!f) return
    set({ source: 'code', code: new TextDecoder().decode(f.bytes), file: f.name })
    setFiles([])
  }, [files, set, setFiles])
  return (
    <div className="html-src">
      <Segmented value={options.source} onChange={(source) => set({ source })} options={[{ value: 'url', label: 'A web address', icon: 'link' }, { value: 'code', label: 'HTML', icon: 'code' }]} />
      {options.source === 'url' ? (
        <div className="html-url">
          <Icon name="public" size={20} className="muted" />
          <TextInput value={options.url} autoFocus placeholder="https://example.com" onChange={(e) => set({ url: e.target.value })} />
        </div>
      ) : (
        <>
          <textarea className="text-input html-code mono" value={options.code} spellCheck={false} placeholder="<h1>Hello</h1>" onChange={(e) => set({ code: e.target.value })} />
          <Button
            small
            icon="upload_file"
            onClick={async () => {
              const [f] = await openFiles({ accept: ['.html', '.htm'] })
              if (f) set({ code: new TextDecoder().decode(f.bytes), file: f.name })
            }}
          >
            Open an HTML file
          </Button>
        </>
      )}
    </div>
  )
}

/* ---------------- Markdown and text ---------------- */

interface TextOptions {
  look: TextLook
  paper: string
  margin: number
}

export const textToPdf: ToolDef<TextOptions> = {
  id: 'text-to-pdf',
  name: 'Markdown & text to PDF',
  desc: 'Turn Markdown (.md) and plain text (.txt) into neat PDFs.',
  icon: 'markdown',
  cat: 'Convert to PDF',
  action: 'Convert',
  accept: ['.md', '.markdown', '.txt'],
  multiple: true,
  keywords: 'md markdown txt text notes readme',
  defaults: { look: 'clean', paper: 'A4', margin: 20 },
  Options: ({ options, set }) => (
    <>
      <Field label="Look">
        <Segmented value={options.look} onChange={(look) => set({ look })} full options={[{ value: 'clean', label: 'Clean' }, { value: 'document', label: 'Book' }, { value: 'code', label: 'Code' }]} />
      </Field>
      <Field label="Paper">
        <Segmented value={options.paper} onChange={(paper) => set({ paper })} full options={['A4', 'Letter', 'A5'].map((v) => ({ value: v, label: v }))} />
      </Field>
      <Field label="Margin" row>
        <NumberInput value={options.margin} min={5} max={40} suffix="mm" onChange={(margin) => set({ margin })} />
      </Field>
      <NativeNote />
    </>
  ),
  run: ({ files, options }, progress) => printAll(files, progress, (f) => textToHtml(new TextDecoder().decode(f.bytes), f.name, options))
}

/* ---------------- Scan with the camera ---------------- */

type Filter = 'color' | 'document' | 'gray' | 'bw'
interface Shot {
  id: string
  url: string
  blob: Blob
  w: number
  h: number
  rotation: number
}
interface ScanOptions {
  shots: Shot[]
  filter: Filter
  size: 'fit' | 'A4' | 'Letter'
}

/** A picture with a document look: levels stretched, greys or black and white. */
async function applyFilter(blob: Blob, filter: Filter, rotation: number): Promise<{ blob: Blob; w: number; h: number }> {
  const bmp = await createImageBitmap(blob)
  const turned = rotation % 180 !== 0
  const c = document.createElement('canvas')
  c.width = turned ? bmp.height : bmp.width
  c.height = turned ? bmp.width : bmp.height
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (filter !== 'color') {
    const img = ctx.getImageData(0, 0, c.width, c.height)
    const d = img.data
    // Levels from the darkest and lightest 2% of the picture.
    const hist = new Uint32Array(256)
    for (let i = 0; i < d.length; i += 4) hist[Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114)]++
    const total = d.length / 4
    let lo = 0
    let hi = 255
    for (let acc = 0; lo < 255 && (acc += hist[lo]) < total * 0.02; ) lo++
    for (let acc = 0; hi > 0 && (acc += hist[hi]) < total * 0.02; ) hi--
    const span = Math.max(1, hi - lo)
    for (let i = 0; i < d.length; i += 4) {
      if (filter === 'document') {
        for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, ((d[i + k] - lo) * 255) / span))
        continue
      }
      const g = Math.max(0, Math.min(255, ((d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 - lo) * 255) / span))
      const v = filter === 'bw' ? (g > 150 ? 255 : 0) : g
      d[i] = d[i + 1] = d[i + 2] = v
    }
    ctx.putImageData(img, 0, 0)
  }
  const out = await canvasBlob(c, 'image/jpeg', filter === 'bw' ? 0.8 : 0.88)
  const result = { blob: out, w: c.width, h: c.height }
  c.width = c.height = 0
  bmp.close()
  return result
}

function ScanCenter({ options, set }: { options: ScanOptions; set(p: Partial<ScanOptions>): void }): React.JSX.Element {
  const video = useRef<HTMLVideoElement>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const shots = useRef(options.shots)
  shots.current = options.shots

  useEffect(() => {
    let live = true
    let got: MediaStream | null = null
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false })
      .then((s) => {
        if (!live) return s.getTracks().forEach((t) => t.stop())
        got = s
        setStream(s)
      })
      .catch((e: Error) => setError(e.name === 'NotAllowedError' ? 'The camera is not allowed. Allow it in the address bar, or add photos instead.' : 'No camera was found. You can add photos instead.'))
    return () => {
      live = false
      got?.getTracks().forEach((t) => t.stop())
    }
  }, [])

  useEffect(() => {
    if (video.current && stream) video.current.srcObject = stream
  }, [stream])

  const add = (list: Shot[]): void => set({ shots: [...shots.current, ...list] })

  const capture = async (): Promise<void> => {
    const v = video.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0)
    const blob = await canvasBlob(c, 'image/jpeg', 0.92)
    setFlash(true)
    setTimeout(() => setFlash(false), 150)
    add([{ id: Math.random().toString(36).slice(2), url: URL.createObjectURL(blob), blob, w: c.width, h: c.height, rotation: 0 }])
  }

  const photos = async (): Promise<void> => {
    const files = await openFiles({ accept: ['.jpg', '.jpeg', '.png', '.webp'], multiple: true })
    add(
      await Promise.all(
        files.map(async (f) => {
          const blob = new Blob([f.bytes as BlobPart], { type: f.type || 'image/jpeg' })
          const bmp = await createImageBitmap(blob)
          const shot = { id: Math.random().toString(36).slice(2), url: URL.createObjectURL(blob), blob, w: bmp.width, h: bmp.height, rotation: 0 }
          bmp.close()
          return shot
        })
      )
    )
  }

  return (
    <div className="scan">
      <div className={`scan-view ${flash ? 'flash' : ''}`}>
        {stream ? <video ref={video} autoPlay playsInline muted /> : <div className="scan-none muted">{error ?? 'Starting the camera…'}</div>}
        <div className="scan-controls">
          <Button icon="add_photo_alternate" onClick={() => void photos()}>
            Add photos
          </Button>
          <button className="shutter" disabled={!stream} aria-label="Take a picture" onClick={() => void capture()}>
            <span />
          </button>
          <span className="scan-count">{options.shots.length ? `${options.shots.length} page${options.shots.length === 1 ? '' : 's'}` : ''}</span>
        </div>
      </div>
      {options.shots.length > 0 && (
        <div className="scan-shots">
          {options.shots.map((s, i) => (
            <div key={s.id} className="scan-shot">
              <img src={s.url} alt="" style={{ transform: `rotate(${s.rotation}deg)` }} />
              <span className="scan-num">{i + 1}</span>
              <div className="page-tools">
                <IconButton icon="rotate_right" label="Turn" className="small" onClick={() => set({ shots: options.shots.map((x) => (x.id === s.id ? { ...x, rotation: (x.rotation + 90) % 360 } : x)) })} />
                <IconButton icon="delete" label="Delete" className="small" onClick={() => set({ shots: options.shots.filter((x) => x.id !== s.id) })} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export const scan: ToolDef<ScanOptions> = {
  id: 'scan',
  name: 'Scan to PDF',
  desc: 'Photograph paper documents with the camera and make a clean PDF of them.',
  icon: 'photo_camera',
  cat: 'Convert to PDF',
  action: 'Make PDF',
  accept: ['.jpg', '.jpeg', '.png'],
  noInput: true,
  keywords: 'camera webcam scanner photo paper document capture',
  defaults: { shots: [], filter: 'document', size: 'A4' },
  Center: ({ options, set }) => <ScanCenter options={options} set={set} />,
  Options: ({ options, set }) => (
    <>
      <Field label="Look">
        <Select
          value={options.filter}
          onChange={(filter) => set({ filter })}
          options={[
            { value: 'document', label: 'Document (brighter, sharper)' },
            { value: 'gray', label: 'Greyscale' },
            { value: 'bw', label: 'Black and white' },
            { value: 'color', label: 'Original colours' }
          ]}
        />
      </Field>
      <Field label="Page size">
        <Segmented value={options.size} onChange={(size) => set({ size })} full options={[{ value: 'A4', label: 'A4' }, { value: 'Letter', label: 'Letter' }, { value: 'fit', label: 'As taken' }]} />
      </Field>
      <p className="muted small">Hold the page flat in good light. Take as many pages as you need; turn or delete them below the camera.</p>
    </>
  ),
  ready: ({ options }) => (options.shots.length ? null : 'Take a picture of a page first.'),
  async run({ options }, progress) {
    const doc = await newPdf()
    for (const [i, s] of options.shots.entries()) {
      progress(i / options.shots.length, `Page ${i + 1}`)
      const f = await applyFilter(s.blob, options.filter, s.rotation)
      const bytes = new Uint8Array(await f.blob.arrayBuffer())
      const image = await doc.embedJpg(bytes)
      let [W, H] = options.size === 'fit' ? [f.w * 0.5, f.h * 0.5] : PAPER[options.size]
      if (options.size !== 'fit' && f.w > f.h) [W, H] = [H, W]
      const sc = Math.min(W / f.w, H / f.h)
      doc.addPage([W, H]).drawImage(image, { x: (W - f.w * sc) / 2, y: (H - f.h * sc) / 2, width: f.w * sc, height: f.h * sc })
    }
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '-')
    return [{ name: `Scan ${stamp}.pdf`, data: await savePdf(doc), note: `${options.shots.length} page${options.shots.length === 1 ? '' : 's'}` }]
  }
}

