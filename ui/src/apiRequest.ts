import type { ApiRequest, ApiResponse, PageRequest } from './shared/api'
import type { SavedRequest } from './tools'

/* The API tester without its looks: cURL in and out, {{variables}}, and checks on answers. */

/** Headers the browser sets itself; leaving them out keeps a copied request readable. */
const NOISE = /^(host|connection|content-length|accept-encoding|accept-language|user-agent|cookie|priority|pragma|cache-control|dnt|sec-.*)$/i
/** Headers that say who you are. */
const SIGN_IN = /^(authorization|cookie|x-(api-key|auth-token|access-token|csrf-token|xsrf-token))$/i

export function fromPage(r: PageRequest): SavedRequest {
  return {
    id: '',
    name: '',
    method: r.method,
    url: r.url,
    headers: Object.entries(r.headers).filter(([k]) => !NOISE.test(k)),
    body: prettyJson(r.body) ?? r.body,
    cookies: true,
    expect: { status: r.status ? String(r.status) : '', contains: '', maxMs: '' }
  }
}

export function prettyJson(text: string): string | null {
  if (!/^\s*[[{]/.test(text)) return null
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return null
  }
}

const fill = (text: string, vars: [string, string][]): string => text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (all, name: string) => vars.find(([k]) => k === name)?.[1] ?? all)

/** The request with {{variables}} filled in; `anonymous` leaves out cookies and sign-in headers. */
export function toSend(r: SavedRequest, vars: [string, string][], anonymous = false): ApiRequest {
  return {
    method: r.method,
    url: fill(r.url.trim(), vars),
    headers: r.headers.filter(([k]) => k.trim() && !(anonymous && SIGN_IN.test(k.trim()))).map(([k, v]) => [k, fill(v, vars)]),
    body: fill(r.body, vars),
    cookies: r.cookies && !anonymous
  }
}

/** What is wrong with an answer, going by what was expected; empty when it is fine. */
export function problems(res: ApiResponse, expect: SavedRequest['expect']): string[] {
  if (res.error) return [res.error]
  const out: string[] = []
  const status = expect.status.trim()
  if (status && String(res.status) !== status) out.push(`Status ${res.status}, expected ${status}`)
  // Nothing expected: any success will do.
  if (!status && !res.ok) out.push(`Status ${res.status}`)
  if (expect.contains && !res.body.includes(expect.contains)) out.push(`The answer does not contain “${expect.contains}”`)
  if (Number(expect.maxMs) > 0 && res.ms > Number(expect.maxMs)) out.push(`Took ${res.ms} ms, more than ${expect.maxMs} ms`)
  return out
}

/* ---------------- cURL and code ---------------- */

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

export function toCurl(r: ApiRequest): string {
  const parts = [`curl ${quote(r.url)}`]
  if (r.method !== 'GET') parts.push(`-X ${r.method}`)
  for (const [k, v] of r.headers) parts.push(`-H ${quote(`${k}: ${v}`)}`)
  if (r.body && r.method !== 'GET') parts.push(`--data-raw ${quote(r.body)}`)
  return parts.join(' \\\n  ')
}

export function toFetch(r: ApiRequest): string {
  const options: Record<string, unknown> = { method: r.method }
  if (r.headers.length) options.headers = Object.fromEntries(r.headers)
  if (r.body && r.method !== 'GET') options.body = r.body
  if (r.cookies) options.credentials = 'include'
  return `const res = await fetch(${JSON.stringify(r.url)}, ${JSON.stringify(options, null, 2)})\nconst data = await res.json()`
}

/** Splits a command line as a shell does: quotes, escapes, and lines joined with \ (or ^ from Windows). */
function words(text: string): string[] {
  const out: string[] = []
  let cur: string | null = null
  const s = text.replace(/[\\^`]\r?\n/g, ' ')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === "'" || c === '"') {
      // $'…' is bash's form with escapes; Chrome uses it for bodies with line breaks.
      const escapes = c === '"' || cur === '$'
      if (cur === '$') cur = ''
      cur ??= ''
      for (i++; i < s.length && s[i] !== c; i++) {
        if (s[i] === '\\' && escapes && i + 1 < s.length) {
          i++
          cur += c === "'" ? (({ n: '\n', t: '\t', r: '\r' } as Record<string, string>)[s[i]] ?? s[i]) : '"\\$`'.includes(s[i]) ? s[i] : `\\${s[i]}`
        } else cur += s[i]
      }
    } else if (/\s/.test(c)) {
      if (cur !== null) out.push(cur)
      cur = null
    } else if (c === '\\' && i + 1 < s.length) cur = (cur ?? '') + s[++i]
    else cur = (cur ?? '') + c
  }
  if (cur !== null) out.push(cur)
  return out
}

/** Reads a pasted `curl …` command; null when it is not one. Cookies in it are dropped: the browser sends its own. */
export function fromCurl(text: string): SavedRequest | null {
  const w = words(text.trim())
  if (!/^curl(\.exe)?$/i.test(w[0] ?? '')) return null
  const r: SavedRequest = { id: '', name: '', method: '', url: '', headers: [], body: '', cookies: true, expect: { status: '', contains: '', maxMs: '' } }
  const data: string[] = []
  const header = (line: string): void => {
    const at = line.indexOf(':')
    const name = line.slice(0, at).trim()
    if (at > 0 && !NOISE.test(name)) r.headers.push([name, line.slice(at + 1).trim()])
  }
  for (let i = 1; i < w.length; i++) {
    // --name=value is the same as --name value.
    const [, flag, inline] = /^(--[\w-]+)(?:=([\s\S]*))?$/.exec(w[i]) ?? [null, w[i], undefined]
    const value = (): string => inline ?? w[++i] ?? ''
    if (flag === '-X' || flag === '--request') r.method = value().toUpperCase()
    else if (/^-X\w/.test(flag)) r.method = flag.slice(2).toUpperCase()
    else if (flag === '-H' || flag === '--header') header(value())
    else if (flag === '-d' || /^--data(-raw|-binary|-ascii|-urlencode)?$/.test(flag)) data.push(value())
    else if (flag === '--json') {
      data.push(value())
      r.headers.push(['Content-Type', 'application/json'], ['Accept', 'application/json'])
    } else if (flag === '-u' || flag === '--user') r.headers.push(['Authorization', `Basic ${btoa(value())}`])
    else if (flag === '--url') r.url = value()
    else if (flag === '-I' || flag === '--head') r.method = 'HEAD'
    else if (/^(-b|--cookie|-A|--user-agent|-e|--referer|-o|--output|-m|--max-time|--connect-timeout|-x|--proxy|-F|--form|--cacert|-E|--cert|--key)$/.test(flag)) value()
    else if (!flag.startsWith('-') && !r.url) r.url = w[i]
  }
  if (!r.url) return null
  if (!/^[a-z]+:\/\//i.test(r.url) && !r.url.startsWith('{{')) r.url = `http://${r.url}`
  const body = data.join('&')
  r.body = prettyJson(body) ?? body
  r.method ||= data.length ? 'POST' : 'GET'
  if (data.length && !r.headers.some(([k]) => /^content-type$/i.test(k))) r.headers.push(['Content-Type', 'application/x-www-form-urlencoded'])
  return r
}
