import { useEffect, useRef, useState } from 'react'
import { readText } from '../../pageScripts'
import { useBrowser } from '../../store'
import { copyText, inPage, LINKS, useToolPage, useTools, type SiteLink } from '../../tools'
import { hostOf, toUrl } from '../../url'
import type { WebviewEl } from '../../views'
import { Icon } from '../Icon'
import { NoPage } from './ApiTester'

/* ---------------- Sites in the panel: AI chats and shortcuts ---------------- */

/** A list of sites; choosing one shows it here, next to the page. */
export function Sites({ kind }: { kind: 'ai' | 'links' }): React.JSX.Element {
  const mine = useTools((s) => s.myLinks)
  const remember = useTools((s) => s.remember)
  const open = (url: string): void => useTools.setState((s) => ({ sites: { ...s.sites, [kind]: url } }))
  const groups: [string, SiteLink[]][] =
    kind === 'ai'
      ? [['AI chats', LINKS.filter((l) => l.group === 'AI')]]
      : [
          ['Mine', mine],
          ['For developers', LINKS.filter((l) => l.group === 'Developer')],
          ['AI chats', LINKS.filter((l) => l.group === 'AI')]
        ]
  const add = (): void => {
    const tab = useBrowser.getState().tabs.find((t) => t.id === useBrowser.getState().activeId)
    useBrowser.getState().setDialog({
      title: 'New shortcut',
      label: 'Address',
      value: tab && /^https?:/.test(tab.url) ? tab.url : '',
      action: 'Add',
      onSubmit: (text) => {
        // Without a search engine address, text that is not an address gives nothing useful: only web pages count.
        const url = toUrl(text, '')
        if (!url || !/^https?:/.test(url)) return
        const name = tab?.url === url && tab.title ? tab.title.slice(0, 40) : hostOf(url)
        remember({ myLinks: [...useTools.getState().myLinks, { name, url, group: 'Mine' }] })
      }
    })
  }
  return (
    <>
      {groups.map(([title, list]) =>
        list.length || title === 'Mine' ? (
          <section key={title} className="tool-section">
            <h3>{title}</h3>
            <div className="tool-sites">
              {list.map((l) => (
                <div key={l.url} className="tool-site">
                  <button title={`${l.url}\nCtrl+click opens a tab`} onClick={(e) => (e.ctrlKey ? void useBrowser.getState().newTab(l.url) : open(l.url))}>
                    <span className="tool-site-letter">{l.name[0]}</span>
                    <span className="ellipsis">{l.name}</span>
                  </button>
                  {l.group === 'Mine' && (
                    <button className="icon-btn tiny ghost" aria-label={`Remove ${l.name}`} title="Remove" onClick={() => remember({ myLinks: mine.filter((x) => x !== l) })}>
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </div>
              ))}
              {title === 'Mine' && (
                <div className="tool-site">
                  <button onClick={add}>
                    <span className="tool-site-letter">
                      <Icon name="add" size={16} />
                    </span>
                    <span>Add shortcut</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : null
      )}
      <p className="tool-hint">They open here, next to your page, with the sign-ins of this profile. Ctrl+click opens a tab instead.</p>
    </>
  )
}

/** A site shown in the panel. Stays loaded while other tools show, so a chat is not lost. */
export function SiteView({ kind, url, hidden }: { kind: 'ai' | 'links'; url: string; hidden: boolean }): React.JSX.Element {
  const ref = useRef<WebviewEl | null>(null)
  const page = useToolPage()
  const [initial] = useState(url)
  const [title, setTitle] = useState(hostOf(url))
  const [back, setBack] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const view = ref.current
    if (!view) return
    const sync = (): void => {
      setTitle(view.getTitle() || hostOf(view.getURL()))
      setBack(view.canGoBack())
    }
    const events = ['did-stop-loading', 'did-navigate-in-page', 'page-title-updated']
    for (const e of events) view.addEventListener(e, sync)
    return () => {
      for (const e of events) view.removeEventListener(e, sync)
    }
  }, [])

  const copyPage = (): void => {
    if (!page) return
    void inPage(page.tab.id, readText).then((text) => {
      copyText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
      ref.current?.focus()
    })
  }
  return (
    <div className="tool-web" hidden={hidden}>
      <div className="tool-web-bar">
        <button className="icon-btn tiny ghost" aria-label="All sites" title="All sites" onClick={() => useTools.setState((s) => ({ sites: { ...s.sites, [kind]: null } }))}>
          <Icon name="apps" size={16} />
        </button>
        <button className="icon-btn tiny ghost" aria-label="Back" title="Back" disabled={!back} onClick={() => ref.current?.goBack()}>
          <Icon name="arrow_back" size={16} />
        </button>
        <span className="ellipsis small grow">{title}</span>
        {kind === 'ai' && (
          <button className="btn small-btn" disabled={!page} title="Copies the selected text, or the page’s text, to paste into the chat" onClick={copyPage}>
            {copied ? 'Copied, now paste' : 'Copy page text'}
          </button>
        )}
        <button className="icon-btn tiny ghost" aria-label="Open in a tab" title="Open in a tab" onClick={() => void useBrowser.getState().newTab(ref.current?.getURL() || url)}>
          <Icon name="open_in_new" size={16} />
        </button>
      </div>
      <dev-page ref={ref as React.Ref<HTMLElement>} src={initial} className="tool-webview" />
    </div>
  )
}

/* ---------------- Notepad ---------------- */

export function Notepad(): React.JSX.Element {
  const page = useToolPage()
  const { notes, siteNotes, remember } = useTools()
  const origin = page?.origin
  const [site, setSite] = useState(() => !!origin && !!siteNotes[origin])
  const onSite = site && !!origin
  const text = onSite ? (siteNotes[origin] ?? '') : notes
  const write = (value: string): void => {
    if (!onSite) return remember({ notes: value })
    const next = { ...siteNotes, [origin]: value }
    if (!value) delete next[origin]
    remember({ siteNotes: next })
  }
  return (
    <>
      <div className="tool-tabs segmented" role="tablist">
        <button role="tab" aria-selected={!onSite} className={onSite ? '' : 'on'} onClick={() => setSite(false)}>
          Everywhere
        </button>
        <button role="tab" aria-selected={onSite} className={onSite ? 'on' : ''} disabled={!origin} onClick={() => setSite(true)}>
          {origin ? `This site${siteNotes[origin] ? ' •' : ''}` : 'This site'}
        </button>
      </div>
      <textarea className="tool-text tool-notes" aria-label="Notes" placeholder={onSite ? `Notes for ${hostOf(origin)}: test accounts, things to fix…` : 'Write anything. It is saved as you type.'} value={text} onChange={(e) => write(e.target.value)} />
      <div className="tool-row">
        <button
          className="btn small-btn"
          disabled={!page}
          onClick={() => page && write(`${text}${text && !text.endsWith('\n') ? '\n' : ''}${page.tab.title}\n${page.url}\n`)}
        >
          <Icon name="add_link" size={16} /> Add this page
        </button>
        <span className="spacer" />
        <span className="muted small">{text.trim() ? `${text.trim().split(/\s+/).length} words` : ''}</span>
      </div>
    </>
  )
}

/* ---------------- Volume ---------------- */

export function VolumeBooster(): React.JSX.Element {
  const page = useToolPage()
  const levels = useTools((s) => s.volume)
  const [result, setResult] = useState<{ boosted: number; skipped: number } | null>(null)
  const level = page ? (levels[page.tab.id] ?? 100) : 100
  const audible = page?.tab.audible
  const pageId = page?.pageId
  const tabId = page?.tab.id
  const url = page?.url

  const set = (percent: number): void => {
    if (pageId === undefined || !tabId) return
    useTools.setState((s) => ({ volume: { ...s.volume, [tabId]: percent } }))
    void window.sonico.tools.volume(pageId, percent).then(setResult)
  }
  // A new video or page starts at normal volume: set it again.
  useEffect(() => {
    if (tabId && levels[tabId] !== undefined) set(levels[tabId])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, url, audible])

  if (!page) return <NoPage />
  return (
    <>
      <div className="tool-volume">{level}%</div>
      <input type="range" min={0} max={600} step={10} value={level} aria-label="Volume" onChange={(e) => set(Number(e.target.value))} />
      <div className="tool-row">
        {[100, 150, 200, 300, 600].map((p) => (
          <button key={p} className={`btn small-btn ${level === p ? 'primary' : ''}`} onClick={() => set(p)}>
            {p}%
          </button>
        ))}
      </div>
      {result && !result.boosted && !result.skipped && <p className="tool-hint">Nothing plays sound on this page yet. Start the video or music, then set the volume.</p>}
      {result && result.skipped > 0 && level > 100 && <p className="tool-problem">This site’s player does not allow more than 100%.</p>}
      <p className="tool-hint">For this tab only. Very loud sound can distort and can hurt your ears on headphones.</p>
    </>
  )
}
