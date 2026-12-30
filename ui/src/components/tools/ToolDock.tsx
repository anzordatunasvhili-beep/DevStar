import { useRef, useState } from 'react'
import { TOOLS, useTools, type ToolId } from '../../tools'
import { Icon } from '../Icon'
import { OfficeTools } from '../OfficeLaunch'
import { OFFICE_APPS } from '../OfficeLogos'
import { Popover } from '../Popover'
import { ApiTester } from './ApiTester'
import { Converters } from './Converters'
import { ExtensionsTool } from './Extensions'
import { FilesTool } from './Files'
import { Notepad, Sites, SiteView, VolumeBooster } from './EverydayTools'
import { Conditions, FormFiller, Inspector, PageCheck, StorageTool } from './PageTools'

const PANELS: Record<ToolId, () => React.JSX.Element> = {
  files: FilesTool,
  ai: () => <Sites kind="ai" />,
  links: () => <Sites kind="links" />,
  notes: Notepad,
  volume: VolumeBooster,
  extensions: ExtensionsTool,
  api: ApiTester,
  inspect: Inspector,
  check: PageCheck,
  forms: FormFiller,
  storage: StorageTool,
  conditions: Conditions,
  convert: Converters
}

const MIN = 320
const clampWidth = (w: number): number => Math.round(Math.max(MIN, Math.min(w, window.innerWidth * 0.6, 900)))

/** The panel right of the page with the open tool. Sites opened in it stay loaded while it is closed. */
export function ToolDock(): React.JSX.Element | null {
  const { open, width, sites, remember } = useTools()
  const ref = useRef<HTMLElement>(null)
  const tool = TOOLS.find((t) => t.id === open)
  if (!tool && !sites.ai && !sites.links) return null
  const site = open === 'ai' || open === 'links' ? sites[open] : null
  const Panel = open ? PANELS[open] : null

  return (
    <aside ref={ref} className="tool-dock card" aria-label={tool?.name} hidden={!tool} style={{ width }}>
      <div
        className="tool-resize"
        title="Drag to resize"
        onPointerDown={(e) => {
          const right = ref.current?.getBoundingClientRect().right
          if (right === undefined) return
          e.currentTarget.setPointerCapture(e.pointerId)
          document.body.classList.add('resizing')
          const move = (ev: PointerEvent): void => useTools.setState({ width: clampWidth(right - ev.clientX) })
          const up = (): void => {
            document.body.classList.remove('resizing')
            window.removeEventListener('pointermove', move)
            window.removeEventListener('pointerup', up)
            remember({})
          }
          window.addEventListener('pointermove', move)
          window.addEventListener('pointerup', up)
        }}
      />
      {tool && (
        <header className="tool-head">
          <Icon name={tool.icon} size={18} />
          <h2>{tool.name}</h2>
          <span className="spacer" />
          <button className="icon-btn tiny ghost" aria-label="Close" title="Close" onClick={() => useTools.setState({ open: null })}>
            <Icon name="close" size={16} />
          </button>
        </header>
      )}
      {(['ai', 'links'] as const).map((kind) => sites[kind] && <SiteView key={`${kind} ${sites[kind]}`} kind={kind} url={sites[kind]} hidden={open !== kind} />)}
      {Panel && !site && (
        <div className="tool-body" key={open}>
          <Panel />
        </div>
      )}
    </aside>
  )
}

/** In the title bar: the pinned tools, and the menu with all of them. */
export function ToolButtons(): React.JSX.Element {
  const { open, menu, pinned, toggle } = useTools()
  const btn = useRef<HTMLButtonElement>(null)
  const box = btn.current?.getBoundingClientRect()
  const close = (): void => useTools.setState({ menu: false })
  return (
    <>
      {TOOLS.filter((t) => pinned.includes(t.id)).map((t) => (
        <button key={t.id} className={`icon-btn ghost tool-pinned ${open === t.id ? 'on' : ''}`} aria-label={t.name} aria-pressed={open === t.id} title={t.keys ? `${t.name} (${t.keys.replace(/ /g, '+')})` : t.name} onClick={() => toggle(t.id)}>
          <Icon name={t.icon} size={18} />
        </button>
      ))}
      <button
        ref={btn}
        className={`icon-btn ghost ${menu ? 'on' : ''}`}
        aria-label="Tools"
        aria-expanded={menu}
        title="Tools (Ctrl+Shift+X)"
        onMouseDown={(e) => menu && e.stopPropagation()}
        onClick={() => useTools.setState({ menu: !menu })}
      >
        <Icon name="construction" size={18} />
      </button>
      {menu && (
        <Popover x={box ? box.right : window.innerWidth - 150} y={box ? box.bottom + 6 : 56} align="right" onClose={close} className="tool-menu" label="Tools">
          <ToolMenu />
        </Popover>
      )}
    </>
  )
}

function ToolMenu(): React.JSX.Element {
  const { pinned, toggle, remember, open } = useTools()
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = TOOLS.filter((t) => `${t.name} ${t.hint}`.toLowerCase().includes(q))
  return (
    <>
      <input
        className="settings-input"
        autoFocus
        placeholder="Find a tool"
        aria-label="Find a tool"
        value={query}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && shown[0] && toggle(shown[0].id)}
      />
      <div className="tool-menu-columns">
        {(['Developer', 'Everyday'] as const).map((kind) => (
          <section key={kind}>
            <h3>{kind === 'Developer' ? 'For developers' : 'Everyday'}</h3>
            {shown
              .filter((t) => t.kind === kind)
              .map((t) => (
                <div key={t.id} className={`tool-menu-row ${open === t.id ? 'on' : ''}`}>
                  <button title={t.keys} onClick={() => toggle(t.id)}>
                    <Icon name={t.icon} size={19} />
                    <span>
                      {t.name}
                      <span className="muted small">{t.hint}</span>
                    </span>
                  </button>
                  <button
                    className={`icon-btn tiny ghost tool-pin ${pinned.includes(t.id) ? 'on' : ''}`}
                    aria-label={`Show ${t.name} in the top bar`}
                    aria-pressed={pinned.includes(t.id)}
                    title={pinned.includes(t.id) ? 'Remove from the top bar' : 'Show in the top bar'}
                    onClick={() => remember({ pinned: pinned.includes(t.id) ? pinned.filter((p) => p !== t.id) : [...pinned, t.id] })}
                  >
                    <Icon name="keep" size={15} fill={pinned.includes(t.id)} />
                  </button>
                </div>
              ))}
          </section>
        ))}
      </div>
      <OfficeTools query={q} done={() => useTools.setState({ menu: false })} />
      {!shown.length && !OFFICE_APPS.some((a) => `${a.full} ${a.blurb} ${a.keywords} office`.toLowerCase().includes(q)) && <p className="tool-empty">No tool matches.</p>}
    </>
  )
}
