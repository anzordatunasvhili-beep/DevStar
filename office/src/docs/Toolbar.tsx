import { useEditorState, type Editor } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../shared/Icon'
import { ColorPicker, Popup } from '../shared/ui'
import { computerFonts } from './convert'
import { firstFont, fontStack, FONTS, PX, type DocStyles, type StyleKey } from './model'

/* The ribbon of Dev Star Docs, in one row that wraps: text, paragraphs, lists and inserting; and a
   second row for the table or picture the cursor is in. */

const keep = (e: React.MouseEvent): void => e.preventDefault()

export function TB({ icon, title, on, disabled, onClick, children }: { icon: string; title: string; on?: boolean; disabled?: boolean; onClick(): void; children?: React.ReactNode }): React.JSX.Element {
  return (
    <button type="button" className={`tb-btn ${on ? 'on' : ''}`} title={title} aria-label={title} aria-pressed={on} disabled={disabled} onMouseDown={keep} onClick={onClick}>
      <Icon name={icon} size={18} />
      {children}
    </button>
  )
}

/** A toolbar button with a panel under it. */
export function Pop({
  icon,
  label,
  title,
  className = '',
  panel,
  children,
  caret = true
}: {
  icon?: string
  label?: React.ReactNode
  title: string
  className?: string
  panel?: string
  caret?: boolean
  children(close: () => void): React.ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button ref={ref} type="button" className={`tb-btn tb-pop ${open ? 'pressed' : ''} ${className}`} title={title} aria-label={title} aria-haspopup="true" aria-expanded={open} onMouseDown={keep} onClick={() => setOpen(!open)}>
        {icon && <Icon name={icon} size={18} />}
        {label}
        {caret && <Icon name="keyboard_arrow_down" size={14} className="tb-caret" />}
      </button>
      {open && (
        <Popup anchor={ref.current} onClose={() => setOpen(false)} className={`tb-panel ${panel ?? ''}`}>
          {children(() => setOpen(false))}
        </Popup>
      )}
    </>
  )
}

function Item({ icon, label, keys, on, onClick, style }: { icon?: string; label: React.ReactNode; keys?: string; on?: boolean; onClick(): void; style?: React.CSSProperties }): React.JSX.Element {
  return (
    <button type="button" className={`menu-item ${on ? 'checked' : ''}`} onMouseDown={keep} onClick={onClick} style={style}>
      <span className="menu-icon">{on ? <Icon name="check" size={16} /> : icon ? <Icon name={icon} size={17} /> : null}</span>
      <span className="menu-label">{label}</span>
      {keys && <span className="menu-keys">{keys}</span>}
    </button>
  )
}

const SIZES = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 32, 36, 48, 60, 72]
const HIGHLIGHT = ['#fef08a', '#fde047', '#bbf7d0', '#a5f3fc', '#bfdbfe', '#e9d5ff', '#fbcfe8', '#fed7aa', '#e5e7eb']
const BLOCKS: { key: string; label: string; keys?: string }[] = [
  { key: 'p', label: 'Normal text', keys: 'Ctrl+Alt+0' },
  { key: 'h1', label: 'Heading 1', keys: 'Ctrl+Alt+1' },
  { key: 'h2', label: 'Heading 2', keys: 'Ctrl+Alt+2' },
  { key: 'h3', label: 'Heading 3', keys: 'Ctrl+Alt+3' },
  { key: 'h4', label: 'Heading 4', keys: 'Ctrl+Alt+4' },
  { key: 'quote', label: 'Quote' },
  { key: 'code', label: 'Code' }
]
const LINES = [1, 1.15, 1.5, 2, 2.5, 3]
const OL_TYPES: { type: string | null; label: string }[] = [
  { type: null, label: '1. 2. 3.' },
  { type: 'a', label: 'a. b. c.' },
  { type: 'A', label: 'A. B. C.' },
  { type: 'i', label: 'i. ii. iii.' },
  { type: 'I', label: 'I. II. III.' }
]

const pt = (v: unknown): number | null => {
  if (typeof v !== 'string' || !v) return null
  const n = parseFloat(v)
  if (!Number.isFinite(n)) return null
  return v.endsWith('px') ? Math.round(n * 0.75 * 2) / 2 : n
}

export function setBlock(editor: Editor, key: string): void {
  const c = editor.chain().focus()
  if (key !== 'quote' && editor.isActive('blockquote')) c.lift('blockquote')
  if (key === 'p') c.setParagraph()
  else if (key === 'quote') c.setParagraph().setBlockquote()
  else if (key === 'code') c.setCodeBlock()
  else c.setHeading({ level: Number(key.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6 })
  c.run()
}

export function Toolbar({
  editor,
  styles,
  painter,
  onPainter,
  onLink,
  onPicture,
  onFind,
  outline,
  onOutline
}: {
  editor: Editor
  styles: DocStyles
  painter: boolean
  onPainter(): void
  onLink(): void
  onPicture(): void
  onFind(): void
  outline: boolean
  onOutline(): void
}): React.JSX.Element {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const ts = e.getAttributes('textStyle')
      const heading = e.isActive('heading')
      const para = heading ? e.getAttributes('heading') : e.getAttributes('paragraph')
      return {
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        underline: e.isActive('underline'),
        strike: e.isActive('strike'),
        sup: e.isActive('superscript'),
        sub: e.isActive('subscript'),
        code: e.isActive('code'),
        block: e.isActive('codeBlock') ? 'code' : e.isActive('blockquote') ? 'quote' : heading ? `h${e.getAttributes('heading').level as number}` : 'p',
        font: firstFont(ts.fontFamily as string | undefined),
        size: pt(ts.fontSize),
        color: (ts.color as string | undefined) ?? null,
        highlight: (e.getAttributes('highlight').color as string | undefined) ?? null,
        align: ((para.textAlign as string | undefined) ?? 'left') as string,
        line: (para.lineHeight as number | string | undefined) ?? null,
        before: (para.spaceBefore as number | undefined) ?? null,
        after: (para.spaceAfter as number | undefined) ?? null,
        bullet: e.isActive('bulletList'),
        ordered: e.isActive('orderedList'),
        task: e.isActive('taskList'),
        link: e.isActive('link'),
        canUndo: e.can().undo(),
        canRedo: e.can().redo()
      }
    }
  })
  const blockKey = (s.block.startsWith('h') ? s.block : 'body') as StyleKey
  const baseLook = styles[blockKey] ?? styles.body
  const size = s.size ?? baseLook.size
  const font = s.font || baseLook.font
  const [sizeText, setSizeText] = useState(String(size))
  useEffect(() => setSizeText(String(size)), [size])
  const [moreFonts, setMoreFonts] = useState<string[] | null>(null)
  const run = (f: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>): void => void f(editor.chain().focus()).run()

  const applySize = (n: number): void => {
    if (!Number.isFinite(n) || n <= 0) return setSizeText(String(size))
    const v = Math.min(400, Math.max(1, Math.round(n * 2) / 2))
    run((c) => c.setFontSize(`${v}pt`))
    setSizeText(String(v))
  }
  const stepSize = (dir: 1 | -1): void => {
    const next = dir > 0 ? (SIZES.find((x) => x > size) ?? size + 12) : ([...SIZES].reverse().find((x) => x < size) ?? Math.max(1, size - 1))
    applySize(next)
  }
  const blockLabel = BLOCKS.find((b) => b.key === s.block)?.label ?? 'Normal text'
  const lineValue = typeof s.line === 'number' ? s.line : s.line ? null : baseLook.line

  return (
    <div className="doc-toolbar" role="toolbar" aria-label="Formatting">
      <TB icon="undo" title="Undo (Ctrl+Z)" disabled={!s.canUndo} onClick={() => run((c) => c.undo())} />
      <TB icon="redo" title="Redo (Ctrl+Y)" disabled={!s.canRedo} onClick={() => run((c) => c.redo())} />
      <TB icon="format_paint" title={painter ? 'Painting the format: select text to give it the same look (Esc stops)' : 'Copy the format of this text to other text'} on={painter} onClick={onPainter} />
      <span className="sep" />

      <Pop title="Paragraph style" className="tb-style" label={<span className="ellipsis">{blockLabel}</span>}>
        {(close) => (
          <div className="style-menu">
            {BLOCKS.map((b) => {
              const look = b.key.startsWith('h') ? styles[b.key as StyleKey] : styles.body
              return (
                <Item
                  key={b.key}
                  on={s.block === b.key}
                  keys={b.keys}
                  label={
                    <span
                      style={{
                        fontFamily: b.key === 'code' ? 'Consolas, monospace' : fontStack(look.font),
                        fontSize: `${Math.min(19, Math.max(12, look.size * PX * 0.82))}px`,
                        fontWeight: look.bold && b.key !== 'p' ? 700 : 400,
                        fontStyle: b.key === 'quote' || look.italic ? 'italic' : 'normal',
                        color: b.key === 'quote' ? 'var(--text-2)' : undefined
                      }}
                    >
                      {b.label}
                    </span>
                  }
                  onClick={() => {
                    setBlock(editor, b.key)
                    close()
                  }}
                />
              )
            })}
          </div>
        )}
      </Pop>
      <span className="sep" />

      <Pop title="Font" className="tb-font" label={<span className="ellipsis" style={{ fontFamily: fontStack(font) }}>{font}</span>} panel="font-panel">
        {(close) => (
          <div className="font-menu">
            <Item
              label={`Default (${baseLook.font})`}
              on={!s.font}
              onClick={() => {
                run((c) => c.unsetFontFamily())
                close()
              }}
            />
            <div className="menu-sep" />
            {[...new Set([...FONTS, ...(s.font && !FONTS.includes(s.font) ? [s.font] : [])])].map((f) => (
              <Item
                key={f}
                on={s.font === f}
                label={<span style={{ fontFamily: fontStack(f), fontSize: 14 }}>{f}</span>}
                onClick={() => {
                  run((c) => c.setFontFamily(fontStack(f)))
                  close()
                }}
              />
            ))}
            <div className="menu-sep" />
            {moreFonts === null ? (
              <Item icon="text_fields" label="All fonts on this computer…" onClick={() => void computerFonts().then((list) => setMoreFonts(list))} />
            ) : moreFonts.length ? (
              moreFonts
                .filter((f) => !FONTS.includes(f))
                .map((f) => (
                  <Item
                    key={f}
                    on={s.font === f}
                    label={<span style={{ fontFamily: fontStack(f), fontSize: 14 }}>{f}</span>}
                    onClick={() => {
                      run((c) => c.setFontFamily(fontStack(f)))
                      close()
                    }}
                  />
                ))
            ) : (
              <p className="muted small font-note">Dev Star may not list this computer's fonts. The fonts above are on every Windows computer.</p>
            )}
          </div>
        )}
      </Pop>
      <div className="tb-size" title="Font size">
        <button type="button" aria-label="Smaller" title="Smaller" onMouseDown={keep} onClick={() => stepSize(-1)}>
          <Icon name="remove" size={15} />
        </button>
        <input
          aria-label="Font size"
          value={sizeText}
          inputMode="decimal"
          onChange={(e) => setSizeText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') applySize(parseFloat(sizeText))
            if (e.key === 'Escape') {
              setSizeText(String(size))
              editor.commands.focus()
            }
          }}
          onBlur={() => sizeText !== String(size) && applySize(parseFloat(sizeText))}
        />
        <button type="button" aria-label="Bigger" title="Bigger" onMouseDown={keep} onClick={() => stepSize(1)}>
          <Icon name="add" size={15} />
        </button>
      </div>
      <span className="sep" />

      <TB icon="format_bold" title="Bold (Ctrl+B)" on={s.bold} onClick={() => run((c) => c.toggleBold())} />
      <TB icon="format_italic" title="Italic (Ctrl+I)" on={s.italic} onClick={() => run((c) => c.toggleItalic())} />
      <TB icon="format_underlined" title="Underline (Ctrl+U)" on={s.underline} onClick={() => run((c) => c.toggleUnderline())} />
      <TB icon="format_strikethrough" title="Strikethrough (Ctrl+Shift+S)" on={s.strike} onClick={() => run((c) => c.toggleStrike())} />
      <TB icon="superscript" title="Superscript (Ctrl+.)" on={s.sup} onClick={() => run((c) => c.toggleSuperscript())} />
      <TB icon="subscript" title="Subscript (Ctrl+,)" on={s.sub} onClick={() => run((c) => c.toggleSubscript())} />
      <Pop title="Text colour" caret={false} label={<span className="tb-swatch" style={{ background: s.color ?? baseLook.color }} />} icon="format_color_text" className="tb-colour">
        {(close) => (
          <div className="colour-panel">
            <Item
              label="Automatic"
              on={!s.color}
              onClick={() => {
                run((c) => c.unsetColor())
                close()
              }}
            />
            <ColorPicker
              value={s.color ?? ''}
              swatches={['#000000', '#434343', '#7f7f7f', '#d93025', '#e8710a', '#b06000', '#188038', '#0f8f50', '#1a73e8', '#1d57d1', '#163a6b', '#9334e6', '#d01884', '#7a2bb5']}
              onChange={(v) => {
                run((c) => c.setColor(v))
                close()
              }}
            />
          </div>
        )}
      </Pop>
      <Pop title="Highlight" caret={false} label={<span className="tb-swatch" style={{ background: s.highlight ?? 'transparent', outline: s.highlight ? 'none' : undefined }} />} icon="ink_highlighter" className="tb-colour">
        {(close) => (
          <div className="colour-panel">
            <Item
              label="No highlight"
              on={!s.highlight}
              onClick={() => {
                run((c) => c.unsetHighlight())
                close()
              }}
            />
            <ColorPicker
              value={s.highlight ?? ''}
              swatches={HIGHLIGHT}
              onChange={(v) => {
                run((c) => c.setHighlight({ color: v }))
                close()
              }}
            />
          </div>
        )}
      </Pop>
      <span className="sep" />

      <TB icon="link" title="Link (Ctrl+K)" on={s.link} onClick={onLink} />
      <TB icon="image" title="Picture" onClick={onPicture} />
      <Pop icon="table" title="Table" caret={false}>
        {(close) => <TablePicker onPick={(rows, cols) => (run((c) => c.insertTable({ rows, cols, withHeaderRow: true })), close())} />}
      </Pop>
      <Pop icon="add" title="Insert">
        {(close) => (
          <div>
            <Item icon="horizontal_rule" label="Horizontal line" onClick={() => (run((c) => c.setHorizontalRule()), close())} />
            <Item icon="insert_page_break" label="Page break" keys="Ctrl+Enter" onClick={() => (run((c) => c.setPageBreak()), close())} />
            <Item icon="checklist" label="Checklist" keys="Ctrl+Shift+9" onClick={() => (run((c) => c.toggleTaskList()), close())} />
            <Item icon="format_quote" label="Quote" onClick={() => (setBlock(editor, 'quote'), close())} />
            <Item icon="code_blocks" label="Code block" onClick={() => (setBlock(editor, 'code'), close())} />
            <Item icon="calendar_today" label="Today's date" onClick={() => (run((c) => c.insertContent(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }))), close())} />
          </div>
        )}
      </Pop>
      <span className="sep" />

      <TB icon="format_align_left" title="Align left (Ctrl+Shift+L)" on={s.align === 'left'} onClick={() => run((c) => c.setTextAlign('left'))} />
      <TB icon="format_align_center" title="Centre (Ctrl+Shift+E)" on={s.align === 'center'} onClick={() => run((c) => c.setTextAlign('center'))} />
      <TB icon="format_align_right" title="Align right (Ctrl+Shift+R)" on={s.align === 'right'} onClick={() => run((c) => c.setTextAlign('right'))} />
      <TB icon="format_align_justify" title="Justify (Ctrl+Shift+J)" on={s.align === 'justify'} onClick={() => run((c) => c.setTextAlign('justify'))} />
      <Pop icon="format_line_spacing" title="Line and paragraph spacing">
        {(close) => (
          <div>
            {LINES.map((l) => (
              <Item
                key={l}
                label={l === 1 ? 'Single' : l === 2 ? 'Double' : String(l)}
                on={lineValue === l}
                onClick={() => {
                  run((c) => c.setLineSpacing(l === baseLook.line ? null : l))
                  close()
                }}
              />
            ))}
            <div className="menu-sep" />
            <Item
              icon="arrow_upward"
              label={s.before ? 'Remove space before paragraph' : 'Add space before paragraph'}
              onClick={() => {
                run((c) => c.setParagraphSpacing({ before: s.before ? null : 12 }))
                close()
              }}
            />
            <Item
              icon="arrow_downward"
              label={s.after === 0 || (s.after === null && baseLook.after === 0) ? 'Add space after paragraph' : 'Remove space after paragraph'}
              onClick={() => {
                const none = s.after === 0 || (s.after === null && baseLook.after === 0)
                run((c) => c.setParagraphSpacing({ after: none ? (baseLook.after ? null : 8) : 0 }))
                close()
              }}
            />
          </div>
        )}
      </Pop>
      <span className="sep" />

      <TB icon="format_list_bulleted" title="Bulleted list (Ctrl+Shift+8)" on={s.bullet} onClick={() => run((c) => c.toggleBulletList())} />
      <TB icon="format_list_numbered" title="Numbered list (Ctrl+Shift+7)" on={s.ordered} onClick={() => run((c) => c.toggleOrderedList())} />
      <Pop title="Numbering style" className="tb-narrow">
        {(close) => (
          <div>
            {OL_TYPES.map((t) => (
              <Item
                key={t.label}
                label={<span className="mono">{t.label}</span>}
                on={s.ordered && (editor.getAttributes('orderedList').type ?? null) === t.type}
                onClick={() => {
                  run((c) => (editor.isActive('orderedList') ? c : c.toggleOrderedList()).updateAttributes('orderedList', { type: t.type }))
                  close()
                }}
              />
            ))}
          </div>
        )}
      </Pop>
      <TB icon="checklist" title="Checklist (Ctrl+Shift+9)" on={s.task} onClick={() => run((c) => c.toggleTaskList())} />
      <TB icon="format_indent_decrease" title="Decrease indent (Shift+Tab)" onClick={() => run((c) => c.outdent())} />
      <TB icon="format_indent_increase" title="Increase indent (Tab)" onClick={() => run((c) => c.indent())} />
      <span className="sep" />
      <TB icon="format_clear" title="Clear formatting (Ctrl+\)" onClick={() => run((c) => c.unsetAllMarks().clearNodes().setLineSpacing(null).setParagraphSpacing({ before: null, after: null }))} />

      <span className="spacer" />
      <TB icon="search" title="Find and replace (Ctrl+F)" onClick={onFind} />
      <TB icon="toc" title="Outline" on={outline} onClick={onOutline} />
    </div>
  )
}

function TablePicker({ onPick }: { onPick(rows: number, cols: number): void }): React.JSX.Element {
  const [hover, setHover] = useState<[number, number]>([0, 0])
  return (
    <div className="table-picker" onMouseLeave={() => setHover([0, 0])}>
      <div className="table-grid">
        {Array.from({ length: 8 }, (_, r) =>
          Array.from({ length: 10 }, (_, c) => (
            <button
              key={`${r}-${c}`}
              type="button"
              className={r < hover[0] && c < hover[1] ? 'on' : ''}
              aria-label={`${r + 1} by ${c + 1}`}
              onMouseDown={keep}
              onMouseEnter={() => setHover([r + 1, c + 1])}
              onClick={() => onPick(r + 1, c + 1)}
            />
          ))
        )}
      </div>
      <div className="muted small table-size">{hover[0] ? `${hover[0]} × ${hover[1]} table` : 'Choose the size'}</div>
    </div>
  )
}

/** The second row: what can be done to the table or picture the cursor is in. */
export function ContextBar({ editor, onAlt }: { editor: Editor; onAlt(): void }): React.JSX.Element | null {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      table: e.isActive('table'),
      image: e.isActive('image'),
      canMerge: e.can().mergeCells(),
      canSplit: e.can().splitCell(),
      header: e.isActive('tableHeader'),
      fill: ((e.isActive('tableHeader') ? e.getAttributes('tableHeader') : e.getAttributes('tableCell')).backgroundColor as string | undefined) ?? null,
      align: ((e.getAttributes('paragraph').textAlign as string | undefined) ?? 'left') as string,
      width: (e.getAttributes('image').width as number | undefined) ?? null
    })
  })
  const run = (f: (c: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>): void => void f(editor.chain().focus()).run()
  if (s.image)
    return (
      <div className="doc-context" role="toolbar" aria-label="Picture">
        <span className="ctx-label">
          <Icon name="image" size={16} /> Picture
        </span>
        <TB icon="format_align_left" title="On the left" on={s.align === 'left'} onClick={() => run((c) => c.setTextAlign('left'))} />
        <TB icon="format_align_center" title="In the middle" on={s.align === 'center'} onClick={() => run((c) => c.setTextAlign('center'))} />
        <TB icon="format_align_right" title="On the right" on={s.align === 'right'} onClick={() => run((c) => c.setTextAlign('right'))} />
        <span className="sep" />
        <button type="button" className="tb-btn tb-text" onMouseDown={keep} onClick={() => run((c) => c.updateAttributes('image', { width: null, height: null }))}>
          Original size
        </button>
        <button type="button" className="tb-btn tb-text" onMouseDown={keep} onClick={onAlt}>
          Description…
        </button>
        <span className="sep" />
        <TB icon="delete" title="Delete the picture" onClick={() => run((c) => c.deleteSelection())} />
      </div>
    )
  if (!s.table) return null
  return (
    <div className="doc-context" role="toolbar" aria-label="Table">
      <span className="ctx-label">
        <Icon name="table" size={16} /> Table
      </span>
      <TB icon="add_row_above" title="Insert a row above" onClick={() => run((c) => c.addRowBefore())} />
      <TB icon="add_row_below" title="Insert a row below" onClick={() => run((c) => c.addRowAfter())} />
      <TB icon="add_column_left" title="Insert a column on the left" onClick={() => run((c) => c.addColumnBefore())} />
      <TB icon="add_column_right" title="Insert a column on the right" onClick={() => run((c) => c.addColumnAfter())} />
      <span className="sep" />
      <TB icon="cell_merge" title="Merge cells (select several first)" disabled={!s.canMerge} onClick={() => run((c) => c.mergeCells())} />
      <TB icon="splitscreen_vertical_add" title="Split the cell" disabled={!s.canSplit} onClick={() => run((c) => c.splitCell())} />
      <TB icon="title" title="Heading row" on={s.header} onClick={() => run((c) => c.toggleHeaderRow())} />
      <Pop title="Cell colour" icon="format_color_fill" caret={false} label={<span className="tb-swatch" style={{ background: s.fill ?? 'transparent' }} />} className="tb-colour">
        {(close) => (
          <div className="colour-panel">
            <Item
              label="No colour"
              on={!s.fill}
              onClick={() => {
                run((c) => c.setCellAttribute('backgroundColor', null))
                close()
              }}
            />
            <ColorPicker
              value={s.fill ?? ''}
              swatches={['#f1f3f5', '#e5e7eb', '#fef9c3', '#dcfce7', '#e0f2fe', '#ede9fe', '#fce7f3', '#ffedd5', '#1d57d1', '#0f8f50', '#d93025', '#1f1f1f']}
              onChange={(v) => {
                run((c) => c.setCellAttribute('backgroundColor', v))
                close()
              }}
            />
          </div>
        )}
      </Pop>
      <span className="sep" />
      <Pop icon="delete" title="Delete">
        {(close) => (
          <div>
            <Item icon="table_rows" label="Delete row" onClick={() => (run((c) => c.deleteRow()), close())} />
            <Item icon="view_column" label="Delete column" onClick={() => (run((c) => c.deleteColumn()), close())} />
            <Item icon="delete" label="Delete table" onClick={() => (run((c) => c.deleteTable()), close())} />
          </div>
        )}
      </Pop>
    </div>
  )
}
