import { useEffect, useState, type ReactNode } from 'react'
import {
  DEFAULT_PREFS,
  isSearchTemplate,
  isWebUrl,
  SHORTCUTS,
  SLEEP_CHOICES,
  ZOOM_LEVELS,
  type AppInfo,
  type ImportSource,
  type PermissionDefault,
  type PermissionKind,
  type Prefs,
  type SitePermissions,
  type TabLayout
} from '../shared/api'
import { THEMES, usePrefs } from '../prefs'
import { useBrowser } from '../store'
import { languageName, LANGUAGES, translateTo } from '../translate'
import { BOOKMARKS_URL, HISTORY_URL, isInternal, SEARCH_ENGINES, toUrl } from '../url'
import { forgetZoom, useZoom } from '../zoom'
import { Dropdown } from './Dropdown'
import { Icon } from './Icon'
import { DefaultBrowser, Problems, UpdateStatus } from './AboutParts'
import { AccountSettings } from './AccountSettings'
import { PasswordList } from './Passwords'
import { ProfileList } from './Profiles'
import { Logo } from './Logo'
import { VpnSettings } from './Vpn'

interface Section {
  id: string
  label: string
  icon: string
}

const ALL_SECTIONS: Section[] = [
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'account', label: 'Account and sync', icon: 'account_circle' },
  { id: 'profiles', label: 'Profiles', icon: 'group' },
  { id: 'tabs', label: 'Tabs', icon: 'tab' },
  { id: 'search', label: 'Search engine', icon: 'search' },
  { id: 'startup', label: 'Start and home', icon: 'home' },
  { id: 'history', label: 'History', icon: 'history' },
  { id: 'downloads', label: 'Downloads', icon: 'download' },
  { id: 'import', label: 'Bookmarks and import', icon: 'bookmarks' },
  { id: 'passwords', label: 'Passwords and forms', icon: 'key' },
  { id: 'privacy', label: 'Privacy and security', icon: 'shield' },
  { id: 'vpn', label: 'VPN', icon: 'vpn_lock' },
  { id: 'permissions', label: 'Site permissions', icon: 'tune' },
  { id: 'pages', label: 'Pages', icon: 'text_fields' },
  { id: 'system', label: 'System', icon: 'memory' },
  { id: 'keys', label: 'Keyboard shortcuts', icon: 'keyboard' },
  { id: 'about', label: 'About', icon: 'info' }
]
/** A private window has no account and belongs to no one. */
export const SECTIONS = ALL_SECTIONS.filter((s) => !window.sonico.start.private || (s.id !== 'account' && s.id !== 'profiles'))

/** One setting: words on the left, the control on the right, a reset when changed. */
interface RowDef {
  key?: keyof Prefs
  section: string
  title: string
  description?: string
  control: ReactNode
  wide?: boolean
  /** Hidden unless true (e.g. the custom search address only matters for "Custom"). */
  when?: boolean
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The browser's settings, shown in a tab (devstar://settings). Every change saves at once. */
export function SettingsPage(): React.JSX.Element {
  const prefs = usePrefs((s) => s.prefs)
  const setPref = usePrefs((s) => s.set)
  const reset = usePrefs((s) => s.reset)
  const section = useBrowser((s) => s.settingsSection)
  const setSection = (id: string): void => useBrowser.setState({ settingsSection: id })
  const [query, setQuery] = useState('')
  const [info, setInfo] = useState<AppInfo | null>(null)
  const set = <K extends keyof Prefs>(key: K) => (value: Prefs[K]) => void setPref({ [key]: value } as Partial<Prefs>)

  useEffect(() => void window.sonico.app.info().then(setInfo), [])

  const perm = (key: 'permCamera' | 'permMicrophone' | 'permLocation' | 'permNotifications', title: string, description: string): RowDef => ({
    key,
    section: 'permissions',
    title,
    description,
    control: <Segmented<PermissionDefault> value={prefs[key]} options={[['ask', 'Ask'], ['block', 'Block'], ['allow', 'Allow']]} onChange={set(key)} />
  })

  const restart = info && (info.startup.hardwareAcceleration !== prefs.hardwareAcceleration || info.startup.smoothScrolling !== prefs.smoothScrolling)

  const rows: RowDef[] = [
    // Appearance
    { key: 'theme', section: 'appearance', title: 'Color theme', description: 'Web pages that have a dark look use it with the dark themes.', wide: true, control: <ThemePicker value={prefs.theme} onChange={set('theme')} /> },
    { key: 'tabLayout', section: 'appearance', title: 'Tab layout', description: 'Where tabs and the address bar go.', wide: true, control: <LayoutPicker value={prefs.tabLayout} onChange={set('tabLayout')} /> },
    { key: 'showHomeButton', section: 'appearance', title: 'Home button', description: 'Shows a home button next to reload.', control: <Switch value={prefs.showHomeButton} onChange={set('showHomeButton')} /> },
    { key: 'showBookmarksBar', section: 'appearance', title: 'Bookmarks bar', description: 'A row of your bookmarks under the address bar.', control: <Switch value={prefs.showBookmarksBar} onChange={set('showBookmarksBar')} /> },
    {
      key: 'ntpBackground',
      section: 'appearance',
      title: 'New tab page background',
      control: <Segmented value={prefs.ntpBackground} options={[['plain', 'Plain'], ['aurora', 'Aurora'], ['dots', 'Dots']]} onChange={set('ntpBackground')} />
    },
    { key: 'showOffice', section: 'appearance', title: 'Dev Star Office', description: 'Its button in the top bar and its apps on the new tab page. The command palette and the tools menu always have it.', control: <Switch value={prefs.showOffice} onChange={set('showOffice')} /> },
    { key: 'showStatusBar', section: 'appearance', title: 'Status bar', description: 'The line at the bottom: page state, link under the pointer, tab count.', control: <Switch value={prefs.showStatusBar} onChange={set('showStatusBar')} /> },

    // Tabs
    { key: 'openTabsNextToCurrent', section: 'tabs', title: 'Open tabs from links next to the current tab', description: 'Off: they go at the end. Next to the current tab, they also join its group.', control: <Switch value={prefs.openTabsNextToCurrent} onChange={set('openTabsNextToCurrent')} /> },
    { key: 'switchToNewTabs', section: 'tabs', title: 'Switch to tabs opened from links', description: 'Off: they open in the background. A middle-click always opens in the background.', control: <Switch value={prefs.switchToNewTabs} onChange={set('switchToNewTabs')} /> },
    { key: 'closeWindowWithLastTab', section: 'tabs', title: 'Closing the last tab closes the window', description: 'Off: a new tab takes its place.', control: <Switch value={prefs.closeWindowWithLastTab} onChange={set('closeWindowWithLastTab')} /> },
    {
      key: 'sleepAfter',
      section: 'tabs',
      title: 'Put tabs to sleep',
      description: 'Tabs you have not looked at for a while unload to save memory, and load again when you open them. Tabs playing sound stay awake.',
      control: <Select label="Put tabs to sleep" value={prefs.sleepAfter} options={SLEEP_CHOICES.map((m) => [m, m === 0 ? 'Never' : m < 60 ? `After ${m} minutes` : `After ${m / 60} hour${m === 60 ? '' : 's'}`])} onChange={set('sleepAfter')} />
    },
    { key: 'tabPreviews', section: 'tabs', title: 'Previews on hover', description: 'A picture of the page when the pointer rests on a tab.', control: <Switch value={prefs.tabPreviews} onChange={set('tabPreviews')} /> },
    { section: 'tabs', title: 'Spaces', description: 'Separate sets of tabs, e.g. work and home. Use the space button next to the tabs to add, switch, rename and close spaces, and to save a snapshot of a space’s tabs to open again later.', control: null, wide: true },
    { section: 'tabs', title: 'Tab groups', description: 'Right-click a tab and choose Add to new group. Click a group’s label to collapse it; double-click to name it and pick a colour. Drag a tab onto a group to add it.', control: null, wide: true },

    // Search
    {
      key: 'searchEngine',
      section: 'search',
      title: 'Search engine',
      description: 'Used when what you type in the address bar is not an address.',
      control: <Select label="Search engine" value={prefs.searchEngine} options={[...SEARCH_ENGINES.map((e) => [e.id, e.name] as [Prefs['searchEngine'], string]), ['custom', 'Custom…']]} onChange={set('searchEngine')} />
    },
    {
      key: 'customSearchUrl',
      section: 'search',
      title: 'Custom search address',
      description: 'Put %s where the search words go, e.g. https://search.example.com/?q=%s',
      when: prefs.searchEngine === 'custom',
      control: <TextInput value={prefs.customSearchUrl} placeholder="https://…?q=%s" mono check={(t) => (!t || isSearchTemplate(t) ? t : null)} error="Needs to start with http(s):// and contain %s" onChange={set('customSearchUrl')} />
    },

    {
      key: 'searchSuggestions',
      section: 'search',
      title: 'Search suggestions',
      description: 'What you type in the address bar goes to your search engine as you type, for suggestions. History, bookmarks and open tabs are suggested either way.',
      control: <Switch value={prefs.searchSuggestions} onChange={set('searchSuggestions')} />
    },

    // Start and home
    {
      key: 'startup',
      section: 'startup',
      title: 'On startup',
      wide: true,
      control: (
        <RadioList
          value={prefs.startup}
          options={[
            ['newTab', 'Open the new tab page', 'A fresh start every time.'],
            ['restore', 'Continue where you left off', 'Brings back your tabs, pins and groups.'],
            ['pages', 'Open specific pages', 'The pages below, each in its own tab.']
          ]}
          onChange={set('startup')}
        />
      )
    },
    { key: 'startupPages', section: 'startup', title: 'Pages to open', when: prefs.startup === 'pages', wide: true, control: <PageList value={prefs.startupPages} onChange={set('startupPages')} /> },
    {
      key: 'homePage',
      section: 'startup',
      title: 'Home page',
      description: 'Empty: the new tab page. Used by the home button and Alt+Home.',
      control: <TextInput value={prefs.homePage} placeholder="New tab page" mono check={(t) => (t ? webAddress(t) : '')} error="That is not a web address" onChange={set('homePage')} />
    },
    {
      key: 'newTabOpens',
      section: 'startup',
      title: 'New tabs show',
      control: <Segmented value={prefs.newTabOpens} options={[['newTabPage', 'New tab page'], ['homePage', 'Home page']]} onChange={set('newTabOpens')} />
    },

    { section: 'startup', title: 'Default browser', description: 'Links in mail, chats and other programs open in your default browser. Windows asks you to choose it yourself: pick Dev Star there.', control: <DefaultBrowser /> },

    // History
    { key: 'saveHistory', section: 'history', title: 'Save browsing history', description: 'Keeps a list of the pages you visit, on this computer only.', control: <Switch value={prefs.saveHistory} onChange={set('saveHistory')} /> },
    {
      section: 'history',
      title: 'Browsing history',
      description: 'Search it, open a page again, or remove visits.',
      control: (
        <button className="btn small-btn" onClick={() => useBrowser.getState().openInternal(HISTORY_URL)}>
          <Icon name="history" size={16} />
          Open history
          <kbd>Ctrl H</kbd>
        </button>
      )
    },
    { section: 'history', title: 'Clear history', description: 'Removes every saved visit. Recently closed tabs are cleared under Privacy and security.', control: <ClearHistory /> },

    // Downloads
    {
      key: 'downloadFolder',
      section: 'downloads',
      title: 'Save files to',
      description: prefs.downloadFolder || info?.downloadsPath || '',
      control: (
        <button
          className="btn small-btn"
          onClick={async () => {
            const folder = await window.sonico.app.pickFolder(prefs.downloadFolder || info?.downloadsPath || '')
            if (folder) set('downloadFolder')(folder === info?.downloadsPath ? '' : folder)
          }}
        >
          <Icon name="folder_open" size={16} />
          Change…
        </button>
      )
    },
    { key: 'askWhereToSave', section: 'downloads', title: 'Ask where to save each file', control: <Switch value={prefs.askWhereToSave} onChange={set('askWhereToSave')} /> },

    // Bookmarks and import
    {
      section: 'import',
      title: 'Bookmarks',
      description: 'Star a page in the address bar (Ctrl+D) to bookmark it.',
      control: (
        <button className="btn small-btn" onClick={() => useBrowser.getState().openInternal(BOOKMARKS_URL)}>
          <Icon name="bookmarks" size={16} />
          Open bookmarks
          <kbd>Ctrl Shift O</kbd>
        </button>
      )
    },
    { section: 'import', title: 'Import from another browser', description: 'Copies bookmarks and history from a browser on this computer. Nothing changes in that browser.', wide: true, control: <Importer /> },

    // Passwords and forms
    { key: 'savePasswords', section: 'passwords', title: 'Save passwords', description: 'Offers to save a password when you sign in, and fills it in next time. They stay on this computer, encrypted for your Windows user, and are not synced.', control: <Switch value={prefs.savePasswords} onChange={set('savePasswords')} /> },
    { key: 'autofillForms', section: 'passwords', title: 'Remember what you type in forms', description: 'Names, addresses, phone numbers and the like are offered again in other forms. Clear them under Privacy and security.', control: <Switch value={prefs.autofillForms} onChange={set('autofillForms')} /> },
    { section: 'vpn', title: 'VPN', description: 'Hides your address from the sites you visit, through a WireGuard server of a VPN service or your own. Only Dev Star’s tabs use it.', wide: true, control: <VpnSettings /> },
    { section: 'passwords', title: 'Saved passwords', description: 'Windows asks if it is you before one shows or is copied, when this computer has Windows Hello or a PIN.', wide: true, control: <PasswordList /> },

    // Privacy and security
    { key: 'adBlock', section: 'privacy', title: 'Block ads and trackers', description: 'Uses the EasyList and EasyPrivacy lists (refreshed weekly). The shield in the address bar shows how many requests a page lost.', control: <Switch value={prefs.adBlock} onChange={set('adBlock')} /> },
    { key: 'adBlockAllow', section: 'privacy', title: 'Sites allowed to show ads', description: 'Blocking is off on these sites. The shield in the address bar adds or removes the site you are on.', when: prefs.adBlock, wide: true, control: <HostList value={prefs.adBlockAllow} onChange={set('adBlockAllow')} /> },
    { key: 'httpsOnly', section: 'privacy', title: 'Always use secure connections', description: 'Opens http:// pages over https://. Addresses on this computer (localhost) stay as they are.', control: <Switch value={prefs.httpsOnly} onChange={set('httpsOnly')} /> },
    { key: 'doNotTrack', section: 'privacy', title: 'Ask sites not to track you', description: 'Sends Do Not Track and Global Privacy Control with every request. Sites decide whether to respect it.', control: <Switch value={prefs.doNotTrack} onChange={set('doNotTrack')} /> },
    { key: 'blockPopups', section: 'privacy', title: 'Block pop-up windows', description: 'Pages that open a window of their own are stopped, except sign-in windows (Microsoft, GitHub…). Links that open in a new tab still work.', control: <Switch value={prefs.blockPopups} onChange={set('blockPopups')} /> },
    { section: 'privacy', title: 'Clear browsing data', description: 'Signs you out of sites and removes what they stored, or makes pages download again.', wide: true, control: <ClearData /> },

    // Permissions
    perm('permCamera', 'Camera', 'Video calls and photo sites.'),
    perm('permMicrophone', 'Microphone', 'Calls, voice search and recording.'),
    perm('permLocation', 'Location', 'Maps and nearby results.'),
    perm('permNotifications', 'Notifications', 'Sites that show Windows notifications.'),
    { section: 'permissions', title: 'Decisions for single sites', description: 'What you chose with Remember for this site. Forget one to be asked again.', wide: true, control: <SitePermissionList /> },

    // Pages
    {
      key: 'defaultZoom',
      section: 'pages',
      title: 'Page zoom',
      description: 'How big web pages show. Ctrl + and Ctrl − change it for the site you are on.',
      control: <Select label="Page zoom" value={prefs.defaultZoom} options={ZOOM_LEVELS.map((z) => [z, `${z}%`])} onChange={set('defaultZoom')} />
    },
    { section: 'pages', title: 'Sites with their own zoom', wide: true, control: <ZoomList /> },
    { key: 'spellcheck', section: 'pages', title: 'Check spelling', description: 'Underlines misspelled words in text boxes on web pages.', control: <Switch value={prefs.spellcheck} onChange={set('spellcheck')} /> },

    {
      key: 'translateTo',
      section: 'pages',
      title: 'Translate to',
      description: 'Right-click a page or selected text to translate it. Google translates: it gets the address of the page, or the text.',
      control: <Select label="Translate to" value={prefs.translateTo} options={[['', `Windows language (${languageName(prefs.translateTo ? navigator.language.split('-')[0] : translateTo())})`], ...LANGUAGES]} onChange={set('translateTo')} />
    },

    // System
    { key: 'hardwareAcceleration', section: 'system', title: 'Use graphics acceleration', description: 'Turn off if pages flicker or show black areas. Applies after a restart.', control: <Switch value={prefs.hardwareAcceleration} onChange={set('hardwareAcceleration')} /> },
    { key: 'smoothScrolling', section: 'system', title: 'Smooth scrolling', description: 'Applies after a restart.', control: <Switch value={prefs.smoothScrolling} onChange={set('smoothScrolling')} /> },

    // Account
    { section: 'account', title: 'Dev Star account', description: 'Keeps your bookmarks, settings, shortcuts and notes the same on every computer. Each profile can have its own account.', wide: true, control: <AccountSettings /> },

    // Profiles
    { section: 'profiles', title: 'Profiles', description: 'Each profile has its own sign-ins (Microsoft, GitHub…), history, bookmarks and settings, in its own window.', wide: true, control: <ProfileList /> },

    // Keys and about
    { section: 'keys', title: 'Shortcuts', description: 'They work while a web page has the keyboard too.', wide: true, control: <ShortcutList /> },
    { section: 'about', title: 'Dev Star', wide: true, control: <About info={info} /> },
    { section: 'about', title: 'Updates', wide: true, control: <UpdateStatus /> },
    { key: 'checkUpdates', section: 'about', title: 'Look for updates by itself', description: 'Once a day: asks GitHub for a newer Dev Star, and the Chrome Web Store for newer versions of your extensions. A dot on the settings button says when there is a new Dev Star.', control: <Switch value={prefs.checkUpdates} onChange={set('checkUpdates')} /> },
    { section: 'about', title: 'Problems', description: 'When something goes wrong, Dev Star writes it to a file on this computer. It is never sent anywhere.', control: <Problems /> }
  ]

  const visible = rows.filter((r) => r.when !== false && SECTIONS.some((s) => s.id === r.section))
  const q = query.trim().toLowerCase()
  const shown = q ? visible.filter((r) => `${r.title} ${r.description ?? ''} ${SECTIONS.find((s) => s.id === r.section)?.label}`.toLowerCase().includes(q)) : visible.filter((r) => r.section === section)
  const changed = (r: RowDef): boolean => !!r.key && !same(prefs[r.key], DEFAULT_PREFS[r.key])

  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Settings sections">
        <label className="settings-search">
          <Icon name="search" size={16} />
          <input value={query} placeholder="Search settings" spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
          {query && (
            <button className="icon-btn ghost" aria-label="Clear search" onClick={() => setQuery('')}>
              <Icon name="close" size={14} />
            </button>
          )}
        </label>
        {SECTIONS.map((s) => {
          const count = visible.filter((r) => r.section === s.id && changed(r)).length
          return (
            <button
              key={s.id}
              className={`settings-nav-item ${!q && section === s.id ? 'on' : ''}`}
              onClick={() => {
                setQuery('')
                setSection(s.id)
              }}
            >
              <Icon name={s.icon} size={17} />
              <span>{s.label}</span>
              {count > 0 && <span className="settings-changed-count" title={`${count} changed`}>{count}</span>}
            </button>
          )
        })}
        <p className="settings-nav-foot muted">Changes save at once.</p>
      </nav>
      <div className="settings-body">
        <div className="settings-page">
          <h1 className="settings-heading">{q ? `Results for “${query.trim()}”` : SECTIONS.find((s) => s.id === section)?.label}</h1>
          {restart && (section === 'system' || q) && (
            <div className="settings-notice">
              <Icon name="restart_alt" size={18} />
              <span>Restart Dev Star to apply the system settings.</span>
              <button className="btn small-btn" onClick={() => window.sonico.app.relaunch()}>
                Restart now
              </button>
            </div>
          )}
          {!shown.length && <p className="settings-desc settings-empty">No setting matches.</p>}
          {shown.map((r) => (
            <div key={`${r.section}-${r.title}`} className={`settings-row ${r.wide ? 'wide' : ''} ${changed(r) ? 'changed' : ''}`}>
              <div className="settings-text">
                <div className="settings-title">
                  {q && <span className="settings-crumb">{SECTIONS.find((s) => s.id === r.section)?.label} ›</span>}
                  {r.title}
                  {changed(r) && (
                    <button className="settings-reset" title="Back to the default" onClick={() => void reset([r.key!])}>
                      <Icon name="undo" size={12} />
                      Reset
                    </button>
                  )}
                </div>
                {r.description && <p className="settings-desc">{r.description}</p>}
              </div>
              {r.control && <div className="settings-control">{r.control}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** A typed address as a web address, or null. */
function webAddress(text: string): string | null {
  const url = toUrl(text, '%s')
  return url && isWebUrl(url) && !isInternal(url) ? url : null
}

/* ---------------- Controls (as in Sonico IDE) ---------------- */

export function Switch({ value, onChange }: { value: boolean; onChange(v: boolean): void }): React.JSX.Element {
  return (
    <button role="switch" aria-checked={value} className={`switch ${value ? 'on' : ''}`} onClick={() => onChange(!value)}>
      <span />
    </button>
  )
}

function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string][]; onChange(v: T): void }): React.JSX.Element {
  return (
    <div className="segmented settings-segmented" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={String(v)} role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

function Select<T extends string | number>({ value, options, onChange, label = 'Choose' }: { value: T; options: [T, string][]; onChange(v: T): void; label?: string }): React.JSX.Element {
  return <Dropdown className="settings-select" label={label} value={value} options={options.map(([v, text]) => ({ value: v, label: text }))} onChange={onChange} />
}

function RadioList<T extends string>({ value, options, onChange }: { value: T; options: [T, string, string][]; onChange(v: T): void }): React.JSX.Element {
  return (
    <div className="radio-list" role="radiogroup">
      {options.map(([v, label, hint]) => (
        <button key={v} role="radio" aria-checked={v === value} className={`radio-row ${v === value ? 'on' : ''}`} onClick={() => onChange(v)}>
          <span className="radio-dot" />
          <span className="radio-text">
            <span>{label}</span>
            <span className="settings-desc">{hint}</span>
          </span>
        </button>
      ))}
    </div>
  )
}

/** A text box that saves on Enter or when you leave it; `check` cleans the text or refuses it (null). */
function TextInput({ value, placeholder, mono, check, error, onChange }: { value: string; placeholder?: string; mono?: boolean; check(text: string): string | null; error: string; onChange(v: string): void }): React.JSX.Element {
  const [text, setText] = useState(value)
  const [bad, setBad] = useState(false)
  useEffect(() => setText(value), [value])
  const commit = (): void => {
    const clean = check(text.trim())
    setBad(clean === null)
    if (clean === null) return
    setText(clean)
    if (clean !== value) onChange(clean)
  }
  return (
    <div className="text-setting">
      <input
        className={`settings-input ${mono ? 'mono' : ''} ${bad ? 'bad' : ''}`}
        value={text}
        placeholder={placeholder}
        spellCheck={false}
        onChange={(e) => (setText(e.target.value), setBad(false))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') (setText(value), setBad(false))
        }}
      />
      {bad && <span className="settings-error">{error}</span>}
    </div>
  )
}

/** The pages to open on startup: add, remove, or take the open tabs. */
function PageList({ value, onChange }: { value: string[]; onChange(v: string[]): void }): React.JSX.Element {
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const add = (): void => {
    const url = webAddress(text)
    if (!url) return setBad(true)
    if (!value.includes(url)) onChange([...value, url])
    setText('')
  }
  const useOpen = (): void => {
    const urls = useBrowser.getState().tabs.map((t) => t.url).filter((u) => isWebUrl(u))
    onChange([...new Set(urls)].slice(0, 20))
  }
  return (
    <div className="page-list">
      {value.map((url) => (
        <div key={url} className="page-list-row">
          <Icon name="public" size={15} className="muted" />
          <span className="ellipsis mono">{url}</span>
          <button className="icon-btn tiny ghost" aria-label={`Remove ${url}`} onClick={() => onChange(value.filter((u) => u !== url))}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      <div className="page-list-add">
        <input
          className={`settings-input mono ${bad ? 'bad' : ''}`}
          value={text}
          placeholder="Add a page, e.g. example.com"
          spellCheck={false}
          onChange={(e) => (setText(e.target.value), setBad(false))}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button className="btn small-btn" disabled={!text.trim()} onClick={add}>
          Add
        </button>
        <button className="btn small-btn" onClick={useOpen}>
          Use open tabs
        </button>
      </div>
      {bad && <span className="settings-error">That is not a web address</span>}
    </div>
  )
}

/** Theme cards: a small drawing of the browser in each theme. */
function ThemePicker({ value, onChange }: { value: Prefs['theme']; onChange(v: Prefs['theme']): void }): React.JSX.Element {
  const systemDark = usePrefs((s) => s.systemDark)
  const card = (id: Prefs['theme'], name: string, description: string, preview: ReactNode): React.JSX.Element => (
    <button key={id} role="radio" aria-checked={value === id} className={`theme-card ${value === id ? 'on' : ''}`} onClick={() => onChange(id)}>
      {preview}
      <span className="theme-card-name">
        {name}
        {value === id && <Icon name="check_circle" size={15} />}
      </span>
      <span className="theme-card-desc">{description}</span>
    </button>
  )
  return (
    <div className="theme-grid" role="radiogroup" aria-label="Color theme">
      {THEMES.map((t) => card(t.id, t.name, t.description, <ThemePreview colors={t.preview} />))}
      {card(
        'system',
        'Match Windows',
        `Light or dark with your Windows setting (now ${systemDark ? 'dark' : 'light'}).`,
        <div className="theme-split">
          <ThemePreview colors={THEMES[0].preview} />
          <ThemePreview colors={THEMES[1].preview} />
        </div>
      )}
    </div>
  )
}

function ThemePreview({ colors: [window, side, card, line, ink] }: { colors: [string, string, string, string, string] }): React.JSX.Element {
  return (
    <div className="theme-preview" style={{ background: window }} aria-hidden="true">
      <div className="tp-bar">
        <i style={{ background: ink, width: 18 }} />
        <i style={{ background: side, flex: 1, boxShadow: `inset 0 0 0 1px ${line}` }} />
      </div>
      <div className="tp-page" style={{ background: card, borderColor: line }}>
        <i style={{ background: line, width: '70%' }} />
        <i style={{ background: line, width: '45%' }} />
        <i style={{ background: line, width: '58%' }} />
        <b style={{ background: ink }} />
      </div>
    </div>
  )
}

const LAYOUTS: { id: TabLayout; name: string; description: string }[] = [
  { id: 'compact', name: 'Compact', description: 'One row: tabs in the title bar, the active tab is the address bar.' },
  { id: 'vertical', name: 'Vertical', description: 'Tabs and groups in a side bar; best with many tabs.' },
  { id: 'classic', name: 'Classic', description: 'Address bar on top, tabs in a row below it.' }
]

/** Layout cards with a drawing of each. */
function LayoutPicker({ value, onChange }: { value: TabLayout; onChange(v: TabLayout): void }): React.JSX.Element {
  return (
    <div className="theme-grid layout-grid" role="radiogroup" aria-label="Tab layout">
      {LAYOUTS.map((l) => (
        <button key={l.id} role="radio" aria-checked={value === l.id} className={`theme-card ${value === l.id ? 'on' : ''}`} onClick={() => onChange(l.id)}>
          <div className={`layout-preview lp-${l.id}`} aria-hidden="true">
            {l.id === 'compact' && (
              <div className="lp-row">
                <i className="lp-tab" />
                <i className="lp-tab lp-active lp-wide" />
                <i className="lp-tab" />
              </div>
            )}
            {l.id !== 'compact' && (
              <div className="lp-row">
                <i className="lp-address" />
              </div>
            )}
            <div className="lp-body">
              {l.id === 'vertical' && (
                <div className="lp-side">
                  <i className="lp-active" />
                  <i />
                  <i />
                  <i />
                </div>
              )}
              <div className="lp-page">
                {l.id === 'classic' && (
                  <div className="lp-tabs">
                    <i className="lp-active" />
                    <i />
                    <i />
                  </div>
                )}
              </div>
            </div>
          </div>
          <span className="theme-card-name">
            {l.name}
            {value === l.id && <Icon name="check_circle" size={15} />}
          </span>
          <span className="theme-card-desc">{l.description}</span>
        </button>
      ))}
    </div>
  )
}

function ClearData(): React.JSX.Element {
  const [what, setWhat] = useState({ history: false, cookies: true, cache: true, closed: true, passwords: false, forms: false })
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const box = (key: keyof typeof what, label: string): React.JSX.Element => (
    <label className="check-row">
      <input type="checkbox" checked={what[key]} onChange={(e) => (setWhat({ ...what, [key]: e.target.checked }), setState('idle'))} />
      {label}
    </label>
  )
  const clear = async (): Promise<void> => {
    setState('busy')
    await window.sonico.browser.clearData({ cookies: what.cookies, cache: what.cache, history: what.history, passwords: what.passwords, forms: what.forms })
    if (what.closed) useBrowser.getState().clearClosed()
    setState('done')
  }
  return (
    <div className="clear-data">
      {box('history', 'Browsing history')}
      {box('cookies', 'Cookies and site data')}
      {box('cache', 'Cached images and files')}
      {box('closed', 'Recently closed tabs')}
      {box('forms', 'What you typed in forms')}
      {box('passwords', 'Saved passwords')}
      <div className="clear-data-actions">
        <button className="btn small-btn danger" disabled={state === 'busy' || !Object.values(what).some(Boolean)} onClick={() => void clear()}>
          <Icon name="delete" size={16} />
          {state === 'busy' ? 'Clearing…' : 'Clear data'}
        </button>
        {state === 'done' && (
          <span className="ok-text">
            <Icon name="check" size={15} /> Cleared
          </span>
        )}
      </div>
    </div>
  )
}

function ClearHistory(): React.JSX.Element {
  const [state, setState] = useState<'idle' | 'confirm' | 'done'>('idle')
  if (state === 'done')
    return (
      <span className="ok-text">
        <Icon name="check" size={15} /> Cleared
      </span>
    )
  if (state === 'confirm')
    return (
      <div className="about-actions">
        <button className="btn small-btn danger" onClick={() => void window.sonico.history.clear().then(() => setState('done'))}>
          Clear history
        </button>
        <button className="btn small-btn" onClick={() => setState('idle')}>
          Cancel
        </button>
      </div>
    )
  return (
    <button className="btn small-btn" onClick={() => setState('confirm')}>
      <Icon name="delete" size={16} />
      Clear…
    </button>
  )
}

function ShortcutList(): React.JSX.Element {
  return (
    <div className="shortcut-list">
      {SHORTCUTS.map(([keys, label]) => (
        <div key={label} className="shortcut-row">
          <span className="spacer">{label}</span>
          <kbd>{keys}</kbd>
        </div>
      ))}
    </div>
  )
}

function About({ info }: { info: AppInfo | null }): React.JSX.Element {
  const reset = usePrefs((s) => s.reset)
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="about">
      <div className="about-head">
        <Logo size={44} />
        <div>
          <div className="settings-title">Dev Star {info?.version}</div>
          <div className="settings-desc mono">
            Chromium {info?.chrome} (WebView2)
          </div>
        </div>
      </div>
      <div className="about-actions">
        {confirm ? (
          <>
            <span className="settings-desc">Every setting goes back to its default.</span>
            <button className="btn small-btn danger" onClick={() => (void reset(), setConfirm(false))}>
              Reset all settings
            </button>
            <button className="btn small-btn" onClick={() => setConfirm(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn small-btn" onClick={() => setConfirm(true)}>
            <Icon name="settings_backup_restore" size={16} />
            Reset all settings…
          </button>
        )}
      </div>
    </div>
  )
}

/** Host names: add and remove. */
function HostList({ value, onChange }: { value: string[]; onChange(v: string[]): void }): React.JSX.Element {
  const [text, setText] = useState('')
  const add = (): void => {
    const host = text.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '').toLowerCase()
    if (!/^[a-z0-9.-]+(:\d+)?$/.test(host)) return
    onChange([...new Set([...value, host])])
    setText('')
  }
  return (
    <div className="page-list">
      {value.map((h) => (
        <div key={h} className="page-list-row">
          <Icon name="public" size={15} className="muted" />
          <span className="ellipsis mono">{h}</span>
          <button className="icon-btn tiny ghost" aria-label={`Remove ${h}`} onClick={() => onChange(value.filter((x) => x !== h))}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      <div className="page-list-add">
        <input className="settings-input mono" value={text} placeholder="example.com" spellCheck={false} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button className="btn small-btn" disabled={!text.trim()} onClick={add}>
          Add
        </button>
      </div>
    </div>
  )
}

const KIND_LABEL: Record<PermissionKind, string> = { camera: 'Camera', microphone: 'Microphone', location: 'Location', notifications: 'Notifications' }

function SitePermissionList(): React.JSX.Element {
  const [sites, setSites] = useState<SitePermissions | null>(null)
  useEffect(() => void window.sonico.permissions.sites().then(setSites), [])
  const entries = Object.entries(sites ?? {})
  if (!entries.length) return <span className="settings-desc">No site has a decision of its own yet.</span>
  return (
    <div className="page-list">
      {entries.map(([origin, kinds]) => (
        <div key={origin} className="page-list-row">
          <span className="ellipsis mono">{origin.replace(/^https?:\/\//, '')}</span>
          {(Object.entries(kinds) as [PermissionKind, 'allow' | 'block'][]).map(([k, v]) => (
            <button key={k} className={`perm-chip ${v}`} title={`Forget: ${KIND_LABEL[k]}`} onClick={() => void window.sonico.permissions.forget(origin, k).then(setSites)}>
              {KIND_LABEL[k]}: {v === 'allow' ? 'Allowed' : 'Blocked'}
              <Icon name="close" size={12} />
            </button>
          ))}
          <button className="icon-btn tiny ghost" aria-label={`Forget ${origin}`} title="Forget this site" onClick={() => void window.sonico.permissions.forget(origin).then(setSites)}>
            <Icon name="delete" size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

function ZoomList(): React.JSX.Element {
  const sites = useZoom((s) => s.sites)
  const entries = Object.entries(sites)
  if (!entries.length) return <span className="settings-desc">None. Zoom a page with Ctrl + or Ctrl − (or Ctrl and the mouse wheel) to give its site a zoom of its own.</span>
  return (
    <div className="page-list">
      {entries.map(([site, zoom]) => (
        <div key={site} className="page-list-row">
          <span className="ellipsis mono">{site}</span>
          <span className="mono small muted">{zoom}%</span>
          <button className="icon-btn tiny ghost" aria-label={`Reset zoom of ${site}`} title="Back to the default zoom" onClick={() => forgetZoom(site)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

/** Bookmarks and history from Chrome, Edge or Brave on this computer. */
function Importer(): React.JSX.Element {
  const [sources, setSources] = useState<ImportSource[] | null>(null)
  const [what, setWhat] = useState({ bookmarks: true, history: true })
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<string>('')
  useEffect(() => void window.sonico.importer.sources().then(setSources), [])
  if (!sources) return <span className="settings-desc">Looking for browsers…</span>
  if (!sources.length) return <span className="settings-desc">No Chrome, Edge or Brave profile found on this computer.</span>
  const run = async (src: ImportSource): Promise<void> => {
    setBusy(src.id)
    setDone('')
    try {
      const r = await window.sonico.importer.run(src.id, what)
      setDone(`From ${src.name}: ${r.bookmarks} bookmarks and ${r.history.toLocaleString()} visits added.`)
    } catch {
      setDone(`Could not read ${src.name}'s data.`)
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="clear-data">
      <label className="check-row">
        <input type="checkbox" checked={what.bookmarks} onChange={(e) => setWhat({ ...what, bookmarks: e.target.checked })} />
        Bookmarks
      </label>
      <label className="check-row">
        <input type="checkbox" checked={what.history} onChange={(e) => setWhat({ ...what, history: e.target.checked })} />
        History (up to 20,000 visits)
      </label>
      {sources.map((src) => (
        <div key={src.id} className="page-list-row">
          <Icon name="public" size={15} className="muted" />
          <span className="ellipsis">{src.name}</span>
          <span className="muted small mono">
            {src.bookmarks} bookmarks · {src.history.toLocaleString()} visits
          </span>
          <button className="btn small-btn" disabled={!!busy || !(what.bookmarks || what.history)} onClick={() => void run(src)}>
            {busy === src.id ? 'Importing…' : 'Import'}
          </button>
        </div>
      ))}
      {done && (
        <span className="ok-text">
          <Icon name="check" size={15} /> {done}
        </span>
      )}
    </div>
  )
}
