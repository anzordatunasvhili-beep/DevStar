import { useEffect, useState } from 'react'
import { Icon } from '../../shared/Icon'
import { Button, ColorPicker, Field, IconButton, NumberInput, Segmented, Slider, TextInput, Toggle } from '../../shared/ui'
import { FONTS } from '../engine'
import { faceKey, faceOf, fontCan, localFamilies, sibling, type LocalFace } from './fonts'
import type { FieldInfo, FieldValues, Obj, TextObj } from './model'
import type { Signature } from './Signature'

/* The panel on the right: how the picked thing looks, or how new things will; the form; finding
   words (and blacking them out); signatures. */

export interface Style {
  font: string
  size: number
  bold: boolean
  italic: boolean
  color: string
  align: 'left' | 'center' | 'right'
  stroke: string
  fill: string | null
  width: number
  opacity: number
  ink: string
  inkWidth: number
  highlight: string
  whiteout: string
  note: string
  mark: string
}

export const DEFAULT_STYLE: Style = {
  font: 'sans',
  size: 12,
  bold: false,
  italic: false,
  color: '#111111',
  align: 'left',
  stroke: '#d93025',
  fill: null,
  width: 2,
  opacity: 1,
  ink: '#1d3fbb',
  inkWidth: 2,
  highlight: '#ffe94d',
  whiteout: '#ffffff',
  note: '#f9ab00',
  mark: '#1d3fbb'
}

export const HIGHLIGHTS = ['#ffe94d', '#9ef07a', '#7fd8ff', '#ff9ed2', '#ffb35c']
const NOTE_COLORS = ['#f9ab00', '#34a853', '#4285f4', '#ea4335', '#a142f4']
const INKS = ['#111111', '#1d3fbb', '#d93025', '#188038', '#e8710a', '#9334e6', '#ffffff']

type Change = (patch: Partial<Obj>, live?: boolean) => void

/** Fonts: the PDF's own six, and those of the computer once asked for. */
function FontSelect({ value, bold, italic, onChange }: { value: string; bold: boolean; italic: boolean; onChange(key: string): void }): React.JSX.Element {
  const [families, setFamilies] = useState<{ family: string; face: LocalFace }[] | null>(null)
  const current = faceOf(value)
  return (
    <div className="font-select">
      <select
        className="select"
        value={current ? `family:${current.family}` : value}
        onChange={async (e) => {
          const v = e.target.value
          if (v === 'more') {
            const list = await localFamilies()
            setFamilies(list)
            return
          }
          if (v.startsWith('family:')) {
            const fam = families?.find((f) => f.family === v.slice(7))
            if (!fam) return
            const key = await faceKey(fam.face)
            onChange((await sibling(key, bold, italic)) ?? key)
            return
          }
          onChange(v)
        }}
      >
        <optgroup label="Fonts in the PDF">
          {FONTS.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </optgroup>
        {current && !families && (
          <optgroup label="On this computer">
            <option value={`family:${current.family}`}>{current.family}</option>
          </optgroup>
        )}
        {families && families.length > 0 && (
          <optgroup label="On this computer">
            {families.map((f) => (
              <option key={f.family} value={`family:${f.family}`}>
                {f.family}
              </option>
            ))}
          </optgroup>
        )}
        {!families && <option value="more">More fonts on this computer…</option>}
      </select>
      {families && families.length === 0 && <p className="muted small">The fonts of this computer could not be listed here.</p>}
    </div>
  )
}

function TextProps({ o, change }: { o: Pick<TextObj, 'font' | 'size' | 'bold' | 'italic' | 'color' | 'align'> & Partial<TextObj>; change(p: Partial<TextObj>, live?: boolean): void }): React.JSX.Element {
  const system = o.font.startsWith('system:')
  const can = system ? { bold: true, italic: true } : fontCan(o.font)
  const style = async (bold: boolean, italic: boolean): Promise<void> => {
    if (system) {
      const key = await sibling(o.font, bold, italic)
      change(key ? { font: key, bold: false, italic: false } : { bold, italic })
    } else change({ bold, italic })
  }
  const face = faceOf(o.font)
  const isBold = system ? (face ? /bold|black|heavy|semibold|demi/i.test(face.style) : o.bold) : o.bold
  const isItalic = system ? (face ? /italic|oblique/i.test(face.style) : o.italic) : o.italic
  return (
    <>
      <Field label="Font">
        <FontSelect value={o.font} bold={isBold} italic={isItalic} onChange={(font) => change({ font, bold: font.startsWith('system:') ? false : o.bold, italic: font.startsWith('system:') ? false : o.italic })} />
      </Field>
      <div className="prop-row">
        <NumberInput value={Math.round(o.size * 10) / 10} min={4} max={300} step={1} suffix="pt" onChange={(size) => change({ size })} />
        <IconButton icon="format_bold" label="Bold (Ctrl+B)" active={isBold} disabled={!can.bold} onClick={() => void style(!isBold, isItalic)} />
        <IconButton icon="format_italic" label="Italic (Ctrl+I)" active={isItalic} disabled={!can.italic} onClick={() => void style(isBold, !isItalic)} />
        <span className="prop-sep" />
        <IconButton icon="format_align_left" label="Align left" active={o.align === 'left'} onClick={() => change({ align: 'left' })} />
        <IconButton icon="format_align_center" label="Centre" active={o.align === 'center'} onClick={() => change({ align: 'center' })} />
        <IconButton icon="format_align_right" label="Align right" active={o.align === 'right'} onClick={() => change({ align: 'right' })} />
      </div>
      <Field label="Colour">
        <ColorPicker value={o.color} onChange={(color) => change({ color })} />
      </Field>
    </>
  )
}

function ObjectProps({ o, change, begin }: { o: Obj; change: Change; begin(): void }): React.JSX.Element | null {
  const live = { onPointerDown: begin }
  switch (o.type) {
    case 'text':
      return (
        <>
          <TextProps o={o} change={change as (p: Partial<TextObj>, live?: boolean) => void} />
          <Toggle value={!!o.background} onChange={(v) => change({ background: v ? '#ffffff' : undefined } as Partial<TextObj>)} label="Background" hint="A filled box behind the text" />
          {o.background && <ColorPicker value={o.background} onChange={(background) => change({ background } as Partial<TextObj>)} />}
          <Toggle value={o.wrap} onChange={(wrap) => change({ wrap } as Partial<TextObj>)} label="Wrap lines" hint="Lines break at the box’s width (drag its sides)" />
          {o.cover && (
            <p className="muted small">
              <Icon name="info" size={14} /> Changed text of the page: the old words are covered with the page’s colour.
            </p>
          )}
        </>
      )
    case 'image':
      return (
        <Field label="See-through">
          <div {...live}>
            <Slider value={Math.round((1 - o.opacity) * 100)} min={0} max={90} step={5} format={(v) => `${v}%`} onChange={(v) => change({ opacity: 1 - v / 100 }, true)} />
          </div>
        </Field>
      )
    case 'rect':
    case 'ellipse':
      return (
        <>
          <Toggle value={!!o.stroke} onChange={(v) => change({ stroke: v ? '#d93025' : null } as Partial<Obj>)} label="Border" />
          {o.stroke && (
            <>
              <ColorPicker value={o.stroke} onChange={(stroke) => change({ stroke } as Partial<Obj>)} />
              <Field label="Thickness">
                <div {...live}>
                  <Slider value={o.width} min={0.5} max={16} step={0.5} format={(v) => `${v} pt`} onChange={(width) => change({ width } as Partial<Obj>, true)} />
                </div>
              </Field>
            </>
          )}
          <Toggle value={!!o.fill} onChange={(v) => change({ fill: v ? '#fde68a' : null } as Partial<Obj>)} label="Fill" />
          {o.fill && <ColorPicker value={o.fill} onChange={(fill) => change({ fill } as Partial<Obj>)} />}
          <Field label="See-through">
            <div {...live}>
              <Slider value={Math.round((1 - o.opacity) * 100)} min={0} max={90} step={5} format={(v) => `${v}%`} onChange={(v) => change({ opacity: 1 - v / 100 } as Partial<Obj>, true)} />
            </div>
          </Field>
        </>
      )
    case 'line':
    case 'arrow':
    case 'ink':
      return (
        <>
          {o.type !== 'ink' && (
            <Segmented
              full
              value={o.type}
              onChange={(type) => change({ type } as Partial<Obj>)}
              options={[
                { value: 'line', label: 'Line', icon: 'horizontal_rule' },
                { value: 'arrow', label: 'Arrow', icon: 'north_east' }
              ]}
            />
          )}
          <Field label="Colour">
            <ColorPicker value={o.stroke} swatches={INKS} onChange={(stroke) => change({ stroke } as Partial<Obj>)} />
          </Field>
          <Field label="Thickness">
            <div {...live}>
              <Slider value={o.width} min={0.5} max={16} step={0.5} format={(v) => `${v} pt`} onChange={(width) => change({ width } as Partial<Obj>, true)} />
            </div>
          </Field>
          <Field label="See-through">
            <div {...live}>
              <Slider value={Math.round((1 - o.opacity) * 100)} min={0} max={90} step={5} format={(v) => `${v}%`} onChange={(v) => change({ opacity: 1 - v / 100 } as Partial<Obj>, true)} />
            </div>
          </Field>
        </>
      )
    case 'highlight':
      return (
        <Field label="Colour">
          <ColorPicker value={o.color} swatches={HIGHLIGHTS} onChange={(color) => change({ color } as Partial<Obj>)} />
        </Field>
      )
    case 'whiteout':
      return (
        <>
          <Field label="Colour" hint="White, or the colour of the page under it">
            <ColorPicker value={o.color} onChange={(color) => change({ color } as Partial<Obj>)} />
          </Field>
          <p className="muted small">Whiteout covers things. To take them out of the file for good, use Black out.</p>
        </>
      )
    case 'redact':
      return (
        <p className="warn-text">
          <Icon name="visibility_off" size={16} /> When you save, everything under this box is removed for good: words, pictures and drawings, not only covered.
        </p>
      )
    case 'note':
      return (
        <>
          <Field label="Note">
            <textarea className="text-input note-input" rows={5} value={o.text} placeholder="Write a note…" autoFocus onFocus={begin} onChange={(e) => change({ text: e.target.value } as Partial<Obj>, true)} />
          </Field>
          <Field label="Colour">
            <ColorPicker value={o.color} swatches={NOTE_COLORS} onChange={(color) => change({ color } as Partial<Obj>)} />
          </Field>
          <p className="muted small">Notes show as a small icon that opens in PDF readers.</p>
        </>
      )
    case 'link':
      return <LinkProps o={o} change={change} begin={begin} />
    case 'check':
    case 'cross':
      return (
        <>
          <Segmented
            full
            value={o.type}
            onChange={(type) => change({ type } as Partial<Obj>)}
            options={[
              { value: 'check', label: 'Tick', icon: 'check' },
              { value: 'cross', label: 'Cross', icon: 'close' }
            ]}
          />
          <Field label="Colour">
            <ColorPicker value={o.color} swatches={INKS} onChange={(color) => change({ color } as Partial<Obj>)} />
          </Field>
        </>
      )
    case 'stamp':
      return (
        <>
          <Field label="Words">
            <TextInput value={o.text} maxLength={40} onFocus={begin} onChange={(e) => change({ text: e.target.value.toUpperCase() } as Partial<Obj>, true)} />
          </Field>
          <Field label="Colour">
            <ColorPicker value={o.color} onChange={(color) => change({ color } as Partial<Obj>)} />
          </Field>
        </>
      )
  }
}

function LinkProps({ o, change, begin }: { o: Extract<Obj, { type: 'link' }>; change: Change; begin(): void }): React.JSX.Element {
  const [kind, setKind] = useState<'url' | 'page'>(o.url || !o.toPage ? 'url' : 'page')
  return (
    <>
      <Segmented
        full
        value={kind}
        onChange={(k) => {
          setKind(k)
          change(k === 'url' ? ({ toPage: 0 } as Partial<Obj>) : ({ url: '', toPage: o.toPage || 1 } as Partial<Obj>))
        }}
        options={[
          { value: 'url', label: 'Web address', icon: 'language' },
          { value: 'page', label: 'Page', icon: 'description' }
        ]}
      />
      {kind === 'url' ? (
        <Field label="Address">
          <TextInput autoFocus placeholder="https://…" value={o.url} onFocus={begin} onChange={(e) => change({ url: e.target.value.trim() } as Partial<Obj>, true)} />
        </Field>
      ) : (
        <Field label="Goes to page">
          <NumberInput value={o.toPage || 1} min={1} onChange={(toPage) => change({ toPage } as Partial<Obj>)} />
        </Field>
      )}
      <p className="muted small">The box can be clicked in PDF readers; it is not drawn.</p>
    </>
  )
}

/** How new things will look, when nothing is picked. */
function toolStyle({ tool, style, setStyle }: { tool: string; style: Style; setStyle(p: Partial<Style>): void }): React.JSX.Element | null {
  if (tool === 'text' || tool === 'date')
    return <TextProps o={{ font: style.font, size: style.size, bold: style.bold, italic: style.italic, color: style.color, align: style.align }} change={(p) => setStyle(p as Partial<Style>)} />
  if (tool === 'draw')
    return (
      <>
        <Field label="Colour">
          <ColorPicker value={style.ink} swatches={INKS} onChange={(ink) => setStyle({ ink })} />
        </Field>
        <Field label="Thickness">
          <Slider value={style.inkWidth} min={0.5} max={12} step={0.5} format={(v) => `${v} pt`} onChange={(inkWidth) => setStyle({ inkWidth })} />
        </Field>
      </>
    )
  if (tool === 'highlight')
    return (
      <Field label="Colour" hint="Drag across words to mark them">
        <ColorPicker value={style.highlight} swatches={HIGHLIGHTS} onChange={(highlight) => setStyle({ highlight })} />
      </Field>
    )
  if (tool === 'rect' || tool === 'ellipse' || tool === 'line' || tool === 'arrow')
    return (
      <>
        <Field label="Colour">
          <ColorPicker value={style.stroke} onChange={(stroke) => setStyle({ stroke })} />
        </Field>
        <Field label="Thickness">
          <Slider value={style.width} min={0.5} max={16} step={0.5} format={(v) => `${v} pt`} onChange={(width) => setStyle({ width })} />
        </Field>
        {(tool === 'rect' || tool === 'ellipse') && (
          <>
            <Toggle value={!!style.fill} onChange={(v) => setStyle({ fill: v ? '#fde68a' : null })} label="Fill" />
            {style.fill && <ColorPicker value={style.fill} onChange={(fill) => setStyle({ fill })} />}
          </>
        )}
      </>
    )
  if (tool === 'whiteout')
    return (
      <Field label="Colour">
        <ColorPicker value={style.whiteout} onChange={(whiteout) => setStyle({ whiteout })} />
      </Field>
    )
  if (tool === 'note')
    return (
      <Field label="Colour">
        <ColorPicker value={style.note} swatches={NOTE_COLORS} onChange={(note) => setStyle({ note })} />
      </Field>
    )
  if (tool === 'check' || tool === 'cross')
    return (
      <Field label="Colour">
        <ColorPicker value={style.mark} swatches={INKS} onChange={(mark) => setStyle({ mark })} />
      </Field>
    )
  return null
}

const TIPS: Record<string, string> = {
  select: 'Click something you added to move it, resize it or change it. Double-click text to type.',
  'edit-text': 'Click a line of the page to change its words. The new text takes the same place, size and colour.',
  text: 'Click where the text goes and type. Drag sideways first for a box whose lines wrap.',
  date: 'Click where today’s date goes.',
  draw: 'Draw with the mouse, a pen or a finger.',
  highlight: 'Drag across words to mark them.',
  rect: 'Drag to draw a rectangle.',
  ellipse: 'Drag to draw an ellipse.',
  line: 'Drag to draw a line.',
  arrow: 'Drag to draw an arrow.',
  whiteout: 'Drag over what should be covered.',
  redact: 'Drag over words or areas to black them out. They are removed for good when you save.',
  note: 'Click where the note goes.',
  link: 'Drag a box that will open a web address or go to a page.',
  check: 'Click where the tick goes.',
  cross: 'Click where the cross goes.'
}

export function PropsPanel({ tool, obj, change, begin, style, setStyle, onDelete, onCopy, onOrder }: { tool: string; obj: Obj | null; change: Change; begin(): void; style: Style; setStyle(p: Partial<Style>): void; onDelete(): void; onCopy(): void; onOrder(front: boolean): void }): React.JSX.Element {
  if (obj)
    return (
      <section className="ed-section">
        <h3>{OBJ_NAMES[obj.type]}</h3>
        <ObjectProps o={obj} change={change} begin={begin} />
        <div className="prop-actions">
          <Button small icon="flip_to_front" onClick={() => onOrder(true)} title="Bring to front">
            Front
          </Button>
          <Button small icon="flip_to_back" onClick={() => onOrder(false)} title="Send to back">
            Back
          </Button>
          <Button small icon="content_copy" onClick={onCopy}>
            Duplicate
          </Button>
          <Button small kind="danger" icon="delete" onClick={onDelete}>
            Delete
          </Button>
        </div>
      </section>
    )
  const tip = TIPS[tool]
  const styleUi = toolStyle({ tool, style, setStyle })
  if (!tip && !styleUi) return <></>
  return (
    <section className="ed-section">
      {tip && <p className="ed-tip">{tip}</p>}
      {styleUi}
    </section>
  )
}

export const OBJ_NAMES: Record<Obj['type'], string> = {
  text: 'Text',
  image: 'Picture',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  arrow: 'Arrow',
  ink: 'Drawing',
  highlight: 'Highlight',
  whiteout: 'Whiteout',
  redact: 'Black-out box',
  note: 'Note',
  link: 'Link',
  check: 'Tick',
  cross: 'Cross',
  stamp: 'Stamp'
}

/* ---------------- The form ---------------- */

export function FormPanel({ fields, values, changed, flatten, setFlatten, onReset, onNext }: { fields: FieldInfo[]; values: FieldValues; changed: boolean; flatten: boolean; setFlatten(v: boolean): void; onReset(): void; onNext(): void }): React.JSX.Element {
  const editable = fields.filter((f) => !f.readOnly)
  const filled = editable.filter((f) => {
    const v = values[f.name]
    return Array.isArray(v) ? v.length > 0 : typeof v === 'boolean' ? v : !!String(v ?? '').trim()
  }).length
  return (
    <section className="ed-section">
      <h3>
        <Icon name="edit_document" size={17} /> Form
      </h3>
      <div className="form-meter">
        <div className="form-meter-bar" style={{ width: `${editable.length ? (filled / editable.length) * 100 : 0}%` }} />
      </div>
      <p className="muted small">
        {filled} of {editable.length} field{editable.length === 1 ? '' : 's'} filled in
      </p>
      <div className="prop-actions">
        <Button small icon="arrow_downward" onClick={onNext}>
          Next empty field
        </Button>
        {changed && (
          <Button small icon="restart_alt" onClick={onReset}>
            Undo all
          </Button>
        )}
      </div>
      <Toggle value={flatten} onChange={setFlatten} label="Make the answers part of the page" hint="They can no longer be changed (flatten)" />
    </section>
  )
}

/* ---------------- Finding words ---------------- */

export const PATTERNS: { label: string; icon: string; re: string }[] = [
  { label: 'Email addresses', icon: 'alternate_email', re: '[\\w.+-]+@[\\w-]+\\.[\\w.-]+' },
  { label: 'Phone numbers', icon: 'call', re: '\\+?\\d[\\d ().-]{6,}\\d' },
  { label: 'Card and account numbers', icon: 'credit_card', re: '\\b(?:\\d[ -]?){12,22}\\d\\b|\\b[A-Z]{2}\\d{2}[A-Z0-9 ]{10,30}\\b' },
  { label: 'Dates', icon: 'calendar_today', re: '\\b\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b' },
  { label: 'Web addresses', icon: 'language', re: '\\bhttps?://\\S+|\\bwww\\.\\S+' }
]

export function SearchPanel({
  query,
  regex,
  setQuery,
  busy,
  count,
  index,
  onGo,
  redact,
  onRedactAll,
  prominent
}: {
  query: string
  regex: boolean
  setQuery(q: string, regex: boolean): void
  busy: boolean
  count: number
  index: number
  onGo(i: number): void
  redact: boolean
  onRedactAll(): void
  prominent?: boolean
}): React.JSX.Element {
  const [text, setText] = useState(regex ? '' : query)
  useEffect(() => {
    if (!regex) setText(query)
  }, [query, regex])
  const pattern = regex ? PATTERNS.find((p) => p.re === query) : null
  return (
    <section className={`ed-section ${prominent ? 'ed-section-main' : ''}`}>
      <h3>
        <Icon name="search" size={17} /> {redact ? 'Find and black out' : 'Find'}
      </h3>
      <div className="search-box">
        <Icon name="search" size={17} className="muted" />
        <input
          className="search-input"
          placeholder="Words to find"
          value={pattern ? pattern.label : text}
          onChange={(e) => {
            setText(e.target.value)
            setQuery(e.target.value, false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && count) onGo((index + (e.shiftKey ? count - 1 : 1)) % count)
          }}
        />
        {(text || pattern) && <IconButton icon="close" size={15} className="small" label="Clear" onClick={() => (setText(''), setQuery('', false))} />}
      </div>
      {redact && (
        <div className="chips pattern-chips">
          {PATTERNS.map((p) => (
            <button key={p.label} type="button" className={`chip ${query === p.re ? 'chip-on' : ''}`} onClick={() => setQuery(query === p.re ? '' : p.re, query !== p.re)}>
              <Icon name={p.icon} size={14} /> {p.label}
            </button>
          ))}
        </div>
      )}
      {query && (
        <div className="search-result">
          <span className="muted small">{busy ? 'Looking…' : count ? `${index + 1} of ${count}` : 'Not found'}</span>
          <span className="spacer" />
          <IconButton icon="keyboard_arrow_up" label="Previous" disabled={!count} onClick={() => onGo((index + count - 1) % count)} />
          <IconButton icon="keyboard_arrow_down" label="Next" disabled={!count} onClick={() => onGo((index + 1) % count)} />
        </div>
      )}
      {redact && query && count > 0 && (
        <Button kind="danger" icon="visibility_off" onClick={onRedactAll}>
          Black out all {count}
        </Button>
      )}
    </section>
  )
}

/* ---------------- Signatures ---------------- */

export function SignPanel({ signatures, onUse, onNew, onForget }: { signatures: Signature[]; onUse(s: Signature): void; onNew(initials: boolean): void; onForget(s: Signature): void }): React.JSX.Element {
  const sigs = signatures.filter((s) => !s.initials)
  const inits = signatures.filter((s) => s.initials)
  const list = (items: Signature[]): React.JSX.Element => (
    <div className="sign-list">
      {items.map((s) => (
        <div key={s.id} className="sign-item">
          <button type="button" className="sign-use" title="Place it on the page" onClick={() => onUse(s)}>
            <img src={s.src} alt="" />
          </button>
          <IconButton icon="close" size={14} className="small" label="Forget it" onClick={() => onForget(s)} />
        </div>
      ))}
    </div>
  )
  return (
    <section className="ed-section">
      <h3>
        <Icon name="signature" size={17} /> Signatures
      </h3>
      {sigs.length > 0 && list(sigs)}
      <Button small icon="add" onClick={() => onNew(false)}>
        {sigs.length ? 'Another signature' : 'Make your signature'}
      </Button>
      <h3 className="ed-sub">Initials</h3>
      {inits.length > 0 && list(inits)}
      <Button small icon="add" onClick={() => onNew(true)}>
        {inits.length ? 'Other initials' : 'Make your initials'}
      </Button>
      <p className="muted small">Click one, then click where it goes on the page.</p>
    </section>
  )
}
