import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { GROUP_COLORS, useBrowser } from '../store'
import { Icon } from './Icon'

/** A small panel to name a group and pick its colour. Enter, Escape or a click outside closes it. */
export function GroupEditor(): React.JSX.Element | null {
  const editor = useBrowser((s) => s.groupEditor)
  const group = useBrowser((s) => s.groups.find((g) => g.id === s.groupEditor?.id))
  const { updateGroup, editGroup, ungroup, closeGroup, newTab } = useBrowser.getState()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect()
    if (!editor || !box) return setPos(null)
    const m = 8
    setPos({ left: Math.min(editor.x, window.innerWidth - box.width - m), top: Math.min(editor.y + 6, window.innerHeight - box.height - m) })
  }, [editor])

  useEffect(() => {
    if (!editor) return
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) editGroup(null)
    }
    const close = (): void => editGroup(null)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('blur', close)
    }
  }, [editor, editGroup])

  // The group went away (its last tab closed).
  useEffect(() => {
    if (editor && !group) editGroup(null)
  }, [editor, group, editGroup])

  if (!editor || !group) return null
  const close = (): void => editGroup(null)
  return (
    <div ref={ref} className="group-editor" role="dialog" aria-label="Tab group" style={pos ?? { left: -9999, top: -9999 }}>
      <input
        autoFocus
        value={group.name}
        placeholder="Name this group"
        aria-label="Group name"
        spellCheck={false}
        onChange={(e) => updateGroup(group.id, { name: e.target.value.slice(0, 40) })}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && close()}
      />
      <div className="group-colors" role="radiogroup" aria-label="Group colour">
        {GROUP_COLORS.map((c) => (
          <button
            key={c}
            role="radio"
            aria-checked={group.color === c}
            aria-label={c}
            title={c[0].toUpperCase() + c.slice(1)}
            className={`group-swatch ${group.color === c ? 'on' : ''}`}
            style={{ '--g': `var(--group-${c})` } as React.CSSProperties}
            onClick={() => updateGroup(group.id, { color: c })}
          />
        ))}
      </div>
      <div className="group-editor-actions">
        <button className="ctx-item" onClick={() => (newTab(undefined, { groupId: group.id }), close())}>
          <span className="ctx-icon"><Icon name="add" size={16} /></span>
          <span className="ctx-label">New tab in group</span>
        </button>
        <button className="ctx-item" onClick={() => (ungroup(group.id), close())}>
          <span className="ctx-icon"><Icon name="label_off" size={16} /></span>
          <span className="ctx-label">Ungroup</span>
        </button>
        <button className="ctx-item danger" onClick={() => (closeGroup(group.id), close())}>
          <span className="ctx-icon"><Icon name="close" size={16} /></span>
          <span className="ctx-label">Close group</span>
        </button>
      </div>
    </div>
  )
}
