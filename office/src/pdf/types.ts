import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { FileRef } from '../shared/files'

/** A file given to a PDF tool. PDFs are opened for their pages and pictures. */
export interface InFile {
  id: string
  name: string
  bytes: Uint8Array
  kind: 'pdf' | 'image' | 'other'
  /** PDFs: the page count, the document as PDF.js shows it, and its password if it has one. */
  pages?: number
  doc?: PDFDocumentProxy
  password?: string
  handle?: FileRef
  /** A PDF that could not be opened (only Repair takes it). */
  broken?: string
}

/** What a tool made. */
export interface Output {
  name: string
  data: Uint8Array | Blob
  /** A line under it, e.g. "62% smaller". */
  note?: string
}

export type Progress = (done: number, text?: string) => void

export type Category = 'Organize' | 'Optimize' | 'Convert to PDF' | 'Convert from PDF' | 'Edit' | 'Security'

export const CATEGORY_COLOR: Record<Category, string> = {
  Organize: '#e5542e',
  Optimize: '#16a34a',
  'Convert to PDF': '#2563eb',
  'Convert from PDF': '#d97706',
  Edit: '#9333ea',
  Security: '#0f766e'
}

/** One page of a result being put together (Organize): which file, which page, turned how far. */
export interface PagePick {
  key: string
  file: string
  /** 1-based; 0 is a blank page. */
  page: number
  rotation: number
}

export interface ToolContext<O> {
  files: InFile[]
  setFiles(files: InFile[]): void
  addFiles(): Promise<void>
  options: O
  set(patch: Partial<O>): void
}

export interface WorkspaceProps {
  files: InFile[]
  setFiles(files: InFile[]): void
  addFiles(): Promise<void>
  done(outputs: Output[]): void
  back(): void
  /** While there is work not saved: what to say if the person leaves (null when there is none). */
  setGuard?(guard: (() => string) | null): void
}

export interface ToolDef<O = Record<string, unknown>> {
  id: string
  name: string
  desc: string
  icon: string
  cat: Category
  /** What the big button says. */
  action: string
  accept: string[]
  multiple?: boolean
  /** Fewest files it needs. */
  min?: number
  /** Works without files (a web address, the camera). */
  noInput?: boolean
  defaults: O
  /** The settings on the right. */
  Options?: (p: ToolContext<O>) => React.JSX.Element | null
  /** The middle: the files (default) or the pages. */
  Center?: (p: ToolContext<O>) => React.JSX.Element | null
  /** Why it cannot run yet, or null. */
  ready?(p: ToolContext<O>): string | null
  run?(p: ToolContext<O>, progress: Progress): Promise<Output[]>
  /** A tool with a whole screen of its own (Edit, Sign…). */
  Workspace?: (p: WorkspaceProps) => React.JSX.Element
  /** Words people may search for. */
  keywords?: string
}
