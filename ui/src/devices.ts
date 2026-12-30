/** Devices a tab can act as (device mode). Sizes are CSS pixels, portrait. Same list as Sonico IDE. */
export interface Device {
  id: string
  name: string
  group: 'Phones' | 'Tablets' | 'Computers'
  width: number
  height: number
  dpr: number
  mobile: boolean
  userAgent: string
}

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const android = (model: string): string =>
  `Mozilla/5.0 (Linux; Android 14; ${model}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36`
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

export const RESPONSIVE = 'responsive'

export const DEVICES: Device[] = [
  { id: 'iphone-se', name: 'iPhone SE', group: 'Phones', width: 375, height: 667, dpr: 2, mobile: true, userAgent: IOS },
  { id: 'iphone-15', name: 'iPhone 15 Pro', group: 'Phones', width: 393, height: 852, dpr: 3, mobile: true, userAgent: IOS },
  { id: 'iphone-15-max', name: 'iPhone 15 Pro Max', group: 'Phones', width: 430, height: 932, dpr: 3, mobile: true, userAgent: IOS },
  { id: 'pixel-8', name: 'Pixel 8', group: 'Phones', width: 412, height: 915, dpr: 2.625, mobile: true, userAgent: android('Pixel 8') },
  { id: 'galaxy-s24', name: 'Galaxy S24', group: 'Phones', width: 360, height: 780, dpr: 3, mobile: true, userAgent: android('SM-S921B') },
  { id: 'ipad-mini', name: 'iPad mini', group: 'Tablets', width: 768, height: 1024, dpr: 2, mobile: true, userAgent: IPAD },
  { id: 'ipad-air', name: 'iPad Air', group: 'Tablets', width: 820, height: 1180, dpr: 2, mobile: true, userAgent: IPAD },
  { id: 'ipad-pro', name: 'iPad Pro 12.9"', group: 'Tablets', width: 1024, height: 1366, dpr: 2, mobile: true, userAgent: IPAD },
  { id: 'galaxy-tab', name: 'Galaxy Tab S9', group: 'Tablets', width: 800, height: 1280, dpr: 2, mobile: true, userAgent: ANDROID_TABLET },
  { id: 'laptop', name: 'Laptop', group: 'Computers', width: 1366, height: 768, dpr: 1, mobile: false, userAgent: '' },
  { id: 'laptop-hidpi', name: 'Laptop HiDPI', group: 'Computers', width: 1440, height: 900, dpr: 2, mobile: false, userAgent: '' },
  { id: 'desktop', name: 'Desktop', group: 'Computers', width: 1920, height: 1080, dpr: 1, mobile: false, userAgent: '' }
]

export const deviceById = (id: string): Device | undefined => DEVICES.find((d) => d.id === id)

/** Zoom choices: "fit" shrinks the device to the tab; numbers are fixed. */
export const ZOOMS: ('fit' | number)[] = ['fit', 0.5, 0.75, 1, 1.25, 1.5]

export interface DeviceState {
  /** The device toolbar shows, and the page acts as the device. */
  on: boolean
  /** A device id, or "responsive" for a free size. */
  device: string
  /** The free size, for "responsive". */
  width: number
  height: number
  landscape: boolean
  zoom: 'fit' | number
}

const KEY = 'sonico.browser.device'
const FALLBACK: DeviceState = { on: false, device: 'iphone-15', width: 800, height: 600, landscape: false, zoom: 'fit' }

export function loadDeviceState(): DeviceState {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<DeviceState> | null
    if (!d) return FALLBACK
    return {
      on: d.on === true,
      device: typeof d.device === 'string' && (d.device === RESPONSIVE || deviceById(d.device)) ? d.device : FALLBACK.device,
      width: clampSize(d.width, FALLBACK.width),
      height: clampSize(d.height, FALLBACK.height),
      landscape: d.landscape === true,
      zoom: ZOOMS.includes(d.zoom as 'fit') ? (d.zoom as DeviceState['zoom']) : 'fit'
    }
  } catch {
    return FALLBACK
  }
}

export const saveDeviceState = (s: DeviceState): void => localStorage.setItem(KEY, JSON.stringify(s))

export function clampSize(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(4000, Math.max(100, v))) : fallback
}

/** The size and kind the page gets: the device turned if landscape. */
export function resolveDevice(s: DeviceState): { width: number; height: number; dpr: number; mobile: boolean; userAgent: string; name: string } {
  const d = s.device === RESPONSIVE ? null : deviceById(s.device)
  const w = d ? d.width : s.width
  const h = d ? d.height : s.height
  const [width, height] = d && s.landscape ? [h, w] : [w, h]
  return { width, height, dpr: d?.dpr ?? 1, mobile: d?.mobile ?? false, userAgent: d?.userAgent ?? '', name: d?.name ?? 'Responsive' }
}
