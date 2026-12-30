import type { PDFPage } from '@cantoo/pdf-lib'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type Tesseract from 'tesseract.js'
import { FontSet, PageFrame, pdflib, vendor } from './engine'

/* Reading text from pictures of pages (Tesseract, in its own worker). The engine is part of the
   office; the language data comes from jsDelivr the first time a language is used, then stays
   in the browser's storage. */

export const OCR_LANGS: { code: string; label: string }[] = [
  { code: 'eng', label: 'English' },
  { code: 'kat', label: 'Georgian' },
  { code: 'rus', label: 'Russian' },
  { code: 'ukr', label: 'Ukrainian' },
  { code: 'deu', label: 'German' },
  { code: 'fra', label: 'French' },
  { code: 'spa', label: 'Spanish' },
  { code: 'ita', label: 'Italian' },
  { code: 'por', label: 'Portuguese' },
  { code: 'nld', label: 'Dutch' },
  { code: 'pol', label: 'Polish' },
  { code: 'tur', label: 'Turkish' },
  { code: 'aze', label: 'Azerbaijani' },
  { code: 'hye', label: 'Armenian' },
  { code: 'ell', label: 'Greek' },
  { code: 'ara', label: 'Arabic' },
  { code: 'heb', label: 'Hebrew' },
  { code: 'hin', label: 'Hindi' },
  { code: 'chi_sim', label: 'Chinese (simplified)' },
  { code: 'jpn', label: 'Japanese' },
  { code: 'kor', label: 'Korean' }
]

let current: { langs: string; worker: Promise<Tesseract.Worker> } | null = null
let listener: ((status: string, progress: number) => void) | null = null

const STATUS: Record<string, string> = {
  'loading tesseract core': 'Starting the text reader',
  'initializing tesseract': 'Starting the text reader',
  'loading language traineddata': 'Downloading the language data (first time only)',
  'loading language traineddata (from cache)': 'Loading the language data',
  'initializing api': 'Starting the text reader',
  'recognizing text': 'Reading the text'
}

/** A text reader for these languages (one at a time; another set of languages replaces it). */
export async function ocrWorker(langs: string[], onStatus?: (text: string, progress: number) => void): Promise<Tesseract.Worker> {
  listener = onStatus ? (s, p) => onStatus(STATUS[s] ?? s, p) : null
  const key = langs.join('+')
  if (current?.langs !== key) {
    void current?.worker.then((w) => w.terminate()).catch(() => undefined)
    const { createWorker } = await import('tesseract.js')
    const worker = createWorker(langs, 1, {
      workerPath: vendor('ocr/worker.min.js'),
      corePath: vendor('ocr/tesseract-core-simd-lstm.js'),
      workerBlobURL: false,
      logger: (m) => listener?.(m.status, m.progress),
      errorHandler: () => undefined
    })
    current = { langs: key, worker }
    worker.catch(() => {
      if (current?.worker === worker) current = null
    })
  }
  try {
    return await current.worker
  } catch (e) {
    throw new Error(`The text reader could not start: ${(e as Error)?.message ?? e}. The language data needs an internet connection the first time.`)
  }
}

export interface OcrWord {
  text: string
  confidence: number
  /** Pixels of the picture read. */
  x0: number
  y0: number
  x1: number
  y1: number
  /** The baseline's height at the word's middle, in pixels; the line's height. */
  base: number
  lineHeight: number
}

export interface OcrResult {
  text: string
  words: OcrWord[]
  /** Lines with their words, for documents rebuilt from a scan. */
  lines: { text: string; x0: number; y0: number; x1: number; y1: number; words: OcrWord[] }[]
}

export async function recognize(worker: Tesseract.Worker, image: HTMLCanvasElement): Promise<OcrResult> {
  const { data } = await worker.recognize(image, {}, { blocks: true, text: true })
  const lines: OcrResult['lines'] = []
  const words: OcrWord[] = []
  for (const block of data.blocks ?? [])
    for (const para of block.paragraphs)
      for (const line of para.lines) {
        const lh = line.bbox.y1 - line.bbox.y0
        const b = line.baseline
        const list: OcrWord[] = line.words
          .filter((w) => w.text.trim())
          .map((w) => {
            const mid = (w.bbox.x0 + w.bbox.x1) / 2
            const base = b && b.x1 !== b.x0 ? b.y0 + ((b.y1 - b.y0) * (mid - b.x0)) / (b.x1 - b.x0) : w.bbox.y1
            return { text: w.text, confidence: w.confidence, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, base: Math.min(Math.max(base, w.bbox.y0), w.bbox.y1 + lh * 0.3), lineHeight: lh }
          })
        words.push(...list)
        if (list.length) lines.push({ text: line.text.trim(), x0: line.bbox.x0, y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1, words: list })
      }
  return { text: data.text, words, lines }
}

/** Puts the words read on the page as invisible text, so the page can be searched and copied. `scale` is pixels per point. */
export async function addTextLayer(page: PDFPage, words: OcrWord[], scale: number, fonts: FontSet): Promise<void> {
  const lib = await pdflib()
  const frame = new PageFrame(page)
  const black = lib.rgb(0, 0, 0)
  page.pushOperators(lib.pushGraphicsState(), lib.setTextRenderingMode(lib.TextRenderingMode.Invisible))
  for (const w of words) {
    if (w.confidence < 15) continue
    const left = w.x0 / scale
    const width = (w.x1 - w.x0) / scale
    const size = Math.max(3, (w.lineHeight / scale) * 0.78)
    const natural = await fonts.width(w.text, size, 'sans')
    const squeeze = natural > 0 ? Math.max(10, Math.min(400, (width / natural) * 100)) : 100
    const p = frame.point(left, w.base / scale)
    page.pushOperators(lib.setCharacterSqueeze(squeeze))
    await fonts.draw(page, w.text, { x: p.x, y: p.y, size, font: 'sans', color: black, angle: frame.angle(0) })
  }
  page.pushOperators(lib.setCharacterSqueeze(100), lib.popGraphicsState())
}

/** Does the page already have text (not only a picture)? */
export async function pageHasText(doc: PDFDocumentProxy, n: number): Promise<boolean> {
  const page = await doc.getPage(n)
  const content = await page.getTextContent()
  let chars = 0
  for (const item of content.items) if ('str' in item) chars += item.str.replace(/\s+/g, '').length
  return chars > 12
}
