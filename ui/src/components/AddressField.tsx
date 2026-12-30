import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { bookmarkFor, useBookmarks } from '../data'
import { getPrefs, usePrefs } from '../prefs'
import { useBrowser, type Tab } from '../store'
import { tabTitle } from '../tabs'
import { hostOf, INTERNAL_PAGES, isInternal, isWeb, searchEngine, toUrl } from '../url'
import { viewOf } from '../views'
import { siteOf, stepZoom, useZoom, zoomFor } from '../zoom'
import { openContextMenu } from './ContextMenu'
import { Icon } from './Icon'
import { SiteIcon } from './Popover'

/** The last focus request (store.focusAddress) a field acted on. */
let handledFocus = 0

/** "https://www.example.com/a?b" → "example.com/a?b": what the address shows while you are not typing. */
function shortUrl(url: string): string {
  return url.replace(/^https:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '')
}

interface Suggestion {
  key: string
  kind: 'go' | 'search' | 'tab' | 'bookmark' | 'history'
  text: string
  detail?: string
  url: string
  favicon?: string | null
  tabId?: string
}

/**
 * Suggestions as you type: what you typed, open tabs ("switch to tab"),
 * bookmarks, history, then the search engine's suggestions.
 */
function useSuggestions(text: string, active: boolean, tabId: string | undefined): Suggestion[] {
  const [remote, setRemote] = useState<{ history: Suggestion[]; search: string[] }>({ history: [], search: [] })
  const bookmarks = useBookmarks((s) => s.list)
  const tabs = useBrowser((s) => s.tabs)
  const q = text.trim()

  useEffect(() => {
    if (!active || !q) return setRemote({ history: [], search: [] })
    let live = true
    const t = window.setTimeout(() => {
      void window.sonico.history.suggest(q, 6).then((h) => {
        if (live) setRemote((r) => ({ ...r, history: h.map((p) => ({ key: `h-${p.url}`, kind: 'history', text: p.title || hostOf(p.url), detail: shortUrl(p.url), url: p.url, favicon: p.favicon })) }))
      })
      if (getPrefs().searchSuggestions && !/^[a-z]+:\/\//i.test(q)) void window.sonico.browser.suggest(q).then((s) => live && setRemote((r) => ({ ...r, search: s })))
    }, 90)
    return () => {
      live = false
      window.clearTimeout(t)
    }
  }, [q, active])

  if (!active || !q) return []
  const engine = searchEngine(getPrefs())
  const words = q.toLowerCase().split(/\s+/)
  const has = (s: string): boolean => words.every((w) => s.toLowerCase().includes(w))
  const out: Suggestion[] = []
  const seen = new Set<string>()
  const typed = toUrl(q, engine.url)
  if (typed) {
    const search = !isInternal(typed) && typed === engine.url.replace('%s', encodeURIComponent(q))
    out.push({ key: 'typed', kind: search ? 'search' : 'go', text: search ? q : typed, detail: search ? `Search ${engine.name}` : undefined, url: typed })
    seen.add(typed)
  }
  for (const t of tabs) {
    if (t.id === tabId || !t.url || !has(`${tabTitle(t)} ${t.url}`) || seen.has(t.url)) continue
    seen.add(t.url)
    out.push({ key: `t-${t.id}`, kind: 'tab', text: tabTitle(t), detail: 'Switch to tab', url: t.url, favicon: t.favicon, tabId: t.id })
    if (out.length > 3) break
  }
  let marks = 0
  for (const b of bookmarks) {
    if (marks >= 3 || seen.has(b.url) || !has(`${b.title} ${b.url}`)) continue
    seen.add(b.url)
    marks++
    out.push({ key: `b-${b.id}`, kind: 'bookmark', text: b.title || hostOf(b.url), detail: shortUrl(b.url), url: b.url, favicon: b.favicon })
  }
  for (const h of remote.history) {
    if (seen.has(h.url) || out.length >= 8) continue
    seen.add(h.url)
    out.push(h)
  }
  for (const s of remote.search) {
    const url = engine.url.replace('%s', encodeURIComponent(s))
    if (seen.has(url) || s.toLowerCase() === q.toLowerCase() || out.length >= 12) continue
    seen.add(url)
    out.push({ key: `s-${s}`, kind: 'search', text: s, url })
  }
  return out
}

const KIND_ICON: Record<Suggestion['kind'], string> = { go: 'arrow_outward', search: 'search', tab: 'tab', bookmark: 'star', history: 'history' }

/**
 * Where you type an address or a search. `bar`: a field of its own (vertical
 * and classic layouts). `inline`: inside the active tab (compact layout).
 */
export function AddressField({ tab, variant }: { tab: Tab | undefined; variant: 'bar' | 'inline' }): React.JSX.Element {
  const focusAddress = useBrowser((s) => s.focusAddress)
  const navigate = useBrowser((s) => s.navigate)
  const engine = usePrefs((s) => searchEngine(s.prefs).name)
  const [text, setText] = useState(tab?.url ?? '')
  const [focused, setFocused] = useState(false)
  const [typing, setTyping] = useState(false)
  const [index, setIndex] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const shownTab = useRef(tab?.id)
  const suggestions = useSuggestions(text, focused && typing, tab?.id)

  // Show the page's address unless you are typing one; switching tabs drops what was typed.
  const typingRef = useRef(false)
  typingRef.current = typing
  useEffect(() => {
    const switched = shownTab.current !== tab?.id
    shownTab.current = tab?.id
    if (switched || !typingRef.current) {
      setText(tab?.url ?? '')
      setTyping(false)
    }
  }, [tab?.url, tab?.id])

  // Ctrl+L (or a new tab) asks for the keyboard. Only a new request counts: the
  // field mounts again when the active tab changes, and that must not steal focus.
  useEffect(() => {
    const input = inputRef.current
    if (!input || focusAddress === handledFocus) return
    handledFocus = focusAddress
    input.focus()
    input.select()
  }, [focusAddress])

  useEffect(() => setIndex(-1), [text])

  const url = tab?.url ?? ''
  const web = isWeb(url)
  const icon = !url ? 'search' : isInternal(url) ? (INTERNAL_PAGES[url]?.icon ?? 'settings') : url.startsWith('https://') ? 'lock' : 'public'
  const value = focused || variant === 'bar' ? text : shortUrl(text)

  const go = (s: Suggestion | undefined, inNewTab = false): void => {
    if (!tab) return
    const st = useBrowser.getState()
    if (s?.tabId) st.activate(s.tabId)
    else if (inNewTab) st.newTab(s?.url ?? toUrl(text, searchEngine(getPrefs()).url) ?? undefined)
    else if (s) navigate(tab.id, s.url)
    else navigate(tab.id, text)
    setTyping(false)
    inputRef.current?.blur()
  }

  return (
    <form
      ref={formRef}
      className={`address address-${variant} no-drag ${focused ? 'focused' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        go(suggestions[index])
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {variant === 'bar' && <Icon name={icon} size={16} className="muted" />}
      <input
        ref={inputRef}
        value={value}
        spellCheck={false}
        placeholder={`Search with ${engine} or type an address`}
        aria-label="Address"
        aria-autocomplete="list"
        aria-expanded={suggestions.length > 0}
        onChange={(e) => {
          setText(e.target.value)
          setTyping(true)
        }}
        onFocus={(e) => {
          setFocused(true)
          const input = e.currentTarget
          requestAnimationFrame(() => input.select())
        }}
        onBlur={() => {
          setFocused(false)
          setTyping(false)
          // What was typed and not opened goes; the page's address comes back.
          setText(tab?.url ?? '')
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && suggestions.length) setIndex((i) => (i + 1) % suggestions.length)
          else if (e.key === 'ArrowUp' && suggestions.length) setIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1))
          else if (e.key === 'Enter' && (e.altKey || e.ctrlKey)) go(suggestions[index] ?? suggestions[0], true)
          else if (e.key === 'Escape') {
            if (typing && suggestions.length) setTyping(false)
            else {
              setText(url)
              e.currentTarget.blur()
              if (tab) viewOf(tab.id)?.focus()
            }
          } else return
          e.preventDefault()
        }}
      />
      {web && tab && !focused && <PageChips tab={tab} />}
      {variant === 'bar' && !web && <kbd>Ctrl L</kbd>}
      {tab?.loading && <span className="address-progress" />}
      {suggestions.length > 0 && <SuggestionList anchor={formRef} items={suggestions} index={index} onPick={(s, newTab) => go(s, newTab)} />}
    </form>
  )
}

/** Zoom, ad blocking and the bookmark star for the page on show. */
function PageChips({ tab }: { tab: Tab }): React.JSX.Element {
  const defaultZoom = usePrefs((s) => s.prefs.defaultZoom)
  const adBlock = usePrefs((s) => s.prefs.adBlock)
  const allowList = usePrefs((s) => s.prefs.adBlockAllow)
  const zoom = useZoom((s) => zoomFor(s.sites, tab.url, defaultZoom))
  const bookmarked = useBookmarks((s) => !!bookmarkFor(s.list, tab.url))
  const host = hostOf(tab.url)
  const allowed = allowList.some((a) => host === a || host.endsWith(`.${a}`))

  const shieldMenu = (e: React.MouseEvent): void => {
    const r = e.currentTarget.getBoundingClientRect()
    const prefs = usePrefs.getState()
    const set = (list: string[]): void => {
      void prefs.set({ adBlockAllow: list })
      viewOf(tab.id)?.reload()
    }
    openContextMenu(
      { clientX: r.left, clientY: r.bottom + 6, preventDefault: () => e.preventDefault(), stopPropagation: () => e.stopPropagation() },
      [
        allowed
          ? { label: `Block ads on ${host} again`, icon: 'shield', onSelect: () => set(allowList.filter((a) => !(host === a || host.endsWith(`.${a}`)))) }
          : { label: `Allow ads on ${host}`, icon: 'remove_moderator', onSelect: () => set([...allowList, host]) },
        { label: 'Ad blocking settings', icon: 'settings', onSelect: () => useBrowser.getState().openSettings('privacy') }
      ],
      allowed ? `Ads are allowed on ${host}` : `${tab.blocked} ad and tracker request${tab.blocked === 1 ? '' : 's'} blocked`
    )
  }

  return (
    <span className="address-chips">
      {zoom !== 100 && (
        <button type="button" className="address-chip mono" title="Zoom of this site — click to reset (Ctrl+0)" onClick={() => stepZoom(tab.url, 0)}>
          {zoom}%
        </button>
      )}
      {tab.reader && (
        <button type="button" className="address-chip" title="Close reader view (F9)" onClick={() => useBrowser.getState().update(tab.id, { reader: false })}>
          <Icon name="chrome_reader_mode" size={15} />
        </button>
      )}
      {adBlock && siteOf(tab.url) && (
        <button type="button" className={`address-chip shield ${allowed ? 'off' : ''}`} title="Ads and trackers" onClick={shieldMenu}>
          <Icon name={allowed ? 'remove_moderator' : 'shield'} size={15} fill={!allowed && tab.blocked > 0} />
          {!allowed && tab.blocked > 0 && <span className="mono">{tab.blocked > 999 ? '999+' : tab.blocked}</span>}
        </button>
      )}
      <button
        type="button"
        className={`address-chip address-star ${bookmarked ? 'on' : ''}`}
        title={bookmarked ? 'Edit bookmark (Ctrl+D)' : 'Bookmark this page (Ctrl+D)'}
        aria-label={bookmarked ? 'Edit bookmark' : 'Bookmark this page'}
        onClick={() => useBrowser.getState().run({ type: 'bookmark' })}
      >
        <Icon name="star" size={16} fill={bookmarked} />
      </button>
    </span>
  )
}

function SuggestionList({
  anchor,
  items,
  index,
  onPick
}: {
  anchor: React.RefObject<HTMLFormElement | null>
  items: Suggestion[]
  index: number
  onPick(s: Suggestion, newTab: boolean): void
}): React.JSX.Element {
  const [box, setBox] = useState<DOMRect | null>(null)
  useLayoutEffect(() => setBox((anchor.current?.closest('.as-address') ?? anchor.current)?.getBoundingClientRect() ?? null), [anchor, items.length])
  if (!box) return <></>
  const width = Math.max(box.width, 460)
  // Outside the tab, which would cut it off.
  return createPortal(
    <div className="suggestions" role="listbox" style={{ left: Math.min(box.left, window.innerWidth - width - 8), top: box.bottom + 6, width }} onMouseDown={(e) => e.preventDefault()}>
      {items.map((s, i) => (
        <button
          type="button"
          key={s.key}
          role="option"
          aria-selected={i === index}
          className={`suggestion ${i === index ? 'on' : ''}`}
          onClick={(e) => onPick(s, e.ctrlKey)}
          onAuxClick={(e) => e.button === 1 && onPick(s, true)}
        >
          {s.favicon !== undefined && s.kind !== 'search' && s.kind !== 'go' ? <SiteIcon favicon={s.favicon} size={15} /> : <Icon name={KIND_ICON[s.kind]} size={16} className="muted" />}
          <span className="ellipsis suggestion-text">{s.text}</span>
          {s.detail && <span className={`ellipsis suggestion-detail ${s.kind === 'tab' ? 'switch' : 'mono'}`}>{s.detail}</span>}
          {s.kind === 'bookmark' && <Icon name="star" size={13} fill className="muted" />}
        </button>
      ))}
    </div>,
    document.body
  )
}
