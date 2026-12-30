import { useEffect, useState } from 'react'
import { useUpdates } from '../updates'
import { Icon } from './Icon'

/** Settings › About: is there a newer Dev Star, and installing it. */
export function UpdateStatus(): React.JSX.Element {
  const { found, state, part, error, check, get } = useUpdates()
  if (!window.sonico.start.installed) return <span className="settings-desc">This copy runs from a folder and does not update itself. One installed with the setup program does.</span>
  return (
    <div className="updates">
      {found && (
        <>
          <span>
            Dev Star {found.version} is out
            {found.size > 0 && state === 'idle' && <span className="muted"> · {Math.round(found.size / 1_048_576)} MB</span>}
          </span>
          {found.notes && <p className="settings-desc updates-notes">{found.notes}</p>}
        </>
      )}
      <div className="about-actions">
        {state === 'getting' ? (
          <>
            <progress max={1} value={part} aria-label="Downloading" />
            <span className="muted small mono">{Math.round(part * 100)}%</span>
          </>
        ) : state === 'ready' ? (
          <button className="btn small-btn primary" onClick={() => void window.sonico.updates.install()}>
            <Icon name="restart_alt" size={16} />
            Restart and install
          </button>
        ) : found ? (
          <button className="btn small-btn primary" onClick={() => void get()}>
            <Icon name="download" size={16} />
            Download
          </button>
        ) : (
          <button className="btn small-btn" disabled={state === 'checking'} onClick={() => void check()}>
            <Icon name="refresh" size={16} />
            {state === 'checking' ? 'Looking…' : 'Look for updates'}
          </button>
        )}
        {state === 'current' && (
          <span className="ok-text">
            <Icon name="check" size={15} /> This is the newest version
          </span>
        )}
      </div>
      {error && <span className="settings-error">{error}</span>}
    </div>
  )
}

/** Whether links of other programs open here, and the way to change it. */
export function DefaultBrowser(): React.JSX.Element {
  const [mine, setMine] = useState<boolean | null>(null)
  useEffect(() => {
    const look = (): void => void window.sonico.app.isDefaultBrowser().then(setMine)
    look()
    // Back from the Windows settings.
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [])
  if (mine)
    return (
      <span className="ok-text">
        <Icon name="check" size={15} /> Dev Star is your default browser
      </span>
    )
  return (
    <button className="btn small-btn" disabled={mine === null} onClick={() => void window.sonico.app.makeDefaultBrowser()}>
      <Icon name="open_in_new" size={16} />
      Make default…
    </button>
  )
}

export function Problems(): React.JSX.Element {
  const [none, setNone] = useState(false)
  return none ? (
    <span className="ok-text">
      <Icon name="check" size={15} /> None so far
    </span>
  ) : (
    <button className="btn small-btn" onClick={() => void window.sonico.app.showProblems().then((any) => setNone(!any))}>
      <Icon name="folder_open" size={16} />
      Show the file
    </button>
  )
}
