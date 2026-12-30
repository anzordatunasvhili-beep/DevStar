import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import 'material-symbols/outlined.css'
import './styles.css'
import './tools.css'
import { usePrefs } from './prefs'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

const root = createRoot(document.getElementById('root')!)

// The same page is the browser or, with #picker, the "Who's using Dev Star?" window, or with
// #office the window of Dev Star Office. Each loads only its own code: the browser's stores talk to a profile.
if (location.hash === '#office') {
  void Promise.all([import('./components/OfficeWindow'), import('./store')]).then(([{ OfficeWindow }, { useBrowser }]) => {
    root.render(
      <StrictMode>
        <OfficeWindow />
      </StrictMode>
    )
    Object.assign(window, { __sonico: { browser: useBrowser, prefs: usePrefs } })
  })
} else if (location.hash === '#picker') {
  void import('./components/Profiles').then(({ ProfilePicker }) =>
    root.render(
      <StrictMode>
        <ProfilePicker />
      </StrictMode>
    )
  )
} else {
  void Promise.all([import('./App'), import('./store'), import('./tools'), import('./account'), import('./updates')]).then(([{ App }, { useBrowser }, { useTools }, { startSync, syncNow, useAccount }, { startUpdates, useUpdates }]) => {
    startSync()
    startUpdates()
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    )
    // For development checks (SONICO_SMOKE_JS): the stores, from the app's own page only. Web pages run in isolated webviews.
    Object.assign(window, { __sonico: { browser: useBrowser, prefs: usePrefs, tools: useTools, account: useAccount, updates: useUpdates, syncNow } })
  })
}
