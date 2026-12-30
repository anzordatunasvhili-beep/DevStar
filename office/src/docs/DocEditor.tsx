import { Highlight } from '@tiptap/extension-highlight'
import { Image } from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Subscript } from '@tiptap/extension-subscript'
import { Superscript } from '@tiptap/extension-superscript'
import { Table, TableRow } from '@tiptap/extension-table'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style'
import { Typography } from '@tiptap/extension-typography'
import { CharacterCount, Placeholder } from '@tiptap/extensions'
import type { Mark } from '@tiptap/pm/model'
import { EditorContent, useEditor, useEditorState, type Editor, type Extensions, type JSONContent } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addRecent, kv } from '../shared/db'
import { baseName, download, openFiles, saveAs, writeTo, type FileRef } from '../shared/files'
import { Icon } from '../shared/Icon'
import { DocsLogo } from '../shared/logos'
import { printHtml, printToPdf } from '../shared/native'
import { Busy, Button, errorText, IconButton, MenuButton, toast } from '../shared/ui'
import { htmlToMarkdown, pictureSrc } from './convert'
import { Cell, HeaderCell, PageBreak, ParagraphFormat, Search } from './extensions'
import { docCss, printableDoc, PX, type DocStyles, type PageSetup } from './model'
import { AltModal, FindBar, LinkBubble, LinkModal, Outline, PageSetupModal } from './panels'
import { ContextBar, Toolbar } from './Toolbar'

/* One document open in Dev Star Docs: the page, the ribbon, the outline, find and replace, and
   saving: kept on this computer as it is typed, and saved as Word, PDF, HTML, Markdown or text. */

export type DocKind = 'docx' | 'html' | 'md' | 'txt'

export interface DocState {
  id: string
  name: string
  /** The editor's own content, or HTML to read (from a file or a template). */
  content: JSONContent | string
  /** HTML made from a Word file: its spaces and tabs are kept as they are. */
  exact?: boolean
  page: PageSetup
  styles: DocStyles
  handle?: FileRef
  kind?: DocKind
  notes?: string[]
}

export interface KeptDoc {
  id: string
  name: string
  content: JSONContent
  page: PageSetup
  styles: DocStyles
  updated: number
  handle?: FileRef
  kind?: DocKind
}

const EXT: Record<DocKind, string> = { docx: 'docx', html: 'html', md: 'md', txt: 'txt' }
const ZOOMS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

function useExtensions(): Extensions {
  return useMemo<Extensions>(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: { openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https', HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null } },
        undoRedo: { depth: 300 },
        dropcursor: { color: '#1d57d1', width: 2 }
      }),
      TextStyle,
      Color,
      FontFamily,
      FontSize,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
      Subscript,
      Superscript,
      Image.configure({ inline: true, allowBase64: true, resize: { enabled: true, directions: ['top-left', 'top-right', 'bottom-left', 'bottom-right'], minWidth: 24, minHeight: 24, alwaysPreserveAspectRatio: true } }),
      Table.configure({ resizable: true, cellMinWidth: 36, lastColumnResizable: true, allowTableNodeSelection: true }),
      TableRow,
      Cell,
      HeaderCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Typography.configure({ oneHalf: false, oneQuarter: false, threeQuarters: false, plusMinus: false, notEqual: false, laquo: false, raquo: false, multiplication: false, superscriptTwo: false, superscriptThree: false, leftArrow: false, rightArrow: false }),
      CharacterCount,
      Placeholder.configure({ placeholder: 'Start typing…' }),
      ParagraphFormat,
      PageBreak,
      Search
    ],
    []
  )
}

/** Where pages end, worked out from the height of the blocks: what printing will do, closely. */
function usePageEnds(editor: Editor, page: PageSetup): number[] {
  const [ends, setEnds] = useState<number[]>([])
  useEffect(() => {
    const room = (page.height - page.margin.top - page.margin.bottom) * PX
    if (room < 40) return setEnds([])
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = 0
    const measure = (): void => {
      const root = editor.view.dom as HTMLElement
      const out: number[] = []
      let start = 0
      for (const el of Array.from(root.children) as HTMLElement[]) {
        const top = el.offsetTop
        const bottom = top + el.offsetHeight
        if (el.dataset.type === 'page-break') {
          out.push(bottom)
          start = bottom
          continue
        }
        let guard = 0
        while (bottom > start + room && guard++ < 500) {
          // A picture or a line moves whole to the next page; text breaks between lines.
          const whole = el.tagName === 'HR' || (el.offsetHeight <= room && !el.textContent?.trim() && !!el.querySelector('img'))
          if (whole && top > start) {
            start = top
            out.push(top)
          } else {
            start += room
            out.push(start)
          }
        }
      }
      setEnds((prev) => (prev.length === out.length && prev.every((v, i) => Math.abs(v - out[i]) < 1) ? prev : out))
    }
    const schedule = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(measure)
      }, 120)
    }
    editor.on('update', schedule)
    const ro = new ResizeObserver(schedule)
    ro.observe(editor.view.dom)
    schedule()
    return () => {
      editor.off('update', schedule)
      ro.disconnect()
      clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [editor, page])
  return ends
}

export function DocEditor({ doc, visible, onChange, onClose, onNew, onOpen }: { doc: DocState; visible: boolean; onChange(d: DocState): void; onClose(): void; onNew(): void; onOpen(): void }): React.JSX.Element | null {
  const extensions = useExtensions()
  const docRef = useRef(doc)
  docRef.current = doc
  const [state, setState] = useState<'saved' | 'saving' | 'changed'>('saved')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const editorRef = useRef<Editor | null>(null)

  const persist = useCallback(async (): Promise<void> => {
    const ed = editorRef.current
    const d = docRef.current
    if (!ed || ed.isDestroyed) return
    clearTimeout(timer.current)
    setState('saving')
    try {
      const kept: KeptDoc = { id: d.id, name: d.name, content: ed.getJSON(), page: d.page, styles: d.styles, updated: Date.now(), handle: d.handle, kind: d.kind }
      await kv.set('docs', d.id, kept)
      await addRecent({ id: d.id, app: 'docs', name: d.name, local: true })
      setState('saved')
    } catch {
      setState('changed')
    }
  }, [])
  const later = useCallback((): void => {
    setState('changed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void persist(), 800)
  }, [persist])

  const pictureFiles = useRef<(files: File[], at?: number) => void>(() => undefined)
  const editor = useEditor(
    {
      extensions,
      content: doc.content,
      parseOptions: doc.exact ? { preserveWhitespace: 'full' } : undefined,
      editorProps: {
        attributes: { class: 'doc-content', spellcheck: 'true', 'aria-label': 'Document' },
        handlePaste: (_view, event) => {
          const files = Array.from(event.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'))
          if (!files.length || event.clipboardData?.getData('text/html')) return false
          pictureFiles.current(files)
          return true
        },
        handleDrop: (view, event, _slice, moved) => {
          if (moved) return false
          const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'))
          if (!files.length) return false
          event.preventDefault()
          pictureFiles.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos)
          return true
        }
      },
      onUpdate: later,
      onCreate: ({ editor: e }) => {
        // A document just made from a file or template is kept at once.
        if (typeof docRef.current.content === 'string') {
          editorRef.current = e
          void persist()
        }
      }
    },
    [doc.id]
  )
  editorRef.current = editor

  // Meta changes (name, page, styles) are kept too.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    later()
  }, [doc.name, doc.page, doc.styles, doc.handle, later])
  useEffect(() => () => void persist(), [persist])

  const textWidth = (doc.page.width - doc.page.margin.left - doc.page.margin.right) * PX
  pictureFiles.current = (files, at) => {
    void (async () => {
      for (const f of files) {
        try {
          const p = await pictureSrc(f)
          const scale = Math.min(1, textWidth / p.width)
          const attrs = { src: p.src, alt: baseName(f.name || ''), width: Math.round(p.width * scale), height: Math.round(p.height * scale) }
          const c = editor.chain().focus()
          if (at !== undefined) c.insertContentAt(at, { type: 'image', attrs })
          else c.setImage(attrs)
          c.run()
        } catch {
          toast(`${f.name || 'The picture'} could not be read.`, 'error')
        }
      }
    })()
  }

  const [zoom, setZoom] = useState(1)
  const [outline, setOutline] = useState(false)
  const [find, setFind] = useState<null | 'find' | 'replace'>(null)
  const [modal, setModal] = useState<null | 'link' | 'setup' | 'alt'>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notes, setNotes] = useState(doc.notes ?? [])
  const [painter, setPainter] = useState<Mark[] | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const ends = usePageEnds(editor, doc.page)
  const counts = useEditorState({ editor, selector: ({ editor: e }) => ({ words: e.storage.characterCount.words() as number, chars: e.storage.characterCount.characters() as number }) })

  // The format painter: the look of the text where it was started, given to the next text selected.
  useEffect(() => {
    if (!painter) return
    const dom = editor.view.dom
    const up = (): void => {
      setTimeout(() => {
        if (editor.state.selection.empty) return
        const c = editor.chain().focus().unsetAllMarks()
        for (const m of painter) c.setMark(m.type.name, m.attrs)
        c.run()
        setPainter(null)
      }, 0)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setPainter(null)
    }
    dom.addEventListener('mouseup', up)
    window.addEventListener('keydown', esc)
    return () => {
      dom.removeEventListener('mouseup', up)
      window.removeEventListener('keydown', esc)
    }
  }, [painter, editor])

  /* ----- Saving ----- */

  const blobFor = async (kind: DocKind): Promise<Blob> => {
    const html = editor.getHTML()
    if (kind === 'docx') return (await import('./docxExport')).editorToDocx(html, doc.page, doc.styles, doc.name)
    if (kind === 'html') return new Blob([printableDoc(html, doc.page, doc.styles, doc.name)], { type: 'text/html' })
    if (kind === 'md') return new Blob([await htmlToMarkdown(html)], { type: 'text/markdown' })
    return new Blob([editor.getText({ blockSeparator: '\n' })], { type: 'text/plain' })
  }

  const saveAsWord = async (): Promise<void> => {
    try {
      const r = await saveAs(await blobFor('docx'), `${doc.name}.docx`, ['.docx'])
      if (!r) return
      if (r.handle) onChange({ ...doc, handle: r.handle, kind: 'docx', name: baseName(r.name) })
      toast(`Saved ${r.name}`, 'ok')
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const save = async (): Promise<void> => {
    if (doc.handle && doc.kind) {
      try {
        if (await writeTo(doc.handle, await blobFor(doc.kind))) {
          const lost = doc.kind === 'txt' ? ' as plain text: formatting is not kept' : doc.kind === 'md' ? ' as Markdown: fonts and colours are not kept' : ''
          toast(`${doc.handle.name} saved${lost}`, 'ok')
          void persist()
          return
        }
      } catch (e) {
        toast(errorText(e), 'error')
        return
      }
    }
    await saveAsWord()
  }

  const downloadAs = async (kind: DocKind): Promise<void> => {
    try {
      download(await blobFor(kind), `${doc.name}.${EXT[kind]}`)
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }

  const pdf = async (): Promise<void> => {
    setBusy('Making the PDF…')
    try {
      const bytes = await printToPdf({ html: printableDoc(editor.getHTML(), doc.page, doc.styles, doc.name), preferCss: true, background: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } })
      download(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${doc.name}.pdf`)
      toast(`${doc.name}.pdf is ready`, 'ok')
    } catch (e) {
      toast(errorText(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  const print = (): void => printHtml(printableDoc(editor.getHTML(), doc.page, doc.styles, doc.name))

  const pickPicture = async (): Promise<void> => {
    const files = await openFiles({ accept: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'], multiple: true, description: 'Pictures' })
    pictureFiles.current(files.map((f) => new File([f.bytes as BlobPart], f.name, { type: f.type || `image/${f.name.split('.').pop()?.toLowerCase().replace('jpg', 'jpeg')}` })))
  }

  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 's') {
        e.preventDefault()
        if (e.shiftKey) void saveAsWord()
        else void save()
      } else if (k === 'p' && !e.shiftKey) {
        e.preventDefault()
        print()
      } else if (k === 'f' && !e.shiftKey) {
        e.preventDefault()
        setFind('find')
      } else if (k === 'h' && !e.shiftKey) {
        e.preventDefault()
        setFind('replace')
      } else if (k === 'k' && !e.shiftKey) {
        e.preventDefault()
        setModal('link')
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  if (!editor) return null
  const p = doc.page
  const pages = ends.length + 1
  const fitWidth = (): void => {
    const box = scrollRef.current?.clientWidth ?? 900
    setZoom(Math.max(0.5, Math.min(2, Math.floor(((box - 64) / (p.width * PX)) * 100) / 100)))
  }

  return (
    <div className="doc-editor">
      <header className="appbar">
        <button type="button" className="appbar-logo" title="All documents" onClick={() => void persist().then(onClose)}>
          <DocsLogo size={28} />
        </button>
        <input
          className="doc-name"
          value={doc.name}
          aria-label="Name"
          spellCheck={false}
          onChange={(e) => onChange({ ...doc, name: e.target.value })}
          onBlur={() => !doc.name.trim() && onChange({ ...doc, name: 'Untitled document' })}
          onKeyDown={(e) => e.key === 'Enter' && editor.commands.focus()}
        />
        <span className="save-state">
          {state === 'saved' ? <Icon name="cloud_done" size={14} /> : <Icon name="progress_activity" size={14} className="spin" />}
          {state === 'saved' ? 'Kept on this computer' : 'Keeping…'}
        </span>
        <span className="spacer" />
        <MenuButton
          label="File"
          icon="draft"
          align="right"
          items={[
            { label: 'New document', icon: 'add', onSelect: () => void persist().then(onNew) },
            { label: 'New from a template…', icon: 'description', onSelect: () => void persist().then(onClose) },
            { label: 'Open…', icon: 'folder_open', onSelect: () => void persist().then(onOpen) },
            null,
            { label: doc.handle ? `Save to ${doc.handle.name}` : 'Save…', icon: 'save', keys: 'Ctrl+S', onSelect: () => void save() },
            { label: 'Save as Word (.docx)…', icon: 'save_as', keys: 'Ctrl+Shift+S', onSelect: () => void saveAsWord() },
            { label: 'Download as PDF', icon: 'picture_as_pdf', onSelect: () => void pdf() },
            { label: 'Download as web page (.html)', icon: 'html', onSelect: () => void downloadAs('html') },
            { label: 'Download as Markdown (.md)', icon: 'markdown', onSelect: () => void downloadAs('md') },
            { label: 'Download as plain text (.txt)', icon: 'text_snippet', onSelect: () => void downloadAs('txt') },
            null,
            { label: 'Page setup…', icon: 'page_info', onSelect: () => setModal('setup') },
            { label: 'Print…', icon: 'print', keys: 'Ctrl+P', onSelect: print },
            null,
            { label: 'Close', icon: 'close', onSelect: () => void persist().then(onClose) }
          ]}
        />
        <Button kind="accent" icon="save" style={{ '--accent': '#1d57d1' } as React.CSSProperties} onClick={() => void save()}>
          {doc.handle ? 'Save' : 'Save as .docx'}
        </Button>
      </header>

      <Toolbar
        editor={editor}
        styles={doc.styles}
        painter={!!painter}
        onPainter={() => setPainter(painter ? null : editor.state.selection.$from.marks().slice())}
        onLink={() => setModal('link')}
        onPicture={() => void pickPicture()}
        onFind={() => setFind(find ? null : 'find')}
        outline={outline}
        onOutline={() => setOutline(!outline)}
      />
      <ContextBar editor={editor} onAlt={() => setModal('alt')} />

      <div className="doc-body">
        {outline && <Outline editor={editor} onClose={() => setOutline(false)} />}
        <div
          ref={scrollRef}
          className={`doc-scroll ${painter ? 'painting' : ''}`}
          onWheel={(e) => {
            if (!e.ctrlKey) return
            e.preventDefault()
            const i = ZOOMS.findIndex((z) => z >= zoom - 0.001)
            setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + (e.deltaY < 0 ? 1 : -1)))])
          }}
        >
          {notes.length > 0 && (
            <div className="doc-notes" role="status">
              <Icon name="info" size={16} />
              <div>
                {notes.map((n) => (
                  <p key={n}>{n}</p>
                ))}
              </div>
              <IconButton icon="close" label="Hide" size={15} onClick={() => setNotes([])} />
            </div>
          )}
          <div className="doc-zoom" style={{ zoom }}>
            <div
              className="doc-page"
              style={{ width: p.width * PX, minHeight: p.height * PX, padding: `${p.margin.top * PX}px ${p.margin.right * PX}px ${p.margin.bottom * PX}px ${p.margin.left * PX}px` }}
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                  e.preventDefault()
                  editor.commands.focus('end')
                }
              }}
            >
              <style>{docCss(doc.styles, '.doc-page .ProseMirror')}</style>
              {p.header && (
                <div className="page-header" style={{ top: Math.max(8, (p.margin.top * PX) / 2 - 8), left: p.margin.left * PX, right: p.margin.right * PX }} onDoubleClick={() => setModal('setup')}>
                  {p.header}
                </div>
              )}
              <EditorContent editor={editor} />
              <div className="page-ends" style={{ top: p.margin.top * PX }} aria-hidden>
                {ends.map((y, i) => (
                  <div key={i} className="page-end" style={{ top: y }}>
                    <span>{i + 2}</span>
                  </div>
                ))}
              </div>
              {(p.footer || p.pageNumbers) && (
                <div className="page-footer" style={{ bottom: Math.max(8, (p.margin.bottom * PX) / 2 - 8), left: p.margin.left * PX, right: p.margin.right * PX }} onDoubleClick={() => setModal('setup')}>
                  <span />
                  <span>{p.footer || (p.pageNumbers ? pages : '')}</span>
                  <span>{p.footer && p.pageNumbers ? pages : ''}</span>
                </div>
              )}
            </div>
          </div>
        </div>
        {find && <FindBar editor={editor} replace={find === 'replace'} onClose={() => setFind(null)} />}
      </div>

      <footer className="doc-status">
        <span>
          {pages} {pages === 1 ? 'page' : 'pages'}
        </span>
        <span>{counts.words.toLocaleString()} words</span>
        <span>{counts.chars.toLocaleString()} characters</span>
        <span className="spacer" />
        <IconButton icon="remove" label="Zoom out" size={15} disabled={zoom <= ZOOMS[0]} onClick={() => setZoom(ZOOMS[Math.max(0, ZOOMS.findIndex((z) => z >= zoom - 0.001) - 1)])} />
        <MenuButton
          label={`${Math.round(zoom * 100)}%`}
          align="right"
          items={[...ZOOMS.map((z) => ({ label: `${Math.round(z * 100)}%`, onSelect: () => setZoom(z) })), null, { label: 'Fit the width', icon: 'fit_page_width', onSelect: fitWidth }]}
        />
        <IconButton icon="add" label="Zoom in" size={15} disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.findIndex((z) => z > zoom + 0.001))] ?? zoom)} />
      </footer>

      <LinkBubble editor={editor} onEdit={() => setModal('link')} />
      {modal === 'link' && <LinkModal editor={editor} onClose={() => setModal(null)} />}
      {modal === 'alt' && <AltModal editor={editor} onClose={() => setModal(null)} />}
      {modal === 'setup' && (
        <PageSetupModal
          page={doc.page}
          styles={doc.styles}
          onClose={() => setModal(null)}
          onApply={(page, styles) => {
            onChange({ ...doc, page, styles })
            setModal(null)
          }}
        />
      )}
      {busy && <Busy text={busy} />}
    </div>
  )
}
