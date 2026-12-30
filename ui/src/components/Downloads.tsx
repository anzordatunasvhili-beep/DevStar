import type { Download, DownloadAction } from '../shared/api'
import { activeDownloads, formatBytes, useDownloads } from '../data'
import { useBrowser } from '../store'
import { officeAppFor, openOffice } from '../office'
import { Icon } from './Icon'
import { DocsLogo, PdfLogo, SheetsLogo } from './OfficeLogos'
import { Popover } from './Popover'

const act = (d: Download, action: DownloadAction): void => void window.sonico.downloads.act(d.id, action)

/** The title bar's downloads button: a ring shows the progress of running downloads. */
export function DownloadsButton(): React.JSX.Element | null {
  const list = useDownloads((s) => s.list)
  const open = useBrowser((s) => s.panel === 'downloads')
  if (!list.length) return null
  const running = activeDownloads(list)
  const total = running.reduce((n, d) => n + d.total, 0)
  const got = running.reduce((n, d) => n + d.received, 0)
  const progress = running.length ? (total ? got / total : 0.15) : 0
  const r = 13
  const c = 2 * Math.PI * r

  return (
    <button
      className={`icon-btn ghost downloads-btn ${open ? 'on' : ''}`}
      aria-label="Downloads"
      title="Downloads (Ctrl+J)"
      onClick={() => useBrowser.getState().run({ type: 'downloads' })}
      onMouseDown={(e) => open && e.stopPropagation()}
    >
      <Icon name="download" size={18} />
      {running.length > 0 && (
        <svg className="downloads-ring" viewBox="0 0 30 30" aria-hidden="true">
          <circle cx="15" cy="15" r={r} />
          <circle cx="15" cy="15" r={r} className="done" strokeDasharray={`${c * progress} ${c}`} />
        </svg>
      )}
    </button>
  )
}

export function DownloadsPanel(): React.JSX.Element | null {
  const open = useBrowser((s) => s.panel === 'downloads')
  const list = useDownloads((s) => s.list)
  if (!open) return null
  const btn = document.querySelector('.downloads-btn')?.getBoundingClientRect()
  const close = (): void => useBrowser.setState({ panel: null })

  return (
    <Popover x={btn ? btn.right : window.innerWidth - 150} y={btn ? btn.bottom + 6 : 56} align="right" onClose={close} className="downloads-panel" label="Downloads">
      <div className="popover-title">
        Downloads
        <div className="spacer" />
        <button className="btn small-btn" disabled={list.length === activeDownloads(list).length} onClick={() => void window.sonico.downloads.clear()}>
          Clear list
        </button>
      </div>
      {!list.length && <div className="muted small downloads-empty">Files you download show here.</div>}
      <div className="downloads-list">
        {list.slice(0, 40).map((d) => (
          <DownloadRow key={d.id} d={d} />
        ))}
      </div>
    </Popover>
  )
}

const OFFICE_LOGO = { PDF: PdfLogo, Sheets: SheetsLogo, Docs: DocsLogo }

function DownloadRow({ d }: { d: Download }): React.JSX.Element {
  const running = d.state === 'progressing' || d.state === 'paused'
  // Documents open in Dev Star Office (of the normal profile: not from a private window).
  const office = d.state === 'completed' && d.path && !window.sonico.start.private ? officeAppFor(d.filename) : null
  const OfficeAppLogo = office ? OFFICE_LOGO[office] : null
  const pct = d.total ? Math.round((d.received / d.total) * 100) : 0
  const status =
    d.state === 'completed'
      ? formatBytes(d.total || d.received)
      : d.state === 'cancelled'
        ? 'Cancelled'
        : d.state === 'interrupted'
          ? 'Failed'
          : `${formatBytes(d.received)}${d.total ? ` of ${formatBytes(d.total)}` : ''}${d.state === 'paused' ? ' · Paused' : ''}`

  return (
    <div className={`download-row ${d.state}`} title={d.path || d.url}>
      <button className="download-main" disabled={d.state !== 'completed'} onClick={() => act(d, 'open')}>
        <Icon name={d.state === 'completed' ? 'draft' : d.state === 'progressing' || d.state === 'paused' ? 'downloading' : 'error'} size={20} className="muted" />
        <span className="download-text">
          <span className="ellipsis download-name">{d.filename}</span>
          <span className="muted small">{status}</span>
          {running && (
            <span className="download-bar">
              <span style={{ width: `${d.total ? pct : 30}%` }} className={d.total ? '' : 'indeterminate'} />
            </span>
          )}
        </span>
      </button>
      <div className="download-actions">
        {d.state === 'progressing' && (
          <button className="icon-btn tiny ghost" aria-label="Pause" title="Pause" onClick={() => act(d, 'pause')}>
            <Icon name="pause" size={16} />
          </button>
        )}
        {d.state === 'paused' && (
          <button className="icon-btn tiny ghost" aria-label="Resume" title="Resume" onClick={() => act(d, 'resume')}>
            <Icon name="play_arrow" size={16} />
          </button>
        )}
        {running && (
          <button className="icon-btn tiny ghost" aria-label="Cancel" title="Cancel" onClick={() => act(d, 'cancel')}>
            <Icon name="close" size={16} />
          </button>
        )}
        {(d.state === 'interrupted' || d.state === 'cancelled') && (
          <button className="icon-btn tiny ghost" aria-label="Retry" title="Download again" onClick={() => act(d, 'retry')}>
            <Icon name="refresh" size={16} />
          </button>
        )}
        {office && OfficeAppLogo && (
          <button
            className="icon-btn tiny ghost"
            aria-label={`Open in Dev Star ${office}`}
            title={`Open in Dev Star ${office}`}
            onClick={() => {
              openOffice(null, [d.path])
              useBrowser.setState({ panel: null })
            }}
          >
            <OfficeAppLogo size={16} />
          </button>
        )}
        {d.state === 'completed' && (
          <button className="icon-btn tiny ghost" aria-label="Show in folder" title="Show in folder" onClick={() => act(d, 'show')}>
            <Icon name="folder_open" size={16} />
          </button>
        )}
        {!running && (
          <button className="icon-btn tiny ghost" aria-label="Remove from list" title="Remove from list" onClick={() => act(d, 'remove')}>
            <Icon name="delete" size={16} />
          </button>
        )}
      </div>
    </div>
  )
}
