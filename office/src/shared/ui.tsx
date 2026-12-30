import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { droppedFiles, openFiles, type OpenedFile } from './files'
import { Icon } from './Icon'

/* The office's controls, in Dev Star's style. */

type ButtonKind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent'

export function Button({
  kind = 'secondary',
  icon,
  children,
  small,
  className = '',
  ...rest
}: { kind?: ButtonKind; icon?: string; small?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>): React.JSX.Element {
  return (
    <button type="button" className={`btn btn-${kind} ${small ? 'btn-small' : ''} ${className}`} {...rest}>
      {icon && <Icon name={icon} size={small ? 16 : 18} />}
      {children}
    </button>
  )
}

export function IconButton({ icon, label, active, size = 18, className = '', ...rest }: { icon: string; label: string; active?: boolean; size?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>): React.JSX.Element {
  return (
    <button type="button" className={`icon-btn ${active ? 'active' : ''} ${className}`} aria-label={label} title={label} aria-pressed={active} {...rest}>
      <Icon name={icon} size={size} />
    </button>
  )
}

export function Field({ label, hint, children, row }: { label: string; hint?: React.ReactNode; children: React.ReactNode; row?: boolean }): React.JSX.Element {
  return (
    <label className={`field ${row ? 'field-row' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

export function Select<T extends string>({ value, onChange, options, className = '', ...rest }: { value: T; onChange(v: T): void; options: { value: T; label: string }[] } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'>): React.JSX.Element {
  return (
    <select className={`select ${className}`} value={value} onChange={(e) => onChange(e.target.value as T)} {...rest}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Segmented<T extends string>({ value, onChange, options, full }: { value: T; onChange(v: T): void; options: { value: T; label: string; icon?: string; title?: string }[]; full?: boolean }): React.JSX.Element {
  return (
    <div className={`segmented ${full ? 'full' : ''}`} role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={16} />}
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({ value, onChange, label, hint }: { value: boolean; onChange(v: boolean): void; label: string; hint?: string }): React.JSX.Element {
  return (
    <div className="toggle-row">
      <span className="toggle-text">
        <span>{label}</span>
        {hint && <span className="field-hint">{hint}</span>}
      </span>
      <button type="button" role="switch" aria-checked={value} aria-label={label} className={`switch ${value ? 'on' : ''}`} onClick={() => onChange(!value)}>
        <span />
      </button>
    </div>
  )
}

export function Slider({ value, onChange, min, max, step = 1, format = (v) => String(v) }: { value: number; onChange(v: number): void; min: number; max: number; step?: number; format?(v: number): string }): React.JSX.Element {
  return (
    <div className="slider">
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="slider-value mono">{format(value)}</span>
    </div>
  )
}

export const SWATCHES = ['#000000', '#434343', '#7f7f7f', '#ffffff', '#d93025', '#e8710a', '#f9ab00', '#188038', '#1a73e8', '#1d57d1', '#9334e6', '#d01884']

export function ColorPicker({ value, onChange, swatches = SWATCHES }: { value: string; onChange(v: string): void; swatches?: string[] }): React.JSX.Element {
  return (
    <div className="swatches">
      {swatches.map((c) => (
        <button key={c} type="button" className={`swatch ${value.toLowerCase() === c ? 'on' : ''}`} style={{ background: c }} aria-label={c} title={c} onClick={() => onChange(c)} />
      ))}
      <label className="swatch swatch-custom" title="Another colour">
        <Icon name="palette" size={14} />
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  )
}

export function NumberInput({ value, onChange, min, max, step = 1, suffix, width = 76 }: { value: number; onChange(v: number): void; min?: number; max?: number; step?: number; suffix?: string; width?: number }): React.JSX.Element {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = (t: string): void => {
    let n = Number(t)
    if (!Number.isFinite(n)) return setText(String(value))
    if (min !== undefined) n = Math.max(min, n)
    if (max !== undefined) n = Math.min(max, n)
    onChange(n)
    setText(String(n))
  }
  return (
    <span className="number-input" style={{ width }}>
      <input type="number" value={text} min={min} max={max} step={step} onChange={(e) => setText(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)} />
      {suffix && <span className="muted">{suffix}</span>}
    </span>
  )
}

export function TextInput({ className = '', ...rest }: React.InputHTMLAttributes<HTMLInputElement>): React.JSX.Element {
  return <input className={`text-input ${className}`} spellCheck={false} {...rest} />
}

/* ---------------- Modal ---------------- */

export function Modal({ title, onClose, children, footer, width = 460, icon }: { title: string; onClose(): void; children: React.ReactNode; footer?: React.ReactNode; width?: number; icon?: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button.btn-primary')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="modal" role="dialog" aria-modal="true" aria-label={title} style={{ width }}>
        <header className="modal-head">
          {icon && <Icon name={icon} size={20} />}
          <h2>{title}</h2>
          <span className="spacer" />
          <IconButton icon="close" label="Close" onClick={onClose} />
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  )
}

/* ---------------- Menus ---------------- */

export interface MenuItem {
  label: string
  icon?: string
  keys?: string
  disabled?: boolean
  danger?: boolean
  onSelect(): void
}
export type MenuEntry = MenuItem | null | false | undefined

export function MenuButton({ label, icon, items, kind = 'ghost', align = 'left', children, title }: { label?: string; icon?: string; items: MenuEntry[]; kind?: ButtonKind; align?: 'left' | 'right'; children?: React.ReactNode; title?: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  const list = items.filter((i, n, all): i is MenuItem | null => i !== false && i !== undefined && !(i === null && (n === 0 || all[n - 1] === null)))
  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className={`btn btn-${kind} ${open ? 'pressed' : ''}`} title={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon && <Icon name={icon} size={18} />}
        {label}
        {children}
        {label && <Icon name="keyboard_arrow_down" size={16} className="muted" />}
      </button>
      {open && (
        <div className={`menu menu-${align}`} role="menu">
          {list.map((item, i) =>
            item === null ? (
              <div key={i} className="menu-sep" />
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                className={`menu-item ${item.danger ? 'danger' : ''}`}
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false)
                  item.onSelect()
                }}
              >
                <span className="menu-icon">{item.icon && <Icon name={item.icon} size={17} />}</span>
                <span className="menu-label">{item.label}</span>
                {item.keys && <span className="menu-keys">{item.keys}</span>}
              </button>
            )
          )}
        </div>
      )}
    </div>
  )
}

/** A floating panel under an element (colour pickers, table sizes…). */
export function Popup({ anchor, onClose, children, className = '' }: { anchor: HTMLElement | null; onClose(): void; children: React.ReactNode; className?: string }): React.JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return
    const a = anchor.getBoundingClientRect()
    const b = ref.current.getBoundingClientRect()
    setPos({ left: Math.max(8, Math.min(a.left, innerWidth - b.width - 8)), top: a.bottom + b.height + 8 > innerHeight ? Math.max(8, a.top - b.height - 4) : a.bottom + 4 })
  }, [anchor])
  useEffect(() => {
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', key)
    }
  }, [anchor, onClose])
  if (!anchor) return null
  return (
    <div ref={ref} className={`popup ${className}`} style={pos ?? { left: -9999, top: -9999 }}>
      {children}
    </div>
  )
}

/* ---------------- Toasts and work in progress ---------------- */

interface Toast {
  id: number
  text: string
  kind: 'info' | 'ok' | 'error'
}
const useToasts = create<{ list: Toast[] }>(() => ({ list: [] }))
let toastId = 0
export function toast(text: string, kind: Toast['kind'] = 'info'): void {
  const id = ++toastId
  useToasts.setState((s) => ({ list: [...s.list, { id, text, kind }].slice(-4) }))
  setTimeout(() => useToasts.setState((s) => ({ list: s.list.filter((t) => t.id !== id) })), kind === 'error' ? 7000 : 3500)
}
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e)) || 'Something went wrong.'

export function Toasts(): React.JSX.Element {
  const list = useToasts((s) => s.list)
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <Icon name={t.kind === 'ok' ? 'check_circle' : t.kind === 'error' ? 'error' : 'info'} size={18} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  )
}

/** Covers the work area while something takes a while. `progress` from 0 to 1, or null when unknown. */
export function Busy({ text, progress, detail, onCancel }: { text: string; progress?: number | null; detail?: string; onCancel?(): void }): React.JSX.Element {
  return (
    <div className="busy">
      <div className="busy-card">
        <div className="busy-spinner" />
        <div className="busy-text">{text}</div>
        {detail && <div className="busy-detail muted">{detail}</div>}
        {progress !== undefined && (
          <div className="progress">
            <div className={`progress-bar ${progress === null ? 'unknown' : ''}`} style={progress === null ? undefined : { width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
        {onCancel && (
          <Button small onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  )
}

/* ---------------- Choosing files ---------------- */

export function DropZone({
  accept,
  multiple,
  onFiles,
  title,
  hint,
  art,
  compact
}: {
  accept: string[]
  multiple?: boolean
  onFiles(files: OpenedFile[]): void
  title: string
  hint?: string
  art?: React.ReactNode
  compact?: boolean
}): React.JSX.Element {
  const [over, setOver] = useState(false)
  const ok = (f: OpenedFile): boolean => accept.some((a) => a === '*' || f.name.toLowerCase().endsWith(a))
  return (
    <div
      className={`dropzone ${over ? 'over' : ''} ${compact ? 'compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        e.preventDefault()
        setOver(false)
        const files = (await droppedFiles(e)).filter(ok)
        if (!files.length) return toast(`Drop ${accept.join(', ')} files here.`, 'error')
        onFiles(multiple ? files : files.slice(0, 1))
      }}
    >
      {art}
      <div className="dropzone-title">{title}</div>
      <Button
        kind="primary"
        icon="upload_file"
        onClick={async () => {
          const files = await openFiles({ accept, multiple })
          if (files.length) onFiles(files)
        }}
      >
        Choose {multiple ? 'files' : 'a file'}
      </Button>
      <div className="dropzone-hint muted">{hint ?? `or drop ${multiple ? 'them' : 'it'} here`}</div>
    </div>
  )
}

/** Something to look at while a list is empty. */
export function Empty({ icon, title, children }: { icon: string; title: string; children?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="empty">
      <Icon name={icon} size={34} />
      <div className="empty-title">{title}</div>
      {children && <div className="empty-text muted">{children}</div>}
    </div>
  )
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}
