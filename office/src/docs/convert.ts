import { escapeHtml } from '../pdf/convert/html'

/* Documents in and out of other formats: Markdown, web pages and plain text; and pictures for the
   editor. */

/* ---------------- Opening ---------------- */

export async function markdownToHtml(md: string): Promise<string> {
  const { marked } = await import('marked')
  const html = await marked.parse(md, { gfm: true, breaks: false })
  // Task lists ("- [x] done") as the editor's checklists.
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  for (const box of Array.from(doc.querySelectorAll('li > input[type="checkbox"]:first-child'))) {
    const li = box.parentElement!
    const ul = li.parentElement!
    ul.setAttribute('data-type', 'taskList')
    li.setAttribute('data-type', 'taskItem')
    li.setAttribute('data-checked', String((box as HTMLInputElement).checked))
    box.remove()
    if (!li.querySelector(':scope > p')) {
      const p = doc.createElement('p')
      while (li.firstChild && !(li.firstChild instanceof HTMLUListElement || li.firstChild instanceof HTMLOListElement)) p.append(li.firstChild)
      li.prepend(p)
    }
  }
  return doc.body.innerHTML
}

/** A web page's content, without what can not be in a document. */
export function webPageToHtml(text: string): { html: string; title: string } {
  const doc = new DOMParser().parseFromString(text, 'text/html')
  for (const el of Array.from(doc.querySelectorAll('script, style, noscript, iframe, object, embed, template, link, meta, nav, form, button, input:not([type="checkbox"]), select, textarea, svg'))) el.remove()
  return { html: doc.body?.innerHTML || '<p></p>', title: doc.title.trim() }
}

export function textToDocHtml(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('') || '<p></p>'
}

/* ---------------- Saving ---------------- */

export async function htmlToMarkdown(html: string): Promise<string> {
  const { default: TurndownService } = await import('turndown')
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*', hr: '---' })
  td.addRule('strike', { filter: ['s', 'del'], replacement: (c) => `~~${c}~~` })
  td.addRule('mark', { filter: ['mark'], replacement: (c) => `==${c}==` })
  td.addRule('underline', { filter: ['u'], replacement: (c) => c })
  td.addRule('pageBreak', { filter: (n) => n.nodeName === 'DIV' && (n as HTMLElement).getAttribute('data-type') === 'page-break', replacement: () => '\n\n---\n\n' })
  td.addRule('taskItem', {
    filter: (n) => n.nodeName === 'LI' && (n as HTMLElement).getAttribute('data-type') === 'taskItem',
    replacement: (c, n) => `- [${(n as HTMLElement).getAttribute('data-checked') === 'true' ? 'x' : ' '}] ${c.replace(/^\s+|\s+$/g, '').replace(/\n+/g, '\n  ')}\n`
  })
  td.addRule('taskLabel', { filter: (n) => n.nodeName === 'LABEL' && !!(n as HTMLElement).closest('li[data-type="taskItem"]'), replacement: () => '' })
  td.addRule('table', {
    filter: ['table'],
    replacement: (_c, n) => {
      const rows = Array.from((n as HTMLTableElement).rows).map((r) => Array.from(r.cells).map((c) => (c.textContent ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim()))
      if (!rows.length) return ''
      const cols = Math.max(...rows.map((r) => r.length))
      const line = (r: string[]): string => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ')} |`
      return `\n\n${line(rows[0])}\n| ${Array.from({ length: cols }, () => '---').join(' | ')} |\n${rows.slice(1).map(line).join('\n')}\n\n`
    }
  })
  return td.turndown(html).replace(/\n{3,}/g, '\n\n') + '\n'
}

/* ---------------- Pictures ---------------- */

const LONGEST = 2400

/** A picture file as a data address the editor and Word can show: big photos made smaller, WebP and
    others turned into PNG or JPEG. */
export async function pictureSrc(blob: Blob): Promise<{ src: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob)
  const { width, height } = bitmap
  const keep = ['image/png', 'image/jpeg', 'image/gif'].includes(blob.type) && Math.max(width, height) <= LONGEST
  if (keep) {
    bitmap.close()
    const src = await new Promise<string>((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result as string)
      r.onerror = () => reject(r.error)
      r.readAsDataURL(blob)
    })
    return { src, width, height }
  }
  const scale = Math.min(1, LONGEST / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  // Photos as JPEG; pictures that may be see-through as PNG.
  const png = blob.type === 'image/png' || blob.type === 'image/gif' || blob.type === 'image/webp' || blob.type === 'image/svg+xml'
  return { src: canvas.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9), width: w, height: h }
}

/** Families of fonts on this computer (empty if Dev Star may not list them). */
export async function computerFonts(): Promise<string[]> {
  const q = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts
  if (!q) return []
  try {
    return [...new Set((await q()).map((f) => f.family))].sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}
