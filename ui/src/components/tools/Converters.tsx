import { useEffect, useState } from 'react'
import { copyText } from '../../tools'
import { Dropdown } from '../Dropdown'
import { Icon } from '../Icon'

/* Small conversions developers look up a website for. All of it happens here: nothing is sent anywhere. */

const bytesToText = (b: Uint8Array): string => new TextDecoder('utf-8', { fatal: true }).decode(b)
const fromBase64 = (s: string): string => {
  const plain = s.trim().replace(/-/g, '+').replace(/_/g, '/')
  return bytesToText(Uint8Array.from(atob(plain), (c) => c.charCodeAt(0)))
}
const toBase64 = (s: string): string => btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(''))

function jwt(text: string): string {
  const [head, body] = text.trim().replace(/^Bearer\s+/i, '').split('.')
  if (!body) throw new Error('A JWT has three parts with dots between them.')
  const claims = JSON.parse(fromBase64(body)) as Record<string, unknown>
  const when = (name: string, label: string): string => (typeof claims[name] === 'number' ? `${label}: ${new Date(claims[name] * 1000).toLocaleString()}\n` : '')
  const expired = typeof claims.exp === 'number' ? (claims.exp * 1000 < Date.now() ? 'EXPIRED\n' : 'Still valid by its dates\n') : ''
  return `${expired}${when('iat', 'Issued')}${when('exp', 'Expires')}\nHeader\n${JSON.stringify(JSON.parse(fromBase64(head)), null, 2)}\n\nContent\n${JSON.stringify(claims, null, 2)}\n\nThe signature is not checked.`
}

function time(text: string): string {
  const t = text.trim()
  const number = /^-?\d+(\.\d+)?$/.test(t)
  // Ten digits or fewer are seconds, more are milliseconds.
  const d = !t || t === 'now' ? new Date() : new Date(number ? Number(t) * (Math.abs(Number(t)) < 1e11 ? 1000 : 1) : t)
  if (Number.isNaN(d.getTime())) throw new Error('Not a date. Try 1765700000, 2026-12-14 10:30, or now.')
  return `Local     ${d.toLocaleString()}\nUTC       ${d.toISOString()}\nSeconds   ${Math.floor(d.getTime() / 1000)}\nMs        ${d.getTime()}`
}

/** A TypeScript interface for an example of JSON. */
function toTypes(value: unknown): string {
  const out: string[] = []
  const typeOf = (v: unknown, name: string): string => {
    if (v === null) return 'null'
    if (Array.isArray(v)) {
      const kinds = [...new Set(v.map((x) => (x && typeof x === 'object' && !Array.isArray(x) ? 'object' : typeOf(x, name))))]
      // Objects in a list share one interface; a key missing from some is optional.
      const objects = v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
      const item = kinds.map((k) => (k === 'object' ? shape(objects, name.replace(/s$/, '') || 'Item') : k)).join(' | ')
      return !kinds.length ? 'unknown[]' : kinds.length > 1 ? `(${item})[]` : `${item}[]`
    }
    return typeof v === 'object' ? shape([v as Record<string, unknown>], name) : typeof v
  }
  const shape = (list: Record<string, unknown>[], wanted: string): string => {
    const base = wanted.replace(/[^\w]/g, '').replace(/^\w/, (c) => c.toUpperCase()).replace(/^(\d|$)/, 'Type$1')
    let name = base
    for (let n = 2; out.some((o) => o.startsWith(`export interface ${name} `)); n++) name = `${base}${n}`
    const at = out.push(`export interface ${name} {`) - 1
    const keys = [...new Set(list.flatMap((o) => Object.keys(o)))]
    const lines = keys.map((k) => {
      const has = list.filter((o) => k in o)
      const types = [...new Set(has.slice(0, 1).concat(has.find((o) => o[k] !== null) ?? []).concat(has.find((o) => o[k] === null) ?? []).map((o) => o[k]))].map((v) => typeOf(v, k))
      return `  ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}${has.length < list.length ? '?' : ''}: ${[...new Set(types)].join(' | ')}`
    })
    out[at] = `export interface ${name} {\n${lines.join('\n')}\n}`
    return name
  }
  const root = typeOf(value, 'Root')
  return out.length ? out.join('\n\n') : `type Root = ${root}`
}

type Convert = (text: string) => string | Promise<string>
const CONVERTERS: { id: string; label: string; hint: string; run: Convert }[] = [
  { id: 'json', label: 'JSON: format', hint: 'Paste JSON', run: (t) => JSON.stringify(JSON.parse(t), null, 2) },
  { id: 'min', label: 'JSON: one line', hint: 'Paste JSON', run: (t) => JSON.stringify(JSON.parse(t)) },
  { id: 'types', label: 'JSON to TypeScript', hint: 'Paste an example answer from an API', run: (t) => toTypes(JSON.parse(t)) },
  { id: 'jwt', label: 'JWT: read', hint: 'Paste a token', run: jwt },
  { id: 'time', label: 'Date and timestamp', hint: '1765700000, 2026-12-14 10:30, or now', run: time },
  { id: 'b64e', label: 'Base64: encode', hint: 'Text', run: toBase64 },
  { id: 'b64d', label: 'Base64: decode', hint: 'Base64', run: fromBase64 },
  { id: 'urle', label: 'URL: encode', hint: 'Text', run: encodeURIComponent },
  { id: 'urld', label: 'URL: decode', hint: 'An address or part of one', run: (t) => decodeURIComponent(t.replace(/\+/g, ' ')) },
  {
    id: 'sha',
    label: 'SHA-256',
    hint: 'Text',
    run: async (t) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, '0')).join('')
  },
  { id: 'uuid', label: 'UUIDs', hint: 'How many (5)', run: (t) => Array.from({ length: Math.min(100, Math.max(1, Number(t) || 5)) }, () => crypto.randomUUID()).join('\n') },
  { id: 'regex', label: 'Regex: test', hint: 'First line: the pattern, such as /\\d+/g\nThen the text to search', run: () => '' }
]

/** Tests a pattern in a worker, so one that never ends can be stopped. */
function testRegex(text: string): Promise<string> {
  const cut = text.indexOf('\n')
  const first = cut < 0 ? text : text.slice(0, cut)
  const m = /^\/(.*)\/([a-z]*)$/.exec(first)
  const source = m ? m[1] : first
  const flags = [...new Set(`${m ? m[2] : ''}g`)].join('')
  const code = `onmessage=(e)=>{try{const r=new RegExp(e.data.source,e.data.flags);postMessage({list:[...e.data.text.matchAll(r)].slice(0,200).map(m=>({at:m.index,all:m[0],groups:m.slice(1)}))})}catch(err){postMessage({error:err.message})}}`
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    const worker = new Worker(url)
    const end = (): void => {
      window.clearTimeout(timer)
      worker.terminate()
      URL.revokeObjectURL(url)
    }
    const timer = window.setTimeout(() => (end(), reject(new Error('This pattern takes too long on this text.'))), 1500)
    worker.onerror = () => (end(), reject(new Error('The pattern could not be tested.')))
    worker.onmessage = (e: MessageEvent<{ error?: string; list?: { at: number; all: string; groups: (string | undefined)[] }[] }>) => {
      end()
      if (e.data.error) return reject(new Error(e.data.error))
      const list = e.data.list ?? []
      resolve(list.length ? `${list.length} match${list.length > 1 ? 'es' : ''}\n\n${list.map((x) => `${x.at}: ${x.all}${x.groups.map((g, i) => `\n    group ${i + 1}: ${g ?? '(none)'}`).join('')}`).join('\n')}` : 'No match')
    }
    worker.postMessage({ source, flags, text: cut < 0 ? '' : text.slice(cut + 1) })
  })
}

// Kept while other tools show.
let last = { id: 'json', text: '' }

export function Converters(): React.JSX.Element {
  const [id, setId] = useState(last.id)
  const [text, setText] = useState(last.text)
  const [out, setOut] = useState<{ text: string; error: boolean }>({ text: '', error: false })
  const [copied, setCopied] = useState(false)
  const tool = CONVERTERS.find((c) => c.id === id)!
  last = { id, text }

  useEffect(() => {
    let live = true
    setCopied(false)
    const timer = window.setTimeout(async () => {
      if (!text.trim() && id !== 'uuid' && id !== 'time') return setOut({ text: '', error: false })
      try {
        const result = await (id === 'regex' ? testRegex(text) : tool.run(text))
        if (live) setOut({ text: result, error: false })
      } catch (err) {
        if (live) setOut({ text: (err as Error).message, error: true })
      }
    }, 150)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [id, text, tool])

  return (
    <>
      <Dropdown className="settings-select" label="Conversion" value={id} options={CONVERTERS.map((c) => ({ value: c.id, label: c.label }))} onChange={(v: string) => setId(v)} />
      <textarea className="tool-text mono" rows={7} aria-label="Input" placeholder={tool.hint} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
      {out.error ? <p className="tool-problem">{out.text}</p> : out.text && <pre className="tool-code">{out.text}</pre>}
      <div className="tool-row">
        <button className="btn small-btn" disabled={!out.text || out.error} onClick={() => (copyText(out.text), setCopied(true))}>
          <Icon name="content_copy" size={15} /> {copied ? 'Copied' : 'Copy'}
        </button>
        <button className="btn small-btn" disabled={!out.text || out.error} onClick={() => setText(out.text)}>
          Use as input
        </button>
        <button className="btn small-btn" disabled={!text} onClick={() => setText('')}>
          Clear
        </button>
      </div>
      <p className="tool-hint">Everything is worked out on this computer; nothing is sent.</p>
    </>
  )
}
