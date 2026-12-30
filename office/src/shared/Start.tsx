import { useEffect, useState } from 'react'
import { kv } from './db'
import { Icon } from './Icon'
import { APP_INFO, type AppId } from './logos'
import { DropZone, IconButton } from './ui'
import type { OpenedFile } from './files'

/* The first screen of Sheets and Docs: a blank document, templates, opening a file, and the
   documents kept on this computer. */

export interface Template {
  id: string
  name: string
  /** A small drawing of it. */
  art: React.ReactNode
}

export interface KeptDoc {
  id: string
  name: string
  updated: number
}

/** A sketch of a page or a sheet for template cards: rows of bars in the app's colour. */
export function TemplateArt({ kind, color, rows }: { kind: 'sheet' | 'doc'; color: string; rows: (number | 'head' | 'gap' | 'title')[] }): React.JSX.Element {
  let y = kind === 'sheet' ? 10 : 14
  return (
    <svg viewBox="0 0 120 154" width="100%" height="100%" aria-hidden>
      <rect x="0" y="0" width="120" height="154" fill="#fff" />
      {kind === 'sheet' &&
        Array.from({ length: 13 }, (_, i) => <line key={`h${i}`} x1="6" x2="114" y1={10 + i * 10} y2={10 + i * 10} stroke="#e6e6e3" strokeWidth="0.8" />)}
      {kind === 'sheet' && [6, 40, 68, 92, 114].map((x) => <line key={`v${x}`} x1={x} x2={x} y1="10" y2="130" stroke="#e6e6e3" strokeWidth="0.8" />)}
      {rows.map((r, i) => {
        const at = y
        if (r === 'gap') {
          y += 8
          return null
        }
        if (r === 'title') {
          y += 16
          return <rect key={i} x={kind === 'sheet' ? 8 : 14} y={at} width="62" height="8" rx="2" fill={color} />
        }
        if (r === 'head') {
          y += 10
          return <rect key={i} x={kind === 'sheet' ? 6 : 14} y={at} width={kind === 'sheet' ? 108 : 92} height="10" fill={color} opacity="0.85" />
        }
        y += kind === 'sheet' ? 10 : 8
        return <rect key={i} x={kind === 'sheet' ? 9 : 14} y={at + (kind === 'sheet' ? 3.5 : 2)} width={r} height={kind === 'sheet' ? 3 : 3.2} rx="1.5" fill="#c9c9c4" />
      })}
    </svg>
  )
}

export function StartScreen({
  app,
  store,
  templates,
  onTemplate,
  onFiles,
  onKept
}: {
  app: AppId
  store: 'sheets' | 'docs'
  templates: Template[]
  onTemplate(id: string): void
  onFiles(files: OpenedFile[]): void
  onKept(id: string): void
}): React.JSX.Element {
  const info = APP_INFO[app]
  const [kept, setKept] = useState<KeptDoc[] | null>(null)
  const load = (): void =>
    void kv
      .all<KeptDoc>(store)
      .then((all) => setKept(all.map((a) => ({ id: a.value.id, name: a.value.name, updated: a.value.updated })).sort((a, b) => b.updated - a.updated)))
      .catch(() => setKept([]))
  useEffect(load, [store])

  return (
    <div className="start" style={{ '--app': info.color } as React.CSSProperties}>
      <div className="start-inner">
        <header className="start-head">
          <info.Logo size={44} />
          <div>
            <h1>{info.full}</h1>
            <p className="muted">{info.blurb}</p>
          </div>
        </header>

        <section>
          <h3 className="section-title">Start something new</h3>
          <div className="templates">
            {templates.map((t) => (
              <button key={t.id} type="button" className="template" onClick={() => onTemplate(t.id)}>
                <span className="template-art">{t.art}</span>
                <span className="template-name">{t.name}</span>
              </button>
            ))}
          </div>
        </section>

        <DropZone accept={info.accept} onFiles={onFiles} compact title={`Open a file: ${info.accept.join(', ')}`} art={<Icon name="folder_open" size={26} className="muted" />} />

        {kept && kept.length > 0 && (
          <section className="home-recent">
            <h3 className="section-title">Kept on this computer</h3>
            <div className="recent-list">
              {kept.slice(0, 30).map((d) => (
                <div key={d.id} className="recent-row" role="button" tabIndex={0} onClick={() => onKept(d.id)} onKeyDown={(e) => e.key === 'Enter' && onKept(d.id)}>
                  <info.Logo size={22} />
                  <span className="recent-name ellipsis">{d.name}</span>
                  <span className="muted small recent-time">{new Date(d.updated).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                  <IconButton
                    icon="delete"
                    label="Delete it from this computer"
                    onClick={async (e) => {
                      e.stopPropagation()
                      await kv.del(store, d.id)
                      await kv.del('recent', d.id)
                      load()
                    }}
                  />
                </div>
              ))}
            </div>
            <p className="muted small start-note">
              <Icon name="info" size={14} /> Work is kept here as you type. Use Save to have a file you can send or open elsewhere.
            </p>
          </section>
        )}
        {kept && kept.length === 0 && (
          <p className="muted small start-note">
            <Icon name="info" size={14} /> Work is kept on this computer as you type, and shows up here.
          </p>
        )}
      </div>
    </div>
  )
}
