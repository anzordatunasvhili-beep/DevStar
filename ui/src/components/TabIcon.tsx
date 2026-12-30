import { useState } from 'react'
import { useBrowser, type Tab } from '../store'
import { INTERNAL_PAGES, isInternal } from '../url'
import { Icon } from './Icon'

/** A tab's favicon, or what stands in for it: loading, new tab, settings, failed. */
/** Sound from a tab: a speaker that mutes and unmutes it. */
export function TabAudio({ tab }: { tab: Tab }): React.JSX.Element | null {
  if (!tab.audible && !tab.muted) return null
  return (
    <button
      className={`tab-audio ${tab.muted ? 'muted' : ''}`}
      aria-label={tab.muted ? 'Unmute tab' : 'Mute tab'}
      title={tab.muted ? 'Unmute tab' : 'Mute tab'}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        useBrowser.getState().toggleMute(tab.id)
      }}
    >
      <Icon name={tab.muted ? 'volume_off' : 'volume_up'} size={14} />
    </button>
  )
}

export function TabIcon({ tab, size = 15 }: { tab: Tab; size?: number }): React.JSX.Element {
  const [broken, setBroken] = useState<string | null>(null)
  if (tab.loading) return <Icon name="progress_activity" size={size} className="spin tab-icon" />
  if (!tab.url) return <Icon name="add_circle" size={size} className="tab-icon muted" />
  if (isInternal(tab.url)) return <Icon name={INTERNAL_PAGES[tab.url]?.icon ?? 'settings'} size={size} className="tab-icon" />
  if (tab.error) return <Icon name="cloud_off" size={size} className="tab-icon muted" />
  if (tab.favicon && broken !== tab.favicon)
    return <img className="tab-favicon" style={{ width: size + 1, height: size + 1, flexBasis: size + 1 }} src={tab.favicon} alt="" onError={() => setBroken(tab.favicon)} />
  return <Icon name="public" size={size} className="tab-icon muted" />
}
