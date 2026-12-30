import { AlignmentType, Document, Footer, Header, Packer, PageNumber, PageOrientation, Paragraph, TabStopType, TextRun } from 'docx'
import { htmlToContent } from 'docx/html'
import { LH, PX, type DocStyles, type PageSetup, type TextLook } from './model'

/* The editor's document as a Word file: its text through docx/html, which reads what rich-text
   editors write, and the page, the styles, header, footer and page numbers set here. */

const twips = (pt: number): number => Math.round(pt * 20)

/** CSS the editor shows that Word should have too. */
const STYLESHEET = `
p, h1, h2, h3, h4, h5, h6, li, td, th, pre { white-space: pre-wrap; }
td, th { border: 1px solid #b8bdc4; padding: 3pt 6pt; vertical-align: top; }
th { background-color: #f1f3f5; font-weight: bold; text-align: left; }
blockquote { border-left: 3px solid #cfd3d9; padding-left: 12pt; color: #4a4a4a; }
pre, code { font-family: Consolas, "Courier New", monospace; }
pre { background-color: #f4f5f7; }
hr { border: 0; border-top: 1px solid #c4c8ce; }
`

/** Line spacing in the HTML is CSS's (a multiple of the font size); Word's is a multiple of the font's line. */
function wordLines(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>('[style*="line-height"]'))) {
    const v = el.style.lineHeight
    if (/^[\d.]+$/.test(v)) el.style.lineHeight = String(Math.round((parseFloat(v) / LH) * 100) / 100)
  }
  return doc.body.innerHTML
}

const runOf = (l: TextLook): { font: string; size: number; color: string; bold: boolean; italics: boolean } => ({
  font: l.font,
  size: Math.round(l.size * 2),
  color: l.color.replace('#', '').toUpperCase(),
  bold: l.bold,
  italics: l.italic
})
const paraOf = (l: TextLook): { spacing: { before: number; after: number; line: number } } => ({ spacing: { before: twips(l.before), after: twips(l.after), line: Math.round(l.line * 240) } })

export async function editorToDocx(html: string, page: PageSetup, styles: DocStyles, title: string): Promise<Blob> {
  const textWidth = page.width - page.margin.left - page.margin.right
  const children = htmlToContent(wordLines(html), { stylesheet: STYLESHEET, maxImageWidth: Math.round(textWidth * PX) })
  const small = { size: 18, color: '6B6B6B', font: styles.body.font }
  const heading = (l: TextLook): { run: ReturnType<typeof runOf>; paragraph: ReturnType<typeof paraOf> & { keepNext: boolean; keepLines: boolean } } => ({ run: runOf(l), paragraph: { ...paraOf(l), keepNext: true, keepLines: true } })

  const footerLine = (): Paragraph | null => {
    if (page.footer && page.pageNumbers)
      return new Paragraph({
        tabStops: [
          { type: TabStopType.CENTER, position: twips(textWidth / 2) },
          { type: TabStopType.RIGHT, position: twips(textWidth) }
        ],
        children: [new TextRun({ ...small, text: `\t${page.footer}\t` }), new TextRun({ ...small, children: [PageNumber.CURRENT] })]
      })
    if (page.pageNumbers) return new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ ...small, children: [PageNumber.CURRENT] })] })
    if (page.footer) return new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ ...small, text: page.footer })] })
    return null
  }
  const foot = footerLine()

  const doc = new Document({
    title,
    creator: 'Dev Star Docs',
    styles: {
      default: {
        document: { run: runOf(styles.body), paragraph: paraOf(styles.body) },
        heading1: heading(styles.h1),
        heading2: heading(styles.h2),
        heading3: heading(styles.h3),
        heading4: heading(styles.h4),
        heading5: heading(styles.h5),
        heading6: heading(styles.h6),
        listParagraph: { paragraph: { spacing: { before: 0, after: 40 }, contextualSpacing: false } },
        hyperlink: { run: { color: '1D57D1', underline: {} } }
      }
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: twips(Math.min(page.width, page.height)), height: twips(Math.max(page.width, page.height)), orientation: page.width > page.height ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
            margin: { top: twips(page.margin.top), right: twips(page.margin.right), bottom: twips(page.margin.bottom), left: twips(page.margin.left), header: twips(Math.min(36, page.margin.top / 2)), footer: twips(Math.min(36, page.margin.bottom / 2)) }
          }
        },
        headers: page.header ? { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ ...small, text: page.header })] })] }) } : undefined,
        footers: foot ? { default: new Footer({ children: [foot] }) } : undefined,
        children: children.length ? [...children] : [new Paragraph('')]
      }
    ]
  })
  return Packer.toBlob(doc)
}
