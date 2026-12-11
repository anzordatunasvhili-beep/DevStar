import { useState } from 'react'
import type { PermissionKind } from '../../../shared/api'
import { useBrowser, type Tab } from '../store'
import { Icon } from './Icon'

const WHAT: Record<PermissionKind, { text: string; icon: string }> = {
  camera: { text: 'use your camera', icon: 'videocam' },
  microphone: { text: 'use your microphone', icon: 'mic' },
  location: { text: 'know your location', icon: 'location_on' },
  notifications: { text: 'show notifications', icon: 'notifications' }
}

const list = (items: string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

/** A page's question for a permission, shown at the top of its tab. */
export function PermissionBar({ tab }: { tab: Tab }): React.JSX.Element | null {
  const request = useBrowser((s) => (tab.pageId ? s.prompts.find((p) => p.pageId === tab.pageId) : undefined))
  const [remember, setRemember] = useState(true)
  if (!request) return null

  const answer = (allow: boolean): void => {
    window.sonico.permissions.answer(request.id, allow, remember)
    useBrowser.setState((s) => ({ prompts: s.prompts.filter((p) => p.id !== request.id) }))
  }

  return (
    <div className="permbar" role="alertdialog" aria-label="Permission request">
      <Icon name={WHAT[request.kinds[0]].icon} size={18} />
      <span className="permbar-text">
        <b>{request.origin.replace(/^https?:\/\//, '')}</b> wants to {list(request.kinds.map((k) => WHAT[k].text))}
      </span>
      <label className="permbar-remember">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        Remember for this site
      </label>
      <button className="btn small-btn" onClick={() => answer(false)}>
        Block
      </button>
      <button className="btn small-btn primary" onClick={() => answer(true)}>
        Allow
      </button>
    </div>
  )
}
