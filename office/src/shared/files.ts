import { handedFile, inDevStar, nativeFs, pickPaths, writePath } from './native'

/* Opening and saving files. In Dev Star its own file dialog picks them and a file opened is saved
   back in place by its path; elsewhere the File System Access API, or a file input and a download. */

/** A file on this computer by its path, as Dev Star gives it. Plain data: it is kept in IndexedDB. */
export interface PathRef {
  devstar: true
  path: string
  name: string
}
/** Where a file came from, to save it back there. */
export type FileRef = FileSystemFileHandle | PathRef

export const isPathRef = (h: unknown): h is PathRef => !!h && typeof h === 'object' && (h as PathRef).devstar === true && typeof (h as PathRef).path === 'string'
export const pathRef = (path: string, name = path.split(/[\\/]/).pop() ?? path): PathRef => ({ devstar: true, path, name })

export interface OpenedFile {
  name: string
  bytes: Uint8Array
  type: string
  /** Where it came from, to save it back there. */
  handle?: FileRef
}

interface PickerType {
  description?: string
  accept: Record<string, string[]>
}
type FilePickers = {
  showOpenFilePicker?: (o: { multiple?: boolean; types?: PickerType[]; excludeAcceptAllOption?: boolean }) => Promise<FileSystemFileHandle[]>
  showSaveFilePicker?: (o: { suggestedName?: string; types?: PickerType[] }) => Promise<FileSystemFileHandle>
}
const pickers = window as unknown as FilePickers

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  html: 'text/html',
  htm: 'text/html',
  md: 'text/markdown',
  txt: 'text/plain',
  zip: 'application/zip',
  json: 'application/json',
  odt: 'application/vnd.oasis.opendocument.text'
}

export const extOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
export const baseName = (name: string): string => name.replace(/\.[a-z0-9]+$/i, '')
export const mimeOf = (name: string): string => MIME[extOf(name)] ?? 'application/octet-stream'
export const withExt = (name: string, ext: string): string => `${baseName(name) || 'file'}.${ext}`

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1)} MB`
}

/** Groups extensions by their type, as the pickers want them. */
function pickerTypes(accept: string[], description?: string): PickerType[] {
  const map: Record<string, string[]> = {}
  for (const a of accept) {
    const ext = a.startsWith('.') ? a : `.${a}`
    const mime = MIME[ext.slice(1)] ?? 'application/octet-stream'
    ;(map[mime] ??= []).push(ext)
  }
  return [{ description, accept: map }]
}

/** Reads a file again from where it came from. */
export async function readRef(handle: FileRef): Promise<OpenedFile> {
  if (isPathRef(handle)) {
    const f = await handedFile(await nativeFs<string>('hand', handle.path))
    if (!f) throw new Error(`${handle.name} is not where it was.`)
    return { name: f.name, bytes: f.bytes, type: mimeOf(f.name), handle }
  }
  const h = handle as FileSystemFileHandle & { requestPermission?(o: object): Promise<string> }
  if (h.requestPermission && (await h.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('Not allowed to read it.')
  return fileToOpened(await handle.getFile(), handle)
}

export async function fileToOpened(file: File, handle?: FileRef): Promise<OpenedFile> {
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type || mimeOf(file.name), handle }
}

/** Asks for files. An empty list if the person cancels. */
export async function openFiles(o: { accept: string[]; multiple?: boolean; description?: string }): Promise<OpenedFile[]> {
  if (await inDevStar()) {
    const accept = o.accept.filter((a) => a !== '*').map((a) => (a.startsWith('.') ? a : `.${a}`)).join(',')
    const paths = await pickPaths({ kind: 'open', accept, multiple: o.multiple, title: o.multiple ? `Open ${o.description ?? 'files'}` : `Open ${o.description ? `a ${o.description.toLowerCase()}` : 'a file'}` }).catch(() => null)
    if (!paths?.length) return []
    const files = await Promise.all(paths.map(async (p) => {
      const f = await handedFile(await nativeFs<string>('hand', p))
      return f && { name: f.name, bytes: f.bytes, type: mimeOf(f.name), handle: pathRef(p, f.name) }
    }))
    return files.filter((f): f is NonNullable<typeof f> => !!f)
  }
  if (pickers.showOpenFilePicker) {
    try {
      const handles = await pickers.showOpenFilePicker({ multiple: o.multiple, types: pickerTypes(o.accept, o.description) })
      return Promise.all(handles.map(async (h) => fileToOpened(await h.getFile(), h)))
    } catch (e) {
      if ((e as Error).name === 'AbortError') return []
      // Not allowed here: the input below works everywhere.
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = o.accept.join(',')
    input.multiple = !!o.multiple
    input.onchange = async () => resolve(await Promise.all([...(input.files ?? [])].map((f) => fileToOpened(f))))
    input.oncancel = () => resolve([])
    input.click()
  })
}

/** Writes to a file the person already chose (opened or saved before). False if that is not possible. */
export async function writeTo(handle: FileRef, data: Blob): Promise<boolean> {
  if (isPathRef(handle)) return writePath(handle.path, data).then(() => true, () => false)
  try {
    const h = handle as FileSystemFileHandle & { queryPermission?(o: object): Promise<string>; requestPermission?(o: object): Promise<string> }
    if (h.queryPermission && (await h.queryPermission({ mode: 'readwrite' })) !== 'granted' && h.requestPermission && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') return false
    const w = await handle.createWritable()
    await w.write(data)
    await w.close()
    return true
  } catch {
    return false
  }
}

/** Asks where to save, and saves. Null if the person cancels. */
export async function saveAs(data: Blob, suggestedName: string, accept?: string[]): Promise<{ name: string; handle?: FileRef } | null> {
  if (await inDevStar()) {
    const [path] = (await pickPaths({ kind: 'save', name: suggestedName, accept: accept?.join(','), title: 'Save as' }).catch(() => null)) ?? []
    if (!path) return null
    await writePath(path, data)
    const ref = pathRef(path)
    return { name: ref.name, handle: ref }
  }
  if (pickers.showSaveFilePicker) {
    try {
      const handle = await pickers.showSaveFilePicker({ suggestedName, types: accept ? pickerTypes(accept) : pickerTypes([`.${extOf(suggestedName)}`]) })
      if (await writeTo(handle, data)) return { name: handle.name, handle }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null
    }
  }
  download(data, suggestedName)
  return { name: suggestedName }
}

/** A download, which Dev Star puts where the settings say. */
export function download(data: Blob, name: string): void {
  const url = URL.createObjectURL(data)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export const toBlob = (data: Uint8Array | Blob, name: string): Blob => (data instanceof Blob ? data : new Blob([data as BlobPart], { type: mimeOf(name) }))

/** Files into one zip. */
export async function zipFiles(files: { name: string; data: Uint8Array | Blob }[]): Promise<Blob> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const used = new Set<string>()
  for (const f of files) {
    let name = f.name
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${baseName(f.name)} (${i}).${extOf(f.name)}`
    used.add(name.toLowerCase())
    zip.file(name, f.data)
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}

/** Files dropped on the page, folders left out. */
export async function droppedFiles(e: React.DragEvent | DragEvent): Promise<OpenedFile[]> {
  const dt = e.dataTransfer
  if (!dt) return []
  // All asked for at once: the items are gone after the first wait.
  const asked = [...dt.items]
    .filter((i) => i.kind === 'file')
    .map((item) => {
      const withHandle = item as DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }
      return { file: item.getAsFile(), handle: withHandle.getAsFileSystemHandle?.().catch(() => null) ?? Promise.resolve(null) }
    })
  const out: OpenedFile[] = []
  for (const { file, handle } of asked) {
    if (!file) continue
    const h = await handle
    out.push(await fileToOpened(file, h?.kind === 'file' ? (h as FileSystemFileHandle) : undefined))
  }
  return out
}

export async function readImage(bytes: Uint8Array, type: string): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([bytes as BlobPart], { type }))
}
