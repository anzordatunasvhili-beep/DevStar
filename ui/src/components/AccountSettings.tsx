import { useState } from 'react'
import { syncNow, useAccount } from '../account'
import { Icon } from './Icon'

function when(ms: number): string {
  if (!ms) return 'Not synced yet'
  const min = Math.floor((Date.now() - ms) / 60_000)
  if (min < 1) return 'Synced just now'
  if (min < 60) return `Synced ${min} min ago`
  return `Synced ${new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
}

/** One line on how the sync is doing. */
export function syncStatus(s: ReturnType<typeof useAccount.getState>): string {
  if (!s.account?.user) return ''
  if (s.account.needsSignIn) return 'Sign in again to sync'
  if (!s.account.sync) return 'Sync is off'
  if (s.syncing) return 'Syncing…'
  return s.error ? 'Could not sync' : when(s.account.lastSync)
}

export function AccountPhoto({ size }: { size: number }): React.JSX.Element {
  const user = useAccount((s) => s.account?.user)
  return user?.picture ? (
    <img className="account-photo" src={user.picture} width={size} height={size} alt="" />
  ) : (
    <Icon name="account_circle" size={size} />
  )
}

/** Settings › Account and sync. */
export function AccountSettings(): React.JSX.Element {
  const s = useAccount()
  const [confirm, setConfirm] = useState(false)
  const a = s.account
  if (!a) return <div />
  const signIn = a.signingIn ? (
    <div className="account-row">
      <span className="muted">Finish signing in in your browser, then come back here.</span>
      <button className="btn small-btn" onClick={() => void window.sonico.account.cancel()}>
        Cancel
      </button>
    </div>
  ) : (
    <button className="btn primary" disabled={!a.configured} onClick={() => void s.signIn()}>
      {a.user ? 'Sign in again' : 'Sign in with Google'}
    </button>
  )

  return (
    <div className="account">
      {a.user ? (
        <>
          <div className="account-row">
            <AccountPhoto size={40} />
            <div className="account-who">
              <div>{a.user.name}</div>
              <div className="muted small">{a.user.email}</div>
            </div>
            <button className="btn small-btn" onClick={() => void s.signOut()}>
              Sign out
            </button>
          </div>
          {a.needsSignIn && signIn}
          <div className="account-row">
            <div className="account-who">
              <div>Sync bookmarks, settings, shortcuts and notes</div>
              <div className="muted small" role="status">
                {syncStatus(s)}
              </div>
            </div>
            {a.sync && !a.needsSignIn && (
              <button className="btn small-btn" disabled={s.syncing} onClick={() => void syncNow()}>
                Sync now
              </button>
            )}
            <button role="switch" aria-checked={a.sync} aria-label="Sync" className={`switch ${a.sync ? 'on' : ''}`} onClick={() => void s.setSync(!a.sync)}>
              <span />
            </button>
          </div>
          <div className="account-row">
            <div className="account-who">
              <div>Synced copy in your Google Drive</div>
              <div className="muted small">Deleting it turns sync off. This computer keeps its data.</div>
            </div>
            {confirm ? (
              <>
                <button className="btn small-btn" onClick={() => setConfirm(false)}>
                  Keep it
                </button>
                <button className="btn small-btn danger" onClick={() => (setConfirm(false), void s.deleteSynced())}>
                  Delete
                </button>
              </>
            ) : (
              <button className="btn small-btn" disabled={a.needsSignIn} onClick={() => setConfirm(true)}>
                Delete copy
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p>Your browser opens, you choose your Google account there, and come back signed in. This signs you in to Dev Star, not to websites.</p>
          {signIn}
        </>
      )}
      {s.error && (
        <p className="account-error" role="alert">
          {s.error}
        </p>
      )}
      {!a.configured && (
        <div className="account-setup">
          <b>Set up once</b>
          <ol>
            <li>In Google Cloud, create a project and turn on the Google Drive API.</li>
            <li>Fill in the OAuth consent screen (External) and add your own email as a test user.</li>
            <li>Create an OAuth client ID of the type Desktop app and download its JSON file.</li>
          </ol>
          <div className="account-row">
            <button className="btn small-btn" onClick={() => void window.sonico.tools.openOutside('https://console.cloud.google.com/')}>
              <Icon name="open_in_new" size={15} /> Open Google Cloud
            </button>
            <button className="btn small-btn primary" onClick={() => void s.chooseClient()}>
              Choose the JSON file
            </button>
          </div>
        </div>
      )}
      <p className="muted small">Passwords, cookies, history and saved API requests are never synced.</p>
    </div>
  )
}
