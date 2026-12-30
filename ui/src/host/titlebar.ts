import { call, on } from './bridge'

/**
 * Dragging and resizing the window by the title bar. WebView2 has its own support
 * (app-region in the styles), but it keeps the app busy while anything in the title
 * bar moves, such as a loading tab.
 */
export function startTitleBar(): void {
  const free = (e: MouseEvent): boolean => {
    const el = e.target as Element
    return e.button === 0 && !!el.closest?.('.titlebar') && !el.closest('.no-drag, button, input, a, [role="button"], [role="tab"], [draggable="true"]')
  }
  let from: { x: number; y: number } | null = null
  addEventListener('mousedown', (e) => (from = free(e) ? { x: e.screenX, y: e.screenY } : null))
  addEventListener('mouseup', () => (from = null))
  addEventListener('mousemove', (e) => {
    // A little way first, so a double-click stays one.
    if (!from || Math.hypot(e.screenX - from.x, e.screenY - from.y) < 4) return
    from = null
    void call('window.drag')
  })
  addEventListener('dblclick', (e) => free(e) && void call('window.maximize'))

  const edge = document.createElement('div')
  edge.className = 'resize-top'
  edge.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return
    e.stopPropagation()
    void call('window.resizeTop')
  })
  document.body.append(edge)
  on('maximized', (max: boolean) => (edge.hidden = max))
}
