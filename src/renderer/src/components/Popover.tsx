import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './Icon'

/**
 * A floating panel under a point (x is its centre or its right edge). Closes on
 * a click outside, Escape, or when the window loses focus.
 */
export function Popover({
  x,
  y,
  align = 'center',
  onClose,
  className = '',
  label,
  children
}: {
  x: number
  y: number
  align?: 'center' | 'right'
  onClose(): void
  className?: string
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const close = useRef(onClose)
  close.current = onClose

  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    const m = 8
    const left = align === 'right' ? x - box.width : x - box.width / 2
    setPos({ left: Math.max(m, Math.min(left, window.innerWidth - box.width - m)), top: Math.max(m, Math.min(y, window.innerHeight - box.height - m)) })
  }, [x, y, align])

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Element
      // A dropdown's list opens outside the popover but belongs to it.
      if (!ref.current?.contains(t) && !t.closest?.('.dropdown-list')) close.current()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close.current()
    }
    const onBlur = (): void => close.current()
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  return (
    <div ref={ref} className={`popover ${className}`} role="dialog" aria-label={label} style={pos ?? { left: -9999, top: -9999 }}>
      {children}
    </div>
  )
}

/** A site's icon, or a globe when it has none (or it fails to load). */
export function SiteIcon({ favicon, size = 16 }: { favicon: string | null | undefined; size?: number }): React.JSX.Element {
  const [broken, setBroken] = useState<string | null>(null)
  if (favicon && broken !== favicon)
    return <img className="tab-favicon" style={{ width: size, height: size, flexBasis: size }} src={favicon} alt="" onError={() => setBroken(favicon)} />
  return <Icon name="public" size={size - 1} className="tab-icon muted" />
}
