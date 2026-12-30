import { usePrefs } from './prefs'
import type { ThemeId } from './shared/api'

/* Dev Star Office (office/ in the repository): PDF tools, Sheets and Docs. The app serves it at
   https://office.devstar/ (app/Office.cs) and shows it in a window of its own (OfficeWindow). */

export const OFFICE_ORIGIN = 'https://office.devstar'
/** This window is the office's. */
export const IS_OFFICE = window.sonico.start.app === 'office'

/** A part of the office: one of its apps, or a PDF tool ("pdf/merge"). */
export type OfficePart = 'pdf' | 'sheets' | 'docs' | `pdf/${string}`

export const isOfficeUrl = (url: string): boolean => url === OFFICE_ORIGIN || url.startsWith(`${OFFICE_ORIGIN}/`)

/** The office's app for a file, by its name. */
export function officeAppFor(name: string): 'PDF' | 'Sheets' | 'Docs' | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  if (ext === 'pdf' || ext === 'pptx' || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return 'PDF'
  if (['xlsx', 'csv', 'tsv'].includes(ext)) return 'Sheets'
  if (['docx', 'md', 'txt', 'html', 'htm'].includes(ext)) return 'Docs'
  return null
}

/** The PDF tools of the office (office/src/pdf/tools), by their id. */
export const PDF_TOOLS: [string, string][] = [
  ['edit', 'Edit PDF'], ['sign', 'Sign PDF'], ['fill', 'Fill in forms'], ['redact', 'Redact PDF'],
  ['merge', 'Merge PDF'], ['split', 'Split PDF'], ['remove', 'Remove pages'], ['extract', 'Extract pages'], ['organize', 'Organize PDF'], ['rotate', 'Rotate PDF'],
  ['nup', 'Pages per sheet'], ['mix', 'Alternate & mix'], ['resize', 'Page size'], ['crop', 'Crop PDF'],
  ['compress', 'Compress PDF'], ['repair', 'Repair PDF'], ['ocr', 'OCR PDF'], ['grayscale', 'Grayscale PDF'], ['blank', 'Remove blank pages'], ['flatten', 'Flatten PDF'],
  ['pdf-to-word', 'PDF to Word'], ['pdf-to-excel', 'PDF to Excel'], ['pdf-to-ppt', 'PDF to PowerPoint'], ['pdf-to-jpg', 'PDF to images'], ['pdf-to-text', 'PDF to text'], ['pdf-to-pdfa', 'PDF to PDF/A'],
  ['word-to-pdf', 'Word to PDF'], ['excel-to-pdf', 'Excel to PDF'], ['pptx-to-pdf', 'PowerPoint to PDF'], ['jpg-to-pdf', 'Images to PDF'], ['html-to-pdf', 'Web page to PDF'], ['text-to-pdf', 'Markdown & text to PDF'], ['scan', 'Scan to PDF'],
  ['watermark', 'Watermark'], ['page-numbers', 'Page numbers'], ['header-footer', 'Header & footer'], ['metadata', 'Edit details'], ['bookmarks', 'Bookmarks'], ['attachments', 'Attachments'],
  ['protect', 'Protect PDF'], ['unlock', 'Unlock PDF'], ['compare', 'Compare PDF']
]

/** Opens Dev Star Office, or brings its window forward: at one of its parts, with files to open. */
export function openOffice(part: OfficePart | null = null, files: string[] = []): void {
  void window.sonico.office.open(files, part)
}

/** The theme this window shows. */
export function themeNow(): ThemeId {
  const { prefs, systemDark } = usePrefs.getState()
  return prefs.theme === 'system' ? (systemDark ? 'dark' : 'light') : prefs.theme
}

/** The office's address with this window's theme, so its first paint already has it. */
export function withTheme(url: string): string {
  if (!isOfficeUrl(url)) return url
  try {
    const u = new URL(url)
    u.searchParams.set('theme', themeNow())
    return u.toString()
  } catch {
    return url
  }
}
