import { useEffect, useState } from 'react'
import { isWebUrl, type LoginChange, type SavedLogin } from '../shared/api'
import { hostOf, toUrl } from '../url'
import { Icon } from './Icon'

const api = window.sonico.passwords

/** The rows of a CSV file; quoted parts can hold commas, quotes and new lines. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c !== '"') cell += c
      else if (s[i + 1] === '"') (cell += '"'), i++
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ',') row.push(cell), (cell = '')
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      rows.push([...row, cell])
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) rows.push([...row, cell])
  return rows.filter((r) => r.some(Boolean))
}

/** Sign-ins in the file Chrome, Edge, Brave and Firefox write when they export passwords. */
export function loginsIn(csv: string): { url: string; user: string; password: string }[] | null {
  const [head, ...rows] = readCsv(csv)
  const at = (...names: string[]): number => (head ?? []).findIndex((h) => names.includes(h.trim().toLowerCase()))
  const [url, user, password] = [at('url', 'login_uri'), at('username', 'login_username'), at('password', 'login_password')]
  if (url < 0 || user < 0 || password < 0) return null
  return rows.map((r) => ({ url: r[url] ?? '', user: r[user] ?? '', password: r[password] ?? '' })).filter((l) => isWebUrl(l.url) && l.password)
}

/** Settings › Passwords: the sign-ins saved in this profile. */
export function PasswordList(): React.JSX.Element {
  const [logins, setLogins] = useState<SavedLogin[] | null>(null)
  const [waiting, setWaiting] = useState(0)
  const [query, setQuery] = useState('')
  const [edit, setEdit] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const load = (): void =>
    void api.list().then((r) => {
      setLogins(r.list.sort((a, b) => hostOf(a.url).localeCompare(hostOf(b.url)) || a.user.localeCompare(b.user)))
      setWaiting(r.waiting)
    })
  useEffect(load, [])
  const change = async (list: LoginChange[]): Promise<void> => {
    await api.change(list)
    setEdit(null)
    load()
  }
  const importCsv = async (): Promise<void> => {
    const text = await api.pickFile()
    if (text === null) return
    const found = loginsIn(text)
    if (!found) return setNote('That file has no columns url, username and password. Export the passwords from the other browser as CSV.')
    const have = new Set((logins ?? []).map((l) => `${hostOf(l.url)}|${l.user}`))
    const fresh = found.filter((l) => !have.has(`${hostOf(l.url)}|${l.user}`))
    if (fresh.length) await change(fresh.map((l) => ({ do: 'add', ...l })))
    setNote(`${fresh.length} added${found.length > fresh.length ? `, ${found.length - fresh.length} were here already` : ''}. Now delete the CSV file: anyone who opens it can read the passwords.`)
  }

  if (!logins) return <span className="settings-desc">Reading…</span>
  const q = query.trim().toLowerCase()
  const shown = logins.filter((l) => `${l.url} ${l.user}`.toLowerCase().includes(q))
  return (
    <div className="page-list passwords">
      {waiting > 0 && (
        <div className="settings-notice">
          <Icon name="restart_alt" size={18} />
          <span>Restart Dev Star to finish: pages use your changes from then on.</span>
          <button className="btn small-btn" onClick={() => window.sonico.app.relaunch()}>
            Restart now
          </button>
        </div>
      )}
      <div className="page-list-add">
        <input className="settings-input" value={query} placeholder={`Search ${logins.length} saved password${logins.length === 1 ? '' : 's'}`} spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn small-btn" onClick={() => setEdit('new')}>
          <Icon name="add" size={16} />
          Add
        </button>
        <button className="btn small-btn" title="A CSV file exported from Chrome, Edge, Brave or Firefox" onClick={() => void importCsv()}>
          <Icon name="upload_file" size={16} />
          Import…
        </button>
      </div>
      {note && <span className="settings-desc">{note}</span>}
      {edit === 'new' && <LoginForm onSave={(l) => void change([{ do: 'add', ...l }])} onCancel={() => setEdit(null)} />}
      {!logins.length && edit !== 'new' && <span className="settings-desc">None yet. Dev Star offers to save a password when you sign in to a site.</span>}
      {logins.length > 0 && !shown.length && <span className="settings-desc">No saved password matches.</span>}
      {shown.slice(0, 300).map((l) =>
        edit === l.id ? (
          <LoginForm key={l.id} login={l} onSave={({ user, password }) => void change([{ do: 'set', id: l.id, user, password }])} onCancel={() => setEdit(null)} />
        ) : (
          <LoginRow key={l.id} login={l} onEdit={() => setEdit(l.id)} onDelete={() => void change([{ do: 'delete', id: l.id }])} />
        )
      )}
      {shown.length > 300 && <span className="settings-desc">Search to see the other {shown.length - 300}.</span>}
    </div>
  )
}

function LoginRow({ login, onEdit, onDelete }: { login: SavedLogin; onEdit(): void; onDelete(): void }): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [state, setState] = useState<'' | 'copied' | 'refused' | 'delete'>('')
  useEffect(() => {
    if (!state || state === 'delete') return
    const t = window.setTimeout(() => setState(''), 2500)
    return () => window.clearTimeout(t)
  }, [state])
  // A password on screen goes again by itself.
  useEffect(() => {
    if (!password) return
    const t = window.setTimeout(() => setPassword(''), 30_000)
    return () => window.clearTimeout(t)
  }, [password])
  const show = async (): Promise<void> => {
    if (password) return setPassword('')
    const p = await api.show(login.id)
    if (p === null) setState('refused')
    else setPassword(p)
  }
  if (state === 'delete')
    return (
      <div className="page-list-row">
        <span className="ellipsis">
          Delete the password for {hostOf(login.url)}
          {login.user && ` (${login.user})`}?
        </span>
        <button className="btn small-btn danger" onClick={onDelete}>
          Delete
        </button>
        <button className="btn small-btn" onClick={() => setState('')}>
          Keep
        </button>
      </div>
    )
  const button = (icon: string, label: string, run: () => void): React.JSX.Element => (
    <button className="icon-btn tiny ghost" aria-label={`${label}: ${hostOf(login.url)}`} title={label} onClick={run}>
      <Icon name={icon} size={15} />
    </button>
  )
  return (
    <div className="page-list-row">
      <Icon name="key" size={15} className="muted" />
      <span className="ellipsis" title={login.url}>
        {hostOf(login.url)}
      </span>
      <span className="ellipsis muted">{login.user || 'No user name'}</span>
      <span className="mono password-text ellipsis">{state === 'refused' ? 'Windows did not confirm it' : state === 'copied' ? 'Copied' : password || '••••••••'}</span>
      {button(password ? 'visibility_off' : 'visibility', password ? 'Hide password' : 'Show password', () => void show())}
      {button('content_copy', 'Copy password', () => void api.copy(login.id).then((ok) => setState(ok ? 'copied' : 'refused')))}
      {button('edit', 'Edit', onEdit)}
      {button('delete', 'Delete', () => setState('delete'))}
    </div>
  )
}

function LoginForm({ login, onSave, onCancel }: { login?: SavedLogin; onSave(l: { url: string; user: string; password: string }): void; onCancel(): void }): React.JSX.Element {
  const [url, setUrl] = useState(login?.url ?? '')
  const [user, setUser] = useState(login?.user ?? '')
  const [password, setPassword] = useState('')
  const address = toUrl(url, '')
  const ok = !!address && isWebUrl(address) && !!password
  return (
    <form
      className="password-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (ok) onSave({ url: address, user: user.trim(), password })
      }}
    >
      <input className="settings-input mono" value={url} disabled={!!login} placeholder="Site, e.g. example.com" aria-label="Site" autoFocus={!login} spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
      <input className="settings-input" value={user} placeholder="User name or email" aria-label="User name" autoFocus={!!login} autoComplete="off" spellCheck={false} onChange={(e) => setUser(e.target.value)} />
      <input className="settings-input mono" type="password" value={password} placeholder={login ? 'New password' : 'Password'} aria-label="Password" autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
      <button className="btn small-btn primary" disabled={!ok}>
        Save
      </button>
      <button type="button" className="btn small-btn" onClick={onCancel}>
        Cancel
      </button>
    </form>
  )
}
