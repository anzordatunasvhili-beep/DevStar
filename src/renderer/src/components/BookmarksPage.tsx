import { useMemo, useState } from 'react'
import { foldersOf, useBookmarks } from '../data'
import { useBrowser } from '../store'
import { hostOf } from '../url'
import { bookmarkMenu, FolderPicker, openBookmark } from './Bookmarks'
import { Icon } from './Icon'
import { SiteIcon } from './Popover'

/** All bookmarks by folder (devstar://bookmarks, Ctrl+Shift+O). */
export function BookmarksPage({ tabId }: { tabId: string }): React.JSX.Element {
  const list = useBookmarks((s) => s.list)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const folders = foldersOf(list)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const match = q ? list.filter((b) => `${b.title} ${b.url} ${b.folder}`.toLowerCase().includes(q)) : list
    return folders.map((f) => ({ folder: f, items: match.filter((b) => b.folder === f) })).filter((g) => g.items.length)
  }, [list, query, folders])

  const open = (url: string, title: string, newTab: boolean): void => {
    if (newTab) openBookmark({ url, title }, true)
    else useBrowser.getState().navigate(tabId, url)
  }

  return (
    <div className="history">
      <div className="history-inner">
        <div className="history-head">
          <h1 className="settings-heading">Bookmarks</h1>
          <span className="muted small mono">{list.length}</span>
          <div className="spacer" />
          <button className="btn small-btn" onClick={() => useBrowser.getState().openSettings('import')}>
            <Icon name="download" size={16} />
            Import from another browser…
          </button>
        </div>
        <label className="history-search">
          <Icon name="search" size={18} className="muted" />
          <input autoFocus value={query} placeholder="Search bookmarks" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {!shown.length && (
          <div className="history-empty muted">
            <Icon name="bookmarks" size={30} />
            {query ? `No bookmark matches “${query}”.` : 'Pages you bookmark (the star in the address bar, Ctrl+D) show here.'}
          </div>
        )}
        {shown.map((g) => (
          <section key={g.folder} className="history-day card">
            <div className="history-day-title label-mono">
              <Icon name={g.folder ? 'folder' : 'bookmark'} size={13} /> {(g.folder || 'Bookmarks bar').toUpperCase()}
            </div>
            {g.items.map((b) =>
              editing === b.id ? (
                <div key={b.id} className="bookmark-edit-row">
                  <input
                    className="settings-input"
                    autoFocus
                    defaultValue={b.title}
                    aria-label="Name"
                    onBlur={(e) => void window.sonico.bookmarks.update(b.id, { title: e.target.value })}
                  />
                  <input
                    className="settings-input mono"
                    defaultValue={b.url}
                    aria-label="Address"
                    onBlur={(e) => void window.sonico.bookmarks.update(b.id, { url: e.target.value.trim() })}
                  />
                  <FolderPicker value={b.folder} folders={folders} onChange={(folder) => void window.sonico.bookmarks.update(b.id, { folder })} />
                  <button className="btn small-btn" onClick={() => setEditing(null)}>
                    Done
                  </button>
                </div>
              ) : (
                <div
                  key={b.id}
                  className="history-row"
                  title={b.url}
                  onClick={(e) => open(b.url, b.title, e.ctrlKey)}
                  onAuxClick={(e) => e.button === 1 && open(b.url, b.title, true)}
                  onContextMenu={(e) => bookmarkMenu(e, b)}
                >
                  <SiteIcon favicon={b.favicon} />
                  <span className="history-title ellipsis">{b.title || hostOf(b.url)}</span>
                  <span className="history-host ellipsis mono">{hostOf(b.url)}</span>
                  <button
                    className="tab-close"
                    aria-label={`Edit ${b.title}`}
                    title="Edit"
                    onClick={(e) => {
                      e.stopPropagation()
                      setEditing(b.id)
                    }}
                  >
                    <Icon name="edit" size={14} />
                  </button>
                  <button
                    className="tab-close"
                    aria-label={`Remove ${b.title}`}
                    title="Remove"
                    onClick={(e) => {
                      e.stopPropagation()
                      void window.sonico.bookmarks.remove(b.id)
                    }}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              )
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
