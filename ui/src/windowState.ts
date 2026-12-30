import { create } from 'zustand'

/** This window: full screen (F11), and the title bar that then shows while the mouse or keyboard is at the top. */
export const useWindow = create<{ wide: boolean; atEdge: boolean; typing: boolean }>(() => ({ wide: false, atEdge: false, typing: false }))

window.sonico.window.onFullScreen((wide) => {
  if (wide) (document.activeElement as HTMLElement | null)?.blur()
  useWindow.setState({ wide, atEdge: false, typing: false })
})
window.sonico.window.onTopEdge((atEdge) => useWindow.setState({ atEdge }))
// Ctrl+L and the like: the bar stays while it has the keyboard, and while a menu of it is open.
const inBar = (el: Element | null): boolean => !!el?.closest('.titlebar, .popover, .dropdown-list, .suggestions, .ctx-menu')
window.addEventListener('focusin', (e) => useWindow.setState({ typing: inBar(e.target as Element) }))
window.addEventListener('focusout', (e) => useWindow.setState({ typing: inBar(e.relatedTarget as Element | null) }))
