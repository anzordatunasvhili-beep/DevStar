/*
 * Functions that run inside a web page (see inPage in tools.ts). Each is sent as
 * text, so it must stand alone: no imports, nothing else from this file. What they
 * return comes from the page, so the window only ever shows it as text.
 */

// The page's own objects: their shape is up to the page and its framework.
type Any = any

/* ---------------- Components ---------------- */

export interface Field {
  key: string
  value: string
  kind: 'input' | 'state'
  /** It can be changed from the panel (plain values of Angular and Vue). */
  editable: boolean
}

export interface PickedComponent {
  name: string
  fields: Field[]
}

export interface Picked {
  framework: string
  note: string
  /** From the component clicked up to the root. */
  chain: PickedComponent[]
  tag: string
  selectors: { label: string; code: string }[]
}

/** Which framework made the page, its version, and whether it is a development build. */
export function detectFramework(): { name: string; version: string; dev: boolean } | null {
  const w = window as Any
  const ng = document.querySelector('[ng-version]')
  if (ng) return { name: 'Angular', version: ng.getAttribute('ng-version') ?? '', dev: typeof w.ng?.getComponent === 'function' }
  for (const el of document.querySelectorAll('body, body *')) {
    const vue = (el as Any).__vue_app__
    if (vue) return { name: 'Vue', version: String(vue.version ?? ''), dev: !!(el as Any)._vnode?.component?.type?.__file }
    const key = Object.keys(el).find((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'))
    if (key) return { name: 'React', version: String(w.React?.version ?? ''), dev: '_debugOwner' in ((el as Any)[key] ?? {}) }
  }
  return null
}

/** Lets the person click an element, then describes the components around it. Resolves null on Escape or when stopped. */
export function pickComponent(): Promise<Picked | null> {
  const w = window as Any
  w.__devstarPick?.(null)

  const show = (v: Any, depth = 0): string => {
    if (v === null || v === undefined) return String(v)
    if (typeof v === 'string') return JSON.stringify(v.length > 300 ? v.slice(0, 300) + '…' : v)
    if (typeof v === 'function') {
      // An Angular signal shows its value.
      if (Object.getOwnPropertySymbols(v).some((s) => s.description === 'SIGNAL')) {
        try {
          return `signal(${show(v(), depth)})`
        } catch {
          return 'signal'
        }
      }
      return `ƒ ${v.name || ''}`
    }
    if (typeof v !== 'object') return String(v)
    if (v instanceof Element) return `<${v.tagName.toLowerCase()}>`
    if (v instanceof Date) return v.toISOString()
    if (Array.isArray(v)) return depth > 1 ? `Array(${v.length})` : `[${v.slice(0, 20).map((x) => show(x, depth + 1)).join(', ')}${v.length > 20 ? ', …' : ''}]`
    const name = v.constructor?.name
    if (depth > 1 || (name && name !== 'Object')) {
      if (name === 'BehaviorSubject') return `BehaviorSubject(${show(v._value, depth + 1)})`
      return name && name !== 'Object' ? `${name} {…}` : '{…}'
    }
    const keys = Object.keys(v)
    const part = (k: string): string => {
      try {
        return `${k}: ${show(v[k], depth + 1)}`
      } catch {
        return k
      }
    }
    return `{${keys.slice(0, 20).map(part).join(', ')}${keys.length > 20 ? ', …' : ''}}`
  }

  const plain = (v: Any): boolean => v === null || ['string', 'number', 'boolean'].includes(typeof v)
  const fields = (o: Any, kind: 'input' | 'state', editable: boolean, skip = /^(__|ɵ)/): Field[] =>
    !o || typeof o !== 'object'
      ? []
      : Object.keys(o)
          .filter((k) => !skip.test(k))
          .slice(0, 80)
          .map((key) => {
            try {
              return { key, value: show(o[key]), kind, editable: editable && plain(o[key]) }
            } catch {
              return { key, value: '(cannot be read)', kind, editable: false }
            }
          })

  const fiberOf = (el: Any): Any => {
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
    return key ? el[key] : null
  }
  const ngName = (o: Any): string => o.constructor.name.replace(/^_/, '')
  const reactName = (t: Any): string => (typeof t === 'function' ? t.displayName || t.name : t?.displayName || t?.render?.name || t?.type?.name) || ''
  const vueName = (i: Any): string => i.type?.name || i.type?.__name || i.type?.__file?.split(/[\\/]/).pop()?.replace('.vue', '') || 'Component'

  const describe = (start: Element): Picked => {
    const chain: PickedComponent[] = []
    // What setField changes, in step with `chain`.
    const targets: Any[] = []
    let framework = ''
    let note = ''
    if (typeof w.ng?.getComponent === 'function') {
      framework = 'Angular'
      for (const d of w.ng.getDirectives?.(start) ?? []) {
        chain.push({ name: `${ngName(d)} (directive)`, fields: fields(d, 'state', true) })
        targets.push({ kind: 'ng', o: d, host: start })
      }
      for (let el: Element | null = start; el; el = el.parentElement) {
        const c = w.ng.getComponent(el)
        if (!c) continue
        chain.push({ name: ngName(c), fields: fields(c, 'state', true) })
        targets.push({ kind: 'ng', o: c })
      }
    } else if (document.querySelector('[ng-version]')) {
      framework = 'Angular'
      note = 'This is a production build: Angular hides its components there. Run the app with ng serve to see them.'
    }
    if (!framework) {
      for (let el: Any = start; el && !framework; el = el.parentElement) {
        let i = el.__vueParentComponent
        if (i) framework = 'Vue'
        for (; i; i = i.parent) {
          chain.push({
            name: vueName(i),
            fields: [...fields(i.props, 'input', false), ...fields(i.setupState, 'state', true), ...fields(i.data, 'state', true)]
          })
          targets.push({ kind: 'vue', o: i })
        }
      }
    }
    if (!framework) {
      let f: Any = null
      for (let el: Element | null = start; el && !f; el = el.parentElement) f = fiberOf(el)
      if (f) framework = 'React'
      for (; f; f = f.return) {
        const name = f.type && typeof f.type !== 'string' && typeof f.type !== 'symbol' ? reactName(f.type) : ''
        if (!name) continue
        const state: Field[] = []
        if (f.stateNode?.state) state.push(...fields(f.stateNode.state, 'state', false))
        else {
          // Hooks with a queue hold state (useState, useReducer).
          let n = 0
          for (let h = f.memoizedState; h && typeof h === 'object' && 'next' in h && n < 40; h = h.next) {
            if (h.queue) state.push({ key: `state ${++n}`, value: show(h.memoizedState), kind: 'state', editable: false })
          }
        }
        chain.push({ name, fields: [...fields(f.memoizedProps, 'input', false, /^children$/), ...state] })
        targets.push(null)
      }
      if (framework && chain.length && chain.every((c) => c.name.length < 3)) note = 'This is a production build, so component names are shortened.'
    }
    w.__devstarTargets = targets

    // Ways to find the element in a test, the steadiest first.
    const q = (s: string): string => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    const el = start.closest('button, a, input, select, textarea, [role], [data-testid], [data-test], [data-cy]') ?? start
    const selectors: Picked['selectors'] = []
    for (const attr of ['data-testid', 'data-test', 'data-cy']) {
      const v = el.getAttribute(attr)
      if (!v) continue
      selectors.push({ label: 'Playwright', code: attr === 'data-testid' ? `page.getByTestId('${q(v)}')` : `page.locator('[${attr}="${q(v)}"]')` })
      selectors.push({ label: 'Cypress', code: `cy.get('[${attr}="${q(v)}"]')` })
    }
    const text = (el.getAttribute('aria-label') || (el as HTMLElement).innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60)
    const role = el.getAttribute('role') || ({ BUTTON: 'button', A: 'link' } as Any)[el.tagName]
    if (role && text) selectors.push({ label: 'Playwright', code: `page.getByRole('${q(role)}', { name: '${q(text)}' })` })
    const label = (el as HTMLInputElement).labels?.[0]?.innerText.trim()
    if (label) selectors.push({ label: 'Playwright', code: `page.getByLabel('${q(label)}')` })
    const path: string[] = []
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      if (e.id) {
        path.unshift(`#${CSS.escape(e.id)}`)
        break
      }
      const tag = e.tagName
      const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === tag) : []
      path.unshift(tag.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''))
    }
    selectors.push({ label: 'CSS', code: path.join(' > ') })
    return { framework, note, chain: chain.slice(0, 40), tag: (start.cloneNode(false) as Element).outerHTML.slice(0, 400), selectors }
  }

  const nameAt = (el: Element): string => {
    if (typeof w.ng?.getComponent === 'function') {
      const c = w.ng.getComponent(el) ?? w.ng.getOwningComponent(el)
      if (c) return ngName(c)
    }
    const i = (el as Any).__vueParentComponent
    if (i) return vueName(i)
    for (let f = fiberOf(el); f; f = f.return) if (f.type && typeof f.type !== 'string' && reactName(f.type)) return reactName(f.type)
    return el.tagName.toLowerCase()
  }

  return new Promise((resolve) => {
    const box = document.createElement('div')
    box.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #1a73e8;background:rgba(26,115,232,.12);border-radius:3px;left:-99px;box-sizing:border-box'
    const tip = document.createElement('div')
    tip.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:#111;color:#fff;font:600 12px/1 system-ui;padding:6px 8px;border-radius:6px;left:-999px;white-space:nowrap'
    document.documentElement.append(box, tip)
    const at = (e: MouseEvent): Element | null => (e.composedPath()[0] instanceof Element ? (e.composedPath()[0] as Element) : null)
    const move = (e: MouseEvent): void => {
      const el = at(e)
      if (!el) return
      const r = el.getBoundingClientRect()
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
      tip.textContent = nameAt(el)
      Object.assign(tip.style, { left: `${Math.max(4, Math.min(r.left, innerWidth - tip.offsetWidth - 4))}px`, top: `${r.top > 30 ? r.top - 28 : Math.min(r.bottom + 4, innerHeight - 30)}px` })
    }
    const stop = (e: Event): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    const click = (e: MouseEvent): void => {
      stop(e)
      const el = at(e)
      done(el ? describe(el) : null)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      stop(e)
      done(null)
    }
    const quiet = ['mousedown', 'mouseup', 'pointerdown', 'pointerup']
    const done = (v: Picked | null): void => {
      box.remove()
      tip.remove()
      removeEventListener('mousemove', move, true)
      removeEventListener('click', click, true)
      removeEventListener('keydown', key, true)
      for (const n of quiet) removeEventListener(n, stop, true)
      w.__devstarPick = null
      resolve(v)
    }
    w.__devstarPick = done
    addEventListener('mousemove', move, true)
    addEventListener('click', click, true)
    addEventListener('keydown', key, true)
    for (const n of quiet) addEventListener(n, stop, true)
  })
}

export function stopPicking(): void {
  ;(window as Any).__devstarPick?.(null)
}

/** Changes a plain value of a picked component and lets the framework draw it again. */
export function setField(component: number, key: string, value: unknown): void {
  const w = window as Any
  const t = w.__devstarTargets?.[component]
  if (t?.kind === 'ng') {
    t.o[key] = value
    w.ng.applyChanges(t.host ? w.ng.getOwningComponent(t.host) : t.o)
  } else if (t?.kind === 'vue') {
    if (t.o.setupState && key in t.o.setupState) t.o.setupState[key] = value
    else t.o.data[key] = value
  }
}

/* ---------------- Page check ---------------- */

export interface Issue {
  area: 'Accessibility' | 'SEO' | 'Page'
  serious: boolean
  text: string
  /** How many elements; they can be shown on the page. */
  count: number
}

export interface PageReport {
  issues: Issue[]
  speed: { label: string; value: string; rating: 'good' | 'ok' | 'bad' | '' }[]
  links: string[]
}

export async function checkPage(): Promise<PageReport> {
  const issues: Issue[] = []
  const found: Element[][] = []
  const add = (area: Issue['area'], serious: boolean, text: string, els: Element[] | boolean): void => {
    if (els === false || (Array.isArray(els) && !els.length)) return
    issues.push({ area, serious, text, count: Array.isArray(els) ? els.length : 0 })
    found.push(Array.isArray(els) ? els : [])
  }
  const all = <T extends Element>(s: string): T[] => [...document.querySelectorAll<T>(s)]
  const visible = (el: Element): boolean => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const named = (el: Element): boolean =>
    !!(
      el.getAttribute('aria-label')?.trim() ||
      el.getAttribute('title')?.trim() ||
      (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).some((id) => id && document.getElementById(id)?.textContent?.trim()) ||
      el.textContent?.trim() ||
      el.querySelector('img[alt]:not([alt=""]), [aria-label]')
    )

  // Accessibility
  add('Accessibility', true, 'Images without alt text', all('img:not([alt])').filter(visible))
  add('Accessibility', true, 'Buttons without a name', all('button, [role=button]').filter((e) => visible(e) && !named(e)))
  add('Accessibility', true, 'Links without a name', all('a[href]').filter((e) => visible(e) && !named(e)))
  const fields = all<HTMLInputElement>('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea')
  add('Accessibility', true, 'Form fields without a label', fields.filter((e) => visible(e) && !e.labels?.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby') && !e.title))
  add('Accessibility', true, 'The page has no language (<html lang>)', !document.documentElement.lang)
  const ids = new Map<string, Element[]>()
  for (const e of all('[id]')) ids.set(e.id, [...(ids.get(e.id) ?? []), e])
  add('Accessibility', false, 'Elements that share an id', [...ids.values()].filter((l) => l.length > 1).flat())
  let level = 0
  const skipping = all('h1,h2,h3,h4,h5,h6').filter((h) => {
    const n = Number(h.tagName[1])
    const skips = level > 0 && n > level + 1
    level = n
    return skips
  })
  add('Accessibility', false, 'Headings that skip a level', skipping)
  add('Accessibility', false, 'Clickable elements the keyboard cannot reach', all('[onclick]:not(a):not(button):not(input):not([tabindex]):not([role])').filter(visible))

  // Text contrast (WCAG AA), where the background is a plain colour.
  const rgb = (c: string): number[] | null => {
    const m = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(c)
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null
  }
  const lum = (c: number[]): number => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const background = (e: Element): number[] | null => {
    for (let p: Element | null = e; p; p = p.parentElement) {
      const s = getComputedStyle(p)
      const c = rgb(s.backgroundColor)
      if (s.backgroundImage !== 'none' || !c || (c[3] > 0 && c[3] < 1)) return null
      if (c[3] === 1) return c
    }
    return [255, 255, 255, 1]
  }
  const low = all('body *')
    .slice(0, 4000)
    .filter((e) => {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) || !visible(e)) return false
      const s = getComputedStyle(e)
      const fg = rgb(s.color)
      const bg = fg && fg[3] === 1 ? background(e) : null
      if (!fg || !bg) return false
      const [a, b] = [lum(fg), lum(bg)]
      const size = parseFloat(s.fontSize)
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < (large ? 3 : 4.5)
    })
  add('Accessibility', false, 'Text that is hard to read against its background', low)

  // SEO
  add('SEO', true, 'The page has no title', !document.title.trim())
  add('SEO', false, 'No description (<meta name="description">)', !document.querySelector('meta[name=description]'))
  add('SEO', false, 'No main heading (<h1>)', !document.querySelector('h1'))
  add('SEO', false, 'More than one <h1>', all('h1').length > 1 ? all('h1') : false)
  add('SEO', false, 'No preview for shared links (og:title, og:image)', !document.querySelector('meta[property="og:title"]') || !document.querySelector('meta[property="og:image"]'))

  // The page itself
  const images = all<HTMLImageElement>('img')
  add('Page', true, 'Images that did not load', images.filter((i) => i.complete && !i.naturalWidth && !!i.currentSrc))
  add('Page', true, 'No viewport tag, so phones show the desktop size', !document.querySelector('meta[name=viewport]'))
  const wide = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
  add('Page', true, 'Things wider than the window (it scrolls sideways)', wide ? all('body *').filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && visible(e)).slice(0, 30) : false)
  add('Page', false, 'Images loaded much larger than shown', images.filter((i) => i.naturalWidth > 400 && i.clientWidth > 0 && i.naturalWidth > i.clientWidth * devicePixelRatio * 2.5))
  add('Page', true, 'Loads files over plain http', location.protocol === 'https:' && performance.getEntriesByType('resource').some((r) => r.name.startsWith('http:')))

  // Speed
  const read = (type: string): Promise<Any[]> =>
    new Promise((done) => {
      const list: Any[] = []
      try {
        const o = new PerformanceObserver((l) => list.push(...l.getEntries()))
        o.observe({ type, buffered: true })
        setTimeout(() => {
          o.disconnect()
          done(list)
        }, 150)
      } catch {
        done([])
      }
    })
  const [lcp, shifts] = await Promise.all([read('largest-contentful-paint'), read('layout-shift')])
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  const files = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
  const rate = (v: number, good: number, ok: number): 'good' | 'ok' | 'bad' => (v <= good ? 'good' : v <= ok ? 'ok' : 'bad')
  const time = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)
  const speed: PageReport['speed'] = []
  if (nav) speed.push({ label: 'Server answer', value: time(nav.responseStart), rating: rate(nav.responseStart, 800, 1800) })
  const main = lcp[lcp.length - 1]?.startTime
  if (main) speed.push({ label: 'Main content', value: time(main), rating: rate(main, 2500, 4000) })
  if (nav?.loadEventEnd) speed.push({ label: 'Fully loaded', value: time(nav.loadEventEnd), rating: '' })
  const jumps = shifts.filter((s) => !s.hadRecentInput).reduce((n, s) => n + s.value, 0)
  speed.push({ label: 'Layout jumps', value: jumps.toFixed(2), rating: rate(jumps, 0.1, 0.25) })
  const bytes = files.reduce((n, r) => n + r.transferSize, nav?.transferSize ?? 0)
  speed.push({ label: 'Downloaded', value: bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1000)} kB`, rating: '' })
  const count = document.getElementsByTagName('*').length
  speed.push({ label: 'Elements', value: String(count), rating: rate(count, 1500, 3000) })

  ;(window as Any).__devstarIssues = found
  return { issues, speed, links: [...new Set(all<HTMLAnchorElement>('a[href]').map((a) => a.href.split('#')[0]).filter((h) => /^https?:/.test(h)))] }
}

/** Outlines the elements of an issue (or the links to an address) and scrolls to the first. */
export function showIssue(issue: number | string): void {
  const els: HTMLElement[] =
    typeof issue === 'number' ? ((window as Any).__devstarIssues?.[issue] ?? []) : [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter((a) => a.href.split('#')[0] === issue)
  els[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  const on = { outline: '3px solid #e5484d', outlineOffset: '2px' }
  for (const el of els.slice(0, 100)) el.animate([on, { ...on, offset: 0.85 }, { outline: '3px solid transparent', outlineOffset: '2px' }], 3500)
}

/* ---------------- Forms ---------------- */

export type FillMode = 'valid' | 'long' | 'special' | 'clear' | 'saved'

/**
 * Fills the page's visible fields. With 'saved' it puts back values kept earlier;
 * otherwise the mode picks the test data. Returns how many fields were filled.
 */
export function fillForms(mode: FillMode, saved: Record<string, string | boolean> = {}): number {
  const n = Math.floor(Math.random() * 9000) + 1000
  const set = (el: Any, value: string | boolean): void => {
    if (typeof value === 'boolean') {
      if (el.checked !== value) el.click()
      return
    }
    el.focus()
    // Through the browser's own setter, so React notices the change.
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.blur()
  }
  const now = new Date()
  const iso = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString()
  const byType: Record<string, string> = {
    email: `test.user${n}@example.com`,
    password: 'Test-1234!',
    tel: '+995555123456',
    url: 'https://example.com/',
    date: iso.slice(0, 10),
    'datetime-local': iso.slice(0, 16),
    month: iso.slice(0, 7),
    time: '10:30',
    color: '#1a73e8'
  }
  const byHint: [RegExp, string][] = [
    [/e-?mail/, `test.user${n}@example.com`],
    [/phone|mobile|\btel\b/, '+995555123456'],
    [/first|given/, 'Nino'],
    [/last|family|surname/, 'Testadze'],
    [/user/, `testuser${n}`],
    [/company|organi[sz]ation/, 'Example LLC'],
    [/zip|postal/, '0105'],
    [/city|town/, 'Tbilisi'],
    [/country/, 'Georgia'],
    [/address|street/, '12 Example Street'],
    [/name/, 'Nino Testadze'],
    [/card/, '4242424242424242'],
    [/\bage\b|amount|price|quantity|qty|count/, '42'],
    [/search|query/, 'test']
  ]
  const valid = (el: Any): string => {
    if (byType[el.type]) return byType[el.type]
    if (el.type === 'number' || el.type === 'range') return String(el.min !== '' ? Number(el.min) : Math.min(42, el.max !== '' ? Number(el.max) : 42))
    const hint = `${el.autocomplete} ${el.name} ${el.id} ${el.placeholder} ${el.labels?.[0]?.innerText ?? ''} ${el.getAttribute('aria-label') ?? ''}`.toLowerCase()
    return byHint.find(([r]) => r.test(hint))?.[1] ?? (el instanceof HTMLTextAreaElement ? 'This is a test message written by the form filler.' : `Test ${n}`)
  }

  let filled = 0
  const radios = new Set<string>()
  ;([...document.querySelectorAll('input, select, textarea')] as Any[]).forEach((el, i) => {
    if (el.disabled || el.readOnly || ['hidden', 'submit', 'button', 'reset', 'image', 'file'].includes(el.type) || !el.checkVisibility()) return
    if (mode === 'saved') {
      const key = el.name || el.id || `#${i}`
      const v = saved[el.type === 'radio' ? `${key}=${el.value}` : key]
      if (v === undefined) return
      set(el, v)
    } else if (el.type === 'checkbox') set(el, mode !== 'clear')
    else if (el.type === 'radio') {
      if (mode === 'clear' || radios.has(el.name)) return
      radios.add(el.name)
      set(el, true)
    } else if (el instanceof HTMLSelectElement) {
      const o = mode === 'clear' ? el.options[0] : [...el.options].find((x) => x.value && !x.disabled)
      if (!o) return
      set(el, o.value)
    } else {
      // Typed fields (dates, numbers) only take values of their kind.
      const free = ['text', 'search', 'textarea', 'password'].includes(el.type)
      let v = valid(el)
      if (mode === 'clear') v = ''
      else if (free && mode === 'long') v = 'W'.repeat(el instanceof HTMLTextAreaElement ? 5000 : 500)
      else if (free && mode === 'special') v = `O'Brien "ქართული" <b>&amp;</b> 😀 \\ %20 ; --`
      set(el, el.maxLength > 0 ? v.slice(0, el.maxLength) : v)
    }
    filled++
  })
  return filled
}

/** The values typed in the page's forms, without passwords, card numbers, one-time codes or hidden fields. */
export function readForms(): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {}
  ;([...document.querySelectorAll('input, select, textarea')] as Any[]).forEach((el, i) => {
    if (['hidden', 'password', 'submit', 'button', 'reset', 'image', 'file'].includes(el.type)) return
    if (/^cc-|password|one-time-code/.test(el.autocomplete ?? '') || !el.checkVisibility()) return
    const key = el.name || el.id || `#${i}`
    if (el.type === 'radio') {
      if (el.checked) out[`${key}=${el.value}`] = true
    } else if (el.type === 'checkbox') out[key] = el.checked
    else if (el.value) out[key] = el.value
  })
  return out
}

/* ---------------- Storage ---------------- */

export type StorageKind = 'localStorage' | 'sessionStorage'

export function readStorage(kind: StorageKind): [string, string][] {
  return Object.keys(window[kind])
    .sort()
    .map((k) => [k, window[kind].getItem(k) ?? ''])
}

export function writeStorage(kind: StorageKind, key: string, value: string | null): void {
  if (value === null) window[kind].removeItem(key)
  else window[kind].setItem(key, value)
}

/* ---------------- Text for an AI chat ---------------- */

/** The selected text, or the page's main text, with its title and address. */
export function readText(): string {
  const picked = String(getSelection() ?? '').trim()
  const text = picked || (document.querySelector('main, article') as HTMLElement | null)?.innerText || document.body.innerText
  return `${document.title}\n${location.href}\n\n${text.replace(/\n{3,}/g, '\n\n').slice(0, 30_000)}`
}
