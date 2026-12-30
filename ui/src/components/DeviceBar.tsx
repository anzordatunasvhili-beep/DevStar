import { useEffect, useRef, useState } from 'react'
import { clampSize, DEVICES, RESPONSIVE, resolveDevice, saveDeviceState, ZOOMS, type DeviceState } from '../devices'
import { useBrowser, type Tab } from '../store'
import { Dropdown } from './Dropdown'
import { Icon } from './Icon'

/**
 * Device mode (Ctrl+Shift+M): the page acts as a phone, tablet or computer
 * of the chosen size. Uses the DevTools protocol in main, as Chrome does.
 */
export function DeviceBar({ tab }: { tab: Tab }): React.JSX.Element | null {
  const device = tab.device
  const ref = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState({ width: 0, height: 0 })

  // "Fit" needs the room the page has.
  useEffect(() => {
    const el = ref.current?.parentElement?.querySelector('.web-stage')
    if (!el) return
    const ro = new ResizeObserver(([e]) => setStage({ width: e.contentRect.width, height: e.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const pageId = tab.pageId
  const resolved = device ? resolveDevice(device) : null
  const scale =
    !resolved || !device ? 1 : device.zoom === 'fit' ? Math.min(1, (stage.width - 16) / resolved.width, (stage.height - 16) / resolved.height) || 1 : device.zoom

  useEffect(() => {
    if (!pageId || !resolved || !stage.width) return
    void window.sonico.browser.page(pageId, {
      type: 'emulate',
      device: { width: resolved.width, height: resolved.height, dpr: resolved.dpr, mobile: resolved.mobile, scale: Math.max(0.1, scale), userAgent: resolved.userAgent }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, resolved?.width, resolved?.height, resolved?.dpr, resolved?.mobile, resolved?.userAgent, scale, stage.width > 0])

  // Leaving device mode gives the page its own size back.
  useEffect(() => {
    return () => {
      const id = useBrowser.getState().tabs.find((t) => t.id === tab.id)?.pageId
      if (id) void window.sonico.browser.page(id, { type: 'emulate', device: null })
    }
  }, [tab.id, pageId])

  if (!device || !resolved) return null
  const change = (patch: Partial<DeviceState>): void => {
    const next = { ...device, ...patch }
    saveDeviceState(next)
    useBrowser.getState().update(tab.id, { device: next })
  }

  return (
    <div className="devicebar" ref={ref}>
      <Icon name="devices" size={17} className="muted" />
      <Dropdown
        className="settings-select"
        label="Device"
        value={device.device}
        options={[
          { value: RESPONSIVE, label: 'Responsive', icon: 'aspect_ratio' },
          ...DEVICES.map((d) => ({ value: d.id, label: d.name, group: d.group, icon: d.group === 'Phones' ? 'smartphone' : d.group === 'Tablets' ? 'tablet' : 'laptop' }))
        ]}
        onChange={(v) => change({ device: v })}
      />
      {device.device === RESPONSIVE ? (
        <span className="devicebar-size">
          <input className="settings-input mono" type="number" value={device.width} aria-label="Width" onChange={(e) => change({ width: clampSize(Number(e.target.value), device.width) })} />
          ×
          <input className="settings-input mono" type="number" value={device.height} aria-label="Height" onChange={(e) => change({ height: clampSize(Number(e.target.value), device.height) })} />
        </span>
      ) : (
        <span className="mono muted small">
          {resolved.width} × {resolved.height} · {resolved.dpr}x
        </span>
      )}
      <button
        className="icon-btn tiny ghost"
        aria-label="Rotate"
        title="Rotate"
        disabled={device.device === RESPONSIVE}
        onClick={() => change({ landscape: !device.landscape })}
      >
        <Icon name="screen_rotation" size={16} />
      </button>
      <Dropdown
        className="settings-select"
        label="Zoom"
        value={device.zoom}
        options={ZOOMS.map((z) => ({ value: z, label: z === 'fit' ? `Fit (${Math.round(scale * 100)}%)` : `${Math.round(z * 100)}%` }))}
        onChange={(z) => change({ zoom: z })}
      />
      <div className="spacer" />
      <button className="icon-btn tiny ghost" aria-label="Close device mode" title="Close (Ctrl+Shift+M)" onClick={() => useBrowser.getState().update(tab.id, { device: null })}>
        <Icon name="close" size={16} />
      </button>
    </div>
  )
}
