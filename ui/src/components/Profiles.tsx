import { useEffect, useRef, useState } from 'react'
import { PROFILE_COLORS, type Profile, type ProfilesState } from '../shared/api'
import { Icon } from './Icon'
import { Logo } from './Logo'
import { Popover } from './Popover'

/* Profiles, as in Chrome: each person has their own sign-ins (Google, Microsoft,
   GitHub…), history, bookmarks and settings, in a window of their own. */

/** The profiles, read again whenever `key` changes (profiles can change in another window). */
function useProfiles(key: unknown = 0): [ProfilesState | null, (s: ProfilesState) => void] {
  const [state, setState] = useState<ProfilesState | null>(null)
  useEffect(() => {
    let live = true
    void window.sonico.profiles.state().then((s) => live && setState(s))
    return () => void (live = false)
  }, [key])
  return [state, setState]
}

export function Avatar({ profile, size = 24 }: { profile: Pick<Profile, 'name' | 'color'>; size?: number }): React.JSX.Element {
  const letter = [...(profile.name.trim() || '?')][0].toUpperCase()
  return (
    <span className="avatar" style={{ width: size, height: size, background: profile.color, fontSize: Math.round(size * 0.46) }} aria-hidden="true">
      {letter}
    </span>
  )
}

function lastOpened(ms: number): string {
  if (!ms) return 'Not opened yet'
  const min = Math.round((Date.now() - ms) / 60000)
  if (min < 2) return 'Opened just now'
  if (min < 60) return `Opened ${min} minutes ago`
  const h = Math.round(min / 60)
  if (h < 24) return `Opened ${h} hour${h > 1 ? 's' : ''} ago`
  const d = Math.round(h / 24)
  return d < 30 ? `Opened ${d} day${d > 1 ? 's' : ''} ago` : `Opened ${new Date(ms).toLocaleDateString()}`
}

/* ---------------- Title bar button ---------------- */

/** The current profile's avatar in the title bar; opens the profile menu. */
export function ProfileButton(): React.JSX.Element | null {
  const [open, setOpen] = useState(0)
  const [state] = useProfiles(open)
  const btn = useRef<HTMLButtonElement>(null)
  const me = state?.profiles.find((p) => p.id === state.current)
  if (!state || !me) return null
  const others = state.profiles.filter((p) => p.id !== me.id)
  const box = btn.current?.getBoundingClientRect()
  const close = (): void => setOpen(0)

  return (
    <>
      <button
        ref={btn}
        className="icon-btn ghost profile-btn"
        aria-label={`Profile: ${me.name}`}
        title={`${me.name} (profile)`}
        onMouseDown={(e) => open && e.stopPropagation()}
        onClick={() => setOpen((n) => (n ? 0 : Date.now()))}
      >
        <Avatar profile={me} size={20} />
      </button>
      {open > 0 && (
        <Popover x={box ? box.right : window.innerWidth - 150} y={box ? box.bottom + 6 : 56} align="right" onClose={close} className="profile-menu" label="Profiles">
          <div className="profile-menu-me">
            <Avatar profile={me} size={40} />
            <div>
              <div className="profile-menu-name">{me.name}</div>
              <div className="profile-menu-sub">Signed in to sites in this profile only</div>
            </div>
          </div>
          <AccountItem close={close} />
          <div className="profile-menu-actions">
            {(
              [
                ['New window', 'open_in_new', 'Ctrl N', () => void window.sonico.window.open(false)],
                ['Private window', 'visibility_off', 'Ctrl Shift P', () => void window.sonico.window.open(true)],
                ['Full screen', 'fullscreen', 'F11', () => window.sonico.window.toggleFullScreen()]
              ] as const
            ).map(([label, icon, keys, run]) => (
              <button key={label} className="profile-menu-item" onClick={() => (close(), run())}>
                <span className="profile-menu-icon">
                  <Icon name={icon} size={17} />
                </span>
                <span>{label}</span>
                <kbd>{keys}</kbd>
              </button>
            ))}
          </div>
          {others.length > 0 && (
            <>
              <div className="label-mono profile-menu-label">OTHER PROFILES</div>
              {others.map((p) => (
                <button key={p.id} className="profile-menu-item" onClick={() => (close(), void window.sonico.profiles.open(p.id))}>
                  <Avatar profile={p} size={22} />
                  <span>{p.name}</span>
                  <Icon name="open_in_new" size={15} />
                </button>
              ))}
            </>
          )}
          <div className="profile-menu-actions">
            <button className="profile-menu-item" onClick={() => (close(), void window.sonico.profiles.manage())}>
              <span className="profile-menu-icon">
                <Icon name="person_add" size={17} />
              </span>
              <span>Add profile</span>
            </button>
            <button className="profile-menu-item" onClick={() => (close(), void window.sonico.profiles.manage())}>
              <span className="profile-menu-icon">
                <Icon name="manage_accounts" size={17} />
              </span>
              <span>Manage profiles</span>
            </button>
          </div>
        </Popover>
      )}
    </>
  )
}

/** The profile's Google account in the menu: who, and how the sync is doing. Opens the settings. */
function AccountItem({ close }: { close(): void }): React.JSX.Element {
  // Loaded only here: the picker window shares this file and has no account.
  const [item, setItem] = useState<React.JSX.Element | null>(null)
  useEffect(() => void import('./AccountMenu').then(({ AccountMenu }) => setItem(<AccountMenu close={close} />)), [])
  return item ?? <div />
}

/* ---------------- Settings ---------------- */

/** Settings › Profiles: the list, with this window's profile marked. */
export function ProfileList(): React.JSX.Element {
  const [state] = useProfiles()
  if (!state) return <div />
  return (
    <div className="page-list">
      {state.profiles.map((p) => (
        <div key={p.id} className="page-list-row profile-row">
          <Avatar profile={p} size={26} />
          <div className="profile-row-text">
            <div>{p.name}</div>
            <div className="profile-row-sub">{p.id === state.current ? 'This window' : lastOpened(p.lastOpened)}</div>
          </div>
          {p.id !== state.current && (
            <button className="btn small-btn" onClick={() => void window.sonico.profiles.open(p.id)}>
              Open
            </button>
          )}
        </div>
      ))}
      <div className="page-list-add">
        <button className="btn small-btn" onClick={() => void window.sonico.profiles.manage()}>
          <Icon name="manage_accounts" size={16} /> Add or manage profiles
        </button>
      </div>
    </div>
  )
}

/* ---------------- Picker window ---------------- */

/** "Who's using Dev Star?": the window that opens at start with several profiles, or from Manage profiles. */
export function ProfilePicker(): React.JSX.Element {
  const [state, setState] = useProfiles()
  const [editing, setEditing] = useState<string | null>(null) // a profile id, or 'new'
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    document.title = 'Who’s using Dev Star?'
  }, [])

  return (
    <div className="window picker">
      <header className="titlebar picker-titlebar">
        <span className="picker-titlebar-name">Dev Star</span>
        <div className="window-controls no-drag">
          <button aria-label="Minimize" onClick={() => window.sonico.window.minimize()}>
            <Icon name="remove" />
          </button>
          <button className="close" aria-label="Close" onClick={() => window.sonico.window.close()}>
            <Icon name="close" />
          </button>
        </div>
      </header>

      <main className="picker-body">
        <Logo size={52} />
        <h1 className="picker-heading">Who’s using Dev Star?</h1>
        <p className="picker-lede">
          Each profile has its own sign-ins to Google, Microsoft, GitHub and other sites, its own history, bookmarks and settings. Keep work and
          personal apart, or share the computer.
        </p>

        {state && (
          <div className="picker-grid">
            {state.profiles.map((p) =>
              editing === p.id ? (
                <ProfileEditor
                  key={p.id}
                  initial={p}
                  action="Save"
                  onCancel={() => setEditing(null)}
                  onSubmit={(name, color) => void window.sonico.profiles.update(p.id, { name, color }).then((s) => (setState(s), setEditing(null)))}
                  onDelete={
                    p.isDefault
                      ? undefined
                      : () =>
                          void window.sonico.profiles.remove(p.id).then((r) => {
                            setState(r.state)
                            setError(r.error)
                            if (!r.error) setEditing(null)
                          })
                  }
                />
              ) : (
                <div key={p.id} className="picker-card" role="button" tabIndex={0} onClick={() => void window.sonico.profiles.open(p.id)} onKeyDown={(e) => e.key === 'Enter' && void window.sonico.profiles.open(p.id)}>
                  <button
                    className="icon-btn tiny ghost picker-card-edit"
                    aria-label={`Edit ${p.name}`}
                    title="Edit"
                    onClick={(e) => {
                      e.stopPropagation()
                      setError(null)
                      setEditing(p.id)
                    }}
                  >
                    <Icon name="more_vert" size={16} />
                  </button>
                  <Avatar profile={p} size={72} />
                  <div className="picker-card-name">{p.name}</div>
                  <div className="picker-card-sub">{lastOpened(p.lastOpened)}</div>
                </div>
              )
            )}
            {editing === 'new' ? (
              <ProfileEditor
                initial={{ name: '', color: PROFILE_COLORS[state.profiles.length % PROFILE_COLORS.length] }}
                action="Create"
                onCancel={() => setEditing(null)}
                onSubmit={(name, color) => void window.sonico.profiles.create(name, color)}
              />
            ) : (
              <button className="picker-card picker-add" onClick={() => (setError(null), setEditing('new'))}>
                <span className="picker-add-circle">
                  <Icon name="add" size={30} />
                </span>
                <div className="picker-card-name">Add</div>
                <div className="picker-card-sub">A new person or role</div>
              </button>
            )}
          </div>
        )}
        {error && <div className="picker-error">{error}</div>}
      </main>

      {state && (
        <footer className="picker-footer">
          <label className="picker-startup">
            <span>Show on startup</span>
            <button
              role="switch"
              aria-checked={state.showPicker}
              className={`switch ${state.showPicker ? 'on' : ''}`}
              onClick={() => void window.sonico.profiles.setShowPicker(!state.showPicker).then(setState)}
            >
              <span />
            </button>
          </label>
        </footer>
      )}
    </div>
  )
}

/** A card turned into a form: name, colour, and Delete for an existing profile. */
function ProfileEditor({
  initial,
  action,
  onSubmit,
  onCancel,
  onDelete
}: {
  initial: { name: string; color: string }
  action: string
  onSubmit(name: string, color: string): void
  onCancel(): void
  onDelete?: () => void
}): React.JSX.Element {
  const [name, setName] = useState(initial.name)
  const [color, setColor] = useState(initial.color)
  const [confirm, setConfirm] = useState(false)
  return (
    <form
      className="picker-card picker-editor"
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) onSubmit(name.trim(), color)
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <Avatar profile={{ name: name || '?', color }} size={52} />
      <input className="settings-input picker-name" autoFocus placeholder="Name" value={name} maxLength={40} spellCheck={false} onChange={(e) => setName(e.target.value)} />
      <div className="picker-colors" role="radiogroup" aria-label="Colour">
        {PROFILE_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={c === color} aria-label={c} className={`picker-color ${c === color ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} />
        ))}
      </div>
      {confirm ? (
        <div className="picker-editor-actions">
          <span className="picker-confirm">Delete it and its data?</span>
          <button type="button" className="btn small-btn" onClick={() => setConfirm(false)}>
            No
          </button>
          <button type="button" className="btn small-btn danger" onClick={onDelete}>
            Delete
          </button>
        </div>
      ) : (
        <div className="picker-editor-actions">
          {onDelete && (
            <button type="button" className="icon-btn tiny ghost" aria-label="Delete profile" title="Delete profile" onClick={() => setConfirm(true)}>
              <Icon name="delete" size={16} />
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn small-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn small-btn primary" disabled={!name.trim()}>
            {action}
          </button>
        </div>
      )}
    </form>
  )
}
