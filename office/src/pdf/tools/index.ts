import { createElement, lazy, Suspense } from 'react'
import { Busy } from '../../shared/ui'
import type { EditorMode } from '../editor/Editor'
import type { Category, ToolDef, WorkspaceProps } from '../types'
import { compare } from './compare'
import { attachments, bookmarks, crop, flatten, headerFooter, metadata, pageNumbers, watermark } from './edit'
import { pdfToExcel, pdfToJpg, pdfToPdfa, pdfToPpt, pdfToText, pdfToWord } from './fromPdf'
import { blank, compress, grayscale, ocr, repair } from './optimize'
import { extract, merge, mix, nup, organize, remove, resize, rotate, split } from './organize'
import { protect, unlock } from './security'
import { excelToPdf, htmlToPdf, jpgToPdf, pptxToPdf, scan, textToPdf, wordToPdf } from './toPdf'

/* Every PDF tool, in the order the hub shows them. */

// The editor loads when it is first opened.
const EditorView = lazy(() => import('../editor/Editor').then((m) => ({ default: m.Editor })))

function editorTool(mode: EditorMode, t: { id: string; name: string; desc: string; icon: string; cat: Category; keywords: string }): ToolDef<Record<string, never>> {
  return {
    ...t,
    action: 'Open',
    accept: ['.pdf'],
    defaults: {},
    Workspace: (p: WorkspaceProps) => createElement(Suspense, { fallback: createElement(Busy, { text: 'Opening the editor…' }) }, createElement(EditorView, { ...p, mode }))
  }
}

export const edit = editorTool('edit', {
  id: 'edit',
  name: 'Edit PDF',
  desc: 'Add text, pictures, shapes, drawings, highlights, notes and links, or change the words already on the page.',
  icon: 'edit_document',
  cat: 'Edit',
  keywords: 'write type annotate change text add image picture draw highlight comment whiteout shape arrow stamp link'
})

export const fill = editorTool('fill', {
  id: 'fill',
  name: 'Fill in forms',
  desc: 'Type into a form’s fields and tick its boxes, or write anywhere on a PDF that has no fields.',
  icon: 'edit_square',
  cat: 'Edit',
  keywords: 'form fields acroform fill in tick checkbox application'
})

export const sign = editorTool('sign', {
  id: 'sign',
  name: 'Sign PDF',
  desc: 'Sign by typing, drawing or with a photo of your signature; add initials, the date and ticks.',
  icon: 'signature',
  cat: 'Security',
  keywords: 'signature esign initials autograph sign document'
})

export const redact = editorTool('redact', {
  id: 'redact',
  name: 'Redact PDF',
  desc: 'Black out words and areas for good: find names, emails or numbers and take them out of the file, not just hide them.',
  icon: 'visibility_off',
  cat: 'Security',
  keywords: 'black out censor hide remove private personal data gdpr anonymize'
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTool = ToolDef<any>

export const TOOLS: AnyTool[] = [
  // Organize
  merge,
  split,
  remove,
  extract,
  organize,
  rotate,
  nup,
  mix,
  resize,
  // Optimize
  compress,
  repair,
  ocr,
  grayscale,
  blank,
  // Convert to PDF
  jpgToPdf,
  wordToPdf,
  pptxToPdf,
  excelToPdf,
  htmlToPdf,
  textToPdf,
  scan,
  // Convert from PDF
  pdfToJpg,
  pdfToWord,
  pdfToPpt,
  pdfToExcel,
  pdfToText,
  pdfToPdfa,
  // Edit
  edit,
  fill,
  watermark,
  pageNumbers,
  headerFooter,
  crop,
  flatten,
  metadata,
  bookmarks,
  attachments,
  // Security
  unlock,
  protect,
  sign,
  redact,
  compare
]

export const TOOL_BY_ID: Record<string, AnyTool> = Object.fromEntries(TOOLS.map((t) => [t.id, t]))
