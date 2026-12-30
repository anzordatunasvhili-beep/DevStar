import { create } from 'zustand'
import type { VpnState } from './shared/api'

/** The VPN as the app tells it; the same in every window. */
export const useVpn = create<{ state: VpnState | null }>(() => ({ state: null }))

void window.sonico.vpn.state().then((state) => useVpn.setState({ state }))
window.sonico.vpn.onChanged((state) => useVpn.setState({ state }))

const names = new Intl.DisplayNames(['en'], { type: 'region' })
export const countryName = (code: string): string => {
  try {
    return code ? (names.of(code.toUpperCase()) ?? code) : ''
  } catch {
    return code
  }
}

/** The VPN on with the chosen server, or off. */
export function toggleVpn(): void {
  const s = useVpn.getState().state
  if (!s?.servers.length) return
  if (s.phase === 'off' || s.phase === 'error') void window.sonico.vpn.connect(s.server || s.servers[0].id)
  else void window.sonico.vpn.disconnect()
}

/** Whether a site skips the VPN (its own entry or a parent domain's). */
export const skipsVpn = (bypass: string[], host: string): string | undefined => bypass.find((b) => host === b || host.endsWith(`.${b}`))

/** Where to get a WireGuard server for free. */
export const HELP_URL = 'https://account.protonvpn.com/downloads'
