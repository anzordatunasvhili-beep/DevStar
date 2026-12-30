/* What a document is besides its text: the paper, its margins, header and footer, and the look of
   body text and headings (Word's Normal and Heading styles). Sizes are in points. */

export interface Margins {
  top: number
  right: number
  bottom: number
  left: number
}

export interface PageSetup {
  /** The paper as it lies: wider than tall when landscape. */
  width: number
  height: number
  margin: Margins
  header: string
  footer: string
  pageNumbers: boolean
}

export interface TextLook {
  font: string
  size: number
  color: string
  bold: boolean
  italic: boolean
  /** Space before and after paragraphs. */
  before: number
  after: number
  /** Line spacing, as a multiple. */
  line: number
}

export type StyleKey = 'body' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
export type DocStyles = Record<StyleKey, TextLook>

export const PX = 96 / 72

/** Word's line spacing is a multiple of the font's own line height, about 1.15 of its size: CSS's is of
    the size. Multiples here are Word's. */
export const LH = 1.15
export const cssLine = (multiple: number): number => Math.round(multiple * LH * 1000) / 1000

export const PAPERS = {
  A4: [595.3, 841.9],
  Letter: [612, 792],
  Legal: [612, 1008],
  A5: [419.5, 595.3],
  A3: [841.9, 1190.6]
} as const
export type PaperName = keyof typeof PAPERS

export function paperOf(p: PageSetup): { name: PaperName | 'Custom'; landscape: boolean } {
  const landscape = p.width > p.height
  const short = Math.min(p.width, p.height)
  const long = Math.max(p.width, p.height)
  for (const [name, [w, h]] of Object.entries(PAPERS)) if (Math.abs(w - short) < 3 && Math.abs(h - long) < 3) return { name: name as PaperName, landscape }
  return { name: 'Custom', landscape }
}

export function withPaper(p: PageSetup, name: PaperName, landscape: boolean): PageSetup {
  const [w, h] = PAPERS[name]
  return { ...p, width: landscape ? h : w, height: landscape ? w : h }
}

export const MARGINS: Record<string, Margins> = {
  Normal: { top: 72, right: 72, bottom: 72, left: 72 },
  Narrow: { top: 36, right: 36, bottom: 36, left: 36 },
  Moderate: { top: 72, right: 54, bottom: 72, left: 54 },
  Wide: { top: 72, right: 144, bottom: 72, left: 144 }
}

export function defaultPage(): PageSetup {
  const letter = /^(en-(us|ca|ph)|es-(us|mx|co|ve|cl)|fr-ca)$/i.test(navigator.language)
  const [width, height] = PAPERS[letter ? 'Letter' : 'A4']
  return { width, height, margin: { ...MARGINS.Normal }, header: '', footer: '', pageNumbers: false }
}

const look = (size: number, o: Partial<TextLook> = {}): TextLook => ({ font: 'Calibri', size, color: '#1f1f1f', bold: true, italic: false, before: 0, after: 6, line: 1, ...o })

export function defaultStyles(): DocStyles {
  return {
    body: look(11, { bold: false, after: 8, line: 1.15 }),
    h1: look(20, { before: 20, after: 8, color: '#161616' }),
    h2: look(16, { before: 16, after: 6, color: '#161616' }),
    h3: look(13.5, { before: 14, after: 4 }),
    h4: look(12, { before: 12, after: 4 }),
    h5: look(11, { before: 10, after: 2 }),
    h6: look(11, { before: 10, after: 2, italic: true, color: '#444444' })
  }
}

/* ---------------- Fonts ---------------- */

const SERIF = ['times new roman', 'georgia', 'cambria', 'garamond', 'book antiqua', 'palatino linotype', 'constantia', 'sylfaen', 'bookman old style', 'century', 'baskerville old face', 'noto serif']
const MONO = ['consolas', 'courier new', 'lucida console', 'cascadia code', 'cascadia mono', 'jetbrains mono', 'courier']

/** Fonts every Windows computer has, for the font list. */
export const FONTS = ['Calibri', 'Arial', 'Segoe UI', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Candara', 'Corbel', 'Times New Roman', 'Georgia', 'Cambria', 'Constantia', 'Sylfaen', 'Courier New', 'Consolas']

/** A CSS font list for a font, with a fallback of the same kind when it is not on this computer. */
export function fontStack(name: string): string {
  const n = name.replace(/["']/g, '').trim()
  const low = n.toLowerCase()
  const q = /[^a-z0-9-]/i.test(n) ? `"${n}"` : n
  if (MONO.includes(low)) return `${q}, Consolas, "Courier New", monospace`
  if (SERIF.includes(low)) return `${q}, Cambria, Georgia, serif`
  return `${q}, Calibri, Carlito, "Segoe UI", Arial, sans-serif`
}

/** The font a CSS font list starts with. */
export const firstFont = (stack: string | null | undefined): string => (stack ?? '').split(',')[0].replace(/["']/g, '').trim()

/* ---------------- The look of a document ---------------- */

const block = (l: TextLook): string =>
  `font-family: ${fontStack(l.font)}; font-size: ${l.size}pt; color: ${l.color}; font-weight: ${l.bold ? 700 : 400}; font-style: ${l.italic ? 'italic' : 'normal'}; line-height: ${cssLine(l.line)}; margin: ${l.before}pt 0 ${l.after}pt;`

/** CSS for a document's content under `scope`: the same in the editor, in print and in PDFs. */
export function docCss(s: DocStyles, scope: string): string {
  const b = s.body
  const heads = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const).map((h) => `${scope} ${h} { ${block(s[h])} letter-spacing: ${s[h].size >= 16 ? '-0.01em' : '0'}; break-after: avoid; }`).join('\n')
  return `
${scope} { font-family: ${fontStack(b.font)}; font-size: ${b.size}pt; color: ${b.color}; line-height: ${cssLine(b.line)}; font-weight: ${b.bold ? 700 : 400}; font-style: ${b.italic ? 'italic' : 'normal'}; overflow-wrap: break-word; }
${scope} p { margin: ${b.before}pt 0 ${b.after}pt; }
${heads}
${scope} h1:first-child, ${scope} h2:first-child, ${scope} h3:first-child { margin-top: 0; }
${scope} strong { font-weight: 700; }
${scope} ul, ${scope} ol { margin: 0 0 ${b.after}pt; padding-left: 26pt; }
${scope} li { margin: 0 0 2pt; }
${scope} li > p { margin: 0; }
${scope} li > ul, ${scope} li > ol { margin: 2pt 0 0; }
${scope} ul { list-style-type: disc; }
${scope} ul ul { list-style-type: circle; }
${scope} ul ul ul { list-style-type: square; }
${scope} ul[data-type='taskList'] { list-style: none; padding-left: 2pt; }
${scope} li[data-type='taskItem'] { display: flex; align-items: flex-start; gap: 7pt; }
${scope} li[data-type='taskItem'] > label { flex: 0 0 auto; user-select: none; line-height: inherit; }
${scope} li[data-type='taskItem'] > label input { margin: 0.28em 0 0; width: 1em; height: 1em; accent-color: #1d57d1; }
${scope} li[data-type='taskItem'] > div { flex: 1; min-width: 0; }
${scope} li[data-type='taskItem'][data-checked='true'] > div { color: #777; text-decoration: line-through; }
${scope} blockquote { margin: 0 0 ${b.after}pt; padding: 1pt 0 1pt 12pt; border-left: 3px solid #cfd3d9; color: #4a4a4a; }
${scope} blockquote p:last-child { margin-bottom: 0; }
${scope} pre { margin: 0 0 ${b.after}pt; padding: 8pt 10pt; border-radius: 5px; background: #f4f5f7; font-family: Consolas, "Courier New", monospace; font-size: 0.88em; line-height: 1.45; white-space: pre-wrap; }
${scope} code { font-family: Consolas, "Courier New", monospace; font-size: 0.9em; background: #f1f2f4; padding: 0.05em 0.3em; border-radius: 3px; }
${scope} pre code { background: none; padding: 0; font-size: inherit; }
${scope} a { color: #1d57d1; text-decoration: underline; }
${scope} hr { border: 0; border-top: 1px solid #c4c8ce; margin: 12pt 0; }
${scope} mark { color: inherit; border-radius: 1px; padding: 0 0.04em; }
${scope} img { max-width: 100%; height: auto; vertical-align: bottom; }
${scope} table { border-collapse: collapse; margin: 0 0 ${b.after}pt; width: 100%; table-layout: fixed; }
${scope} td, ${scope} th { border: 1px solid #b8bdc4; padding: 3pt 6pt; vertical-align: top; min-width: 2em; position: relative; }
${scope} th { background: #f1f3f5; font-weight: 700; text-align: left; }
${scope} td > p, ${scope} th > p { margin: 0; }
${scope} td > p + p, ${scope} th > p + p { margin-top: 3pt; }
${scope} [data-type='page-break'] { break-after: page; }
`
}

const cssString = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`
const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A whole page to print or make a PDF of: the paper, its margins, header, footer and page numbers. */
export function printableDoc(html: string, page: PageSetup, styles: DocStyles, title: string): string {
  const m = page.margin
  const small = `font-family: ${fontStack(styles.body.font)}; font-size: 9pt; color: #6b6b6b;`
  const boxes = [
    page.header && `@top-center { content: ${cssString(page.header)}; ${small} }`,
    page.footer && `@bottom-center { content: ${cssString(page.footer)}; ${small} }`,
    page.pageNumbers && `${page.footer ? '@bottom-right' : '@bottom-center'} { content: counter(page); ${small} }`
  ]
    .filter(Boolean)
    .join('\n  ')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page { size: ${page.width}pt ${page.height}pt; margin: ${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt;
  ${boxes}
}
html, body { margin: 0; padding: 0; background: #fff; }
.doc-content { white-space: pre-wrap; }
${docCss(styles, '.doc-content')}
</style></head><body><div class="doc-content">${html}</div></body></html>`
}
