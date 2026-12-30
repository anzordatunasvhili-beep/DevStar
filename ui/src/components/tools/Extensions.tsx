import { useEffect, useRef, useState } from 'react'
import type { ExtensionInfo } from '../../shared/api'
import { useActiveTab, useBrowser } from '../../store'
import type { WebviewEl } from '../../views'
import { Icon } from '../Icon'

const STORE = 'https://chromewebstore.google.com/'
const inStore = /^https:\/\/chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?([a-p]{32})/

/** Extensions: from the Chrome Web Store or a folder; their pop-ups show here. */
export function ExtensionsTool(): React.JSX.Element {
  const tab = useActiveTab()
  const [list, setList] = useState<ExtensionInfo[] | null>(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null)
  const [link, setLink] = useState('')
  const [shown, setShown] = useState<{ name: string; url: string } | null>(null)
  const load = (): Promise<void> => window.sonico.tools.extensions().then(setList)
  useEffect(() => void load(), [])

  if (window.sonico.start.private) return <p className="tool-empty">Extensions do not run in private windows, so they cannot see what you do here.</p>
  if (shown) return <ExtensionPage {...shown} onClose={() => setShown(null)} />

  const offered = inStore.exec(tab?.url ?? '')?.[1]
  const have = list?.some((e) => e.id === offered)
  const run = async (what: string, job: () => Promise<string>, done: string): Promise<boolean> => {
    setBusy(what)
    setNote(null)
    const problem = await job().catch((e: Error) => e.message)
    setBusy('')
    if (problem || done) setNote({ bad: !!problem, text: problem || done })
    await load()
    return !problem
  }
  const add = (text: string): Promise<boolean> => run('add', () => window.sonico.tools.addStoreExtension(text), 'Added. Reload open pages to use it on them.')
  const update = async (): Promise<void> => {
    setBusy('update')
    const names = await window.sonico.tools.updateExtensions()
    setBusy('')
    setNote({ bad: false, text: names.length ? `Updated: ${names.join(', ')}.` : 'All are up to date.' })
    await load()
  }

  return (
    <>
      {offered && !have && (
        <button className="btn primary" disabled={!!busy} onClick={() => void add(offered)}>
          <Icon name="add" size={16} /> {busy === 'add' ? 'Adding…' : `Add “${(tab?.title ?? '').replace(/ - Chrome .*$/, '').slice(0, 40)}”`}
        </button>
      )}
      <form
        className="tool-row"
        onSubmit={(e) => {
          e.preventDefault()
          void add(link).then((ok) => ok && setLink(''))
        }}
      >
        <input className="settings-input grow" value={link} placeholder="Chrome Web Store link or id" aria-label="Chrome Web Store link or id" spellCheck={false} onChange={(e) => setLink(e.target.value)} />
        <button className="btn small-btn" disabled={!link.trim() || !!busy}>
          Add
        </button>
      </form>
      <div className="tool-row wrap">
        <button className="btn small-btn" onClick={() => void useBrowser.getState().newTab(STORE)}>
          <Icon name="storefront" size={16} /> Open the store
        </button>
        <button className="btn small-btn" disabled={!!busy} onClick={() => void run('folder', () => window.sonico.tools.addExtension(), '')}>
          <Icon name="folder_open" size={16} /> From a folder
        </button>
        {list?.some((e) => e.store) && (
          <button className="btn small-btn" disabled={!!busy} onClick={() => void update()}>
            <Icon name="refresh" size={16} /> {busy === 'update' ? 'Looking…' : 'Update'}
          </button>
        )}
      </div>
      {note && <p className={note.bad ? 'tool-problem' : 'tool-good'}>{note.text}</p>}
      {list?.map((e) => (
        <div key={e.folder} className="tool-kv tool-extension">
          {e.icon ? <img src={e.icon} width={24} height={24} alt="" /> : <Icon name="extension" size={24} className="muted" />}
          <span className="tool-kv-value">
            {e.name}
            <span className="muted small">{e.loaded ? `${e.version}${e.store ? '' : ` · ${e.folder}`}` : 'Could not be loaded'}</span>
          </span>
          {e.loaded && e.popup && (
            <button className="btn small-btn" onClick={() => setShown({ name: e.name, url: `chrome-extension://${e.id}/${e.popup.replace(/^\//, '')}` })}>
              Open
            </button>
          )}
          {e.loaded && e.options && (
            <button className="icon-btn tiny ghost" aria-label={`Options of ${e.name}`} title="Options" onClick={() => setShown({ name: e.name, url: `chrome-extension://${e.id}/${e.options.replace(/^\//, '')}` })}>
              <Icon name="settings" size={15} />
            </button>
          )}
          <button className="icon-btn tiny ghost" aria-label={`Remove ${e.name}`} title="Remove" onClick={() => void window.sonico.tools.removeExtension(e.folder).then(load)}>
            <Icon name="delete" size={15} />
          </button>
        </div>
      ))}
      <p className="tool-hint">Extensions that change pages or block things usually work. What “Open” shows cannot see which page you are on, and tab managers often do not work: the engine Dev Star uses leaves that part out.</p>
      <p className="tool-hint">An extension can read the pages you open, so only add ones you trust.</p>
    </>
  )
}

/** A page of an extension: what its button would open, or its options. */
function ExtensionPage({ name, url, onClose }: { name: string; url: string; onClose(): void }): React.JSX.Element {
  const ref = useRef<WebviewEl | null>(null)
  return (
    <div className="tool-web tool-extension-page">
      <div className="tool-web-bar">
        <button className="icon-btn tiny ghost" aria-label="All extensions" title="All extensions" onClick={onClose}>
          <Icon name="arrow_back" size={16} />
        </button>
        <span className="ellipsis small grow">{name}</span>
        <button className="icon-btn tiny ghost" aria-label="Reload" title="Reload" onClick={() => ref.current?.reload()}>
          <Icon name="refresh" size={16} />
        </button>
      </div>
      <dev-page ref={ref as React.Ref<HTMLElement>} src={url} className="tool-webview" />
    </div>
  )
}
