import JSZip from 'jszip'
import { cssLine, defaultPage, defaultStyles, fontStack, type DocStyles, type PageSetup, type StyleKey, type TextLook } from './model'

/* A Word file as the editor's HTML: paragraphs and headings with their formatting, lists, tables
   with merged cells, pictures, links, page breaks, footnotes, and the page setup. The look of
   Normal and the headings becomes the document's styles; everything else stays on the text. */

export interface Imported {
  html: string
  page: PageSetup
  styles: DocStyles
  notes: string[]
}

/* ---------------- XML helpers ---------------- */

const kids = (el: Element | null | undefined, name?: string): Element[] => (el ? Array.from(el.children).filter((c) => !name || c.localName === name) : [])
const kid = (el: Element | null | undefined, name: string): Element | null => (el ? (Array.from(el.children).find((c) => c.localName === name) ?? null) : null)
function deep(el: Element | null | undefined, name: string): Element | null {
  if (!el) return null
  for (const c of Array.from(el.children)) {
    if (c.localName === name) return c
    const d = deep(c, name)
    if (d) return d
  }
  return null
}
function deepAll(el: Element | null | undefined, name: string, out: Element[] = []): Element[] {
  if (!el) return out
  for (const c of Array.from(el.children)) {
    if (c.localName === name) out.push(c)
    deepAll(c, name, out)
  }
  return out
}
/** An attribute by its local name (w:val, r:id…). */
function at(el: Element | null | undefined, name: string, prefix?: string): string | null {
  if (!el) return null
  for (const a of Array.from(el.attributes)) if (a.localName === name && (!prefix || a.prefix === prefix)) return a.value
  return null
}
const num = (v: string | null): number | undefined => {
  if (v === null || v === '') return undefined
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : undefined
}
const on = (el: Element | null): boolean | undefined => {
  if (!el) return undefined
  const v = at(el, 'val')
  return !(v === '0' || v === 'false' || v === 'off' || v === 'none')
}
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s: string): string => esc(s).replace(/"/g, '&quot;')
const round = (n: number, d = 2): number => Math.round(n * 10 ** d) / 10 ** d

/* ---------------- Formatting ---------------- */

interface RunProps {
  b?: boolean
  i?: boolean
  u?: boolean
  strike?: boolean
  sup?: boolean
  sub?: boolean
  color?: string
  size?: number
  font?: string
  highlight?: string
  caps?: boolean
  hidden?: boolean
}
interface ParaProps {
  align?: string
  before?: number
  after?: number
  /** A multiple, or exact points as "12pt". */
  line?: number | string
  left?: number
  firstLine?: number
  pageBreakBefore?: boolean
  numId?: string
  ilvl?: number
  outline?: number
}
interface StyleDef {
  id: string
  type: string
  name: string
  basedOn?: string
  p: ParaProps
  r: RunProps
}

const HIGHLIGHTS: Record<string, string> = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080',
  darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff'
}

function runProps(rPr: Element | null, theme: { major: string; minor: string }): RunProps {
  const r: RunProps = {}
  if (!rPr) return r
  const set = <K extends keyof RunProps>(k: K, v: RunProps[K] | undefined): void => {
    if (v !== undefined) r[k] = v
  }
  set('b', on(kid(rPr, 'b')))
  set('i', on(kid(rPr, 'i')))
  set('strike', on(kid(rPr, 'strike')) ?? on(kid(rPr, 'dstrike')))
  set('caps', on(kid(rPr, 'caps')))
  set('hidden', on(kid(rPr, 'vanish')))
  const u = kid(rPr, 'u')
  if (u) r.u = at(u, 'val') !== 'none'
  const va = at(kid(rPr, 'vertAlign'), 'val')
  if (va) {
    r.sup = va === 'superscript'
    r.sub = va === 'subscript'
  }
  const color = at(kid(rPr, 'color'), 'val')
  if (color && color !== 'auto' && /^[0-9a-f]{6}$/i.test(color)) r.color = `#${color.toLowerCase()}`
  const sz = num(at(kid(rPr, 'sz'), 'val'))
  if (sz) r.size = sz / 2
  const fonts = kid(rPr, 'rFonts')
  if (fonts) {
    const f = at(fonts, 'ascii') ?? at(fonts, 'hAnsi') ?? at(fonts, 'cs') ?? at(fonts, 'eastAsia')
    const t = at(fonts, 'asciiTheme') ?? at(fonts, 'hAnsiTheme')
    if (f) r.font = f
    else if (t) r.font = t.startsWith('major') ? theme.major : theme.minor
  }
  const hl = at(kid(rPr, 'highlight'), 'val')
  if (hl && hl !== 'none' && HIGHLIGHTS[hl]) r.highlight = HIGHLIGHTS[hl]
  const shd = at(kid(rPr, 'shd'), 'fill')
  if (!r.highlight && shd && shd !== 'auto' && /^[0-9a-f]{6}$/i.test(shd) && shd.toLowerCase() !== 'ffffff') r.highlight = `#${shd.toLowerCase()}`
  return r
}

function paraProps(pPr: Element | null): ParaProps {
  const p: ParaProps = {}
  if (!pPr) return p
  const jc = at(kid(pPr, 'jc'), 'val')
  if (jc) p.align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' || jc === 'distribute' || jc === 'justify' ? 'justify' : 'left'
  const sp = kid(pPr, 'spacing')
  if (sp) {
    const before = num(at(sp, 'before'))
    const after = num(at(sp, 'after'))
    if (before !== undefined) p.before = before / 20
    if (after !== undefined) p.after = after / 20
    if (at(sp, 'beforeAutospacing') === '1') p.before = 14
    if (at(sp, 'afterAutospacing') === '1') p.after = 14
    const line = num(at(sp, 'line'))
    const rule = at(sp, 'lineRule') ?? 'auto'
    if (line) p.line = rule === 'auto' ? round(line / 240) : `${round(line / 20, 1)}pt`
  }
  const ind = kid(pPr, 'ind')
  if (ind) {
    const left = num(at(ind, 'left') ?? at(ind, 'start'))
    if (left !== undefined) p.left = left / 20
    const hanging = num(at(ind, 'hanging'))
    const first = num(at(ind, 'firstLine'))
    if (hanging) p.firstLine = -hanging / 20
    else if (first !== undefined) p.firstLine = first / 20
  }
  const pb = on(kid(pPr, 'pageBreakBefore'))
  if (pb !== undefined) p.pageBreakBefore = pb
  const numPr = kid(pPr, 'numPr')
  if (numPr) {
    const id = at(kid(numPr, 'numId'), 'val')
    if (id !== null) p.numId = id
    const lvl = num(at(kid(numPr, 'ilvl'), 'val'))
    if (lvl !== undefined) p.ilvl = lvl
  }
  const ol = num(at(kid(pPr, 'outlineLvl'), 'val'))
  if (ol !== undefined) p.outline = ol
  return p
}

/* ---------------- Numbering ---------------- */

interface Level {
  fmt: string
  start: number
}
interface Numbering {
  abstract: Map<string, Level[]>
  nums: Map<string, { abs: string; starts: Map<number, number> }>
}

function readNumbering(doc: Document | null): Numbering {
  const n: Numbering = { abstract: new Map(), nums: new Map() }
  if (!doc) return n
  for (const a of kids(doc.documentElement, 'abstractNum')) {
    const levels: Level[] = []
    for (const l of kids(a, 'lvl')) levels[num(at(l, 'ilvl')) ?? levels.length] = { fmt: at(kid(l, 'numFmt'), 'val') ?? 'decimal', start: num(at(kid(l, 'start'), 'val')) ?? 1 }
    n.abstract.set(at(a, 'abstractNumId') ?? '', levels)
  }
  for (const x of kids(doc.documentElement, 'num')) {
    const starts = new Map<number, number>()
    for (const o of kids(x, 'lvlOverride')) {
      const s = num(at(kid(o, 'startOverride'), 'val'))
      if (s !== undefined) starts.set(num(at(o, 'ilvl')) ?? 0, s)
    }
    n.nums.set(at(x, 'numId') ?? '', { abs: at(kid(x, 'abstractNumId'), 'val') ?? '', starts })
  }
  return n
}

const OL_TYPE: Record<string, string | null> = { decimal: null, decimalZero: null, lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' }

/* ---------------- The converter ---------------- */

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp', tif: 'image/tiff', tiff: 'image/tiff' }

export async function docxToEditor(bytes: Uint8Array): Promise<Imported> {
  const zip = await JSZip.loadAsync(bytes)
  const xml = async (path: string): Promise<Document | null> => {
    const f = zip.file(path)
    if (!f) return null
    const doc = new DOMParser().parseFromString(await f.async('string'), 'application/xml')
    return doc.getElementsByTagName('parsererror').length ? null : doc
  }
  const main = await xml('word/document.xml')
  if (!main) throw new Error('This is not a Word document, or it is damaged.')

  const notes: string[] = []
  const note = (s: string): void => {
    if (!notes.includes(s)) notes.push(s)
  }

  // Relationships of a part: id → target.
  const relsOf = async (part: string): Promise<Map<string, { target: string; external: boolean }>> => {
    const dir = part.slice(0, part.lastIndexOf('/') + 1)
    const doc = await xml(`${dir}_rels/${part.slice(dir.length)}.rels`)
    const map = new Map<string, { target: string; external: boolean }>()
    for (const r of kids(doc?.documentElement, 'Relationship')) {
      const external = r.getAttribute('TargetMode') === 'External'
      let target = r.getAttribute('Target') ?? ''
      if (!external) {
        target = target.startsWith('/') ? target.slice(1) : dir + target
        const parts: string[] = []
        for (const s of target.split('/')) s === '..' ? parts.pop() : s !== '.' && parts.push(s)
        target = parts.join('/')
      }
      map.set(r.getAttribute('Id') ?? '', { target, external })
    }
    return map
  }
  const rels = await relsOf('word/document.xml')

  // Theme fonts.
  const themeDoc = await xml('word/theme/theme1.xml')
  const theme = {
    major: at(deep(deep(themeDoc?.documentElement, 'majorFont'), 'latin'), 'typeface') || 'Calibri Light',
    minor: at(deep(deep(themeDoc?.documentElement, 'minorFont'), 'latin'), 'typeface') || 'Calibri'
  }

  // Styles.
  const stylesDoc = await xml('word/styles.xml')
  const defs = new Map<string, StyleDef>()
  let defaultPara = 'Normal'
  for (const s of kids(stylesDoc?.documentElement, 'style')) {
    const id = at(s, 'styleId') ?? ''
    const type = at(s, 'type') ?? 'paragraph'
    if (type === 'paragraph' && at(s, 'default') === '1') defaultPara = id
    defs.set(id, { id, type, name: (at(kid(s, 'name'), 'val') ?? id).toLowerCase(), basedOn: at(kid(s, 'basedOn'), 'val') ?? undefined, p: paraProps(kid(s, 'pPr')), r: runProps(kid(s, 'rPr'), theme) })
  }
  const dd = kid(stylesDoc?.documentElement, 'docDefaults')
  const baseRun: RunProps = { font: theme.minor, size: 10, ...runProps(kid(kid(dd, 'rPrDefault'), 'rPr'), theme) }
  const basePara: ParaProps = paraProps(kid(kid(dd, 'pPrDefault'), 'pPr'))
  const resolved = new Map<string, { p: ParaProps; r: RunProps }>()
  const resolve = (id: string | undefined, seen = new Set<string>()): { p: ParaProps; r: RunProps } => {
    if (!id || !defs.has(id) || seen.has(id)) return { p: {}, r: {} }
    const hit = resolved.get(id)
    if (hit) return hit
    seen.add(id)
    const d = defs.get(id)!
    const parent = resolve(d.basedOn, seen)
    const out = { p: { ...parent.p, ...d.p }, r: { ...parent.r, ...d.r } }
    resolved.set(id, out)
    return out
  }
  const headingOf = (id: string | undefined): number => {
    if (!id) return 0
    const d = defs.get(id)
    const m = /^heading\s*([1-9])$/.exec(d?.name ?? '') ?? /^Heading([1-9])$/.exec(id)
    if (m) return Number(m[1])
    if (d?.name === 'title') return 1
    if (d?.name === 'subtitle') return 2
    const ol = resolve(id).p.outline
    return ol !== undefined && ol < 6 ? ol + 1 : 0
  }
  const headingStyle = (level: number): string | undefined => {
    for (const d of defs.values()) if (d.type === 'paragraph' && (d.name === `heading ${level}` || d.id === `Heading${level}`)) return d.id
    return undefined
  }

  // The document's styles: Normal and the headings.
  const lookOf = (id: string | undefined, fallback: TextLook, heading: boolean): TextLook => {
    const s = resolve(id)
    const r = { ...baseRun, ...s.r }
    const p = { ...basePara, ...s.p }
    return {
      font: r.font ?? fallback.font,
      size: r.size ?? fallback.size,
      color: r.color ?? fallback.color,
      bold: r.b ?? (heading ? fallback.bold : false),
      italic: r.i ?? false,
      before: p.before ?? fallback.before,
      after: p.after ?? fallback.after,
      line: typeof p.line === 'number' ? p.line : fallback.line
    }
  }
  const styles = defaultStyles()
  styles.body = lookOf(defaultPara, { ...styles.body, color: '#000000', before: 0, after: 0, line: 1 }, false)
  for (let i = 1; i <= 6; i++) {
    const key = `h${i}` as StyleKey
    const id = headingStyle(i)
    styles[key] = id ? lookOf(id, { ...styles[key], font: styles.body.font, color: '#000000' }, true) : { ...styles[key], font: styles.body.font }
  }

  const numbering = readNumbering(await xml('word/numbering.xml'))
  const counters = new Map<string, number>()
  const listOf = (numId: string | undefined, ilvl: number): { tag: 'ul' | 'ol'; type: string | null; start: number; key: string } | null => {
    if (!numId || numId === '0') return null
    const n = numbering.nums.get(numId)
    const lvl = n ? numbering.abstract.get(n.abs)?.[ilvl] : undefined
    if (!n || !lvl || lvl.fmt === 'none') return null
    // Word counts each list on; a level starts again after an item above it.
    const key = `${n.abs}:${ilvl}`
    const value = (counters.get(key) ?? (n.starts.get(ilvl) ?? lvl.start) - 1) + 1
    counters.set(key, value)
    for (let d = ilvl + 1; d < 9; d++) counters.delete(`${n.abs}:${d}`)
    return lvl.fmt === 'bullet' ? { tag: 'ul', type: null, start: 1, key: n.abs } : { tag: 'ol', type: OL_TYPE[lvl.fmt] ?? null, start: value, key: n.abs }
  }

  // Pictures, as data addresses.
  const pictures = new Map<string, string | null>()
  const picture = async (part: Map<string, { target: string; external: boolean }>, id: string | null): Promise<string | null> => {
    const rel = id ? part.get(id) : undefined
    if (!rel || rel.external) return null
    if (pictures.has(rel.target)) return pictures.get(rel.target)!
    const ext = rel.target.split('.').pop()!.toLowerCase()
    const file = zip.file(rel.target)
    let src: string | null = null
    if (file && MIME[ext] && ext !== 'tif' && ext !== 'tiff') src = `data:${MIME[ext]};base64,${await file.async('base64')}`
    else note('Some pictures are in a format browsers can not show (EMF, WMF or TIFF) and were left out.')
    pictures.set(rel.target, src)
    return src
  }

  // Footnotes and endnotes, gathered at the end.
  const footnotes = await xml('word/footnotes.xml')
  const endnotes = await xml('word/endnotes.xml')
  const noteBodies: string[] = []

  /* ----- Blocks ----- */

  type Part = Map<string, { target: string; external: boolean }>
  interface Ctx {
    part: Part
    out: string[]
    /** Open lists, innermost last. */
    lists: { level: number; tag: string; key: string }[]
  }

  const closeLists = (c: Ctx, toLevel = -1): void => {
    while (c.lists.length && c.lists[c.lists.length - 1].level > toLevel) {
      c.out.push(`</li></${c.lists.pop()!.tag}>`)
    }
  }

  async function blocks(parent: Element, c: Ctx): Promise<void> {
    for (const el of kids(parent)) {
      switch (el.localName) {
        case 'p':
          await paragraph(el, c)
          break
        case 'tbl':
          closeLists(c)
          c.out.push(await table(el, c.part))
          break
        case 'sdt':
          await blocks(kid(el, 'sdtContent') ?? el, c)
          break
        case 'customXml':
        case 'ins':
        case 'smartTag':
          await blocks(el, c)
          break
        case 'AlternateContent':
          await blocks(kid(el, 'Choice') ?? kid(el, 'Fallback') ?? el, c)
          break
      }
    }
  }

  async function paragraph(p: Element, c: Ctx): Promise<void> {
    const pPr = kid(p, 'pPr')
    const styleId = at(kid(pPr, 'pStyle'), 'val') ?? defaultPara
    const st = resolve(styleId)
    const direct = paraProps(pPr)
    const pp: ParaProps = { ...basePara, ...st.p, ...direct }
    const level = headingOf(styleId)
    const list = level ? null : listOf(direct.numId ?? st.p.numId, direct.ilvl ?? st.p.ilvl ?? 0)
    const tag = level ? `h${level}` : 'p'
    const target: TextLook = level ? styles[`h${level}` as StyleKey] : styles.body
    const runBase: RunProps = { ...baseRun, ...st.r }

    const deferred: Element[] = []
    const pieces: string[][] = [[]]
    let href: string | null = null
    // Complex fields: instructions are skipped, their results kept; HYPERLINK fields become links.
    const fields: { instr: string; result: boolean; link: boolean }[] = []

    const emit = (text: string, rp: RunProps): void => {
      if (!text || rp.hidden) return
      let h = esc(rp.caps ? text.toUpperCase() : text).replace(/\n/g, '<br>')
      if (rp.sup) h = `<sup>${h}</sup>`
      else if (rp.sub) h = `<sub>${h}</sub>`
      if (rp.strike) h = `<s>${h}</s>`
      if (rp.u && !href) h = `<u>${h}</u>`
      if (rp.i && !target.italic) h = `<em>${h}</em>`
      if (rp.b && !target.bold) h = `<strong>${h}</strong>`
      if (rp.highlight) h = `<mark data-color="${rp.highlight}" style="background-color: ${rp.highlight}">${h}</mark>`
      const css: string[] = []
      if (rp.font && rp.font.toLowerCase() !== target.font.toLowerCase()) css.push(`font-family: ${escAttr(fontStack(rp.font))}`)
      if (rp.size && Math.abs(rp.size - target.size) > 0.01) css.push(`font-size: ${rp.size}pt`)
      if (rp.color && rp.color !== target.color.toLowerCase() && !(href && /^#0563c1|#0000ff$/i.test(rp.color))) css.push(`color: ${rp.color}`)
      if (css.length) h = `<span style="${css.join('; ')}">${h}</span>`
      if (href) h = `<a href="${escAttr(href)}">${h}</a>`
      pieces[pieces.length - 1].push(h)
    }

    const run = async (r: Element, part: Part): Promise<void> => {
      const rp: RunProps = { ...runBase, ...resolve(at(kid(kid(r, 'rPr'), 'rStyle'), 'val') ?? undefined).r, ...runProps(kid(r, 'rPr'), theme) }
      for (const x of kids(r)) {
        const inInstr = fields.length > 0 && !fields[fields.length - 1].result
        switch (x.localName) {
          case 't':
            if (!inInstr) emit(x.textContent ?? '', rp)
            break
          case 'instrText':
            if (fields.length) fields[fields.length - 1].instr += x.textContent ?? ''
            break
          case 'fldChar': {
            const kind = at(x, 'fldCharType')
            if (kind === 'begin') fields.push({ instr: '', result: false, link: false })
            else if (kind === 'separate' && fields.length) {
              const f = fields[fields.length - 1]
              f.result = true
              const m = /HYPERLINK\s+(?:\\l\s+)?"([^"]+)"/i.exec(f.instr)
              if (m && fields.length === 1) {
                f.link = true
                href = /\\l/.test(f.instr) ? `#${m[1]}` : m[1]
              }
            } else if (kind === 'end' && fields.length) {
              if (fields.pop()!.link) href = null
            }
            break
          }
          case 'tab':
          case 'ptab':
            if (!inInstr) emit('\t', rp)
            break
          case 'br':
          case 'cr':
            if (inInstr) break
            if (at(x, 'type') === 'page') pieces.push([])
            else pieces[pieces.length - 1].push('<br>')
            break
          case 'noBreakHyphen':
            emit('\u2011', rp)
            break
          case 'softHyphen':
            emit('\u00ad', rp)
            break
          case 'sym': {
            const code = parseInt(at(x, 'char') ?? '', 16)
            const SYM: Record<number, string> = { 0xf0fc: '✓', 0xf0fb: '✗', 0xf0a8: '☐', 0xf0fe: '☒', 0xf0b7: '•', 0xf0a7: '▪', 0xf0d8: '➢', 0xf0e0: '→' }
            if (code < 0xf000) emit(String.fromCodePoint(code), rp)
            else if (SYM[code]) emit(SYM[code], rp)
            break
          }
          case 'drawing':
          case 'pict':
          case 'object': {
            const box = deep(x, 'txbxContent')
            if (box) {
              deferred.push(box)
              break
            }
            const blip = deep(x, 'blip') ?? deep(x, 'imagedata')
            const src = await picture(part, at(blip, 'embed') ?? at(blip, 'id', 'r') ?? at(blip, 'id'))
            if (!src) break
            const ext = deep(x, 'extent')
            let w = num(at(ext, 'cx'))
            let h = num(at(ext, 'cy'))
            let size = ''
            if (w && h) size = ` width="${Math.round(w / 9525)}" height="${Math.round(h / 9525)}"`
            else {
              const shape = deep(x, 'shape')
              const css = shape?.getAttribute('style') ?? ''
              const mw = /width:\s*([\d.]+)pt/.exec(css)
              const mh = /height:\s*([\d.]+)pt/.exec(css)
              if (mw && mh) {
                w = parseFloat(mw[1]) * (96 / 72)
                h = parseFloat(mh[1]) * (96 / 72)
                size = ` width="${Math.round(w)}" height="${Math.round(h)}"`
              }
            }
            const alt = at(deep(x, 'docPr'), 'descr') ?? ''
            pieces[pieces.length - 1].push(`<img src="${src}"${size} alt="${escAttr(alt)}">`)
            break
          }
          case 'AlternateContent': {
            const choice = kid(x, 'Choice')
            const pick = choice && (deep(choice, 'blip') || deep(choice, 'txbxContent')) ? choice : (kid(x, 'Fallback') ?? choice)
            if (pick) await run(pick, part)
            break
          }
          case 'footnoteReference':
          case 'endnoteReference': {
            const id = at(x, 'id')
            const src = x.localName === 'footnoteReference' ? footnotes : endnotes
            const body = kids(src?.documentElement).find((n) => at(n, 'id') === id)
            if (!body) break
            const n = noteBodies.length + 1
            const inner: Ctx = { part, out: [], lists: [] }
            await blocks(body, inner)
            closeLists(inner)
            noteBodies.push(inner.out.join('').replace(/^<p([^>]*)>/, `<p$1><sup>${n}</sup> `))
            pieces[pieces.length - 1].push(`<sup>${n}</sup>`)
            break
          }
          case 'oMath':
          case 'oMathPara':
            emit(deepAll(x, 't').map((t) => t.textContent).join(''), { ...rp, i: true })
            break
        }
      }
    }

    const inline = async (parent: Element, part: Part): Promise<void> => {
      for (const x of kids(parent)) {
        switch (x.localName) {
          case 'r':
            await run(x, part)
            break
          case 'hyperlink': {
            const rel = part.get(at(x, 'id', 'r') ?? '')
            const anchor = at(x, 'anchor')
            const before = href
            href = rel?.external ? rel.target : anchor ? `#${anchor}` : null
            await inline(x, part)
            href = before
            break
          }
          case 'fldSimple':
          case 'ins':
          case 'moveTo':
          case 'smartTag':
          case 'customXml':
          case 'dir':
          case 'bdo':
            await inline(x, part)
            break
          case 'sdt':
            await inline(kid(x, 'sdtContent') ?? x, part)
            break
          case 'oMath':
          case 'oMathPara':
            emit(deepAll(x, 't').map((t) => t.textContent).join(''), { ...runBase, i: true })
            break
          case 'AlternateContent':
            await inline(kid(x, 'Choice') ?? kid(x, 'Fallback') ?? x, part)
            break
        }
      }
    }

    await inline(p, c.part)

    // The paragraph's own spacing and indents, where they differ from its style in the document.
    const css: string[] = []
    if (pp.align && pp.align !== 'left') css.push(`text-align: ${pp.align}`)
    if (pp.line !== undefined && pp.line !== target.line) css.push(`line-height: ${typeof pp.line === 'number' ? cssLine(pp.line) : pp.line}`)
    if (!list) {
      if (pp.before !== undefined && Math.abs(pp.before - target.before) > 0.1) css.push(`margin-top: ${round(pp.before, 1)}pt`)
      if (pp.after !== undefined && Math.abs(pp.after - target.after) > 0.1) css.push(`margin-bottom: ${round(pp.after, 1)}pt`)
      if (pp.left && pp.left > 0) css.push(`margin-left: ${round(pp.left, 1)}pt`)
      if (pp.firstLine) css.push(`text-indent: ${round(pp.firstLine, 1)}pt`)
    }
    const open = css.length ? `<${tag} style="${css.join('; ')}">` : `<${tag}>`

    if (pp.pageBreakBefore && !list) {
      closeLists(c)
      c.out.push('<div data-type="page-break"></div>')
    }
    pieces.forEach((html, i) => {
      if (i > 0) {
        closeLists(c)
        c.out.push('<div data-type="page-break"></div>')
      }
      if (i > 0 && !html.length) return
      if (list && i === 0) {
        const lvl = direct.ilvl ?? st.p.ilvl ?? 0
        closeLists(c, lvl)
        const top = c.lists[c.lists.length - 1]
        if (top && top.level === lvl && (top.tag !== list.tag || (list.tag === 'ol' && top.key !== list.key))) closeLists(c, lvl - 1)
        const now = c.lists[c.lists.length - 1]
        const item = `<p${css.length ? ` style="${css.join('; ')}"` : ''}>${html.join('')}</p>`
        if (now && now.level === lvl) c.out.push(`</li><li>${item}`)
        else {
          const attrs = list.tag === 'ol' ? `${list.start !== 1 ? ` start="${list.start}"` : ''}${list.type ? ` type="${list.type}"` : ''}` : ''
          c.out.push(`<${list.tag}${attrs}><li>${item}`)
          c.lists.push({ level: lvl, tag: list.tag, key: list.key })
        }
      } else {
        closeLists(c)
        c.out.push(`${open}${html.join('')}</${tag}>`)
      }
    })

    for (const box of deferred) await blocks(box, c)

    // A section ending on this paragraph starts the next one on a new page.
    const sect = kid(pPr, 'sectPr')
    if (sect && at(kid(sect, 'type'), 'val') !== 'continuous') {
      closeLists(c)
      c.out.push('<div data-type="page-break"></div>')
    }
  }

  async function table(tbl: Element, part: Part): Promise<string> {
    const grid = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => Math.max(20, Math.round((num(at(g, 'w')) ?? 0) / 15)))
    interface Cell {
      tc: Element
      col: number
      span: number
      merge: 'restart' | 'continue' | null
      rows: number
    }
    const rows: { cells: Cell[]; header: boolean }[] = []
    const trs: Element[] = []
    const collect = (el: Element): void => {
      for (const x of kids(el)) {
        if (x.localName === 'tr') trs.push(x)
        else if (x.localName === 'sdt') collect(kid(x, 'sdtContent') ?? x)
        else if (x.localName === 'customXml') collect(x)
      }
    }
    collect(tbl)
    for (const tr of trs) {
      const trPr = kid(tr, 'trPr')
      let col = num(at(kid(trPr, 'gridBefore'), 'val')) ?? 0
      const cells: Cell[] = []
      const tcs: Element[] = []
      for (const x of kids(tr)) {
        if (x.localName === 'tc') tcs.push(x)
        else if (x.localName === 'sdt') tcs.push(...kids(kid(x, 'sdtContent'), 'tc'))
      }
      for (const tc of tcs) {
        const tcPr = kid(tc, 'tcPr')
        const span = num(at(kid(tcPr, 'gridSpan'), 'val')) ?? 1
        const vm = kid(tcPr, 'vMerge')
        cells.push({ tc, col, span, merge: vm ? (at(vm, 'val') === 'restart' ? 'restart' : 'continue') : null, rows: 1 })
        col += span
      }
      rows.push({ cells, header: on(kid(trPr, 'tblHeader')) === true })
    }
    // Cells merged downwards.
    rows.forEach((row, r) =>
      row.cells.forEach((cell) => {
        if (cell.merge !== 'restart') return
        for (let k = r + 1; k < rows.length; k++) {
          const below = rows[k].cells.find((x) => x.col === cell.col)
          if (below?.merge !== 'continue') break
          cell.rows++
        }
      })
    )
    let html = '<table><tbody>'
    for (const row of rows) {
      html += '<tr>'
      for (const cell of row.cells) {
        if (cell.merge === 'continue') continue
        const tag = row.header ? 'th' : 'td'
        const attrs: string[] = []
        if (cell.span > 1) attrs.push(`colspan="${cell.span}"`)
        if (cell.rows > 1) attrs.push(`rowspan="${cell.rows}"`)
        const widths = grid.slice(cell.col, cell.col + cell.span)
        if (widths.length === cell.span && widths.every(Boolean)) attrs.push(`colwidth="${widths.join(',')}"`)
        const fill = at(kid(kid(cell.tc, 'tcPr'), 'shd'), 'fill')
        if (fill && fill !== 'auto' && /^[0-9a-f]{6}$/i.test(fill) && fill.toLowerCase() !== 'ffffff') attrs.push(`style="background-color: #${fill.toLowerCase()}"`)
        const inner: Ctx = { part, out: [], lists: [] }
        await blocks(cell.tc, inner)
        closeLists(inner)
        html += `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>${inner.out.join('') || '<p></p>'}</${tag}>`
      }
      html += '</tr>'
    }
    return html + '</tbody></table>'
  }

  /* ----- The page ----- */

  const body = kid(main.documentElement, 'body')
  if (!body) throw new Error('This Word document has no body.')
  const page = defaultPage()
  const sect = kid(body, 'sectPr')
  if (sect) {
    const sz = kid(sect, 'pgSz')
    const w = num(at(sz, 'w'))
    const h = num(at(sz, 'h'))
    if (w && h) {
      page.width = round(w / 20, 1)
      page.height = round(h / 20, 1)
      if (at(sz, 'orient') === 'landscape' && page.width < page.height) [page.width, page.height] = [page.height, page.width]
    }
    const mar = kid(sect, 'pgMar')
    const m = (k: string, d: number): number => {
      const v = num(at(mar, k))
      return v !== undefined ? Math.max(0, round(Math.abs(v) / 20, 1)) : d
    }
    page.margin = { top: m('top', 72), right: m('right', 72), bottom: m('bottom', 72), left: m('left', 72) }

    const hf = async (kind: 'header' | 'footer'): Promise<{ text: string; pageNumber: boolean }> => {
      const ref = kids(sect, `${kind}Reference`).find((r) => at(r, 'type') === 'default') ?? kids(sect, `${kind}Reference`)[0]
      const rel = ref ? rels.get(at(ref, 'id', 'r') ?? '') : undefined
      const doc = rel ? await xml(rel.target) : null
      if (!doc) return { text: '', pageNumber: false }
      let pageNumber = false
      const lines: string[] = []
      for (const p of deepAll(doc.documentElement, 'p')) {
        let text = ''
        let depth = 0
        let instr = ''
        for (const x of Array.from(p.getElementsByTagName('*'))) {
          if (x.localName === 'fldChar') {
            const k = at(x, 'fldCharType')
            if (k === 'begin') {
              depth++
              instr = ''
            } else if (k === 'separate' && /\b(NUM)?PAGES?\b/.test(instr)) pageNumber = true
            else if (k === 'end') depth = Math.max(0, depth - 1)
          } else if (x.localName === 'instrText') instr += x.textContent ?? ''
          else if (x.localName === 'fldSimple' && /\bPAGE\b/.test(at(x, 'instr') ?? '')) pageNumber = true
          else if (x.localName === 't' && depth === 0 && x.parentElement?.parentElement?.localName !== 'fldSimple') text += x.textContent ?? ''
          else if (x.localName === 'tab') text += ' '
        }
        if (text.trim()) lines.push(text.trim())
      }
      let text = lines.join(' · ').replace(/\s+/g, ' ').trim()
      if (pageNumber && /^\W*(page|pg\.?)?\W*(of)?\W*$/i.test(text)) text = ''
      return { text, pageNumber }
    }
    const head = await hf('header')
    const foot = await hf('footer')
    page.header = head.text.slice(0, 200)
    page.footer = foot.text.slice(0, 200)
    page.pageNumbers = head.pageNumber || foot.pageNumber
  }

  const ctx: Ctx = { part: rels, out: [], lists: [] }
  await blocks(body, ctx)
  closeLists(ctx)
  let html = ctx.out.join('')
  // A page break at the very end makes an empty last page.
  html = html.replace(/(<div data-type="page-break"><\/div>)+$/, '')
  if (noteBodies.length) html += `<hr><p><strong>Notes</strong></p>${noteBodies.join('')}`
  if (deep(main.documentElement, 'commentReference')) note('Comments are not shown here, and are not kept when saving.')
  if (deep(main.documentElement, 'del') || deep(main.documentElement, 'ins')) note('Tracked changes were accepted.')
  if (deep(main.documentElement, 'chart')) note('Charts are not shown here.')
  return { html: html || '<p></p>', page, styles, notes }
}
