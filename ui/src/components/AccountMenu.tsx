import { useAccount } from '../account'
import { useBrowser } from '../store'
import { SETTINGS_URL } from '../url'
import { AccountPhoto, syncStatus } from './AccountSettings'

export function AccountMenu({ close }: { close(): void }): React.JSX.Element {
  const s = useAccount()
  const user = s.account?.user
  return (
    <button
      className="profile-menu-item account-menu"
      onClick={() => {
        close()
        useBrowser.setState({ settingsSection: 'account' })
        useBrowser.getState().openInternal(SETTINGS_URL)
      }}
    >
      <span className="profile-menu-icon">
        <AccountPhoto size={20} />
      </span>
      <span>
        {user ? user.email : 'Sign in with Google'}
        {user && <span className="profile-menu-sub account-menu-status">{syncStatus(s)}</span>}
      </span>
    </button>
  )
}
