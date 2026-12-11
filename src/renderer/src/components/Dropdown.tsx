import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'

export interface DropdownOption<T> {
  value: T
  label: string
  /** Options with a group show under its heading (in the order given). */
  group?: string
  icon?: string
}

/**
 * A select box in the browser's style. Native <select> lists are drawn by
 * Windows and cannot take the theme, so the list is drawn here: arrows, Home,
 * End, Enter, Escape and typing a letter work as in a native one.
 */
export function Dropdown<T extends string | number>({
  value,
  options,
  onChange,
  label,
  className = '',
  /** Shown when no option has the value. */
  placeholder = ''
}: {
  value: T
  options: DropdownOption<T>[]
  onChange(value: T): void
  label: string
  className?: string
  placeholder?: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const current = options.find((o) => o.value === value)

  const step = (delta: number): void => {
    const i = options.findIndex((o) => o.value === value)
    const next = options[Math.max(0, Math.min(options.length - 1, i + delta))]
    if (next && next.value !== value) onChange(next.value)
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`dropdown ${open ? 'open' : ''} ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        title={current?.label}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && e.altKey) setOpen(true)
          else if (e.key === 'Enter' || e.key === ' ') setOpen(true)
          else if (e.key === 'ArrowDown') step(1)
          else if (e.key === 'ArrowUp') step(-1)
          else return
          e.preventDefault()
        }}
      >
        {current?.icon && <Icon name={current.icon} size={15} className="muted" />}
        <span className="dropdown-value ellipsis">{current?.label ?? placeholder}</span>
        <Icon name="expand_more" size={16} className="dropdown-arrow" />
      </button>
      {open &&
        createPortal(
          <DropdownList
            anchor={buttonRef}
            options={options}
            value={value}
            label={label}
            onPick={(v) => {
              setOpen(false)
              buttonRef.current?.focus()
              if (v !== value) onChange(v)
            }}
            onClose={() => {
              setOpen(false)
              buttonRef.current?.focus()
            }}
          />,
          document.body
        )}
    </>
  )
}

function DropdownList<T extends string | number>({
  anchor,
  options,
  value,
  label,
  onPick,
  onClose
}: {
  anchor: React.RefObject<HTMLButtonElement | null>
  options: DropdownOption<T>[]
  value: T
  label: string
  onPick(value: T): void
  onClose(): void
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => o.value === value)))
  const [pos, setPos] = useState<React.CSSProperties>({ left: -9999, top: -9999 })
  const typed = useRef({ text: '', at: 0 })
  const close = useRef(onClose)
  close.current = onClose

  // Under the button, or above it when there is no room below; at least as wide as the button.
  useLayoutEffect(() => {
    const box = anchor.current?.getBoundingClientRect()
    const list = ref.current
    if (!box || !list) return
    const m = 8
    const height = Math.min(list.scrollHeight, 320)
    const below = window.innerHeight - box.bottom - m
    const top = below >= height + 4 || below >= box.top - m ? box.bottom + 4 : Math.max(m, box.top - 4 - height)
    const width = Math.max(box.width, list.offsetWidth)
    setPos({ left: Math.max(m, Math.min(box.left, window.innerWidth - width - m)), top, minWidth: box.width, maxHeight: Math.min(320, Math.max(below, box.top - m) - 4) })
    list.focus()
  }, [anchor])

  useEffect(() => {
    ref.current?.querySelector('.dropdown-item.active')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !anchor.current?.contains(t)) close.current()
    }
    const shut = (): void => close.current()
    const onWheel = (e: WheelEvent): void => {
      if (!ref.current?.contains(e.target as Node)) close.current()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('blur', shut)
    window.addEventListener('resize', shut)
    document.addEventListener('wheel', onWheel, { capture: true, passive: true })
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('blur', shut)
      window.removeEventListener('resize', shut)
      document.removeEventListener('wheel', onWheel, true)
    }
  }, [anchor])

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') setActive((i) => Math.min(options.length - 1, i + 1))
    else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1))
    else if (e.key === 'Home' || e.key === 'PageUp') setActive(0)
    else if (e.key === 'End' || e.key === 'PageDown') setActive(options.length - 1)
    else if (e.key === 'Enter' || e.key === ' ') options[active] && onPick(options[active].value)
    else if (e.key === 'Escape' || e.key === 'Tab') onClose()
    else if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
      // Typing jumps to the first option that starts with what was typed.
      const now = Date.now()
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : '') + e.key.toLowerCase(), at: now }
      const i = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text))
      if (i >= 0) setActive(i)
      else return
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  let lastGroup: string | undefined
  return (
    <div
      ref={ref}
      className="dropdown-list"
      role="listbox"
      aria-label={label}
      tabIndex={-1}
      style={pos}
      onKeyDown={onKey}
      onContextMenu={(e) => e.preventDefault()}
    >
      {options.map((o, i) => {
        const heading = o.group && o.group !== lastGroup ? o.group : null
        lastGroup = o.group
        return (
          <div key={String(o.value)}>
            {heading && <div className="dropdown-group">{heading}</div>}
            <button
              type="button"
              role="option"
              aria-selected={o.value === value}
              className={`dropdown-item ${i === active ? 'active' : ''} ${o.value === value ? 'selected' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => onPick(o.value)}
            >
              {o.icon && <Icon name={o.icon} size={15} className="muted" />}
              <span className="ellipsis">{o.label}</span>
              {o.value === value && <Icon name="check" size={15} className="dropdown-check" />}
            </button>
          </div>
        )
      })}
    </div>
  )
}
