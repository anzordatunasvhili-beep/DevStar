import { useEffect, useState } from 'react'
import { addRecent, recentFiles, removeRecent, type RecentFile } from './shared/db'
import { formatSize, openFiles, readRef, type OpenedFile } from './shared/files'
import { Icon } from './shared/Icon'
import { APP_INFO, AppLogo, OfficeLogo, type AppId } from './shared/logos'
import { Button, DropZone, toast } from './shared/ui'
import { appFor, useOffice } from './state'

const ALL = ['.pdf', '.docx', '.xlsx', '.csv', '.tsv', '.html', '.htm', '.md', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.pptx']

const QUICK: { tool: string; label: string; icon: string }[] = [
  { tool: 'merge', label: 'Merge', icon: 'call_merge' },
  { tool: 'compress', label: 'Compress', icon: 'compress' },
  { tool: 'edit', label: 'Edit', icon: 'edit_document' },
  { tool: 'sign', label: 'Sign', icon: 'signature' },
  { tool: 'pdf-to-word', label: 'PDF to Word', icon: 'description' },
  { tool: 'organize', label: 'Organize', icon: 'view_module' }
]

/** The first page: the three apps, any file dropped, and what was open lately. */
export function Home(): React.JSX.Element {
  const { go, hand } = useOffice.getState()
  const [recent, setRecent] = useState<RecentFile[]>([])
  useEffect(() => void recentFiles().then(setRecent), [])

  const open = (files: OpenedFile[]): void => {
    const groups = new Map<AppId, OpenedFile[]>()
    for (const f of files) {
      const app = appFor(f.name)
      if (app) groups.set(app, [...(groups.get(app) ?? []), f])
    }
    if (!groups.size) return toast('Dev Star Office does not open that kind of file.', 'error')
    const [app, list] = [...groups][0]
    hand(app, list)
  }

  const reopen = async (r: RecentFile): Promise<void> => {
    if (r.local) return hand(r.app, [], `local:${r.id}`)
    if (!r.handle) return toast('Open it again with “Open file”.', 'info')
    try {
      const file = await readRef(r.handle)
      void addRecent({ ...r })
      hand(r.app, [file])
    } catch {
      toast(`${r.name} is not where it was.`, 'error')
      void removeRecent(r.id).then(() => recentFiles().then(setRecent))
    }
  }

  return (
    <div className="home scroll">
      <div className="home-inner">
        <header className="home-hero">
          <OfficeLogo size={64} />
          <div>
            <h1>Dev Star Office</h1>
            <p className="muted">PDF tools, spreadsheets and documents. Everything stays on this computer.</p>
          </div>
        </header>

        <div className="home-apps">
          <article className="app-card" style={{ '--app': APP_INFO.pdf.color } as React.CSSProperties}>
            <header>
              <AppLogo app="pdf" size={44} />
              <div>
                <h2>{APP_INFO.pdf.full}</h2>
                <p className="muted">{APP_INFO.pdf.blurb}</p>
              </div>
            </header>
            <div className="chips">
              {QUICK.map((q) => (
                <button key={q.tool} className="chip" onClick={() => go({ app: 'pdf', tool: q.tool })}>
                  <Icon name={q.icon} size={16} />
                  {q.label}
                </button>
              ))}
            </div>
            <footer>
              <Button kind="primary" icon="apps" onClick={() => go({ app: 'pdf' })}>
                All PDF tools
              </Button>
            </footer>
          </article>

          {(['sheets', 'docs'] as const).map((app) => (
            <article key={app} className="app-card" style={{ '--app': APP_INFO[app].color } as React.CSSProperties}>
              <header>
                <AppLogo app={app} size={44} />
                <div>
                  <h2>{APP_INFO[app].full}</h2>
                  <p className="muted">{APP_INFO[app].blurb}</p>
                </div>
              </header>
              <footer>
                <Button kind="primary" icon="add" onClick={() => hand(app, [], 'new')}>
                  New {app === 'sheets' ? 'spreadsheet' : 'document'}
                </Button>
                <Button
                  icon="folder_open"
                  onClick={async () => {
                    const files = await openFiles({ accept: APP_INFO[app].accept, description: APP_INFO[app].full })
                    if (files.length) hand(app, files)
                  }}
                >
                  Open
                </Button>
              </footer>
            </article>
          ))}
        </div>

        <DropZone accept={ALL} multiple onFiles={open} compact title="Drop any file to open it: PDF, Word, Excel, CSV, pictures…" art={<Icon name="upload" size={28} className="muted" />} />

        {recent.length > 0 && (
          <section className="home-recent">
            <h3 className="section-title">Recent</h3>
            <div className="recent-list">
              {recent.slice(0, 12).map((r) => (
                <div key={r.id} className="recent-row" role="button" tabIndex={0} onClick={() => void reopen(r)} onKeyDown={(e) => e.key === 'Enter' && void reopen(r)}>
                  <AppLogo app={r.app} size={26} />
                  <span className="recent-name ellipsis">{r.name}</span>
                  <span className="muted small">{r.size ? formatSize(r.size) : r.local ? 'Kept here' : ''}</span>
                  <span className="muted small recent-time">{new Date(r.time).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                  <button
                    className="icon-btn"
                    aria-label={`Remove ${r.name} from the list`}
                    title="Remove from the list"
                    onClick={(e) => {
                      e.stopPropagation()
                      void removeRecent(r.id).then(() => recentFiles().then(setRecent))
                    }}
                  >
                    <Icon name="close" size={16} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
