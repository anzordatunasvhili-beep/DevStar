import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Icon } from './Icon'

export interface ContextItem {
  label: string
  icon?: string
  /** Shown on the right, e.g. "Ctrl+C". */
  keys?: string
  disabled?: boolean
  danger?: boolean
  /** The icon's colour, e.g. a group's. */
  color?: string
  onSelect(): void
}

/** null draws a separator; false/undefined entries are skipped, so `cond && item` works. */
export type ContextEntry = ContextItem | null | false | undefined

interface MenuState {
  menu: { x: number; y: number; items: ContextItem[] | (ContextItem | null)[]; title?: string } | null
}

const useContextMenu = create<MenuState>(() => ({ menu: null }))

/** Opens the browser's context menu at the pointer. */
export function openContextMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, entries: ContextEntry[], title?: string): void {
  e.preventDefault()
  e.stopPropagation()
  // Drop leading, trailing and doubled separators.
  const items: (ContextItem | null)[] = []
  for (const entry of entries) {
    if (entry === false || entry === undefined) continue
    if (entry === null && (items.length === 0 || items[items.length - 1] === null)) continue
    items.push(entry)
  }
  while (items.length && items[items.length - 1] === null) items.pop()
  if (!items.length) return
  useContextMenu.setState({ menu: { x: e.clientX, y: e.clientY, items, title } })
}

export function closeContextMenu(): void {
  useContextMenu.setState({ menu: null })
}

export function ContextMenuLayer(): React.JSX.Element | null {
  const menu = useContextMenu((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [active, setActive] = useState(-1)

  const items = menu?.items ?? []
  const enabled = items.map((it, i) => (it && !it.disabled ? i : -1)).filter((i) => i >= 0)

  // Keep the menu inside the window: flip left/up at the edges.
  useLayoutEffect(() => {
    setActive(-1)
    if (!menu || !ref.current) return setPos(null)
    const box = ref.current.getBoundingClientRect()
    const m = 6
    const left = menu.x + box.width > window.innerWidth - m ? Math.max(m, menu.x - box.width) : menu.x
    const top = menu.y + box.height > window.innerHeight - m ? Math.max(m, window.innerHeight - m - box.height) : menu.y
    setPos({ left, top })
    ref.current.focus()
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) closeContextMenu()
    }
    const close = (): void => closeContextMenu()
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    document.addEventListener('wheel', close, { capture: true, passive: true })
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
      document.removeEventListener('wheel', close, true)
    }
  }, [menu])

  if (!menu) return null

  const choose = (item: ContextItem): void => {
    closeContextMenu()
    item.onSelect()
  }

  const onKey = (e: React.KeyboardEvent): void => {
    const at = enabled.indexOf(active)
    if (e.key === 'Escape') closeContextMenu()
    else if (e.key === 'ArrowDown') setActive(enabled[(at + 1) % enabled.length] ?? -1)
    else if (e.key === 'ArrowUp') setActive(enabled[(at - 1 + enabled.length) % enabled.length] ?? -1)
    else if (e.key === 'Home') setActive(enabled[0] ?? -1)
    else if (e.key === 'End') setActive(enabled[enabled.length - 1] ?? -1)
    else if ((e.key === 'Enter' || e.key === ' ') && items[active]) choose(items[active]!)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div
      ref={ref}
      className="ctx-menu"
      role="menu"
      tabIndex={-1}
      aria-label={menu.title ?? 'Context menu'}
      style={pos ?? { left: -9999, top: -9999 }}
      onKeyDown={onKey}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.title && <div className="ctx-title ellipsis">{menu.title}</div>}
      {items.map((item, i) =>
        item === null ? (
          <div key={i} className="ctx-sep" role="separator" />
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`ctx-item ${i === active ? 'active' : ''} ${item.danger ? 'danger' : ''}`}
            disabled={item.disabled}
            onMouseEnter={() => setActive(item.disabled ? -1 : i)}
            onMouseLeave={() => setActive(-1)}
            onClick={() => choose(item)}
          >
            <span className="ctx-icon" style={item.color ? { color: item.color } : undefined}>{item.icon && <Icon name={item.icon} size={16} fill={!!item.color} />}</span>
            <span className="ctx-label">{item.label}</span>
            {item.keys && <span className="ctx-keys">{item.keys}</span>}
          </button>
        )
      )}
    </div>
  )
}
