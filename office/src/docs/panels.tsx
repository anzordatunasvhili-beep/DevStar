import { useEditorState, type Editor } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../shared/Icon'
import { Button, Field, IconButton, Modal, NumberInput, Segmented, Select, TextInput, Toggle } from '../shared/ui'
import { searchKey } from './extensions'
import { firstFont, FONTS, MARGINS, paperOf, PAPERS, withPaper, type DocStyles, type PageSetup, type PaperName } from './model'

/* The panels around the page: find and replace, the outline, page setup, links. */

/* ---------------- Find and replace ---------------- */

export function FindBar({ editor, replace: startReplace, onClose }: { editor: Editor; replace: boolean; onClose(): void }): React.JSX.Element {
  const [query, setQuery] = useState(() => {
    const { from, to } = editor.state.selection
    const picked = editor.state.doc.textBetween(from, to, ' ')
    return picked && picked.length < 80 && !picked.includes('\n') ? picked : (searchKey.getState(editor.state)?.query ?? '')
  })
  const [replace, setReplace] = useState(startReplace)
  const [withText, setWithText] = useState('')
  const [caseSensitive, setCase] = useState(false)
  const [wholeWord, setWhole] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ hits: searchKey.getState(e.state)?.hits.length ?? 0, current: searchKey.getState(e.state)?.current ?? -1 }) })

  useEffect(() => setReplace(startReplace), [startReplace])
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [startReplace])
  useEffect(() => {
    editor.commands.setSearch({ query, caseSensitive, wholeWord })
  }, [editor, query, caseSensitive, wholeWord])
  useEffect(() => () => void editor.commands.setSearch({ query: '' }), [editor])

  const close = (): void => {
    editor.commands.setSearch({ query: '' })
    onClose()
    editor.commands.focus()
  }
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      editor.commands.searchStep(e.shiftKey ? -1 : 1)
    }
  }
  return (
    <div className="find-bar" role="search" onKeyDown={onKey}>
      <div className="find-row">
        <IconButton icon={replace ? 'keyboard_arrow_down' : 'chevron_right'} label={replace ? 'Hide replace' : 'Replace'} size={16} onClick={() => setReplace(!replace)} />
        <div className="find-input">
          <input ref={input} value={query} placeholder="Find in the document" aria-label="Find" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
          <span className="find-count muted">{query ? (s.hits ? `${s.current + 1} of ${s.hits}${s.hits > 5000 ? '+' : ''}` : 'None') : ''}</span>
        </div>
        <IconButton icon="match_case" label="Match case" size={16} active={caseSensitive} onClick={() => setCase(!caseSensitive)} />
        <IconButton icon="match_word" label="Whole words" size={16} active={wholeWord} onClick={() => setWhole(!wholeWord)} />
        <IconButton icon="arrow_upward" label="Previous (Shift+Enter)" size={16} disabled={!s.hits} onClick={() => editor.commands.searchStep(-1)} />
        <IconButton icon="arrow_downward" label="Next (Enter)" size={16} disabled={!s.hits} onClick={() => editor.commands.searchStep(1)} />
        <IconButton icon="close" label="Close (Esc)" size={16} onClick={close} />
      </div>
      {replace && (
        <div className="find-row">
          <span className="find-indent" />
          <div className="find-input">
            <input
              value={withText}
              placeholder="Replace with"
              aria-label="Replace with"
              spellCheck={false}
              onChange={(e) => setWithText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  editor.commands.replaceCurrent(withText)
                }
              }}
            />
          </div>
          <Button small disabled={!s.hits} onClick={() => editor.commands.replaceCurrent(withText)}>
            Replace
          </Button>
          <Button small disabled={!s.hits} onClick={() => editor.commands.replaceAll(withText)}>
            All
          </Button>
        </div>
      )}
    </div>
  )
}

/* ---------------- Outline ---------------- */

interface Heading {
  level: number
  text: string
  pos: number
}

export function Outline({ editor, onClose }: { editor: Editor; onClose(): void }): React.JSX.Element {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const list: Heading[] = []
      e.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading') {
          list.push({ level: node.attrs.level as number, text: node.textContent.trim(), pos })
          return false
        }
        return node.type.name === 'doc' || node.type.name === 'table' || node.type.name === 'tableRow' || node.type.name === 'tableCell' || node.type.name === 'blockquote'
      })
      const at = e.state.selection.from
      let current = -1
      list.forEach((h, i) => {
        if (h.pos <= at) current = i
      })
      return { list, current }
    }
  })
  const top = Math.min(...s.list.map((h) => h.level), 6)
  return (
    <aside className="doc-outline" aria-label="Outline">
      <header>
        <h3 className="section-title">Outline</h3>
        <IconButton icon="close" label="Close the outline" size={16} onClick={onClose} />
      </header>
      {s.list.length ? (
        <nav>
          {s.list.map((h, i) => (
            <button
              key={`${h.pos}-${i}`}
              type="button"
              className={`outline-item ${i === s.current ? 'on' : ''}`}
              style={{ paddingLeft: 10 + (h.level - top) * 14 }}
              title={h.text}
              onClick={() => {
                editor.chain().focus().setTextSelection(h.pos + 1).run()
                const dom = editor.view.nodeDOM(h.pos) as HTMLElement | null
                dom?.scrollIntoView({ block: 'start', behavior: 'smooth' })
              }}
            >
              <span className="ellipsis">{h.text || <em className="muted">Empty heading</em>}</span>
            </button>
          ))}
        </nav>
      ) : (
        <p className="muted small outline-empty">Headings you add show up here. Use the paragraph style menu, or Ctrl+Alt+1, 2 or 3.</p>
      )}
    </aside>
  )
}

/* ---------------- Page setup ---------------- */

const CM = 72 / 2.54

export function PageSetupModal({ page, styles, onClose, onApply }: { page: PageSetup; styles: DocStyles; onClose(): void; onApply(page: PageSetup, styles: DocStyles): void }): React.JSX.Element {
  const [p, setP] = useState(page)
  const [st, setSt] = useState(styles)
  const paper = paperOf(p)
  const preset = Object.entries(MARGINS).find(([, m]) => (['top', 'right', 'bottom', 'left'] as const).every((k) => Math.abs(m[k] - p.margin[k]) < 1))?.[0] ?? 'Custom'
  const cm = (v: number): number => Math.round((v / CM) * 100) / 100
  const fonts = [...new Set([...FONTS, firstFont(st.body.font) || st.body.font])]
  const setFont = (font: string): void => {
    const next = { ...st, body: { ...st.body, font } }
    // Headings that had the body's font keep following it.
    for (const k of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const) if (st[k].font === st.body.font) next[k] = { ...st[k], font }
    setSt(next)
  }
  return (
    <Modal
      title="Page setup"
      icon="page_info"
      width={520}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={() => onApply(p, st)}>
            Apply
          </Button>
        </>
      }
    >
      <div className="setup-grid">
        <Field label="Paper">
          <Select
            value={paper.name}
            onChange={(name) => name !== 'Custom' && setP(withPaper(p, name as PaperName, paper.landscape))}
            options={[...Object.keys(PAPERS).map((n) => ({ value: n, label: `${n} (${cm(PAPERS[n as PaperName][0]).toFixed(1)} × ${cm(PAPERS[n as PaperName][1]).toFixed(1)} cm)` })), ...(paper.name === 'Custom' ? [{ value: 'Custom', label: `Custom (${cm(p.width)} × ${cm(p.height)} cm)` }] : [])]}
          />
        </Field>
        <Field label="Orientation">
          <Segmented
            full
            value={paper.landscape ? 'l' : 'p'}
            onChange={(v) => (v === 'l') !== paper.landscape && setP({ ...p, width: p.height, height: p.width })}
            options={[
              { value: 'p', label: 'Portrait' },
              { value: 'l', label: 'Landscape' }
            ]}
          />
        </Field>
      </div>
      <Field label="Margins">
        <Segmented full value={preset} onChange={(v) => v !== 'Custom' && setP({ ...p, margin: { ...MARGINS[v] } })} options={[...Object.keys(MARGINS), 'Custom'].map((m) => ({ value: m, label: m }))} />
      </Field>
      <div className="setup-margins">
        {(['top', 'bottom', 'left', 'right'] as const).map((k) => (
          <Field key={k} label={k[0].toUpperCase() + k.slice(1)}>
            <NumberInput value={cm(p.margin[k])} min={0} max={10} step={0.1} suffix="cm" width={96} onChange={(v) => setP({ ...p, margin: { ...p.margin, [k]: Math.round(v * CM * 10) / 10 } })} />
          </Field>
        ))}
      </div>
      <div className="setup-grid">
        <Field label="Text font">
          <Select value={firstFont(st.body.font) || st.body.font} onChange={setFont} options={fonts.map((f) => ({ value: f, label: f }))} />
        </Field>
        <Field label="Text size">
          <NumberInput value={st.body.size} min={6} max={36} step={0.5} suffix="pt" width={96} onChange={(size) => setSt({ ...st, body: { ...st.body, size } })} />
        </Field>
      </div>
      <Field label="Header" hint="A line of text at the top of every page">
        <TextInput value={p.header} maxLength={200} placeholder="None" onChange={(e) => setP({ ...p, header: e.target.value })} />
      </Field>
      <Field label="Footer">
        <TextInput value={p.footer} maxLength={200} placeholder="None" onChange={(e) => setP({ ...p, footer: e.target.value })} />
      </Field>
      <Toggle value={p.pageNumbers} onChange={(pageNumbers) => setP({ ...p, pageNumbers })} label="Page numbers" hint="At the foot of every page" />
    </Modal>
  )
}

/* ---------------- Links ---------------- */

export function LinkModal({ editor, onClose }: { editor: Editor; onClose(): void }): React.JSX.Element {
  const existing = (editor.getAttributes('link').href as string | undefined) ?? ''
  const { from, to, empty } = editor.state.selection
  const [href, setHref] = useState(existing)
  const [text, setText] = useState(() => (empty ? '' : editor.state.doc.textBetween(from, to, ' ')))
  const apply = (): void => {
    let url = href.trim()
    if (!url) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
      return onClose()
    }
    if (!/^[a-z][a-z0-9+.-]*:|^#|^\//i.test(url)) url = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url) ? `mailto:${url}` : `https://${url}`
    const c = editor.chain().focus()
    if (empty && !existing) c.insertContent({ type: 'text', text: text || url, marks: [{ type: 'link', attrs: { href: url } }] })
    else if (existing) c.extendMarkRange('link').setLink({ href: url })
    else c.setLink({ href: url })
    c.run()
    onClose()
  }
  return (
    <Modal
      title={existing ? 'Edit link' : 'Add a link'}
      icon="link"
      onClose={onClose}
      footer={
        <>
          {existing && (
            <Button
              kind="danger"
              icon="link_off"
              onClick={() => {
                editor.chain().focus().extendMarkRange('link').unsetLink().run()
                onClose()
              }}
            >
              Remove
            </Button>
          )}
          <span className="spacer" />
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={apply}>
            {existing ? 'Save' : 'Add'}
          </Button>
        </>
      }
    >
      <Field label="Address">
        <TextInput value={href} placeholder="example.com, an email address, or #heading" autoFocus onChange={(e) => setHref(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} />
      </Field>
      {empty && !existing && (
        <Field label="Text">
          <TextInput value={text} placeholder="The address" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} />
        </Field>
      )}
    </Modal>
  )
}

/** Under a link: where it goes, open, change, remove. */
export function LinkBubble({ editor, onEdit }: { editor: Editor; onEdit(): void }): React.JSX.Element {
  const href = useEditorState({ editor, selector: ({ editor: e }) => (e.isActive('link') ? ((e.getAttributes('link').href as string | undefined) ?? '') : '') })
  return (
    <BubbleMenu editor={editor} pluginKey="linkBubble" shouldShow={({ editor: e }) => e.isActive('link') && e.isEditable} options={{ placement: 'bottom-start', offset: 6 }} className="link-bubble">
      <Icon name="link" size={15} className="muted" />
      <a
        className="link-href ellipsis"
        href={href}
        title={href}
        onClick={(e) => {
          e.preventDefault()
          if (href.startsWith('#')) return
          window.open(href, '_blank', 'noopener')
        }}
      >
        {href.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') || href}
      </a>
      <IconButton icon="open_in_new" label="Open" size={15} disabled={href.startsWith('#')} onClick={() => window.open(href, '_blank', 'noopener')} />
      <IconButton icon="edit" label="Edit the link" size={15} onClick={onEdit} />
      <IconButton icon="link_off" label="Remove the link" size={15} onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()} />
    </BubbleMenu>
  )
}

/** A picture's description, for people who can not see it. */
export function AltModal({ editor, onClose }: { editor: Editor; onClose(): void }): React.JSX.Element {
  const [alt, setAlt] = useState((editor.getAttributes('image').alt as string | undefined) ?? '')
  const apply = (): void => {
    editor.chain().focus().updateAttributes('image', { alt: alt.trim() || null }).run()
    onClose()
  }
  return (
    <Modal
      title="Describe the picture"
      icon="image"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" onClick={apply}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Description" hint="Read aloud to people who can not see the picture, and kept in Word files.">
        <textarea className="text-input" rows={3} value={alt} autoFocus onChange={(e) => setAlt(e.target.value)} />
      </Field>
    </Modal>
  )
}
