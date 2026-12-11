import { useEffect, useMemo, useState } from 'react'
import type { HistoryEntry } from '../../../shared/api'
import { usePrefs } from '../prefs'
import { useBrowser } from '../store'
import { hostOf } from '../url'
import { Icon } from './Icon'

/** "Today", "Yesterday", or "Monday, 7 December 2026". */
function dayLabel(time: number): string {
  const day = new Date(time)
  day.setHours(0, 0, 0, 0)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const days = Math.round((today.getTime() - day.getTime()) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

const clock = (time: number): string => new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

/** The pages you visited, newest first, by day (devstar://history, Ctrl+H). */
export function HistoryPage({ tabId }: { tabId: string }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [confirm, setConfirm] = useState(false)
  const saving = usePrefs((s) => s.prefs.saveHistory)

  useEffect(() => {
    let live = true
    const load = (): void => void window.sonico.history.list(query, 1000).then((list) => live && setEntries(list))
    load()
    const off = window.sonico.history.onChanged(load)
    return () => {
      live = false
      off()
    }
  }, [query])

  const days = useMemo(() => {
    const out: { label: string; entries: HistoryEntry[] }[] = []
    for (const e of entries ?? []) {
      const label = dayLabel(e.time)
      const last = out[out.length - 1]
      if (last?.label === label) last.entries.push(e)
      else out.push({ label, entries: [e] })
    }
    return out
  }, [entries])

  const open = (e: HistoryEntry, inNewTab: boolean): void => {
    const s = useBrowser.getState()
    if (inNewTab) s.newTab(e.url, { title: e.title, activate: false, index: s.tabs.findIndex((t) => t.id === tabId) + 1 })
    else s.navigate(tabId, e.url)
  }

  return (
    <div className="history">
      <div className="history-inner">
        <div className="history-head">
          <h1 className="settings-heading">History</h1>
          <div className="spacer" />
          {confirm ? (
            <>
              <span className="settings-desc">Remove every visit?</span>
              <button className="btn small-btn danger" onClick={() => (void window.sonico.history.clear(), setConfirm(false))}>
                Clear history
              </button>
              <button className="btn small-btn" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button className="btn small-btn" disabled={!entries?.length && !query} onClick={() => setConfirm(true)}>
              <Icon name="delete" size={16} />
              Clear history…
            </button>
          )}
        </div>
        <label className="history-search">
          <Icon name="search" size={18} className="muted" />
          <input autoFocus value={query} placeholder="Search history" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
          {query && (
            <button className="icon-btn tiny ghost" aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon name="close" size={14} />
            </button>
          )}
        </label>
        {!saving && (
          <div className="settings-notice">
            <Icon name="history_toggle_off" size={18} />
            <span>History is off: new visits are not saved.</span>
            <button className="btn small-btn" onClick={() => void usePrefs.getState().set({ saveHistory: true })}>
              Turn on
            </button>
          </div>
        )}
        {entries && !entries.length && (
          <div className="history-empty muted">
            <Icon name="history" size={30} />
            {query ? `No visit matches “${query}”.` : 'Pages you visit show here.'}
          </div>
        )}
        {days.map((d) => (
          <section key={d.label} className="history-day card">
            <div className="history-day-title label-mono">{d.label.toUpperCase()}</div>
            {d.entries.map((e) => (
              <div
                key={e.id}
                className="history-row"
                title={e.url}
                onClick={(ev) => open(e, ev.ctrlKey)}
                onAuxClick={(ev) => ev.button === 1 && open(e, true)}
              >
                <span className="history-time mono">{clock(e.time)}</span>
                <HistoryIcon favicon={e.favicon} />
                <span className="history-title ellipsis">{e.title || hostOf(e.url)}</span>
                <span className="history-host ellipsis mono">{hostOf(e.url)}</span>
                <button
                  className="tab-close"
                  aria-label={`Remove ${e.title || e.url} from history`}
                  title="Remove from history"
                  onClick={(ev) => {
                    ev.stopPropagation()
                    void window.sonico.history.remove([e.id])
                  }}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}

function HistoryIcon({ favicon }: { favicon: string | null }): React.JSX.Element {
  const [broken, setBroken] = useState(false)
  if (favicon && !broken) return <img className="tab-favicon" style={{ width: 16, height: 16 }} src={favicon} alt="" onError={() => setBroken(true)} />
  return <Icon name="public" size={15} className="tab-icon muted" />
}
