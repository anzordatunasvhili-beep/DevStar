import { useLayoutEffect, useRef } from 'react'
import { Icon } from '../../shared/Icon'
import { cssFont, layoutText, measure } from './fonts'
import { LINE_HEIGHT, MARK_PATHS, type Obj, type TextObj } from './model'

/* The things put on a page, drawn as they will look in the PDF, and the frame around the one
   picked. `z` is pixels per point. */

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'a' | 'b'

export function textStyle(o: TextObj, z: number): React.CSSProperties {
  const f = cssFont(o.font, o.bold, o.italic)
  return {
    fontFamily: f.family,
    fontWeight: f.weight,
    fontStyle: f.style,
    fontSize: o.size * z,
    lineHeight: LINE_HEIGHT,
    color: o.color,
    textAlign: o.align
  }
}

/** Typing in a text box: a text area over it, in the same font, growing with what is typed. */
function TextEditing({ o, z, onText, onDone }: { o: TextObj; z: number; onText(text: string): void; onDone(): void }): React.JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    if (o.cover) el.select()
    // Only when it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <textarea
      ref={ref}
      className="obj-textarea"
      value={o.text}
      spellCheck
      style={{ ...textStyle(o, z), whiteSpace: o.wrap ? 'pre-wrap' : 'pre' }}
      onChange={(e) => onText(e.target.value)}
      onBlur={onDone}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onDone()
      }}
      onPointerDown={(e) => e.stopPropagation()}
    />
  )
}

function Stamp({ o, z }: { o: Extract<Obj, { type: 'stamp' }>; z: number }): React.JSX.Element {
  const size = o.h * 0.5
  const tw = measure(o.text, size, 'sans', true, false)
  const s2 = Math.min(size, (size * (o.w * 0.86)) / Math.max(1, tw))
  const border = Math.max(1.5, o.h * 0.06)
  const r = Math.min(o.h * 0.22, 8)
  return (
    <svg width={o.w * z} height={o.h * z} className="obj-svg">
      <rect x={0} y={0} width={o.w * z} height={o.h * z} rx={r * z} fill="none" stroke={o.color} strokeWidth={border * z} />
      <text x={(o.w / 2) * z} y={(o.h / 2 + s2 * 0.36) * z} textAnchor="middle" fill={o.color} style={{ fontFamily: cssFont('sans', true, false).family, fontWeight: 700, fontSize: s2 * z, fontKerning: 'none' }}>
        {o.text}
      </text>
    </svg>
  )
}

export function ObjView({ o, z, editing, onText, onDone }: { o: Obj; z: number; editing?: boolean; onText?(text: string): void; onDone?(): void }): React.JSX.Element {
  const box: React.CSSProperties = { left: o.x * z, top: o.y * z, width: o.w * z, height: o.h * z }
  let inner: React.ReactNode = null
  let cls = ''
  switch (o.type) {
    case 'text': {
      cls = 'obj-text'
      inner = (
        <>
          {o.cover && <div className="obj-cover" style={{ left: (o.cover.x - o.x) * z, top: (o.cover.y - o.y) * z, width: o.cover.w * z, height: o.cover.h * z, background: o.cover.color }} />}
          {o.background && <div className="obj-text-bg" style={{ background: o.background }} />}
          {editing && onText && onDone ? (
            <TextEditing o={o} z={z} onText={onText} onDone={onDone} />
          ) : (
            <div className="obj-lines" style={textStyle(o, z)}>
              {layoutText(o).map((line, i) => (
                <div key={i} className="obj-line">
                  {line || '\u200b'}
                </div>
              ))}
            </div>
          )}
          {!o.text && !editing && <div className="obj-empty" style={textStyle(o, z)} />}
        </>
      )
      break
    }
    case 'image':
      cls = 'obj-image'
      inner = <img src={o.src} alt="" draggable={false} style={{ opacity: o.opacity }} />
      break
    case 'rect':
    case 'ellipse': {
      const sw = o.stroke ? o.width * z : 0
      inner = (
        <svg width={o.w * z} height={o.h * z} className="obj-svg" style={{ opacity: o.opacity }}>
          {o.type === 'rect' ? (
            <rect x={0} y={0} width={o.w * z} height={o.h * z} fill={o.fill ?? 'none'} stroke={o.stroke ?? 'none'} strokeWidth={sw} />
          ) : (
            <ellipse cx={(o.w / 2) * z} cy={(o.h / 2) * z} rx={(o.w / 2) * z} ry={(o.h / 2) * z} fill={o.fill ?? 'none'} stroke={o.stroke ?? 'none'} strokeWidth={sw} />
          )}
        </svg>
      )
      break
    }
    case 'line':
    case 'arrow': {
      const p = (q: [number, number]): [number, number] => [(q[0] - o.x) * z, (q[1] - o.y) * z]
      const [ax, ay] = p(o.a)
      const [bx, by] = p(o.b)
      const ang = Math.atan2(o.b[1] - o.a[1], o.b[0] - o.a[0])
      const len = Math.max(8, o.width * 4) * z
      inner = (
        <svg width={o.w * z} height={o.h * z} className="obj-svg" style={{ opacity: o.opacity }}>
          <g stroke={o.stroke} strokeWidth={o.width * z} strokeLinecap="round" fill="none">
            <line x1={ax} y1={ay} x2={bx} y2={by} />
            {o.type === 'arrow' && [-1, 1].map((s) => <line key={s} x1={bx} y1={by} x2={bx - len * Math.cos(ang + s * 0.45)} y2={by - len * Math.sin(ang + s * 0.45)} />)}
          </g>
        </svg>
      )
      break
    }
    case 'ink':
      inner = (
        <svg width={o.w * z} height={o.h * z} className="obj-svg" style={{ opacity: o.opacity }}>
          <g stroke={o.stroke} strokeWidth={o.width * z} strokeLinecap="round" strokeLinejoin="round" fill="none">
            {o.strokes.map((s, i) => (s.length === 1 ? <circle key={i} cx={(s[0][0] - o.x) * z} cy={(s[0][1] - o.y) * z} r={(o.width * z) / 2} fill={o.stroke} stroke="none" /> : <polyline key={i} points={s.map(([x, y]) => `${(x - o.x) * z},${(y - o.y) * z}`).join(' ')} />))}
          </g>
        </svg>
      )
      break
    case 'highlight':
      cls = 'obj-highlight'
      inner = <div style={{ background: o.color }} />
      break
    case 'whiteout':
      cls = 'obj-whiteout'
      inner = <div style={{ background: o.color }} />
      break
    case 'redact':
      cls = 'obj-redact'
      break
    case 'note':
      cls = 'obj-note'
      inner = (
        <span style={{ background: o.color }} title={o.text || 'Empty note'}>
          <Icon name="sticky_note_2" size={Math.max(12, 14 * z)} />
        </span>
      )
      break
    case 'link':
      cls = 'obj-link'
      inner = (
        <span className="obj-link-tag" title={o.url || `Page ${o.toPage}`}>
          <Icon name="link" size={13} />
        </span>
      )
      break
    case 'check':
    case 'cross': {
      const s = Math.min(o.w, o.h) / 24
      inner = (
        <svg width={24 * s * z} height={24 * s * z} viewBox="0 0 24 24" className="obj-svg">
          <path d={MARK_PATHS[o.type]} fill="none" stroke={o.color} strokeWidth={Math.max(1.2, s * 2.4) / s} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
      break
    }
    case 'stamp':
      inner = <Stamp o={o} z={z} />
      break
  }
  return (
    <div className={`obj ${cls} ${editing ? 'editing' : ''}`} data-id={o.id} style={box}>
      {inner}
    </div>
  )
}

const BOX_HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

export function handlesOf(o: Obj): Handle[] {
  if (o.type === 'line' || o.type === 'arrow') return ['a', 'b']
  if (o.type === 'note') return []
  if (o.type === 'text') return ['w', 'e']
  if (o.type === 'check' || o.type === 'cross' || o.type === 'stamp' || o.type === 'image') return ['nw', 'ne', 'se', 'sw']
  return BOX_HANDLES
}

/** The frame around the picked thing, with its handles and a few quick buttons. */
export function Selection({ o, z, onDelete, onCopy, onEdit }: { o: Obj; z: number; onDelete(): void; onCopy(): void; onEdit?(): void }): React.JSX.Element {
  const pad = 3
  const line = o.type === 'line' || o.type === 'arrow'
  return (
    <>
      <div className={`sel ${line ? 'sel-line' : ''}`} style={{ left: o.x * z - pad, top: o.y * z - pad, width: o.w * z + pad * 2, height: o.h * z + pad * 2 }} data-sel={o.id}>
        {!line &&
          handlesOf(o).map((h) => <span key={h} className={`handle h-${h}`} data-handle={h} />)}
      </div>
      {line &&
        (['a', 'b'] as const).map((h) => {
          const [x, y] = o[h]
          return <span key={h} className="handle handle-point" data-handle={h} data-sel={o.id} style={{ left: x * z, top: y * z }} />
        })}
      <div className="sel-bar" style={{ left: o.x * z + (o.w * z) / 2, top: o.y * z - pad }} onPointerDown={(e) => e.stopPropagation()}>
        {onEdit && (
          <button type="button" title="Change the text" onClick={onEdit}>
            <Icon name="edit" size={16} />
          </button>
        )}
        <button type="button" title="Duplicate (Ctrl+D)" onClick={onCopy}>
          <Icon name="content_copy" size={16} />
        </button>
        <button type="button" title="Delete (Del)" onClick={onDelete}>
          <Icon name="delete" size={16} />
        </button>
      </div>
    </>
  )
}
