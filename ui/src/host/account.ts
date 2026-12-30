import type { AccountState } from '../shared/api'
import { readSync, type SyncData } from '../shared/sync'
import { call } from './bridge'
import { loadFiles, readJson, Saver } from './files'
import { onShared, share } from './share'

/**
 * The browser's own account: signing in to Dev Star (not to websites) with Google,
 * the way Google asks apps to do it: in the person's normal browser, which then
 * answers to an address on this computer (OAuth for desktop apps, with PKCE). Dev Star
 * never sees the password. Synced data is one file in the app's hidden folder in the
 * person's Google Drive; the permission asked for covers only that folder.
 */

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'
const REVOKE = 'https://oauth2.googleapis.com/revoke'
const DRIVE = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
const FILE = 'devstar-sync.json'

interface Saved {
  sub: string
  name: string
  email: string
  picture: string
  sync: boolean
  needsSignIn: boolean
  lastSync: number
  /** The refresh token, encrypted for this Windows user. */
  token: string
}
interface Client {
  id: string
  secret: string
}
interface TokenAnswer {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  scope?: string
  id_token?: string
  error?: string
  error_description?: string
}

/** A request from the app itself: no cookies, and no rules about other sites. */
async function ask(method: string, url: string, headers: Record<string, string>, body = '', raw = false): Promise<{ status: number; ok: boolean; body: string; type: string }> {
  const res = await call<{ status: number; headers: [string, string][]; body: string; error: string }>('http.send', { method, url, headers: Object.entries(headers), body, timeout: 60_000, raw })
  if (res.error) throw new Error('No connection to Google. Check the internet connection.')
  return { status: res.status, ok: res.status >= 200 && res.status < 300, body: res.body, type: res.headers.find(([k]) => k === 'content-type')?.[1] ?? '' }
}
const json = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
const FORM = { 'content-type': 'application/x-www-form-urlencoded' }

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const random = (n: number): string => base64url(crypto.getRandomValues(new Uint8Array(n)))

export class Account {
  private saved: Saved | null = null
  private base: SyncData | null = null
  private access: { token: string; until: number } | null = null
  private pending = false
  private oauth: Client | null = null
  private readonly saver: Saver
  private readonly baseSaver: Saver

  constructor(private readonly onChange: (s: AccountState) => void) {
    this.read()
    this.saver = new Saver('account.json', () => this.saved)
    this.baseSaver = new Saver('sync.json', () => this.base)
    // Another window signed in or out, or synced.
    onShared('account', async () => {
      await loadFiles(['google-client.json', 'account.json', 'sync.json'])
      this.read()
      this.access = null
      this.onChange(this.state())
    })
  }

  private read(): void {
    this.oauth = readClient(readJson('google-client.json'))
    const s = readJson('account.json') as Saved | null
    this.saved = s && typeof s.sub === 'string' && typeof s.token === 'string' ? s : null
    this.base = this.saved ? readSync(readJson('sync.json')) : null
  }

  state(): AccountState {
    const s = this.saved
    return {
      configured: !!this.oauth,
      signingIn: this.pending,
      user: s && { name: s.name, email: s.email, picture: s.picture },
      sync: !!s?.sync,
      needsSignIn: !!s?.needsSignIn,
      lastSync: s?.lastSync ?? 0
    }
  }

  /** Takes the file Google Cloud gives for a desktop app. Returns what is wrong with it, or ''. */
  async chooseClient(): Promise<string> {
    const text = await call<string | null>('app.readFile', 'OAuth client file from Google Cloud', 'JSON|*.json')
    if (text === null) return ''
    const data = json(text)
    if (data === null) return 'That file could not be read as JSON.'
    const client = readClient(data)
    if (!client) return (data as { web?: unknown }).web ? 'This file is for a website. In Google Cloud, create an OAuth client of the type "Desktop app".' : 'This is not an OAuth client file from Google Cloud.'
    await call('file.write', 'google-client.json', text)
    this.oauth = client
    this.changed()
    return ''
  }

  /** Opens Google's sign-in in the default browser and waits for its answer. Returns an error text, or ''. */
  async signIn(): Promise<string> {
    const client = this.oauth
    if (!client) return 'Dev Star needs its Google client file first.'
    const verifier = random(48)
    try {
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
      const { code, redirect } = await this.ask(client, challenge)
      const t = await this.token({ client_id: client.id, client_secret: client.secret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirect })
      const who = claims(t.id_token)
      if (!t.access_token || !t.refresh_token || !who) return 'Google did not finish the sign-in. Try again.'
      if ((await call<string[]>('profiles.accounts')).includes(who.sub)) return `${who.email} is already used by another Dev Star profile. Use a different account here, so the two do not mix.`
      const again = this.saved?.sub === who.sub
      if (!again) this.setBase(null)
      this.access = { token: t.access_token, until: Date.now() + (t.expires_in ?? 3600) * 1000 }
      this.saved = {
        ...who,
        picture: await picture(who.picture),
        sync: (t.scope ?? '').split(' ').includes(DRIVE_SCOPE),
        needsSignIn: false,
        lastSync: again ? this.saved!.lastSync : 0,
        token: await call<string>('secret.lock', t.refresh_token)
      }
      await this.saver.flush()
      return this.saved.sync ? '' : 'Signed in, but without sync: the Google Drive box was not ticked. Sign in again and tick it to sync.'
    } catch (e) {
      return message(e)
    } finally {
      this.changed()
      // Back from the browser: Dev Star comes forward.
      void call('app.forward')
    }
  }

  cancel(): Promise<void> {
    return call('signIn.cancel')
  }

  private async ask(client: Client, challenge: string): Promise<{ code: string; redirect: string }> {
    const state = random(24)
    const url = new URL(AUTH)
    // The app adds redirect_uri, the address it listens on.
    url.search = new URLSearchParams({
      client_id: client.id,
      response_type: 'code',
      scope: `openid email profile ${DRIVE_SCOPE}`,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
      access_type: 'offline',
      prompt: 'consent select_account'
    }).toString()
    this.pending = true
    this.changed()
    try {
      const a = await call<{ code: string; redirect: string; error: string }>('signIn.ask', url.href, state)
      if (a.code) return a
      if (a.error === 'cancelled') throw new Error('')
      if (a.error === 'timeout') throw new Error('The sign-in took too long. Try again.')
      throw new Error(a.error === 'access_denied' ? 'Google did not allow the sign-in. If the project is in testing, your account must be one of its test users.' : `Google answered: ${a.error}`)
    } finally {
      this.pending = false
    }
  }

  async signOut(): Promise<void> {
    const token = await this.refreshToken()
    this.saved = null
    this.access = null
    this.base = null
    for (const s of [this.saver, this.baseSaver]) await s.flush().catch(() => undefined)
    this.changed()
    if (token) await ask('POST', REVOKE, FORM, new URLSearchParams({ token }).toString()).catch(() => undefined)
  }

  /* ---------------- Sync ---------------- */

  /** The account's copy (null: none yet) with its version, and what both had after the last sync. */
  async pull(): Promise<{ remote: SyncData | null; version: string; base: SyncData | null }> {
    const file = await this.find()
    if (!file) return { remote: null, version: '', base: this.base }
    const res = await this.drive(`${DRIVE}/${file.id}?alt=media`)
    const remote = readSync(json(res))
    // Never write over something this version does not understand.
    if (!remote) throw new Error('The synced data was made by a newer Dev Star, or is damaged. Update Dev Star, or delete the synced data.')
    return { remote, version: file.version, base: this.base }
  }

  /** Saves the merged copy. False when another computer saved one since `pull`: start again. */
  async push(data: SyncData, version: string, upload: boolean): Promise<boolean> {
    if (!readSync(data)) throw new Error('Nothing to sync.')
    if (upload) {
      const file = await this.find()
      if ((file?.version ?? '') !== version) return false
      const body = JSON.stringify(data)
      if (file) await this.drive(`${UPLOAD}/${file.id}?uploadType=media`, 'PATCH', { 'content-type': 'application/json' }, body)
      else {
        const edge = random(16)
        const part = (json: string): string => `--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n`
        await this.drive(
          `${UPLOAD}?uploadType=multipart`,
          'POST',
          { 'content-type': `multipart/related; boundary=${edge}` },
          `${part(JSON.stringify({ name: FILE, parents: ['appDataFolder'] }))}${part(body)}--${edge}--`
        )
      }
    }
    this.setBase(data)
    if (this.saved) {
      this.saved.lastSync = Date.now()
      this.saver.schedule()
    }
    this.changed()
    return true
  }

  async setSync(on: boolean): Promise<void> {
    if (!this.saved) return
    this.saved.sync = on
    await this.saver.flush()
    this.changed()
  }

  /** Deletes the account's copy and stops syncing here; this computer keeps its data. */
  async deleteSynced(): Promise<void> {
    for (let file = await this.find(); file; file = await this.find()) await this.drive(`${DRIVE}/${file.id}`, 'DELETE')
    this.setBase(null)
    if (this.saved) this.saved.lastSync = 0
    await this.setSync(false)
  }

  private async find(): Promise<{ id: string; version: string } | null> {
    const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name = '${FILE}'`, orderBy: 'createdTime', pageSize: '1', fields: 'files(id,version)' })
    const res = await this.drive(`${DRIVE}?${q}`)
    const { files } = (json(res) ?? {}) as { files?: { id: string; version: string }[] }
    return files?.[0] ?? null
  }

  private async drive(url: string, method = 'GET', headers: Record<string, string> = {}, body = ''): Promise<string> {
    const go = async (): ReturnType<typeof ask> => ask(method, url, { ...headers, authorization: `Bearer ${await this.accessToken()}` }, body)
    let res = await go()
    if (res.status === 401) {
      this.access = null
      res = await go()
    }
    if (res.ok) return res.body
    if (/accessNotConfigured|SERVICE_DISABLED/.test(res.body)) throw new Error('The Google Drive API is off in your Google Cloud project. Turn it on there and try again in a few minutes.')
    throw new Error(`Google Drive answered ${res.status}. Dev Star will try again later.`)
  }

  private async accessToken(): Promise<string> {
    if (this.access && this.access.until > Date.now() + 60_000) return this.access.token
    const client = this.oauth
    const refresh = await this.refreshToken()
    if (!client || !refresh) {
      this.askAgain()
      throw new Error('Sign in again to go on syncing.')
    }
    const t = await this.token({ client_id: client.id, client_secret: client.secret, refresh_token: refresh, grant_type: 'refresh_token' })
    this.access = { token: t.access_token!, until: Date.now() + (t.expires_in ?? 3600) * 1000 }
    return this.access.token
  }

  private async token(body: Record<string, string>): Promise<TokenAnswer> {
    const res = await ask('POST', TOKEN, FORM, new URLSearchParams(body).toString())
    const t = (json(res.body) ?? {}) as TokenAnswer
    if (res.ok && t.access_token) return t
    if (t.error === 'invalid_grant' && body.grant_type === 'refresh_token') {
      this.askAgain()
      throw new Error('Google ended this sign-in. Sign in again to go on syncing.')
    }
    throw new Error(`Google refused the sign-in: ${t.error_description || t.error || res.status}`)
  }

  private askAgain(): void {
    if (!this.saved) return
    this.saved.needsSignIn = true
    this.saver.schedule()
    this.changed()
  }

  private async refreshToken(): Promise<string | null> {
    try {
      return this.saved ? await call<string>('secret.unlock', this.saved.token) : null
    } catch {
      return null
    }
  }

  private setBase(data: SyncData | null): void {
    this.base = data
    this.baseSaver.schedule()
  }

  private changed(): void {
    void Promise.all([this.saver.flushIfWaiting(), this.baseSaver.flushIfWaiting()]).then(() => share('account'))
    this.onChange(this.state())
  }
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function readClient(v: unknown): Client | null {
  const c = (v as { installed?: { client_id?: unknown; client_secret?: unknown } } | null)?.installed
  return typeof c?.client_id === 'string' && c.client_id ? { id: c.client_id, secret: typeof c.client_secret === 'string' ? c.client_secret : '' } : null
}

/** Who signed in. The token came straight from Google over https, so it needs no signature check. */
function claims(idToken?: string): { sub: string; name: string; email: string; picture: string } | null {
  try {
    const c = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(idToken!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))) as Record<string, unknown>
    const s = (k: string): string => (typeof c[k] === 'string' ? (c[k] as string) : '')
    return s('sub') ? { sub: s('sub'), name: s('name') || s('email'), email: s('email'), picture: s('picture') } : null
  } catch {
    return null
  }
}

/** The account's photo as a data address: the window loads nothing from the web itself. */
async function picture(url: string): Promise<string> {
  if (!/^https:\/\/[\w.-]+\.googleusercontent\.com\//.test(url)) return ''
  try {
    const res = await ask('GET', url, {}, '', true)
    return res.ok && /^image\/(png|jpeg|webp|gif)$/.test(res.type) && res.body.length < 400_000 ? `data:${res.type};base64,${res.body}` : ''
  } catch {
    return ''
  }
}
