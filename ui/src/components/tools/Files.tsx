import { Explorer, type ExplorerEntry, type ExplorerHost } from '../../explorer/Explorer'
import { extensionOf, type Entry } from '../../explorer/files'
import { openOffice, type OfficePart } from '../../office'
import { Icon } from '../Icon'

/* The Files tool: the files explorer of Sonico IDE, for the folders on this computer. Documents
   open in Dev Star Office; other files in the program Windows has for them (a program or a
   script is never started from here: File Explorer shows it). */

const RUNS = new Set(['exe', 'com', 'bat', 'cmd', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'msi', 'msp', 'scr', 'pif', 'lnk', 'url', 'hta', 'cpl', 'jar', 'reg', 'inf', 'application', 'appref-ms', 'msc', 'gadget', 'appx', 'msix', 'appinstaller'])

/** Where a document opens in the office, when it opens there on a click. */
function officePart(name: string): { part: OfficePart; app: string } | null {
  const ext = extensionOf(name)
  if (ext === 'pdf') return { part: 'pdf', app: 'Dev Star PDF' }
  if (['xlsx', 'csv', 'tsv'].includes(ext)) return { part: 'sheets', app: 'Dev Star Sheets' }
  if (ext === 'docx') return { part: 'docs', app: 'Dev Star Docs' }
  if (ext === 'pptx') return { part: 'pdf/pptx-to-pdf', app: 'Dev Star PDF' }
  return null
}

/** Opened in the office only when asked (from the menu): Windows has a program for them. */
function officeAlso(name: string): { part: OfficePart; label: string; icon: string }[] {
  const ext = extensionOf(name)
  if (['md', 'txt', 'html', 'htm'].includes(ext)) return [{ part: 'docs', label: 'Open in Dev Star Docs', icon: 'article' }, { part: ext.startsWith('htm') ? 'pdf/html-to-pdf' : 'pdf/text-to-pdf', label: 'Make a PDF of it', icon: 'picture_as_pdf' }]
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) return [{ part: 'pdf/jpg-to-pdf', label: 'Make a PDF of it', icon: 'picture_as_pdf' }]
  if (ext === 'docx') return [{ part: 'pdf/word-to-pdf', label: 'Make a PDF of it', icon: 'picture_as_pdf' }]
  if (['xlsx', 'csv'].includes(ext)) return [{ part: 'pdf/excel-to-pdf', label: 'Make a PDF of it', icon: 'picture_as_pdf' }]
  return []
}

const fs = <T,>(op: string, ...args: unknown[]): Promise<T> => window.sonico.files.do<T>(op, args)

const host: ExplorerHost = {
  fs,
  storageKey: 'devstar.files',
  Icon: ({ name, size, className }) => <Icon name={name} size={size} className={className} />,
  copyText: (text) => void navigator.clipboard.writeText(text),
  pickFolder: () => window.sonico.app.pickFolder(''),
  open(entry: Entry) {
    const office = officePart(entry.name)
    if (office) return openOffice(office.part, [entry.path])
    void fs('open', entry.path)
  },
  // A program opens only in File Explorer, which the menu has already.
  openLabel: (entry) => (RUNS.has(extensionOf(entry.name)) ? null : officePart(entry.name) ? `Open in ${officePart(entry.name)!.app}` : 'Open'),
  openItems(entry: Entry): ExplorerEntry[] {
    const office = officePart(entry.name)
    const runs = RUNS.has(extensionOf(entry.name))
    return [
      ...officeAlso(entry.name).map((o) => ({ label: o.label, icon: o.icon, onSelect: () => openOffice(o.part, [entry.path]) })),
      !runs && office && { label: 'Open in its usual program', icon: 'jump_to_element', onSelect: () => void fs('open', entry.path) }
    ]
  }
}

export function FilesTool(): React.JSX.Element {
  return (
    <div className="files-tool">
      <Explorer host={host} title="Explorer" />
    </div>
  )
}
