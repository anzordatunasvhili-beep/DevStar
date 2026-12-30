import { useEffect, useRef } from 'react'
import { useBrowser, type Tab } from '../store'
import { viewOf } from '../views'
import { Icon } from './Icon'

/** Find in page (Ctrl+F): Enter for the next match, Shift+Enter the one before, Esc closes. */
export function FindBar({ tab }: { tab: Tab }): React.JSX.Element | null {
  const find = useBrowser((s) => (s.find?.tabId === tab.id ? s.find : null))
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!find) return
    inputRef.current?.focus()
    inputRef.current?.select()
    // Ask again for what was searched before.
    if (find.query) viewOf(tab.id)?.findInPage(find.query)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find?.focus])

  if (!find) return null
  const { setFindQuery, findStep, closeFind } = useBrowser.getState()
  const none = !!find.query && find.total === 0

  return (
    <div className="findbar" role="search">
      <Icon name="search" size={16} className="muted" />
      <input
        ref={inputRef}
        className={none ? 'none' : ''}
        value={find.query}
        placeholder="Find in page"
        spellCheck={false}
        aria-label="Find in page"
        onChange={(e) => setFindQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') findStep(!e.shiftKey)
          else if (e.key === 'Escape') {
            closeFind()
            viewOf(tab.id)?.focus()
          } else return
          e.preventDefault()
        }}
      />
      <span className="findbar-count mono">{find.query ? `${find.total ? find.current : 0}/${find.total}` : ''}</span>
      <button className="icon-btn tiny ghost" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!find.total} onClick={() => findStep(false)}>
        <Icon name="keyboard_arrow_up" size={18} />
      </button>
      <button className="icon-btn tiny ghost" aria-label="Next match" title="Next (Enter)" disabled={!find.total} onClick={() => findStep(true)}>
        <Icon name="keyboard_arrow_down" size={18} />
      </button>
      <button className="icon-btn tiny ghost" aria-label="Close find" title="Close (Esc)" onClick={closeFind}>
        <Icon name="close" size={16} />
      </button>
    </div>
  )
}
