import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import { Home } from './Home'
import { Icon } from './shared/Icon'
import { APP_INFO, FilesLogo, OfficeLogo, type AppId } from './shared/logos'
import { Busy, Button, Modal, Toasts } from './shared/ui'
import { parseRoute, useOffice, type Route } from './state'
import { openHanded } from './open'

const PdfApp = lazy(() => import('./pdf/PdfApp'))
const SheetsApp = lazy(() => import('./sheets/SheetsApp'))
const DocsApp = lazy(() => import('./docs/DocsApp'))
const FilesApp = lazy(() => import('./files/FilesApp'))

const APPS: AppId[] = ['pdf', 'sheets', 'docs']

const pdfTool = (route: Route): string | undefined => (route.app === 'pdf' ? route.tool : undefined)

/**
 * One app that fails stays alone in it: it says what went wrong and can start again, and the other
 * apps keep their work.
 */
class AppGuard extends Component<{ app: AppId; children: ReactNode }, { error: Error | null; run: number }> {
  state: { error: Error | null; run: number } = { error: null, run: 0 }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${APP_INFO[this.props.app].full} stopped:`, error, info.componentStack)
  }

  render(): ReactNode {
    const { error, run } = this.state
    if (!error) return <Suspense key={run} fallback={<Busy text="Opening…" />}>{this.props.children}</Suspense>
    const { full, Logo } = APP_INFO[this.props.app]
    return (
      <div className="app-failed">
        <Logo size={44} />
        <h2>{full} stopped</h2>
        <p className="muted app-failed-why">{error.message || String(error)}</p>
        <p className="muted small">
          {this.props.app === 'pdf' ? 'The files you had added need to be added again.' : 'What you typed is kept on this computer: open it again from the list.'}
        </p>
        <Button kind="primary" icon="restart_alt" onClick={() => this.setState((s) => ({ error: null, run: s.run + 1 }))}>
          Start {full} again
        </Button>
      </div>
    )
  }
}


/** The office: the side bar picks the app; each app stays open once used, with its work. */
export function App(): React.JSX.Element {
  const route = useOffice((s) => s.route)
  const go = useOffice((s) => s.go)
  const [opened, setOpened] = useState<Set<AppId>>(() => new Set(route.app === 'home' || route.app === 'files' ? [] : [route.app]))
  const [about, setAbout] = useState(false)

  useEffect(() => {
    if (route.app !== 'home' && route.app !== 'files' && !opened.has(route.app)) setOpened(new Set([...opened, route.app]))
  }, [route.app, opened])

  // Files Dev Star handed over (from its downloads, or Windows' "Open with"): ?open=<token> when
  // it opens the office, later through window.devstarOpen, with a part of the office to show.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const tokens = params.getAll('open')
    if (tokens.length) {
      params.delete('open')
      const rest = params.toString()
      history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : '') + location.hash)
      void openHanded(tokens, pdfTool(parseRoute(location.hash)))
    }
    ;(window as unknown as { devstarOpen(tokens: string[], route: string): void }).devstarOpen = (more, route) => {
      const asked = route ? parseRoute(route) : null
      if (asked) useOffice.getState().go(asked)
      if (more.length) void openHanded(more, asked ? pdfTool(asked) : undefined)
    }
  }, [])

  // The window's title: the app, and what it has open.
  const named = useOffice((s) => (route.app === 'home' || route.app === 'files' ? undefined : s.named[route.app]))
  useEffect(() => {
    const app = route.app === 'home' ? 'Dev Star Office' : route.app === 'files' ? 'Files — Dev Star Office' : APP_INFO[route.app].full
    document.title = named ? `${named} — ${app}` : app
  }, [route.app, named])

  return (
    <div className="office">
      <nav className="rail" aria-label="Apps">
        <button className={`rail-item rail-home ${route.app === 'home' ? 'on' : ''}`} onClick={() => go({ app: 'home' })} title="Home" aria-current={route.app === 'home' ? 'page' : undefined}>
          <OfficeLogo size={34} />
          <span>Home</span>
        </button>
        <div className="rail-sep" />
        {APPS.map((app) => {
          const { Logo, name } = APP_INFO[app]
          return (
            <button key={app} className={`rail-item ${route.app === app ? 'on' : ''}`} onClick={() => go({ app })} title={APP_INFO[app].full} aria-current={route.app === app ? 'page' : undefined}>
              <Logo size={30} />
              <span>{name}</span>
            </button>
          )
        })}
        <div className="rail-sep" />
        <button className={`rail-item ${route.app === 'files' ? 'on' : ''}`} onClick={() => go({ app: 'files' })} title="Files on this computer" aria-current={route.app === 'files' ? 'page' : undefined}>
          <FilesLogo size={30} />
          <span>Files</span>
        </button>
        <span className="spacer" />
        <button className="rail-item rail-small" onClick={() => setAbout(true)} title="About Dev Star Office">
          <Icon name="info" size={20} />
        </button>
      </nav>

      <main className="stage">
        {route.app === 'home' && <Home />}
        {route.app === 'files' && (
          <section className="app-panel">
            <Suspense fallback={<Busy text="Opening…" />}>
              <FilesApp />
            </Suspense>
          </section>
        )}
        {opened.has('pdf') && (
          <section className="app-panel" hidden={route.app !== 'pdf'}>
            <AppGuard app="pdf">
              <PdfApp />
            </AppGuard>
          </section>
        )}
        {opened.has('sheets') && (
          <section className="app-panel" hidden={route.app !== 'sheets'}>
            <AppGuard app="sheets">
              <SheetsApp visible={route.app === 'sheets'} />
            </AppGuard>
          </section>
        )}
        {opened.has('docs') && (
          <section className="app-panel" hidden={route.app !== 'docs'}>
            <AppGuard app="docs">
              <DocsApp visible={route.app === 'docs'} />
            </AppGuard>
          </section>
        )}
      </main>

      {about && (
        <Modal title="Dev Star Office" icon="info" onClose={() => setAbout(false)} width={480}>
          <div className="about">
            <OfficeLogo size={56} />
            <p>
              <b>PDF</b>, <b>Sheets</b> and <b>Docs</b>, part of Dev Star. Everything happens on this computer: no file is uploaded anywhere.
            </p>
            <p className="muted">
              The OCR tool downloads its language data the first time it is used. Built with PDF.js, pdf-lib, FortuneSheet, Tiptap, docx and Tesseract (open-source).
            </p>
          </div>
        </Modal>
      )}
      <Toasts />
    </div>
  )
}
