import { Readability } from '@mozilla/readability'
import DOMPurify from 'dompurify'
import { useEffect, useRef, useState } from 'react'
import { usePrefs } from '../prefs'
import { useBrowser, type Tab } from '../store'
import { hostOf } from '../url'
import { viewOf } from '../views'
import { Icon } from './Icon'

interface Article {
  title: string
  byline: string
  site: string
  html: string
  minutes: number
}

type Font = 'sans' | 'serif'
const KEY = 'sonico.browser.reader'

function loadLook(): { size: number; font: Font } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { size?: number; font?: Font }
    return { size: v.size && v.size >= 14 && v.size <= 26 ? v.size : 18, font: v.font === 'sans' ? 'sans' : 'serif' }
  } catch {
    return { size: 18, font: 'serif' }
  }
}

/**
 * Reads the article out of a page: the page's HTML is copied into an inert
 * document here (nothing in it runs), Readability picks the article,
 * DOMPurify cleans it, and it shows in a frame where scripts cannot run.
 */
async function extract(tabId: string, url: string): Promise<Article | null> {
  const view = viewOf(tabId)
  if (!view) return null
  const html = await Promise.race([
    view.executeJavaScript('document.documentElement.outerHTML') as Promise<string>,
    new Promise<null>((r) => setTimeout(() => r(null), 8000))
  ])
  if (typeof html !== 'string') return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  // Relative links and pictures are read against the page's own address.
  const base = doc.createElement('base')
  base.href = url
  doc.head.prepend(base)
  const article = new Readability(doc, { charThreshold: 300 }).parse()
  if (!article?.content) return null
  const clean = DOMPurify.sanitize(article.content, {
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta'],
    FORBID_ATTR: ['style', 'srcset']
  })
  const words = (article.textContent ?? '').trim().split(/\s+/).length
  return {
    title: article.title ?? '',
    byline: article.byline ?? '',
    site: article.siteName || hostOf(url),
    html: clean,
    minutes: Math.max(1, Math.round(words / 230))
  }
}

/** The theme's colours, for the article frame. */
function themeColors(): Record<string, string> {
  const cs = getComputedStyle(document.documentElement)
  const v = (name: string): string => cs.getPropertyValue(name).trim()
  return { bg: v('--bg-card'), text: v('--text'), text2: v('--text-2'), muted: v('--text-muted'), border: v('--border'), link: v('--info-fg'), subtle: v('--bg-subtle') }
}

function frameDoc(a: Article, size: number, font: Font): string {
  const c = themeColors()
  const family = font === 'serif' ? `Charter, 'Iowan Old Style', Georgia, Cambria, serif` : `'Segoe UI', system-ui, sans-serif`
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html { background: ${c.bg}; color: ${c.text}; }
body { margin: 0; padding: 56px 24px 96px; font: ${size}px/1.7 ${family}; }
main { max-width: 680px; margin: 0 auto; }
.site { font: 600 12px 'Segoe UI', system-ui, sans-serif; letter-spacing: 0.06em; text-transform: uppercase; color: ${c.muted}; }
h1 { font-size: 1.9em; line-height: 1.2; margin: 10px 0 8px; letter-spacing: -0.01em; }
.meta { font: 13px 'Segoe UI', system-ui, sans-serif; color: ${c.muted}; margin-bottom: 32px; padding-bottom: 20px; border-bottom: 1px solid ${c.border}; }
a { color: ${c.link}; }
img, video, figure { max-width: 100%; height: auto; border-radius: 8px; }
figure { margin: 1.6em 0; } figcaption { font-size: 0.8em; color: ${c.muted}; margin-top: 6px; }
pre, code { font-family: 'JetBrains Mono', Consolas, monospace; font-size: 0.85em; }
pre { background: ${c.subtle}; padding: 14px 16px; border-radius: 8px; overflow: auto; }
blockquote { margin: 1.4em 0; padding-left: 18px; border-left: 3px solid ${c.border}; color: ${c.text2}; }
table { border-collapse: collapse; } td, th { border: 1px solid ${c.border}; padding: 6px 10px; }
</style></head><body><main>
<div class="site">${escapeHtml(a.site)}</div>
<h1>${escapeHtml(a.title)}</h1>
<div class="meta">${a.byline ? `${escapeHtml(a.byline)} · ` : ''}${a.minutes} min read</div>
${a.html}
</main></body></html>`
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Reader view (F9): the article alone, in the theme's colours. */
export function ReaderView({ tab }: { tab: Tab }): React.JSX.Element {
  const [article, setArticle] = useState<Article | null | 'loading'>('loading')
  const [look, setLook] = useState(loadLook)
  const frame = useRef<HTMLIFrameElement>(null)
  // The frame is drawn again in the new colours when the theme changes.
  const theme = usePrefs((s) => `${s.prefs.theme}-${s.systemDark}`)

  useEffect(() => {
    let live = true
    setArticle('loading')
    const run = (): void =>
      void extract(tab.id, tab.url)
        .catch(() => null)
        .then((a) => live && setArticle(a))
    // Wait for the page to finish loading first.
    if (tab.loading) {
      const t = setInterval(() => {
        if (!useBrowser.getState().tabs.find((x) => x.id === tab.id)?.loading) {
          clearInterval(t)
          run()
        }
      }, 300)
      return () => {
        live = false
        clearInterval(t)
      }
    }
    run()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.url])

  useEffect(() => localStorage.setItem(KEY, JSON.stringify(look)), [look])

  // Links open in the tab (Ctrl or middle click: a new tab), not in the frame.
  const onLoad = (): void => {
    const doc = frame.current?.contentDocument
    if (!doc) return
    const open = (e: MouseEvent): void => {
      const a = (e.target as Element | null)?.closest?.('a')
      const href = a?.href
      if (!href) return
      e.preventDefault()
      if (!/^https?:/i.test(href)) return
      const s = useBrowser.getState()
      if (e.ctrlKey || e.button === 1) s.newTab(href, { activate: false, index: s.tabs.findIndex((t) => t.id === tab.id) + 1 })
      else s.navigate(tab.id, href)
    }
    doc.addEventListener('click', open)
    doc.addEventListener('auxclick', open)
  }

  const close = (): void => useBrowser.getState().update(tab.id, { reader: false })

  return (
    <div className="reader">
      <div className="reader-tools">
        <button className="icon-btn tiny ghost" title="Smaller text" aria-label="Smaller text" onClick={() => setLook((l) => ({ ...l, size: Math.max(14, l.size - 1) }))}>
          <Icon name="text_decrease" size={16} />
        </button>
        <button className="icon-btn tiny ghost" title="Larger text" aria-label="Larger text" onClick={() => setLook((l) => ({ ...l, size: Math.min(26, l.size + 1) }))}>
          <Icon name="text_increase" size={16} />
        </button>
        <button className="btn small-btn" onClick={() => setLook((l) => ({ ...l, font: l.font === 'serif' ? 'sans' : 'serif' }))}>
          {look.font === 'serif' ? 'Serif' : 'Sans'}
        </button>
        <button className="btn small-btn" onClick={close} title="Back to the page (F9)">
          <Icon name="close" size={15} />
          Close reader
        </button>
      </div>
      {article === 'loading' ? (
        <div className="page-message">
          <Icon name="progress_activity" size={28} className="spin muted" />
        </div>
      ) : !article ? (
        <div className="page-message">
          <Icon name="chrome_reader_mode" size={32} />
          <div className="page-message-title">No article on this page</div>
          <div className="muted">Reader view works on pages with a main text, like news and blog posts.</div>
          <button className="btn" onClick={close}>
            Back to the page
          </button>
        </div>
      ) : (
        <iframe
          key={`${look.size}-${look.font}-${theme}`}
          ref={frame}
          className="reader-frame"
          title="Reader view"
          // No scripts at all; same origin only so the browser can catch link clicks.
          sandbox="allow-same-origin"
          srcDoc={frameDoc(article, look.size, look.font)}
          onLoad={onLoad}
        />
      )}
    </div>
  )
}
