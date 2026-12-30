import { GROUP_COLORS, useBrowser, type Space } from '../store'
import { openContextMenu, type ContextEntry } from './ContextMenu'
import { Icon } from './Icon'

const when = (t: number): string => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function newSpace(): void {
  const s = useBrowser.getState()
  s.setDialog({ title: 'New space', label: 'Name', value: `Space ${s.spaces.length + 1}`, action: 'Create', onSubmit: (name) => s.addSpace(name) })
}

export function saveSnapshotDialog(): void {
  const s = useBrowser.getState()
  const space = s.spaces.find((sp) => sp.id === s.spaceId)
  s.setDialog({ title: 'Save a snapshot of this space', label: 'Name', value: `${space?.name ?? 'Tabs'} · ${when(Date.now())}`, action: 'Save', onSubmit: (name) => s.saveSnapshot(name) })
}

/** The space menu: switch, add, rename, recolour, remove; snapshots of a space's tabs. */
export function openSpaceMenu(e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }): void {
  const s = useBrowser.getState()
  const current = s.spaces.find((sp) => sp.id === s.spaceId)!
  const count = (sp: Space): number => s.tabs.filter((t) => t.spaceId === sp.id).length
  const entries: ContextEntry[] = [
    ...s.spaces.map((sp) => ({
      label: `${sp.name}  ·  ${count(sp)}`,
      icon: sp.id === s.spaceId ? 'radio_button_checked' : 'radio_button_unchecked',
      onSelect: () => s.switchSpace(sp.id)
    })),
    { label: 'New space…', icon: 'add', onSelect: newSpace },
    null,
    {
      label: `Rename “${current.name}”…`,
      icon: 'edit',
      onSelect: () => s.setDialog({ title: 'Rename space', label: 'Name', value: current.name, action: 'Rename', onSubmit: (name) => s.renameSpace(current.id, name) })
    },
    {
      label: 'Next colour',
      icon: 'palette',
      onSelect: () => s.recolorSpace(current.id, GROUP_COLORS[(GROUP_COLORS.indexOf(current.color) + 1) % GROUP_COLORS.length])
    },
    s.spaces.length > 1 && { label: `Close space and its ${count(current)} tabs`, icon: 'delete', danger: true, onSelect: () => s.removeSpace(current.id) },
    null,
    ...s.favourites.map((f) => ({ label: `Open group “${f.name || 'Unnamed group'}” (${f.tabs.length})`, icon: 'label', color: `var(--group-${f.color})`, onSelect: () => s.openFavourite(f.id) })),
    null,
    { label: 'Save snapshot of this space…', icon: 'photo_camera', onSelect: saveSnapshotDialog },
    ...s.snapshots.slice(0, 8).map((snap) => ({ label: `Restore “${snap.name}” (${snap.tabs.length})`, icon: 'restore', onSelect: () => s.restoreSnapshot(snap.id) })),
    s.snapshots.length > 0 && {
      label: 'Forget snapshots…',
      icon: 'delete_sweep',
      onSelect: () =>
        openContextMenu(
          e,
          s.snapshots.map((snap) => ({ label: `${snap.name} · ${when(snap.time)}`, icon: 'close', onSelect: () => s.removeSnapshot(snap.id) })),
          'Click one to forget it'
        )
    }
  ]
  openContextMenu(e, entries, 'Spaces')
}

/** The current space: click for the space menu. `compact` shows only its colour. */
export function SpaceButton({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const space = useBrowser((s) => s.spaces.find((sp) => sp.id === s.spaceId))
  const many = useBrowser((s) => s.spaces.length > 1)
  if (!space) return <></>
  const open = (e: React.MouseEvent): void => {
    const r = e.currentTarget.getBoundingClientRect()
    openSpaceMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() })
  }
  return (
    <button
      className={`space-btn no-drag ${compact ? 'compact' : ''} ${many ? '' : 'single'}`}
      style={{ '--g': `var(--group-${space.color})` } as React.CSSProperties}
      title={`Space: ${space.name}\nClick for spaces and snapshots`}
      onClick={open}
      onContextMenu={open}
    >
      <span className="space-dot" />
      {!compact && <span className="ellipsis">{space.name}</span>}
      {!compact && <Icon name="unfold_more" size={14} className="muted" />}
    </button>
  )
}
