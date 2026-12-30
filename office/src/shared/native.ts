/* What only Dev Star itself can do for the office, asked over https://office.devstar/native/…
   (app/Office.cs answers; nothing else can). Mainly: turning a page into a PDF with Chromium's
   own printing, which keeps text as text. */

export interface PdfJob {
  /** A whole HTML document to print… */
  html?: string
  /** …or a web address to open and print. */
  url?: string
  /** Inches; the page's own CSS @page size wins when `preferCss`. */
  paper?: { width: number; height: number }
  landscape?: boolean
  /** Inches. */
  margin?: { top: number; right: number; bottom: number; left: number }
  background?: boolean
  preferCss?: boolean
  scale?: number
  /** Extra time for a web page to settle (ms). */
  wait?: number
}

let present: Promise<boolean> | null = null

/** Is this page shown by Dev Star (and not opened some other way)? */
export function inDevStar(): Promise<boolean> {
  return (present ??= fetch('./native/ping', { cache: 'no-store' })
    .then(async (r) => r.ok && (await r.text()).startsWith('devstar-office'))
    .catch(() => false))
}

/** app/Files.cs through the office (Office.cs, /native/fs): an operation and its arguments. */
export async function nativeFs<T>(op: string, ...args: unknown[]): Promise<T> {
  const res = await fetch('./native/fs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, args }), cache: 'no-store' })
  if (!res.ok) throw new Error((await res.text()) || `That did not work (${res.status}).`)
  return (await res.json()) as T
}

/** Dev Star's file dialog (in the office's window): the paths picked, or null. */
export const pickPaths = (request: { kind: 'open' | 'save' | 'folder'; accept?: string; multiple?: boolean; name?: string; title?: string }): Promise<string[] | null> => nativeFs<string[] | null>('pick', request)

/** Writes a file to a path; throws with why it could not. */
export async function writePath(path: string, data: Blob): Promise<void> {
  const res = await fetch(`./native/write?path=${encodeURIComponent(path)}`, { method: 'POST', body: data, cache: 'no-store' })
  if (!res.ok) throw new Error((await res.text()) || 'The file could not be saved.')
}

/** A PDF made by the engine from HTML or from a web page. */
export async function printToPdf(job: PdfJob): Promise<Uint8Array> {
  if (!(await inDevStar())) return printWithDialog(job)
  const res = await fetch('./native/pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(job) })
  if (!res.ok) throw new Error((await res.text()) || `The PDF could not be made (${res.status}).`)
  return new Uint8Array(await res.arrayBuffer())
}

/** Outside Dev Star: the print dialog, where "Save as PDF" does it. */
async function printWithDialog(job: PdfJob): Promise<never> {
  if (job.html) {
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'
    document.body.append(frame)
    frame.contentDocument!.open()
    frame.contentDocument!.write(job.html)
    frame.contentDocument!.close()
    await new Promise((r) => setTimeout(r, 400))
    frame.contentWindow!.print()
    setTimeout(() => frame.remove(), 60_000)
  }
  throw new Error('Choose “Save as PDF” in the print dialog.')
}

/** The print dialog for a whole HTML page (a document or a sheet made ready for paper). */
export function printHtml(html: string): void {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'
  document.body.append(frame)
  frame.contentDocument!.open()
  frame.contentDocument!.write(html)
  frame.contentDocument!.close()
  const go = (): void => {
    frame.contentWindow!.focus()
    frame.contentWindow!.print()
    setTimeout(() => frame.remove(), 1000)
  }
  // Pictures first, so they are on the paper.
  const pending = Array.from(frame.contentDocument!.images).filter((i) => !i.complete)
  if (!pending.length) setTimeout(go, 150)
  else void Promise.all(pending.map((i) => new Promise((r) => ((i.onload = r), (i.onerror = r))))).then(() => setTimeout(go, 100))
}

/** A file Dev Star handed over (from its downloads), by the token in the address. */
export async function handedFile(token: string): Promise<{ name: string; bytes: Uint8Array; path?: string } | null> {
  try {
    const res = await fetch(`./native/file?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
    if (!res.ok) return null
    const path = res.headers.get('x-file-path')
    return { name: decodeURIComponent(res.headers.get('x-file-name') ?? 'file'), bytes: new Uint8Array(await res.arrayBuffer()), path: path ? decodeURIComponent(path) : undefined }
  } catch {
    return null
  }
}
