/* The explorer's look of files (as in Sonico IDE's explorer), and paths. Shared by the browser's
   Files tool and Dev Star Office's Files (office/gen-icons.mjs reads the icon names here too). */

export interface Entry {
  name: string
  path: string
  isDir: boolean
  size: number
  /** Last change, in ms since 1970. */
  modified: number
}

export interface Place {
  name: string
  icon: string
  path: string
  free?: number
  total?: number
}

/** Icons the app names (places and drives, in app/Files.cs), for the office's icon set. */
export const PLACE_ICONS = { icons: ['desktop_windows', 'description', 'download', 'image', 'music_note', 'movie', 'home', 'hard_drive', 'usb', 'folder', 'keep'] }

export const extensionOf = (path: string): string => {
  const name = baseName(path).toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1)
}

export const baseName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path

/** The folder a path is in; a drive ("C:\") is its own. */
export function dirName(path: string): string {
  const p = path.replace(/[\\/]+$/, '')
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  if (i < 0) return path
  const dir = p.slice(0, i)
  return /^[a-z]:$/i.test(dir) ? `${dir}\\` : dir
}

const sep = (dir: string): string => (/[\\/]$/.test(dir) ? dir : `${dir}\\`)
export const join = (dir: string, name: string): string => sep(dir) + name.replace(/\//g, '\\')
export const under = (path: string, parent: string): boolean => path.toLowerCase() === parent.toLowerCase() || path.toLowerCase().startsWith(sep(parent).toLowerCase())

/** Material Symbols icon and colour class for a file, as Sonico IDE shows them. */
export function fileIcon(path: string): { icon: string; tone: string } {
  switch (extensionOf(path)) {
    case 'pdf':
      return { icon: 'picture_as_pdf', tone: 'xp-tone-pdf' }
    case 'docx': case 'doc': case 'odt': case 'rtf':
      return { icon: 'article', tone: 'xp-tone-docs' }
    case 'xlsx': case 'xls': case 'ods': case 'csv': case 'tsv':
      return { icon: 'table_chart', tone: 'xp-tone-sheets' }
    case 'pptx': case 'ppt': case 'odp':
      return { icon: 'slideshow', tone: 'xp-tone-slides' }
    case 'ts': case 'tsx': case 'js': case 'jsx': case 'mjs': case 'cjs':
      return { icon: 'code', tone: 'xp-tone-react' }
    case 'cs': case 'csx': case 'cshtml': case 'razor':
      return { icon: 'data_object', tone: 'xp-tone-dotnet' }
    case 'csproj': case 'slnx': case 'sln': case 'props': case 'targets':
      return { icon: 'deployed_code', tone: 'xp-tone-dotnet' }
    case 'json': case 'jsonc': case 'xml': case 'yml': case 'yaml':
      return { icon: 'data_array', tone: 'xp-tone-muted' }
    case 'html': case 'htm':
      return { icon: 'language', tone: 'xp-tone-muted' }
    case 'css': case 'scss': case 'less':
      return { icon: 'palette', tone: 'xp-tone-muted' }
    case 'md': case 'txt': case 'log':
      return { icon: 'description', tone: 'xp-tone-muted' }
    case 'png': case 'jpg': case 'jpeg': case 'gif': case 'svg': case 'webp': case 'ico': case 'bmp': case 'heic': case 'avif':
      return { icon: 'image', tone: 'xp-tone-image' }
    case 'mp4': case 'mkv': case 'mov': case 'avi': case 'webm': case 'wmv':
      return { icon: 'movie', tone: 'xp-tone-media' }
    case 'mp3': case 'wav': case 'flac': case 'm4a': case 'ogg': case 'aac':
      return { icon: 'music_note', tone: 'xp-tone-media' }
    case 'zip': case '7z': case 'rar': case 'tar': case 'gz':
      return { icon: 'folder_zip', tone: 'xp-tone-muted' }
    case 'exe': case 'msi': case 'bat': case 'cmd': case 'ps1': case 'sh': case 'lnk':
      return { icon: 'terminal', tone: 'xp-tone-muted' }
    case 'ttf': case 'otf': case 'woff': case 'woff2':
      return { icon: 'font_download', tone: 'xp-tone-muted' }
    default:
      return { icon: 'draft', tone: 'xp-tone-muted' }
  }
}

/** What kind of file it is, in words. */
export function kindName(e: Entry): string {
  if (e.isDir) return 'Folder'
  const ext = extensionOf(e.name)
  const names: Record<string, string> = {
    pdf: 'PDF document', docx: 'Word document', doc: 'Word 97 document', xlsx: 'Excel workbook', xls: 'Excel 97 workbook', csv: 'Comma-separated values',
    tsv: 'Tab-separated values', pptx: 'PowerPoint presentation', md: 'Markdown', txt: 'Text', html: 'Web page', htm: 'Web page', png: 'PNG picture',
    jpg: 'JPEG picture', jpeg: 'JPEG picture', gif: 'GIF picture', webp: 'WebP picture', svg: 'SVG picture', zip: 'ZIP archive', exe: 'Program', msi: 'Installer'
  }
  return names[ext] ?? (ext ? `${ext.toUpperCase()} file` : 'File')
}

export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) v /= 1024, i++
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

export function timeText(ms: number): string {
  if (!ms) return ''
  const d = new Date(ms)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  return sameDay ? `Today, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
}
