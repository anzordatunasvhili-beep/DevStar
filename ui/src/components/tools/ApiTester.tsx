import { useEffect, useState } from 'react'
import type { ApiResponse, PageRequest } from '../../shared/api'
import { fromCurl, fromPage, prettyJson, problems, toCurl, toFetch, toSend } from '../../apiRequest'
import { nextId, useBrowser } from '../../store'
import { blankRequest, copyText, useToolPage, useTools, type SavedRequest } from '../../tools'
import { Dropdown } from '../Dropdown'
import { Icon } from '../Icon'

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => ({ value: m, label: m }))
type View = 'page' | 'request' | 'saved'

const shortUrl = (url: string): string => {
  try {
    const u = new URL(url)
    return u.pathname + u.search
  } catch {
    return url
  }
}

/** Colour of a status code: fine, the request's fault, or the server's. */
const tone = (status: number | null, error = ''): string => (error || status === 0 ? 'bad' : status === null ? '' : status < 400 ? 'good' : 'bad')

/**
 * Tests an API without leaving the page: lists the calls the page makes, lets one
 * be changed and sent again with the page's own sign-in, and keeps requests with
 * what they should answer, to run them all in one go.
 */
export function ApiTester(): React.JSX.Element {
  const [view, setView] = useState<View>('page')
  const saved = useTools((s) => s.requests.length)
  const edit = (r: SavedRequest): void => {
    useTools.setState({ draft: r })
    setView('request')
  }
  return (
    <>
      <div className="tool-tabs segmented" role="tablist">
        {(
          [
            ['page', 'This page'],
            ['request', 'Request'],
            ['saved', `Saved${saved ? ` (${saved})` : ''}`]
          ] as [View, string][]
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={view === id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>
            {label}
          </button>
        ))}
      </div>
      {view === 'page' ? <PageCalls onPick={(r) => edit(fromPage(r))} /> : view === 'request' ? <RequestEditor /> : <SavedList onEdit={edit} />}
    </>
  )
}

/* ---------------- Calls of the page ---------------- */

function PageCalls({ onPick }: { onPick(r: PageRequest): void }): React.JSX.Element {
  const page = useToolPage()
  const pageId = page?.pageId ?? null
  const [list, setList] = useState<PageRequest[]>([])
  const [filter, setFilter] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setList([])
    if (pageId === null) return
    let live = true
    const load = (): void => void window.sonico.tools.requests(pageId).then((l) => live && setList(l))
    load()
    const timer = window.setInterval(load, 1000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [pageId])

  if (!page) return <NoPage />
  const isBad = (r: PageRequest): boolean => !!r.error || (r.status ?? 0) >= 400
  const shown = list.filter((r) => (!failed || isBad(r)) && `${r.method} ${r.url}`.toLowerCase().includes(filter.trim().toLowerCase())).reverse()
  const bad = list.filter(isBad).length

  return (
    <>
      <div className="tool-row">
        <input className="settings-input grow" placeholder="Filter calls" aria-label="Filter calls" value={filter} spellCheck={false} onChange={(e) => setFilter(e.target.value)} />
        <button className={`btn small-btn ${failed ? 'primary' : ''}`} aria-pressed={failed} onClick={() => setFailed(!failed)}>
          Failed {bad > 0 && `(${bad})`}
        </button>
        <button className="icon-btn small" title="Clear the list" aria-label="Clear the list" onClick={() => void window.sonico.tools.clearRequests(page.pageId).then(() => setList([]))}>
          <Icon name="delete_sweep" size={16} />
        </button>
      </div>
      {!shown.length && <p className="tool-empty">{list.length ? 'No call matches.' : 'No calls since you opened this. Use the page, or reload it, and its fetch and XHR calls show up here.'}</p>}
      <div className="tool-list">
        {shown.map((r) => (
          <button key={r.id} className="api-call" title={r.url} onClick={() => onPick(r)}>
            <span className="api-method">{r.method}</span>
            <span className="ellipsis api-path">{shortUrl(r.url)}</span>
            <span className="muted small">{r.ms === null ? '…' : `${r.ms} ms`}</span>
            <span className={`tone ${tone(r.status, r.error)}`}>{r.error ? 'Failed' : (r.status ?? '…')}</span>
          </button>
        ))}
      </div>
      {list.length > 0 && <p className="tool-hint">Click a call to change it and send it again.</p>}
    </>
  )
}

export function NoPage(): React.JSX.Element {
  return <p className="tool-empty">Open a web page first: this tool works on the page in the active tab.</p>
}

/* ---------------- One request ---------------- */

function RequestEditor(): React.JSX.Element {
  const draft = useTools((s) => s.draft)
  const vars = useTools((s) => s.variables)
  const remember = useTools((s) => s.remember)
  const [part, setPart] = useState<'headers' | 'body' | 'checks' | 'variables'>('body')
  const [answer, setAnswer] = useState<{ res: ApiResponse; anonymous: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const change = (patch: Partial<SavedRequest>): void => useTools.setState({ draft: { ...draft, ...patch } })

  const send = async (anonymous = false): Promise<void> => {
    if (!draft.url.trim() || busy) return
    setBusy(true)
    setAnswer(null)
    setAnswer({ res: await window.sonico.tools.send(toSend(draft, vars, anonymous)), anonymous })
    setBusy(false)
  }
  const store = (asNew: boolean): void => {
    const list = useTools.getState().requests
    if (draft.id && !asNew && list.some((r) => r.id === draft.id)) {
      remember({ requests: list.map((r) => (r.id === draft.id ? draft : r)) })
      return setNote('Saved')
    }
    useBrowser.getState().setDialog({
      title: 'Save request',
      label: 'Name',
      value: draft.name || `${draft.method} ${shortUrl(draft.url).split('?')[0]}`,
      action: 'Save',
      onSubmit: (name) => {
        const r = { ...draft, id: nextId('req'), name: name.trim() || draft.url }
        remember({ requests: [...useTools.getState().requests, r] })
        useTools.setState({ draft: r })
        setNote('Saved')
      }
    })
  }
  const copy = (text: string, what: string): void => {
    copyText(text)
    setNote(`${what} copied`)
  }

  useEffect(() => {
    if (!note) return
    const t = window.setTimeout(() => setNote(''), 2000)
    return () => window.clearTimeout(t)
  }, [note])

  return (
    <>
      <form
        className="tool-row"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <Dropdown label="Method" className="settings-select api-method-pick" value={draft.method} options={METHODS} onChange={(method) => change({ method })} />
        <input
          className="settings-input mono grow"
          placeholder="Address, or paste a curl command"
          aria-label="Address"
          value={draft.url}
          spellCheck={false}
          onChange={(e) => change({ url: e.target.value })}
          onPaste={(e) => {
            const r = fromCurl(e.clipboardData.getData('text'))
            if (!r) return
            e.preventDefault()
            useTools.setState({ draft: r })
            setNote('Read from curl')
          }}
        />
        <button className="btn small-btn primary" type="submit" disabled={busy || !draft.url.trim()}>
          {busy ? 'Sending' : 'Send'}
        </button>
      </form>

      <div className="tool-chips" role="tablist">
        {(
          [
            ['body', 'Body'],
            ['headers', `Headers${draft.headers.length ? ` (${draft.headers.length})` : ''}`],
            ['checks', 'Checks'],
            ['variables', 'Variables']
          ] as [typeof part, string][]
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={part === id} className={part === id ? 'on' : ''} onClick={() => setPart(id)}>
            {label}
          </button>
        ))}
      </div>

      {part === 'body' && <textarea className="tool-text mono" rows={6} placeholder={'{ "name": "value" }'} aria-label="Body" spellCheck={false} value={draft.body} onChange={(e) => change({ body: e.target.value })} onBlur={() => change({ body: prettyJson(draft.body) ?? draft.body })} />}
      {part === 'headers' && <Pairs list={draft.headers} onChange={(headers) => change({ headers })} names={['Header', 'Value']} add="Add header" />}
      {part === 'variables' && (
        <>
          <Pairs list={vars} onChange={(variables) => remember({ variables })} names={['Name', 'Value']} add="Add variable" />
          <p className="tool-hint">
            Write <code>{'{{name}}'}</code> in the address, headers or body. Variables work in every request, so one change moves them all to another server or token.
          </p>
        </>
      )}
      {part === 'checks' && (
        <>
          <div className="api-checks">
            {(
              [
                ['status', 'Status is', '200'],
                ['contains', 'Answer contains', '"id"'],
                ['maxMs', 'Faster than (ms)', '500']
              ] as [keyof SavedRequest['expect'], string, string][]
            ).map(([key, label, hint]) => (
              <label key={key} className="field">
                <span>{label}</span>
                <input className="settings-input mono" placeholder={hint} value={draft.expect[key]} spellCheck={false} onChange={(e) => change({ expect: { ...draft.expect, [key]: e.target.value } })} />
              </label>
            ))}
          </div>
          <p className="tool-hint">Used here and by “Run all” in Saved. Leave a field empty to skip it.</p>
        </>
      )}

      <label className="tool-check">
        <input type="checkbox" checked={draft.cookies} onChange={(e) => change({ cookies: e.target.checked })} />
        Send the site’s cookies, so it counts as you
      </label>

      <div className="tool-row wrap">
        <button className="btn small-btn" title="Leaves out cookies and sign-in headers: a protected address should answer 401 or 403" disabled={busy || !draft.url.trim()} onClick={() => void send(true)}>
          <Icon name="no_accounts" size={15} /> Send signed out
        </button>
        <button className="btn small-btn" disabled={!draft.url.trim()} onClick={() => store(false)}>
          Save
        </button>
        {draft.id && (
          <button className="btn small-btn" onClick={() => store(true)}>
            Save as new
          </button>
        )}
        <button className="btn small-btn" disabled={!draft.url} onClick={() => copy(toCurl(toSend(draft, vars)), 'curl')}>
          Copy curl
        </button>
        <button className="btn small-btn" disabled={!draft.url} onClick={() => copy(toFetch(toSend(draft, vars)), 'fetch')}>
          Copy fetch
        </button>
        <button className="btn small-btn" onClick={() => (useTools.setState({ draft: blankRequest() }), setAnswer(null))}>
          New
        </button>
        {note && <span className="ok-text">{note}</span>}
      </div>

      {answer && <Answer {...answer} expect={draft.expect} />}
    </>
  )
}

function Answer({ res, anonymous, expect }: { res: ApiResponse; anonymous: boolean; expect: SavedRequest['expect'] }): React.JSX.Element {
  const [headers, setHeaders] = useState(false)
  if (res.error) return <p className="tool-problem">No answer: {res.error}</p>
  const checked = !!(expect.status || expect.contains || expect.maxMs)
  const wrong = anonymous || !checked ? [] : problems(res, expect)
  const open = anonymous && res.status < 400
  return (
    <div className="api-answer">
      <div className="tool-row">
        <span className={`tone ${tone(res.status)}`}>
          {res.status} {res.statusText}
        </span>
        <span className="muted small">
          {res.ms} ms · {res.size > 1000 ? `${(res.size / 1000).toFixed(1)} kB` : `${res.size} B`}
        </span>
        <span className="spacer" />
        <button className="btn small-btn" aria-pressed={headers} onClick={() => setHeaders(!headers)}>
          {headers ? 'Body' : 'Headers'}
        </button>
        <button className="icon-btn small" title="Copy the answer" aria-label="Copy the answer" onClick={() => copyText(res.body)}>
          <Icon name="content_copy" size={15} />
        </button>
      </div>
      {anonymous && <p className={open ? 'tool-problem' : 'tool-good'}>{open ? 'Answered without a sign-in. If this data is private, the server is not protecting it.' : 'Refused without a sign-in, as a protected address should be.'}</p>}
      {wrong.map((w) => (
        <p key={w} className="tool-problem">
          {w}
        </p>
      ))}
      {checked && !anonymous && !wrong.length && <p className="tool-good">All checks pass.</p>}
      <pre className="tool-code">{headers ? res.headers.map(([k, v]) => `${k}: ${v}`).join('\n') : (prettyJson(res.body) ?? res.body) || '(empty)'}</pre>
    </div>
  )
}

/** Rows of name and value. */
export function Pairs({ list, onChange, names, add }: { list: [string, string][]; onChange(list: [string, string][]): void; names: [string, string]; add: string }): React.JSX.Element {
  const set = (i: number, part: 0 | 1, text: string): void => onChange(list.map((p, j) => (j === i ? (part ? [p[0], text] : [text, p[1]]) : p)))
  return (
    <div className="tool-pairs">
      {list.map(([k, v], i) => (
        <div key={i} className="tool-row">
          <input className="settings-input mono" placeholder={names[0]} aria-label={names[0]} value={k} spellCheck={false} onChange={(e) => set(i, 0, e.target.value)} />
          <input className="settings-input mono grow" placeholder={names[1]} aria-label={names[1]} value={v} spellCheck={false} onChange={(e) => set(i, 1, e.target.value)} />
          <button className="icon-btn tiny ghost" aria-label="Remove" title="Remove" onClick={() => onChange(list.filter((_, j) => j !== i))}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      <button className="btn small-btn" onClick={() => onChange([...list, ['', '']])}>
        <Icon name="add" size={15} /> {add}
      </button>
    </div>
  )
}

/* ---------------- Saved requests ---------------- */

function SavedList({ onEdit }: { onEdit(r: SavedRequest): void }): React.JSX.Element {
  const requests = useTools((s) => s.requests)
  const vars = useTools((s) => s.variables)
  const remember = useTools((s) => s.remember)
  const [results, setResults] = useState<Record<string, { wrong: string[]; ms: number } | 'busy'>>({})
  const [running, setRunning] = useState(false)

  // One after another, in order: a later request may need what an earlier one made.
  const runAll = async (): Promise<void> => {
    setRunning(true)
    setResults({})
    for (const r of requests) {
      setResults((x) => ({ ...x, [r.id]: 'busy' }))
      const res = await window.sonico.tools.send(toSend(r, vars))
      setResults((x) => ({ ...x, [r.id]: { wrong: problems(res, r.expect), ms: res.ms } }))
    }
    setRunning(false)
  }

  if (!requests.length) return <p className="tool-empty">No saved requests yet. Send one, then press Save. “Run all” then checks them in one go after every change.</p>
  const done = Object.values(results).filter((r) => r !== 'busy')
  const passed = done.filter((r) => !r.wrong.length).length
  return (
    <>
      <div className="tool-row">
        <button className="btn small-btn primary" disabled={running} onClick={() => void runAll()}>
          <Icon name="play_arrow" size={16} /> {running ? 'Running' : `Run all (${requests.length})`}
        </button>
        {done.length > 0 && <span className={`tone ${passed === done.length ? 'good' : 'bad'}`}>{`${passed} of ${done.length} pass`}</span>}
      </div>
      <div className="tool-list">
        {requests.map((r) => {
          const result = results[r.id]
          return (
            <div key={r.id} className="api-saved">
              <button className="api-call" title={r.url} onClick={() => onEdit(r)}>
                <span className="api-method">{r.method}</span>
                <span className="ellipsis api-path">{r.name}</span>
                {result === 'busy' && <span className="muted small">…</span>}
                {result && result !== 'busy' && <span className={`tone ${result.wrong.length ? 'bad' : 'good'}`}>{result.wrong.length ? 'Fails' : `${result.ms} ms`}</span>}
              </button>
              <button className="icon-btn tiny ghost" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => remember({ requests: requests.filter((x) => x.id !== r.id) })}>
                <Icon name="delete" size={15} />
              </button>
              {result && result !== 'busy' && result.wrong.length > 0 && <p className="tool-problem">{result.wrong.join('. ')}</p>}
            </div>
          )
        })}
      </div>
    </>
  )
}
