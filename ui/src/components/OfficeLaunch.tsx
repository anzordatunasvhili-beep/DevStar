import { openOffice } from '../office'
import { usePrefs } from '../prefs'
import { openContextMenu, type ContextEntry } from './ContextMenu'
import { OFFICE_APPS, OfficeGlyph, OfficeLogo } from './OfficeLogos'

/* Ways into Dev Star Office from the browser: the top bar, the tools menu, the new tab page. */

/** Its three apps, for a right-click menu. */
const officeEntries = (): ContextEntry[] => [
  { label: 'Dev Star Office', icon: 'home', onSelect: () => openOffice() },
  null,
  { label: 'PDF tools', icon: 'picture_as_pdf', onSelect: () => openOffice('pdf') },
  { label: 'Sheets', icon: 'table_chart', onSelect: () => openOffice('sheets') },
  { label: 'Docs', icon: 'description', onSelect: () => openOffice('docs') }
]

/** The office's button in the top bar; a right-click goes straight to one of its apps. */
export function OfficeButton(): React.JSX.Element | null {
  const shown = usePrefs((s) => s.prefs.showOffice)
  if (!shown || window.sonico.start.private) return null
  return (
    <button
      className="icon-btn ghost"
      aria-label="Dev Star Office"
      title="Dev Star Office: PDF tools, Sheets and Docs"
      onClick={() => openOffice()}
      onContextMenu={(e) => openContextMenu(e, officeEntries(), 'Dev Star Office')}
    >
      <OfficeGlyph size={18} />
    </button>
  )
}

/** The office's apps, in the tools menu; `query` narrows them like the tools. */
export function OfficeTools({ query, done }: { query: string; done(): void }): React.JSX.Element | null {
  const apps = OFFICE_APPS.filter((a) => `${a.full} ${a.blurb} ${a.keywords} office`.toLowerCase().includes(query))
  if (window.sonico.start.private || !apps.length) return null
  return (
    <section className="office-tools">
      <h3>
        <OfficeLogo size={16} />
        Dev Star Office
        <button
          className="btn-link"
          onClick={() => {
            openOffice()
            done()
          }}
        >
          Open
        </button>
      </h3>
      <div className="office-apps">
        {apps.map(({ id, name, blurb, Logo }) => (
          <button
            key={id}
            className="office-app"
            title={`Open ${name} in Dev Star Office`}
            onClick={() => {
              openOffice(id)
              done()
            }}
          >
            <Logo size={30} />
            <span>
              {name}
              <span className="muted small">{blurb}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** The office's apps on the new tab page. */
export function OfficeCard(): React.JSX.Element | null {
  const shown = usePrefs((s) => s.prefs.showOffice)
  if (!shown || window.sonico.start.private) return null
  return (
    <div className="ntp-card card">
      <div className="ntp-card-title label-mono">
        DEV STAR OFFICE
        <button className="btn-link" onClick={() => openOffice()} title="PDF tools, spreadsheets and documents, on this computer">
          <OfficeLogo size={15} />
          Open
        </button>
      </div>
      <div className="office-apps ntp-office">
        {OFFICE_APPS.map(({ id, name, blurb, Logo }) => (
          <button key={id} className="office-app" onClick={() => openOffice(id)} title={blurb}>
            <Logo size={32} />
            <span>
              {name}
              <span className="muted small">{blurb}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
