import type { WebContents } from 'electron'
import type { Emulation } from '../shared/api'


/** Each page's own user agent, kept while it claims another. */
const ownAgent = new Map<number, string>()

export function cleanEmulation(e: unknown): Emulation | null {
  if (!e || typeof e !== 'object') return null
  const o = e as Record<string, unknown>
  const num = (v: unknown, min: number, max: number, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
  return {
    width: Math.round(num(o.width, 50, 10_000, 400)),
    height: Math.round(num(o.height, 50, 10_000, 800)),
    dpr: num(o.dpr, 0.5, 5, 1),
    mobile: o.mobile === true,
    scale: num(o.scale, 0.1, 4, 1),
    userAgent: typeof o.userAgent === 'string' ? o.userAgent.slice(0, 500) : ''
  }
}

/**
 * Applies (or, with null, ends) device emulation on a browser tab's page.
 * Resolves true when the page should load again for a new user agent to count.
 */
export async function emulate(page: WebContents, e: Emulation | null): Promise<boolean> {
  if (!ownAgent.has(page.id)) {
    ownAgent.set(page.id, page.getUserAgent())
    page.once('destroyed', () => ownAgent.delete(page.id))
  }
  const before = page.getUserAgent()
  const agent = (e?.userAgent || ownAgent.get(page.id)) ?? before

  // The DevTools protocol, as Chrome's device mode does it: only this honours
  // the page's <meta name="viewport">, so phones get phone layouts.
  const dbg = page.debugger
  try {
    if (e) {
      if (!dbg.isAttached()) dbg.attach('1.3')
      const landscape = e.width > e.height
      await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: e.width,
        height: e.height,
        deviceScaleFactor: e.dpr,
        mobile: e.mobile,
        scale: e.scale,
        screenWidth: e.width,
        screenHeight: e.height,
        screenOrientation: e.mobile ? { type: landscape ? 'landscapePrimary' : 'portraitPrimary', angle: landscape ? 90 : 0 } : undefined
      })
      await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: e.mobile, maxTouchPoints: e.mobile ? 5 : 1 })
      await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: e.mobile, configuration: e.mobile ? 'mobile' : 'desktop' })
    } else if (dbg.isAttached()) {
      await dbg.sendCommand('Emulation.clearDeviceMetricsOverride')
      await dbg.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false })
      await dbg.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: false })
      dbg.detach()
    }
  } catch {
    // Another debugger holds the page: fall back to Electron's emulation (no viewport tag, no touch).
    if (e) {
      page.enableDeviceEmulation({
        screenPosition: e.mobile ? 'mobile' : 'desktop',
        screenSize: { width: e.width, height: e.height },
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: e.dpr,
        viewSize: { width: e.width, height: e.height },
        scale: e.scale
      })
    } else page.disableDeviceEmulation()
  }

  if (agent !== before) page.setUserAgent(agent)
  return agent !== before
}
