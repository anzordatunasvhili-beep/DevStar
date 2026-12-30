import { useEffect, useMemo, useState } from 'react'
import { extOf, openFiles, type OpenedFile } from '../shared/files'
import { Icon } from '../shared/Icon'
import { PdfLogo } from '../shared/logos'
import { Button, TextInput } from '../shared/ui'
import { useOffice } from '../state'
import './pdf.css'
import { ToolPage, ToolTile } from './ToolPage'
import { TOOLS, TOOL_BY_ID } from './tools'
import { CATEGORY_COLOR, type Category } from './types'

/* Dev Star PDF: all the tools on one page, and the tool chosen. */

const CATEGORIES: Category[] = ['Organize', 'Optimize', 'Convert to PDF', 'Convert from PDF', 'Edit', 'Security']

/** Tools that suit files of a kind (for files dropped without a tool). */
function suited(files: OpenedFile[]): string[] {
  const exts = new Set(files.map((f) => extOf(f.name)))
  if (exts.has('pdf')) return files.length > 1 ? ['merge', 'organize', 'compress', 'pdf-to-jpg'] : ['edit', 'compress', 'pdf-to-word', 'sign', 'split', 'organize']
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].some((e) => exts.has(e))) return ['jpg-to-pdf']
  if (exts.has('pptx')) return ['pptx-to-pdf']
  if (exts.has('docx')) return ['word-to-pdf']
  if (exts.has('xlsx') || exts.has('csv')) return ['excel-to-pdf']
  return []
}

export default function PdfApp(): React.JSX.Element {
  const route = useOffice((s) => s.route)
  const pending = useOffice((s) => s.pending)
  const go = useOffice((s) => s.go)
  const toolId = route.app === 'pdf' ? route.tool : undefined
  const tool = toolId ? TOOL_BY_ID[toolId] : undefined
  useEffect(() => {
    useOffice.getState().name('pdf', tool?.name)
    return () => useOffice.getState().name('pdf', null)
  }, [tool])
  // Files waiting for a tool, and the run of the tool page (a new one for each hand-over).
  const [tray, setTray] = useState<OpenedFile[]>([])
  const [handed, setHanded] = useState<{ files: OpenedFile[]; n: number }>({ files: [], n: 0 })

  useEffect(() => {
    if (!pending || pending.app !== 'pdf') return
    const got = useOffice.getState().take('pdf')
    if (!got) return
    if (got.tool && TOOL_BY_ID[got.tool]) setHanded((h) => ({ files: got.files, n: h.n + 1 }))
    else setTray(got.files)
  }, [pending])

  // The tool page takes its files when it opens; they are not handed to the next one too.
  useEffect(() => {
    if (tool && handed.files.length) setHanded((h) => ({ files: [], n: h.n }))
  }, [tool, handed])

  const open = (id: string, files: OpenedFile[] = tray): void => {
    setHanded((h) => ({ files, n: h.n + 1 }))
    setTray([])
    go({ app: 'pdf', tool: id })
  }

  if (tool)
    return (
      <ToolPage
        key={`${tool.id}:${handed.n}`}
        tool={tool}
        initial={handed.files}
        suggest={['compress', 'merge', 'edit', 'sign', 'organize', 'split', 'protect', 'watermark', 'page-numbers', 'pdf-to-word', 'ocr', 'pdf-to-jpg'].map((id) => TOOL_BY_ID[id]).filter(Boolean)}
        onBack={() => {
          setHanded({ files: [], n: handed.n + 1 })
          go({ app: 'pdf' })
        }}
      />
    )
  return <Hub tray={tray} clearTray={() => setTray([])} open={open} />
}

function Hub({ tray, clearTray, open }: { tray: OpenedFile[]; clearTray(): void; open(id: string, files?: OpenedFile[]): void }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<Category | 'All'>('All')
  const q = query.trim().toLowerCase()
  const list = useMemo(
    () => TOOLS.filter((t) => (cat === 'All' || t.cat === cat) && (!q || `${t.name} ${t.desc} ${t.keywords ?? ''} ${t.cat}`.toLowerCase().includes(q))),
    [cat, q]
  )
  const best = suited(tray)

  return (
    <div className="pdf-hub scroll">
      <div className="pdf-hub-inner">
        <header className="pdf-hub-head">
          <PdfLogo size={48} />
          <div className="pdf-hub-title">
            <h1>Dev Star PDF</h1>
            <p className="muted">Every tool for PDFs, in one place. The files never leave this computer.</p>
          </div>
          <span className="spacer" />
          <Button
            icon="file_open"
            onClick={async () => {
              const files = await openFiles({ accept: ['.pdf'], description: 'PDF' })
              if (files.length) open('edit', files)
            }}
          >
            Open a PDF
          </Button>
        </header>

        {tray.length > 0 && (
          <div className="tray">
            <Icon name="draft" size={20} />
            <span className="ellipsis">
              <b>{tray.length === 1 ? tray[0].name : `${tray.length} files`}</b> — choose what to do with {tray.length === 1 ? 'it' : 'them'}
            </span>
            <span className="spacer" />
            {best.map((id) => {
              const t = TOOL_BY_ID[id]
              return t ? (
                <Button key={id} small icon={t.icon} onClick={() => open(id)}>
                  {t.name}
                </Button>
              ) : null
            })}
            <Button small kind="ghost" icon="close" aria-label="Forget these files" onClick={clearTray} />
          </div>
        )}

        <div className="pdf-hub-bar">
          <div className="search">
            <Icon name="search" size={18} className="muted" />
            <TextInput value={query} placeholder="Find a tool: merge, compress, sign…" onChange={(e) => setQuery(e.target.value)} />
            {query && <Button small kind="ghost" icon="close" aria-label="Clear" onClick={() => setQuery('')} />}
          </div>
          <div className="cat-chips">
            {(['All', ...CATEGORIES] as const).map((c) => (
              <button key={c} className={`cat-chip ${cat === c ? 'on' : ''}`} style={c === 'All' ? undefined : ({ '--cat': CATEGORY_COLOR[c] } as React.CSSProperties)} onClick={() => setCat(c)}>
                {c !== 'All' && <span className="cat-dot" />}
                {c}
              </button>
            ))}
          </div>
        </div>

        {(cat === 'All' && !q ? CATEGORIES : [null]).map((group) => {
          const tools = group ? list.filter((t) => t.cat === group) : list
          if (!tools.length) return null
          return (
            <section key={group ?? 'all'} className="tool-section">
              {group && <h3 className="section-title">{group}</h3>}
              <div className="tool-grid">
                {tools.map((t) => (
                  <button key={t.id} className="tool-card" style={{ '--tile': CATEGORY_COLOR[t.cat] } as React.CSSProperties} onClick={() => open(t.id)}>
                    <ToolTile tool={t} size={40} />
                    <span className="tool-card-name">{t.name}</span>
                    <span className="tool-card-desc muted">{t.desc}</span>
                    {best.includes(t.id) && <span className="tool-card-badge">Suits your file</span>}
                  </button>
                ))}
              </div>
            </section>
          )
        })}
        {!list.length && <p className="muted center">No tool matches “{query}”.</p>}
      </div>
    </div>
  )
}
