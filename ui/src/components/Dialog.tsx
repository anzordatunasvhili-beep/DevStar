import { useState } from 'react'
import { useBrowser } from '../store'

/** Asks for a name (a new space, a snapshot…). Enter saves, Escape cancels. */
export function Dialog(): React.JSX.Element | null {
  const dialog = useBrowser((s) => s.dialog)
  if (!dialog) return null
  return <DialogBox key={dialog.title + dialog.value} />
}

function DialogBox(): React.JSX.Element | null {
  const dialog = useBrowser((s) => s.dialog)!
  const [value, setValue] = useState(dialog.value)
  const close = (): void => useBrowser.getState().setDialog(null)
  const submit = (): void => {
    close()
    dialog.onSubmit(value)
  }
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className="dialog card"
        role="dialog"
        aria-label={dialog.title}
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        onKeyDown={(e) => e.key === 'Escape' && close()}
      >
        <div className="dialog-title">{dialog.title}</div>
        <label className="field">
          <span>{dialog.label}</span>
          <input className="settings-input" autoFocus value={value} spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="popover-actions">
          <div className="spacer" />
          <button type="button" className="btn small-btn" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn small-btn primary">
            {dialog.action}
          </button>
        </div>
      </form>
    </div>
  )
}
