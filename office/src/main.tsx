import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/jetbrains-mono/400.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './theme.css'
import './office.css'

/* Dev Star tells the office its theme in the address (?theme=dark) and later through
   window.devstarTheme; opened some other way it follows Windows' light or dark. */
const THEMES = ['light', 'dark', 'midnight', 'paper']
const dark = matchMedia('(prefers-color-scheme: dark)')
let chosen = new URLSearchParams(location.search).get('theme') ?? 'system'
function applyTheme(): void {
  const theme = THEMES.includes(chosen) ? chosen : dark.matches ? 'dark' : 'light'
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme === 'dark' || theme === 'midnight' ? 'dark' : 'light'
}
applyTheme()
dark.addEventListener('change', applyTheme)
;(window as unknown as { devstarTheme(t: string): void }).devstarTheme = (t: string) => {
  chosen = t
  applyTheme()
}

// Files dropped outside a drop area are not opened by the engine as a page.
addEventListener('dragover', (e) => e.preventDefault())
addEventListener('drop', (e) => e.preventDefault())

createRoot(document.getElementById('root')!).render(<App />)
