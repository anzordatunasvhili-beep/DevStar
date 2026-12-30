import { useEffect, useState } from 'react'
import type { LinkCheck, PageConditions, SiteCookie } from '../../shared/api'
import {
  checkPage,
  detectFramework,
  fillForms,
  pickComponent,
  readForms,
  readStorage,
  setField,
  showIssue,
  stopPicking,
  writeStorage,
  type Field,
  type FillMode,
  type PageReport,
  type Picked,
  type StorageKind
} from '../../pageScripts'
import { useBrowser } from '../../store'
import { copyText, inPage, useToolPage, useTools, type ToolPage } from '../../tools'
import { viewOf } from '../../views'
import { Dropdown } from '../Dropdown'
import { Icon } from '../Icon'
import { NoPage } from './ApiTester'

/* Tools that look at, or change, the page in the active tab. */

/** Shows a tool for the page, started afresh when the tab shows another page. */
const forPage = (Tool: (p: { page: ToolPage }) => React.JSX.Element) =>
  function ForPage(): React.JSX.Element {
    const page = useToolPage()
    return page ? <Tool key={`${page.tab.id} ${page.url}`} page={page} /> : <NoPage />
  }

/* ---------------- Components ---------------- */

export const Inspector = forPage(({ page }) => {
  const tabId = page.tab.id
  const [framework, setFramework] = useState<Awaited<ReturnType<typeof detectFramework>> | undefined>(undefined)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [at, setAt] = useState(0)
  const [copied, setCopied] = useState('')
  const loading = page.tab.loading

  useEffect(() => {
    if (!loading) void inPage(tabId, detectFramework).then(setFramework, () => setFramework(null))
  }, [tabId, loading])
  useEffect(() => () => void inPage(tabId, stopPicking).catch(() => undefined), [tabId])

  const pick = async (): Promise<void> => {
    if (picking) return void inPage(tabId, stopPicking)
    setPicking(true)
    viewOf(tabId)?.focus()
    const r = await inPage(tabId, pickComponent).catch(() => null)
    setPicking(false)
    if (!r) return
    setPicked(r)
    setAt(0)
  }
  const edit = (f: Field): void =>
    useBrowser.getState().setDialog({
      title: `Change ${f.key}`,
      label: 'Value (text in quotes, a number, true, false or null)',
      value: f.value,
      action: 'Apply',
      onSubmit: (text) => {
        let value: unknown = text
        try {
          value = JSON.parse(text)
        } catch {
          // Not JSON: plain text.
        }
        void inPage(tabId, setField, at, f.key, value).then(() =>
          setPicked((p) => p && { ...p, chain: p.chain.map((c, i) => (i === at ? { ...c, fields: c.fields.map((x) => (x.key === f.key ? { ...x, value: JSON.stringify(value) } : x)) } : c)) })
        )
      }
    })

  const component = picked?.chain[at]
  return (
    <>
      <div className="tool-row">
        <button className={`btn small-btn ${picking ? '' : 'primary'}`} onClick={() => void pick()}>
          <Icon name="ads_click" size={16} /> {picking ? 'Stop' : 'Pick an element'}
        </button>
        <span className="muted small">
          {framework === undefined ? '' : framework ? `${framework.name} ${framework.version}${framework.dev ? '' : ' (production build)'}` : 'No Angular, React or Vue found'}
        </span>
      </div>
      {picking && <p className="tool-hint">Click something on the page. Escape stops.</p>}
      {!picked && !picking && <p className="tool-empty">Pick an element to see the component that draws it, with its inputs and state, and selectors for your tests. In Angular and Vue you can change plain values and see the page follow.</p>}
      {picked && (
        <>
          {picked.note && <p className="tool-hint">{picked.note}</p>}
          {picked.chain.length > 0 && (
            <div className="tool-crumbs" aria-label="Components, from the element up">
              {picked.chain.map((c, i) => (
                <button key={i} className={i === at ? 'on' : ''} onClick={() => setAt(i)}>
                  {c.name}
                </button>
              ))}
            </div>
          )}
          {component &&
            (['input', 'state'] as const).map((kind) => {
              const list = component.fields.filter((f) => f.kind === kind)
              if (!list.length) return null
              return (
                <section key={kind} className="tool-section">
                  <h3>{kind === 'input' ? 'Inputs (props)' : 'State'}</h3>
                  {list.map((f) => (
                    <div key={f.key} className="tool-kv">
                      <span className="mono">{f.key}</span>
                      <span className="mono tool-kv-value">{f.value}</span>
                      {f.editable && (
                        <button className="icon-btn tiny ghost" aria-label={`Change ${f.key}`} title="Change" onClick={() => edit(f)}>
                          <Icon name="edit" size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </section>
              )
            })}
          <section className="tool-section">
            <h3>Find it in a test</h3>
            {picked.selectors.map((s) => (
              <button key={s.label + s.code} className="tool-copy" title="Copy" onClick={() => (copyText(s.code), setCopied(s.code))}>
                <span className="muted small">{copied === s.code ? 'Copied' : s.label}</span>
                <span className="mono">{s.code}</span>
              </button>
            ))}
          </section>
          <section className="tool-section">
            <h3>Element</h3>
            <pre className="tool-code">{picked.tag}</pre>
          </section>
        </>
      )}
    </>
  )
})

/* ---------------- Page check ---------------- */

export const PageCheck = forPage(({ page }) => {
  const tabId = page.tab.id
  const [report, setReport] = useState<PageReport | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [links, setLinks] = useState<LinkCheck[] | 'busy' | null>(null)

  const check = async (): Promise<void> => {
    setBusy(true)
    setError('')
    setLinks(null)
    await inPage(tabId, checkPage).then(setReport, () => setError('This page could not be checked. Reload it and try again.'))
    setBusy(false)
  }
  useEffect(() => {
    if (!page.tab.loading) void check()
    // Once, when the page has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.tab.loading])

  const checkLinks = async (): Promise<void> => {
    if (!report) return
    setLinks('busy')
    setLinks(await window.sonico.tools.checkLinks(report.links))
  }
  // Some servers refuse this kind of question (405) or anyone without a browser (403): not broken.
  const broken = Array.isArray(links) ? links.filter((l) => l.status === 0 || l.status === 404 || l.status === 410 || l.status >= 500) : []

  return (
    <>
      <div className="tool-row">
        <button className="btn small-btn primary" disabled={busy || page.tab.loading} onClick={() => void check()}>
          <Icon name="refresh" size={16} /> {busy ? 'Checking' : 'Check again'}
        </button>
      </div>
      {error && <p className="tool-problem">{error}</p>}
      {report && (
        <>
          <div className="tool-stats">
            {report.speed.map((s) => (
              <div key={s.label}>
                <span className={`tool-stat ${s.rating ? `tone ${s.rating}` : ''}`}>{s.value}</span>
                <span className="muted small">{s.label}</span>
              </div>
            ))}
          </div>
          {!report.issues.length && <p className="tool-good">No problems found.</p>}
          {(['Page', 'Accessibility', 'SEO'] as const).map((area) => {
            const list = report.issues.map((issue, i) => ({ ...issue, i })).filter((x) => x.area === area)
            if (!list.length) return null
            return (
              <section key={area} className="tool-section">
                <h3>{area === 'Page' ? 'The page' : area}</h3>
                {list
                  .sort((a, b) => Number(b.serious) - Number(a.serious))
                  .map((x) => (
                    <button key={x.i} className="tool-issue" disabled={!x.count} title={x.count ? 'Show on the page' : undefined} onClick={() => void inPage(tabId, showIssue, x.i)}>
                      <Icon name={x.serious ? 'error' : 'warning'} size={16} className={x.serious ? 'is-serious' : 'is-minor'} />
                      <span>{x.text}</span>
                      {x.count > 0 && <span className="muted small">{x.count}</span>}
                    </button>
                  ))}
              </section>
            )
          })}
          <section className="tool-section">
            <h3>Links</h3>
            {links === null && (
              <button className="btn small-btn" disabled={!report.links.length} onClick={() => void checkLinks()}>
                Check {Math.min(100, report.links.length)} links{report.links.length > 100 ? ` of ${report.links.length}` : ''}
              </button>
            )}
            {links === 'busy' && <p className="tool-hint">Checking links…</p>}
            {Array.isArray(links) && !broken.length && <p className="tool-good">All {links.length} links checked answer.</p>}
            {broken.map((l) => (
              <button key={l.url} className="tool-issue" title="Show on the page" onClick={() => void inPage(tabId, showIssue, l.url)}>
                <Icon name="link_off" size={16} className="is-serious" />
                <span className="ellipsis">{l.url}</span>
                <span className="muted small">{l.status || 'no answer'}</span>
              </button>
            ))}
          </section>
        </>
      )}
    </>
  )
})

/* ---------------- Form filler ---------------- */

const FILLS: [FillMode, string, string, string][] = [
  ['valid', 'Normal data', 'Names, emails, dates and numbers that fit each field', 'check_circle'],
  ['long', 'Very long text', '500 letters in every text field: does the page cut, wrap or refuse it?', 'format_size'],
  ['special', 'Special characters', 'Quotes, Georgian letters, HTML and emoji: are they kept as typed?', 'translate'],
  ['clear', 'Empty everything', 'Then submit, to see the “required” messages', 'backspace']
]

export const FormFiller = forPage(({ page }) => {
  const forms = useTools((s) => s.forms)
  const remember = useTools((s) => s.remember)
  const [note, setNote] = useState('')
  const key = page.url.split(/[?#]/)[0]
  const kept = forms[key]
  const tabId = page.tab.id

  const fill = async (mode: FillMode): Promise<void> => {
    const n = await inPage(tabId, fillForms, mode, kept ?? {}).catch(() => 0)
    setNote(n ? `${n} field${n > 1 ? 's' : ''} filled` : 'No fields to fill on this page')
  }
  const keep = async (): Promise<void> => {
    const values = await inPage(tabId, readForms).catch(() => ({}))
    const n = Object.keys(values).length
    if (n) remember({ forms: { ...forms, [key]: values } })
    setNote(n ? `${n} value${n > 1 ? 's' : ''} kept for this page` : 'Nothing is filled in yet')
  }
  return (
    <>
      <div className="tool-list">
        {FILLS.map(([mode, name, hint, icon]) => (
          <button key={mode} className="tool-action" onClick={() => void fill(mode)}>
            <Icon name={icon} size={18} />
            <span>
              {name}
              <span className="muted small">{hint}</span>
            </span>
          </button>
        ))}
      </div>
      <section className="tool-section">
        <h3>Your own data for this page</h3>
        <div className="tool-row wrap">
          <button className="btn small-btn" onClick={() => void keep()}>
            Keep what is filled in now
          </button>
          {kept && (
            <>
              <button className="btn small-btn primary" onClick={() => void fill('saved')}>
                Fill it again
              </button>
              <button className="btn small-btn" onClick={() => remember({ forms: Object.fromEntries(Object.entries(forms).filter(([k]) => k !== key)) })}>
                Forget
              </button>
            </>
          )}
        </div>
        <p className="tool-hint">Passwords and card numbers are never kept.</p>
      </section>
      {note && <p className="tool-good">{note}</p>}
    </>
  )
})

/* ---------------- Storage ---------------- */

export const StorageTool = forPage(({ page }) => {
  const tabId = page.tab.id
  const [kind, setKind] = useState<StorageKind | 'cookies'>('localStorage')
  const [items, setItems] = useState<[string, string][]>([])
  const [cookies, setCookies] = useState<SiteCookie[]>([])
  const [filter, setFilter] = useState('')
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)

  const load = async (): Promise<void> => {
    if (kind === 'cookies') setCookies(await window.sonico.tools.cookies(page.url))
    else setItems(await inPage(tabId, readStorage, kind).catch(() => []))
  }
  useEffect(() => {
    if (!page.tab.loading) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, page.tab.loading])

  const save = async (name: string, value: string, cookie?: SiteCookie): Promise<void> => {
    setError('')
    try {
      if (kind === 'cookies') {
        const fresh: SiteCookie = { name, value, domain: '', hostOnly: true, path: '/', secure: page.url.startsWith('https:'), httpOnly: false, sameSite: 'lax', expires: null }
        await window.sonico.tools.setCookie(page.url, { ...(cookie ?? fresh), value })
      } else await inPage(tabId, writeStorage, kind, name, value)
    } catch {
      setError('The browser did not accept that value.')
    }
    await load()
  }
  const remove = async (name: string): Promise<void> => {
    if (kind === 'cookies') await window.sonico.tools.removeCookie(page.url, name)
    else await inPage(tabId, writeStorage, kind, name, null)
    await load()
  }
  const edit = (name: string, value: string, cookie?: SiteCookie): void =>
    useBrowser.getState().setDialog({ title: `Change ${name}`, label: 'Value', value, action: 'Save', onSubmit: (v) => void save(name, v, cookie) })
  const add = (): void =>
    useBrowser.getState().setDialog({
      title: kind === 'cookies' ? 'New cookie' : 'New entry',
      label: 'name=value',
      value: '',
      action: 'Add',
      onSubmit: (text) => {
        const at = text.indexOf('=')
        if (at > 0) void save(text.slice(0, at).trim(), text.slice(at + 1))
      }
    })

  const rows: { name: string; value: string; detail: string; cookie?: SiteCookie }[] =
    kind === 'cookies'
      ? cookies.map((c) => ({
          name: c.name,
          value: c.value,
          detail: [c.httpOnly && 'HttpOnly', c.secure && 'Secure', c.sameSite !== 'unspecified' && `SameSite ${c.sameSite === 'no_restriction' ? 'None' : c.sameSite}`, c.expires ? `until ${new Date(c.expires * 1000).toLocaleDateString()}` : 'this session'].filter(Boolean).join(' · '),
          cookie: c
        }))
      : items.map(([name, value]) => ({ name, value, detail: '' }))
  const shown = rows.filter((r) => `${r.name} ${r.value}`.toLowerCase().includes(filter.trim().toLowerCase()))

  return (
    <>
      <div className="tool-tabs segmented" role="tablist">
        {(
          [
            ['localStorage', 'Local'],
            ['sessionStorage', 'Session'],
            ['cookies', 'Cookies']
          ] as [typeof kind, string][]
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="tool-row">
        <input className="settings-input grow" placeholder="Filter" aria-label="Filter" value={filter} spellCheck={false} onChange={(e) => setFilter(e.target.value)} />
        <button className="icon-btn small" title="Add" aria-label="Add" onClick={add}>
          <Icon name="add" size={16} />
        </button>
        <button className="icon-btn small" title="Read again" aria-label="Read again" onClick={() => void load()}>
          <Icon name="refresh" size={16} />
        </button>
      </div>
      {error && <p className="tool-problem">{error}</p>}
      {!shown.length && <p className="tool-empty">{rows.length ? 'Nothing matches.' : 'Nothing stored here.'}</p>}
      <div className="tool-list">
        {shown.map((r) => (
          <div key={`${r.name} ${r.cookie?.path ?? ''} ${r.cookie?.domain ?? ''}`} className="tool-kv">
            <span className="mono">{r.name}</span>
            <span className="mono tool-kv-value" title={r.value}>
              {r.value.length > 400 ? `${r.value.slice(0, 400)}…` : r.value}
              {r.detail && <span className="muted small">{r.detail}</span>}
            </span>
            <button className="icon-btn tiny ghost" aria-label={`Copy ${r.name}`} title="Copy" onClick={() => copyText(r.value)}>
              <Icon name="content_copy" size={14} />
            </button>
            <button className="icon-btn tiny ghost" aria-label={`Change ${r.name}`} title="Change" onClick={() => edit(r.name, r.value, r.cookie)}>
              <Icon name="edit" size={14} />
            </button>
            <button className="icon-btn tiny ghost" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => void remove(r.name)}>
              <Icon name="delete" size={14} />
            </button>
          </div>
        ))}
      </div>
      <section className="tool-section">
        {confirm ? (
          <div className="tool-row wrap">
            <span className="small">This signs you out of {new URL(page.url).host}.</span>
            <button className="btn small-btn danger" onClick={() => void window.sonico.tools.clearSite(page.url).then(() => (setConfirm(false), viewOf(tabId)?.reload()))}>
              Clear and reload
            </button>
            <button className="btn small-btn" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button className="btn small-btn danger" onClick={() => setConfirm(true)}>
            Clear everything of this site
          </button>
        )}
      </section>
    </>
  )
})

/* ---------------- Conditions ---------------- */

const NORMAL: PageConditions = { network: 'full', noCache: false, colorScheme: '', reducedMotion: false, print: false, timezone: '' }
/** Conditions by page (webContents id): they last until the tab closes or sleeps. */
const active = new Map<number, PageConditions>()
const ZONES = ['Asia/Tbilisi', 'UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Asia/Tokyo', 'Australia/Sydney']

export function Conditions(): React.JSX.Element {
  const page = useToolPage()
  return page ? <PageConditionsForm key={page.pageId} page={page} /> : <NoPage />
}

function PageConditionsForm({ page }: { page: ToolPage }): React.JSX.Element {
  const [c, setC] = useState(active.get(page.pageId) ?? NORMAL)
  const [failed, setFailed] = useState(false)
  const change = async (patch: Partial<PageConditions>): Promise<void> => {
    const next = { ...c, ...patch }
    setC(next)
    const ok = await window.sonico.tools.conditions(page.pageId, next)
    setFailed(!ok)
    if (ok) active.set(page.pageId, next)
    else setC(c)
  }
  const normal = JSON.stringify(c) === JSON.stringify(NORMAL)
  return (
    <>
      <p className="tool-hint">Only this tab is changed, until you close it.</p>
      <div className="tool-form">
        <span>Network</span>
        <Dropdown
          className="settings-select"
          label="Network"
          value={c.network}
          options={[
            { value: 'full', label: 'Normal' },
            { value: 'fast4g', label: 'Fast 4G' },
            { value: 'slow4g', label: 'Slow 4G' },
            { value: '3g', label: '3G' },
            { value: 'offline', label: 'Offline' }
          ]}
          onChange={(network) => void change({ network })}
        />
        <span>Theme the site sees</span>
        <Dropdown
          className="settings-select"
          label="Theme the site sees"
          value={c.colorScheme}
          options={[
            { value: '', label: 'As the browser' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' }
          ]}
          onChange={(colorScheme) => void change({ colorScheme })}
        />
        <span>Time zone</span>
        <Dropdown className="settings-select" label="Time zone" value={c.timezone} options={[{ value: '', label: 'This computer' }, ...ZONES.map((z) => ({ value: z, label: z.replace('_', ' ') }))]} onChange={(timezone) => void change({ timezone })} />
      </div>
      {(
        [
          ['noCache', 'Load every file again (no cache)'],
          ['reducedMotion', 'Ask for less motion'],
          ['print', 'Show the print layout']
        ] as ['noCache' | 'reducedMotion' | 'print', string][]
      ).map(([key, label]) => (
        <label key={key} className="tool-check">
          <input type="checkbox" checked={c[key]} onChange={(e) => void change({ [key]: e.target.checked })} />
          {label}
        </label>
      ))}
      {failed && <p className="tool-problem">The page did not take the change. Close its developer tools and try again.</p>}
      <div className="tool-row wrap">
        <button className="btn small-btn primary" onClick={() => viewOf(page.tab.id)?.reload()}>
          <Icon name="refresh" size={16} /> Reload with these
        </button>
        <button className="btn small-btn" disabled={normal} onClick={() => void change(NORMAL)}>
          Back to normal
        </button>
      </div>
    </>
  )
}
