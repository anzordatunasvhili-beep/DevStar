import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import 'material-symbols/outlined.css'
import './styles.css'
import { usePrefs } from './prefs'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

const root = createRoot(document.getElementById('root')!)

// The same page is the browser or, with #picker, the "Who's using Dev Star?" window.
// Each loads only its own code: the browser's stores talk to a profile.
if (location.hash === '#picker') {
  void import('./components/Profiles').then(({ ProfilePicker }) =>
    root.render(
      <StrictMode>
        <ProfilePicker />
      </StrictMode>
    )
  )
} else {
  void Promise.all([import('./App'), import('./store')]).then(([{ App }, { useBrowser }]) => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    )
    // For development checks (SONICO_SMOKE_JS): the stores, from the app's own page only. Web pages run in isolated webviews.
    Object.assign(window, { __sonico: { browser: useBrowser, prefs: usePrefs } })
  })
}
