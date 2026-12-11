import { useEffect, useState } from 'react'
import type { Bookmark } from '../../../shared/api'
import { bookmarkFor, foldersOf, useBookmarks } from '../data'
import { useBrowser } from '../store'
import { hostOf } from '../url'
import { openContextMenu } from './ContextMenu'
import { Dropdown } from './Dropdown'
import { Icon } from './Icon'
import { Popover, SiteIcon } from './Popover'

/** Opens a bookmark: in the active tab, or (Ctrl or middle click) in a new tab behind it. */
export function openBookmark(b: Pick<Bookmark, 'url' | 'title'>, newTab: boolean): void {
  const s = useBrowser.getState()
  if (newTab) s.newTab(b.url, { title: b.title, activate: false, index: s.tabs.findIndex((t) => t.id === s.activeId) + 1 })
  else s.navigate(s.activeId, b.url)
}

/**
 * The star's panel (Ctrl+D): bookmarking a page adds it to the bar at once;
 * the panel lets you rename it, pick a folder or remove it.
 */
export function BookmarkEditor(): React.JSX.Element | null {
  const editor = useBrowser((s) => s.bookmarkEditor)
  const list = useBookmarks((s) => s.list)
  const tab = useBrowser((s) => s.tabs.find((t) => t.id === s.activeId))
  const [adding, setAdding] = useState(false)
  const existing = editor ? bookmarkFor(list, editor.url) : undefined

  // Opening the panel on a page not yet saved saves it.
  useEffect(() => {
    if (!editor || existing || adding) return
    setAdding(true)
    void window.sonico.bookmarks
      .add({ url: editor.url, title: tab?.url === editor.url ? tab.title : '', favicon: tab?.url === editor.url ? tab.favicon : null, folder: '' })
      .finally(() => setAdding(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor?.url])

  if (!editor || !existing) return null
  const close = (): void => useBrowser.setState({ bookmarkEditor: null })
  const folders = foldersOf(list)

  return (
    <Popover x={editor.x} y={editor.y} align="right" onClose={close} className="bookmark-editor" label="Bookmark">
      <div className="popover-title">
        <Icon name="star" size={18} className="star-on" fill />
        Bookmarked
      </div>
      <label className="field">
        <span>Name</span>
        <input
          className="settings-input"
          autoFocus
          defaultValue={existing.title}
          spellCheck={false}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => void window.sonico.bookmarks.update(existing.id, { title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            void window.sonico.bookmarks.update(existing.id, { title: e.currentTarget.value })
            close()
          }}
        />
      </label>
      <label className="field">
        <span>Folder</span>
        <FolderPicker value={existing.folder} folders={folders} onChange={(folder) => void window.sonico.bookmarks.update(existing.id, { folder })} />
      </label>
      <div className="popover-actions">
        <button
          className="btn small-btn"
          onClick={() => {
            void window.sonico.bookmarks.remove(existing.id)
            close()
          }}
        >
          Remove
        </button>
        <div className="spacer" />
        <button className="btn small-btn primary" onClick={close}>
          Done
        </button>
      </div>
    </Popover>
  )
}

const NEW_FOLDER = '\u0000new'

/** A folder: one of those in use, or a new one. */
export function FolderPicker({ value, folders, onChange }: { value: string; folders: string[]; onChange(folder: string): void }): React.JSX.Element {
  const [naming, setNaming] = useState(false)
  if (naming)
    return (
      <input
        className="settings-input"
        autoFocus
        placeholder="New folder name"
        onBlur={(e) => {
          if (e.target.value.trim()) onChange(e.target.value.trim())
          setNaming(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setNaming(false)
        }}
      />
    )
  return (
    <Dropdown
      className="settings-select"
      label="Folder"
      value={value}
      options={[
        ...folders.map((f) => ({ value: f, label: f || 'Bookmarks bar', icon: f ? 'folder' : 'bookmark' })),
        { value: NEW_FOLDER, label: 'New folder…', icon: 'create_new_folder' }
      ]}
      onChange={(v) => (v === NEW_FOLDER ? setNaming(true) : onChange(v))}
    />
  )
}

/** The bar under the title bar (Settings › Appearance): bookmarks of the bar, then folders as menus. */
export function BookmarksBar(): React.JSX.Element {
  const list = useBookmarks((s) => s.list)
  const bar = list.filter((b) => !b.folder)
  const folders = foldersOf(list).filter(Boolean)
  // Only the first level shows as a folder; "A / B" goes in A's menu.
  const top = [...new Set(folders.map((f) => f.split(' / ')[0]))]

  return (
    <nav className="bookmarks-bar" aria-label="Bookmarks bar">
      {!list.length && <span className="muted small">Bookmark pages with the star in the address bar (Ctrl+D).</span>}
      {bar.map((b) => (
        <button
          key={b.id}
          className="bookmark-chip"
          title={`${b.title}\n${b.url}`}
          onClick={(e) => openBookmark(b, e.ctrlKey)}
          onAuxClick={(e) => e.button === 1 && openBookmark(b, true)}
          onContextMenu={(e) => bookmarkMenu(e, b)}
        >
          <SiteIcon favicon={b.favicon} size={14} />
          <span className="ellipsis">{b.title || hostOf(b.url)}</span>
        </button>
      ))}
      {top.map((f) => (
        <button
          key={f}
          className="bookmark-chip"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            const items = list.filter((b) => b.folder === f || b.folder.startsWith(`${f} / `))
            openContextMenu(
              { clientX: r.left, clientY: r.bottom + 4, preventDefault: () => undefined, stopPropagation: () => undefined },
              items.map((b) => ({ label: (b.folder !== f ? `${b.folder.slice(f.length + 3)} › ` : '') + (b.title || hostOf(b.url)), icon: 'public', onSelect: () => openBookmark(b, false) })),
              f
            )
          }}
        >
          <Icon name="folder" size={15} className="muted" />
          <span className="ellipsis">{f}</span>
        </button>
      ))}
      <div className="spacer" />
      <button className="bookmark-chip" onClick={() => useBrowser.getState().run({ type: 'bookmarks' })} title="All bookmarks (Ctrl+Shift+O)">
        <Icon name="bookmarks" size={15} className="muted" />
        All bookmarks
      </button>
    </nav>
  )
}

export function bookmarkMenu(e: React.MouseEvent, b: Bookmark): void {
  openContextMenu(
    e,
    [
      { label: 'Open', icon: 'open_in_browser', onSelect: () => openBookmark(b, false) },
      { label: 'Open in new tab', icon: 'add', onSelect: () => openBookmark(b, true) },
      null,
      { label: 'Copy address', icon: 'link', onSelect: () => void navigator.clipboard.writeText(b.url) },
      {
        label: 'Edit…',
        icon: 'edit',
        onSelect: () => useBrowser.getState().setDialog({ title: 'Rename bookmark', label: 'Name', value: b.title, action: 'Save', onSubmit: (title) => void window.sonico.bookmarks.update(b.id, { title }) })
      },
      { label: 'Remove', icon: 'delete', danger: true, onSelect: () => void window.sonico.bookmarks.remove(b.id) }
    ],
    b.title || b.url
  )
}
