import { useEffect, useState } from 'react'
import { formatBytes } from '../data'
import type { VpnState } from '../shared/api'
import { useActiveTab, useBrowser } from '../store'
import { hostOf, isWeb } from '../url'
import { countryName, HELP_URL, skipsVpn, toggleVpn, useVpn } from '../vpn'
import { openContextMenu } from './ContextMenu'
import { Icon } from './Icon'
import { Popover } from './Popover'
import { Switch } from './SettingsPage'

/** The VPN button on the toolbar: green with the country while on. */
export function VpnButton(): React.JSX.Element | null {
  const state = useVpn((s) => s.state)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  if (!state?.included) return null
  const on = state.phase === 'on'
  const title =
    state.phase === 'on' ? `VPN on${state.country ? `: ${countryName(state.country)}` : ''}` : state.phase === 'connecting' ? 'VPN connecting…' : state.phase === 'error' ? 'VPN: could not connect' : 'VPN (off)'
  return (
    <>
      <button
        className={`icon-btn ghost vpn-btn vpn-${state.phase} ${state.stale ? 'vpn-stale' : ''} ${at ? 'on' : ''}`}
        aria-label={title}
        title={title}
        onMouseDown={(e) => at && e.stopPropagation()}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setAt(at ? null : { x: r.right, y: r.bottom + 6 })
        }}
      >
        <Icon name={state.phase === 'connecting' ? 'progress_activity' : 'vpn_lock'} size={18} fill={on} className={state.phase === 'connecting' ? 'spin' : ''} />
        {on && state.country && <span className="vpn-badge">{state.country}</span>}
      </button>
      {at && <VpnPanel x={at.x} y={at.y} state={state} onClose={() => setAt(null)} />}
    </>
  )
}

function status(s: VpnState): { text: string; detail: string } {
  if (s.restart) return { text: 'Ready after a restart', detail: 'Dev Star starts again once to send its tabs through the VPN.' }
  switch (s.phase) {
    case 'on':
      return {
        text: s.stale ? 'Reconnecting…' : `Connected${s.country ? ` · ${countryName(s.country)}` : ''}`,
        detail: s.stale ? 'The server stopped answering; pages wait until it is back.' : `Sites see ${s.ip || 'the server’s address'}, not yours. ↓ ${formatBytes(s.rx)}  ↑ ${formatBytes(s.tx)}`
      }
    case 'connecting':
      return { text: 'Connecting…', detail: s.strict ? 'Pages wait until the VPN is connected.' : 'Pages use your own connection until it is connected.' }
    case 'error':
      return { text: 'Could not connect', detail: s.error }
    default:
      return { text: 'Off', detail: 'Pages use your own connection.' }
  }
}

function VpnPanel({ x, y, state, onClose }: { x: number; y: number; state: VpnState; onClose(): void }): React.JSX.Element {
  const tab = useActiveTab()
  const host = tab && isWeb(tab.url) ? hostOf(tab.url).replace(/^www\./, '') : ''
  const skipped = host ? skipsVpn(state.bypass, host) : undefined
  const { text, detail } = status(state)
  const on = state.phase !== 'off' && state.phase !== 'error'

  return (
    <Popover x={x} y={y} align="right" onClose={onClose} label="VPN" className="vpn-panel">
      <div className="vpn-head">
        <span className={`vpn-shield vpn-${state.phase}`}>
          <Icon name="vpn_lock" size={20} fill={state.phase === 'on'} />
        </span>
        <div className="vpn-status">
          <span className="vpn-status-text">{text}</span>
          <span className="vpn-status-detail">{detail}</span>
        </div>
        {state.servers.length > 0 && !state.restart && <Switch value={on} onChange={toggleVpn} />}
      </div>

      {state.restart && (
        <button className="btn primary" onClick={() => window.sonico.app.relaunch()}>
          <Icon name="restart_alt" size={16} />
          Restart Dev Star
        </button>
      )}

      {state.servers.length > 0 ? <ServerList state={state} /> : <Empty />}

      {host && state.servers.length > 0 && (
        <div className="vpn-site">
          <span className="ellipsis">
            Use the VPN on <b>{host}</b>
          </span>
          <Switch
            value={!skipped}
            onChange={(use) => void window.sonico.vpn.options(state.strict, use ? state.bypass.filter((b) => b !== skipped) : [...state.bypass, host])}
          />
        </div>
      )}

      <div className="vpn-foot">
        <AddButtons />
        <button
          className="btn-link"
          onClick={() => {
            onClose()
            useBrowser.getState().openSettings('vpn')
          }}
        >
          <Icon name="settings" size={15} />
          Settings
        </button>
      </div>
    </Popover>
  )
}

/** The servers, the chosen one marked; click one to use it. */
export function ServerList({ state, manage = false }: { state: VpnState; manage?: boolean }): React.JSX.Element {
  return (
    <div className="vpn-servers" role="radiogroup" aria-label="VPN servers">
      {state.servers.map((s) => {
        const chosen = s.id === state.server
        return (
          <div
            key={s.id}
            role="radio"
            aria-checked={chosen}
            tabIndex={0}
            className={`vpn-server ${chosen ? 'chosen' : ''}`}
            onClick={() => !chosen || state.phase === 'off' || state.phase === 'error' ? void window.sonico.vpn.connect(s.id) : undefined}
            onKeyDown={(e) => e.key === 'Enter' && void window.sonico.vpn.connect(s.id)}
            onContextMenu={(e) => serverMenu(e, s.id, s.name)}
          >
            <span className="vpn-country">{s.country || '··'}</span>
            <span className="vpn-server-text">
              <span className="ellipsis">{s.name}</span>
              <span className="ellipsis muted mono small">{s.country ? `${countryName(s.country)} · ` : ''}{s.endpoint}</span>
            </span>
            {chosen && state.phase === 'on' && <span className="dot dot-ready" title="Connected" />}
            {chosen && state.phase === 'connecting' && <Icon name="progress_activity" size={15} className="spin muted" />}
            {manage && (
              <button className="icon-btn ghost small" aria-label={`More for ${s.name}`} onClick={(e) => (e.stopPropagation(), serverMenu(e, s.id, s.name))}>
                <Icon name="more_horiz" size={16} />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function serverMenu(e: React.MouseEvent, id: string, name: string): void {
  const s = useBrowser.getState()
  openContextMenu(
    e,
    [
      { label: 'Connect', icon: 'vpn_lock', onSelect: () => void window.sonico.vpn.connect(id) },
      { label: 'Rename…', icon: 'edit', onSelect: () => s.setDialog({ title: 'Rename server', label: 'Name', value: name, action: 'Rename', onSubmit: (n) => void window.sonico.vpn.rename(id, n) }) },
      null,
      { label: 'Remove', icon: 'delete', danger: true, onSelect: () => void window.sonico.vpn.remove(id) }
    ],
    name
  )
}

function Empty(): React.JSX.Element {
  return (
    <div className="vpn-empty">
      <p>Add a WireGuard server, then switch the VPN on here. Only Dev Star’s tabs use it.</p>
      <p className="muted">
        Free: sign in to Proton VPN, open <b>Downloads → WireGuard configuration</b>, pick a free server and download its file. Mullvad, IVPN or your own WireGuard server work too.
      </p>
      <button className="btn-link" onClick={() => void useBrowser.getState().newTab(HELP_URL)}>
        <Icon name="open_in_new" size={15} />
        Get a free server from Proton VPN
      </button>
    </div>
  )
}

/** Add a server: its .conf file, or the text pasted. */
export function AddButtons(): React.JSX.Element {
  const [paste, setPaste] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const pick = async (): Promise<void> => {
    const r = await window.sonico.vpn.pick()
    setProblem(r ?? '')
  }
  if (paste !== null)
    return (
      <div className="vpn-paste">
        <textarea
          autoFocus
          className="settings-input mono"
          rows={7}
          spellCheck={false}
          placeholder={'[Interface]\nPrivateKey = …\nAddress = …\n\n[Peer]\nPublicKey = …\nEndpoint = …'}
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
        />
        {problem && <div className="vpn-problem">{problem}</div>}
        <div className="popover-actions">
          <button
            className="btn primary small-btn"
            disabled={!paste.trim()}
            onClick={async () => {
              const r = await window.sonico.vpn.add('', paste)
              setProblem(r ?? '')
              if (!r) setPaste(null)
            }}
          >
            Add
          </button>
          <button className="btn small-btn" onClick={() => (setPaste(null), setProblem(''))}>
            Cancel
          </button>
        </div>
      </div>
    )
  return (
    <div className="vpn-add">
      <button className="btn small-btn" onClick={() => void pick()}>
        <Icon name="upload_file" size={15} />
        Add server file
      </button>
      <button className="btn small-btn" onClick={() => setPaste('')}>
        <Icon name="content_paste" size={15} />
        Paste
      </button>
      {problem && <div className="vpn-problem">{problem}</div>}
    </div>
  )
}

/** Settings → VPN: the servers, what happens while it is not connected, sites that skip it. */
export function VpnSettings(): React.JSX.Element {
  const state = useVpn((s) => s.state)
  const [text, setText] = useState('')
  useEffect(() => setText((state?.bypass ?? []).join('\n')), [state?.bypass])
  if (!state) return <div className="muted">…</div>
  if (!state.included) return <div className="muted">This copy of Dev Star was built without the VPN.</div>
  const { text: now, detail } = status(state)
  return (
    <div className="vpn-settings">
      <div className="vpn-head">
        <span className={`vpn-shield vpn-${state.phase}`}>
          <Icon name="vpn_lock" size={20} fill={state.phase === 'on'} />
        </span>
        <div className="vpn-status">
          <span className="vpn-status-text">{now}</span>
          <span className="vpn-status-detail">{detail}</span>
        </div>
        {state.restart ? (
          <button className="btn primary small-btn" onClick={() => window.sonico.app.relaunch()}>
            Restart Dev Star
          </button>
        ) : (
          state.servers.length > 0 && <Switch value={state.phase !== 'off' && state.phase !== 'error'} onChange={toggleVpn} />
        )}
      </div>
      {state.servers.length > 0 ? <ServerList state={state} manage /> : <Empty />}
      <AddButtons />

      <div className="vpn-option">
        <div>
          <div className="vpn-option-title">Never without the VPN</div>
          <div className="muted small">While the VPN is on but not connected, pages wait instead of using your own connection.</div>
        </div>
        <Switch value={state.strict} onChange={(v) => void window.sonico.vpn.options(v, state.bypass)} />
      </div>
      <div className="vpn-option column">
        <div className="vpn-option-title">Sites that do not use the VPN</div>
        <div className="muted small">One per line, e.g. mybank.com (its subdomains too). Pages on this computer and your home network never use it.</div>
        <textarea
          className="settings-input mono"
          rows={4}
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void window.sonico.vpn.options(state.strict, text.split(/[\s,]+/).map((h) => h.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean))}
        />
      </div>
      <div className="muted small">
        Dev Star’s VPN is WireGuard, built in: it needs no other app and no administrator rights. Your server files are kept encrypted for your Windows user. Video calls send their sound and picture through the VPN too, which may make them a little slower.
      </div>
    </div>
  )
}
