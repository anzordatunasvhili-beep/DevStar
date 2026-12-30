import { escapeHtml } from './html'

/* PowerPoint slides as HTML, for printing to PDF: backgrounds, shapes, text with its styles
   (from the slide, its layout and its master), pictures, tables and groups. Charts, SmartArt
   and effects are left out. */

const EMU = 12700 // per point
const pt = (emu: number): string => `${Math.round((emu / EMU) * 100) / 100}pt`

type Part = { path: string; doc: Document; rels: Record<string, string> }

const kids = (el: Element | null | undefined, name: string): Element[] => (el ? [...el.children].filter((c) => c.localName === name) : [])
const kid = (el: Element | null | undefined, name: string): Element | null => (el ? [...el.children].find((c) => c.localName === name) ?? null : null)
const path = (el: Element | null | undefined, ...names: string[]): Element | null => names.reduce<Element | null>((e, n) => kid(e, n), el ?? null)
const num = (el: Element | null | undefined, attr: string, d = 0): number => {
  const v = el?.getAttribute(attr)
  return v === null || v === undefined || v === '' ? d : Number(v)
}
const rid = (el: Element | null | undefined): string | null => el?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ?? el?.getAttribute('r:embed') ?? null

function resolve(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

/* ---------------- Colours ---------------- */

interface Ctx {
  theme: Record<string, string>
  map: Record<string, string>
  fonts: { major: string; minor: string }
  media: (part: Part, id: string | null) => string | null
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0]
}

function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h / 6, s, l]
}

function hslToRgb([h, s, l]: [number, number, number]): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t: number): number => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255]
}

const NAMED: Record<string, string> = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', darkGray: 'A9A9A9', lightGray: 'D3D3D3' }

/** The colour in an element that holds one (solidFill, a gradient stop…), as CSS. */
function color(holder: Element | null, c: Ctx): string | null {
  if (!holder) return null
  const el = [...holder.children].find((e) => ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr'].includes(e.localName))
  if (!el) return null
  let hex: string | undefined
  if (el.localName === 'srgbClr') hex = el.getAttribute('val') ?? undefined
  else if (el.localName === 'sysClr') hex = el.getAttribute('lastClr') ?? (el.getAttribute('val') === 'window' ? 'FFFFFF' : '000000')
  else if (el.localName === 'prstClr') hex = NAMED[el.getAttribute('val') ?? ''] ?? '000000'
  else if (el.localName === 'scrgbClr') hex = ['r', 'g', 'b'].map((k) => Math.round((num(el, k) / 100000) * 255).toString(16).padStart(2, '0')).join('')
  else {
    const v = el.getAttribute('val') ?? ''
    hex = c.theme[c.map[v] ?? v] ?? (v === 'phClr' ? '000000' : undefined)
  }
  if (!hex) return null
  let rgb = hexToRgb(hex)
  let alpha = 1
  for (const m of el.children) {
    const v = num(m, 'val') / 100000
    if (m.localName === 'lumMod' || m.localName === 'lumOff') {
      const hsl = rgbToHsl(rgb)
      hsl[2] = m.localName === 'lumMod' ? hsl[2] * v : Math.min(1, hsl[2] + v)
      rgb = hslToRgb(hsl)
    } else if (m.localName === 'tint') rgb = rgb.map((x) => x + (255 - x) * (1 - v)) as [number, number, number]
    else if (m.localName === 'shade') rgb = rgb.map((x) => x * v) as [number, number, number]
    else if (m.localName === 'alpha') alpha = v
  }
  const [r, g, b] = rgb.map((x) => Math.max(0, Math.min(255, Math.round(x))))
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha.toFixed(3)})` : `rgb(${r},${g},${b})`
}

/** A fill as a CSS background (solid, gradient or picture), or 'none'; null when not given. */
function fill(spPr: Element | null, c: Ctx, part: Part): string | null {
  if (!spPr) return null
  if (kid(spPr, 'noFill')) return 'none'
  const solid = kid(spPr, 'solidFill')
  if (solid) return color(solid, c)
  const grad = kid(spPr, 'gradFill')
  if (grad) {
    const stops = kids(kid(grad, 'gsLst'), 'gs')
      .map((gs) => ({ pos: num(gs, 'pos') / 1000, col: color(gs, c) }))
      .filter((s) => s.col)
      .sort((a, b) => a.pos - b.pos)
    const ang = num(kid(grad, 'lin'), 'ang') / 60000
    if (stops.length) return `linear-gradient(${(ang + 90) % 360}deg, ${stops.map((s) => `${s.col} ${s.pos}%`).join(', ')})`
  }
  const blip = kid(spPr, 'blipFill')
  if (blip) {
    const src = c.media(part, rid(kid(blip, 'blip')))
    if (src) return `url("${src}") center / cover no-repeat`
  }
  return null
}

/* ---------------- Text ---------------- */

interface TextProps {
  size?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string
  font?: string
  algn?: string
  marL?: number
  indent?: number
  lnSpc?: number
  spcBef?: number
  spcAft?: number
  bullet?: string | null
  autoNum?: string
}

function runProps(rPr: Element | null, c: Ctx, into: TextProps): TextProps {
  if (!rPr) return into
  const out = { ...into }
  if (rPr.hasAttribute('sz')) out.size = num(rPr, 'sz') / 100
  if (rPr.hasAttribute('b')) out.bold = rPr.getAttribute('b') === '1' || rPr.getAttribute('b') === 'true'
  if (rPr.hasAttribute('i')) out.italic = rPr.getAttribute('i') === '1' || rPr.getAttribute('i') === 'true'
  if (rPr.hasAttribute('u')) out.underline = rPr.getAttribute('u') !== 'none'
  if (rPr.hasAttribute('strike')) out.strike = rPr.getAttribute('strike') !== 'noStrike'
  const col = color(kid(rPr, 'solidFill'), c)
  if (col) out.color = col
  const latin = kid(rPr, 'latin')?.getAttribute('typeface')
  if (latin) out.font = latin === '+mj-lt' ? c.fonts.major : latin === '+mn-lt' ? c.fonts.minor : latin
  return out
}

function paraProps(pPr: Element | null, c: Ctx, into: TextProps): TextProps {
  if (!pPr) return into
  const out = { ...into }
  if (pPr.hasAttribute('algn')) out.algn = pPr.getAttribute('algn')!
  if (pPr.hasAttribute('marL')) out.marL = num(pPr, 'marL')
  if (pPr.hasAttribute('indent')) out.indent = num(pPr, 'indent')
  const ln = path(pPr, 'lnSpc', 'spcPct')
  if (ln) out.lnSpc = num(ln, 'val') / 100000
  const bef = path(pPr, 'spcBef', 'spcPts')
  if (bef) out.spcBef = num(bef, 'val') / 100
  const aft = path(pPr, 'spcAft', 'spcPts')
  if (aft) out.spcAft = num(aft, 'val') / 100
  if (kid(pPr, 'buNone')) {
    out.bullet = null
    out.autoNum = undefined
  }
  const ch = kid(pPr, 'buChar')
  if (ch) {
    out.bullet = ch.getAttribute('char') ?? '•'
    out.autoNum = undefined
  }
  const auto = kid(pPr, 'buAutoNum')
  if (auto) {
    out.autoNum = auto.getAttribute('type') ?? 'arabicPeriod'
    out.bullet = undefined
  }
  return runProps(kid(pPr, 'defRPr'), c, out)
}

function numbering(type: string, n: number): string {
  const roman = (x: number): string => {
    const map: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
    let s = ''
    for (const [v, r] of map) while (x >= v) {
      s += r
      x -= v
    }
    return s
  }
  const alpha = (x: number): string => String.fromCharCode(96 + (((x - 1) % 26) + 1))
  let core = String(n)
  if (type.startsWith('alphaLc')) core = alpha(n)
  else if (type.startsWith('alphaUc')) core = alpha(n).toUpperCase()
  else if (type.startsWith('romanLc')) core = roman(n)
  else if (type.startsWith('romanUc')) core = roman(n).toUpperCase()
  if (type.endsWith('ParenBoth')) return `(${core})`
  if (type.endsWith('ParenR')) return `${core})`
  if (type.endsWith('Period')) return `${core}.`
  return core
}

/* ---------------- The slide ---------------- */

interface Ph {
  type: string
  idx: string | null
}

function phOf(sp: Element): Ph | null {
  const ph = path(sp, sp.localName === 'pic' ? 'nvPicPr' : sp.localName === 'graphicFrame' ? 'nvGraphicFramePr' : 'nvSpPr', 'nvPr', 'ph')
  if (!ph) return null
  return { type: ph.getAttribute('type') ?? 'body', idx: ph.getAttribute('idx') }
}

function findPh(part: Part | null, ph: Ph): Element | null {
  if (!part) return null
  const shapes = [...part.doc.getElementsByTagNameNS('*', 'sp')]
  const norm = (t: string): string => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' ? 'body' : t)
  if (ph.idx !== null) {
    const byIdx = shapes.find((s) => phOf(s)?.idx === ph.idx)
    if (byIdx) return byIdx
  }
  return shapes.find((s) => {
    const o = phOf(s)
    return o && norm(o.type) === norm(ph.type)
  }) ?? null
}

interface Box {
  x: number
  y: number
  w: number
  h: number
  rot: number
  flipH: boolean
  flipV: boolean
}

function xfrmOf(el: Element | null): Box | null {
  if (!el) return null
  const off = kid(el, 'off')
  const ext = kid(el, 'ext')
  if (!off || !ext) return null
  return { x: num(off, 'x'), y: num(off, 'y'), w: num(ext, 'cx'), h: num(ext, 'cy'), rot: num(el, 'rot') / 60000, flipH: el.getAttribute('flipH') === '1', flipV: el.getAttribute('flipV') === '1' }
}

type Transform = (b: Box) => Box

const SHAPES: Record<string, (w: number, h: number) => string> = {
  triangle: (w, h) => `M${w / 2},0 L${w},${h} L0,${h} Z`,
  rtTriangle: (w, h) => `M0,0 L${w},${h} L0,${h} Z`,
  diamond: (w, h) => `M${w / 2},0 L${w},${h / 2} L${w / 2},${h} L0,${h / 2} Z`,
  parallelogram: (w, h) => `M${w * 0.25},0 L${w},0 L${w * 0.75},${h} L0,${h} Z`,
  trapezoid: (w, h) => `M${w * 0.25},0 L${w * 0.75},0 L${w},${h} L0,${h} Z`,
  pentagon: (w, h) => `M${w / 2},0 L${w},${h * 0.38} L${w * 0.81},${h} L${w * 0.19},${h} L0,${h * 0.38} Z`,
  hexagon: (w, h) => `M${w * 0.25},0 L${w * 0.75},0 L${w},${h / 2} L${w * 0.75},${h} L${w * 0.25},${h} L0,${h / 2} Z`,
  homePlate: (w, h) => `M0,0 L${w - h / 2},0 L${w},${h / 2} L${w - h / 2},${h} L0,${h} Z`,
  chevron: (w, h) => `M0,0 L${w - h / 2},0 L${w},${h / 2} L${w - h / 2},${h} L0,${h} L${h / 2},${h / 2} Z`,
  rightArrow: (w, h) => `M0,${h * 0.25} L${w - h / 2},${h * 0.25} L${w - h / 2},0 L${w},${h / 2} L${w - h / 2},${h} L${w - h / 2},${h * 0.75} L0,${h * 0.75} Z`,
  leftArrow: (w, h) => `M${w},${h * 0.25} L${h / 2},${h * 0.25} L${h / 2},0 L0,${h / 2} L${h / 2},${h} L${h / 2},${h * 0.75} L${w},${h * 0.75} Z`,
  upArrow: (w, h) => `M${w * 0.25},${h} L${w * 0.25},${w / 2} L0,${w / 2} L${w / 2},0 L${w},${w / 2} L${w * 0.75},${w / 2} L${w * 0.75},${h} Z`,
  downArrow: (w, h) => `M${w * 0.25},0 L${w * 0.75},0 L${w * 0.75},${h - w / 2} L${w},${h - w / 2} L${w / 2},${h} L0,${h - w / 2} L${w * 0.25},${h - w / 2} Z`,
  star5: (w, h) => {
    const pts: string[] = []
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 0.38 : 0.5
      const a = -Math.PI / 2 + (i * Math.PI) / 5
      pts.push(`${w / 2 + Math.cos(a) * r * w},${h / 2 + Math.sin(a) * r * h * 1.05 + h * 0.03}`)
    }
    return `M${pts.join(' L')} Z`
  }
}

class Renderer {
  slideNo = 0
  constructor(private c: Ctx) {}

  /** Text of a shape: paragraphs with styles from the slide, layout and master. */
  text(txBody: Element | null, chain: (Element | null)[], master: Element | null, kind: string, part: Part): string {
    if (!txBody) return ''
    const c = this.c
    const bodyPr = kid(txBody, 'bodyPr')
    const auto = kid(bodyPr, 'normAutofit')
    const fontScale = auto?.hasAttribute('fontScale') ? num(auto, 'fontScale') / 100000 : 1
    const spacingCut = auto?.hasAttribute('lnSpcReduction') ? num(auto, 'lnSpcReduction') / 100000 : 0
    const style = path(master, 'txStyles', kind === 'title' ? 'titleStyle' : kind === 'body' ? 'bodyStyle' : 'otherStyle')
    const counters: Record<number, number> = {}
    const paras: string[] = []
    for (const p of kids(txBody, 'p')) {
      const pPr = kid(p, 'pPr')
      const lvl = num(pPr, 'lvl')
      let props: TextProps = { size: 18, color: c.theme[c.map.tx1 ?? 'dk1'] ? `#${c.theme[c.map.tx1 ?? 'dk1']}` : '#000', font: c.fonts.minor, algn: 'l' }
      if (kind === 'title') props.font = c.fonts.major
      for (const list of [style, ...[...chain].reverse()]) props = paraProps(kid(list, `lvl${lvl + 1}pPr`), c, props)
      props = paraProps(pPr, c, props)
      const runs: string[] = []
      let first: TextProps | null = null
      for (const r of p.children) {
        if (r.localName === 'br') {
          runs.push('<br>')
          continue
        }
        if (r.localName !== 'r' && r.localName !== 'fld') continue
        const rp = runProps(kid(r, 'rPr'), c, props)
        first ??= rp
        let t = kid(r, 't')?.textContent ?? ''
        if (r.localName === 'fld' && r.getAttribute('type') === 'slidenum') t = String(this.slideNo)
        runs.push(`<span style="${this.runCss(rp, fontScale)}">${escapeHtml(t)}</span>`)
      }
      const end = runProps(kid(p, 'endParaRPr'), c, props)
      const fp = first ?? end
      const empty = !runs.length
      let bullet = ''
      if (!empty && props.autoNum) {
        counters[lvl] = (counters[lvl] ?? num(kid(pPr, 'buAutoNum'), 'startAt', 1) - 1) + 1
        bullet = numbering(props.autoNum, counters[lvl])
      } else if (!empty && props.bullet && kind !== 'title' && kind !== 'other-ph') bullet = props.bullet
      for (const k of Object.keys(counters)) if (Number(k) > lvl) delete counters[Number(k)]
      const lh = props.lnSpc ? props.lnSpc * (1 - spacingCut) * 1.2 : 1.2 * (1 - spacingCut)
      const marL = (props.marL ?? 0) / EMU
      const indent = (props.indent ?? 0) / EMU
      const align = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[props.algn ?? 'l'] ?? 'left'
      const css = `text-align:${align};line-height:${lh.toFixed(3)};padding-left:${marL}pt;text-indent:${bullet ? 0 : indent}pt;margin:${(props.spcBef ?? 0) * fontScale}pt 0 ${(props.spcAft ?? 0) * fontScale}pt;${empty ? `font-size:${((fp.size ?? 18) * fontScale).toFixed(2)}pt;` : ''}`
      const mark = bullet ? `<span style="${this.runCss(fp, fontScale)};display:inline-block;min-width:${Math.max(0, -indent)}pt;margin-left:${Math.min(0, indent)}pt">${escapeHtml(bullet)}</span>` : ''
      paras.push(`<p style="${css}">${mark}${empty ? '&#8203;' : runs.join('')}</p>`)
    }
    void part
    const ins = (a: string, d: number): number => (bodyPr?.hasAttribute(a) ? num(bodyPr, a) : d) / EMU
    const anchor = bodyPr?.getAttribute('anchor') ?? (kind === 'title' ? 'ctr' : 't')
    const justify = anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start'
    const wrap = bodyPr?.getAttribute('wrap') === 'none' ? 'white-space:nowrap;' : ''
    const vert = bodyPr?.getAttribute('vert')
    const writing = vert === 'vert' || vert === 'eaVert' ? 'writing-mode:vertical-rl;' : vert === 'vert270' ? 'writing-mode:vertical-rl;transform:rotate(180deg);' : ''
    return `<div class="tx" style="padding:${ins('tIns', 45720)}pt ${ins('rIns', 91440)}pt ${ins('bIns', 45720)}pt ${ins('lIns', 91440)}pt;justify-content:${justify};${wrap}${writing}">${paras.join('')}</div>`
  }

  runCss(p: TextProps, scale: number): string {
    const deco = [p.underline ? 'underline' : '', p.strike ? 'line-through' : ''].filter(Boolean).join(' ')
    return `font-size:${((p.size ?? 18) * scale).toFixed(2)}pt;font-family:'${p.font ?? 'Calibri'}',Calibri,'Segoe UI',sans-serif;${p.bold ? 'font-weight:700;' : ''}${p.italic ? 'font-style:italic;' : ''}${deco ? `text-decoration:${deco};` : ''}color:${p.color ?? '#000'}`
  }

  boxCss(b: Box): string {
    const t = [b.rot ? `rotate(${b.rot}deg)` : '', b.flipH ? 'scaleX(-1)' : '', b.flipV ? 'scaleY(-1)' : ''].filter(Boolean).join(' ')
    return `left:${pt(b.x)};top:${pt(b.y)};width:${pt(b.w)};height:${pt(b.h)};${t ? `transform:${t};` : ''}`
  }

  /** Shapes of a shape tree, as HTML. `withPh` keeps placeholders (the slide's own) or leaves them out (layout, master). */
  tree(spTree: Element | null, part: Part, layout: Part | null, master: Part | null, withPh: boolean, tf: Transform = (b) => b): string {
    if (!spTree) return ''
    const out: string[] = []
    for (const el of spTree.children) {
      const name = el.localName
      if (name === 'grpSp') {
        const g = kid(el, 'grpSpPr')
        const x = kid(g, 'xfrm')
        const box = xfrmOf(x)
        const chOff = kid(x, 'chOff')
        const chExt = kid(x, 'chExt')
        if (!box || !chOff || !chExt) {
          out.push(this.tree(el, part, layout, master, withPh, tf))
          continue
        }
        const sx = num(chExt, 'cx') ? box.w / num(chExt, 'cx') : 1
        const sy = num(chExt, 'cy') ? box.h / num(chExt, 'cy') : 1
        const inner: Transform = (b) => tf({ ...b, x: box.x + (b.x - num(chOff, 'x')) * sx, y: box.y + (b.y - num(chOff, 'y')) * sy, w: b.w * sx, h: b.h * sy })
        out.push(this.tree(el, part, layout, master, withPh, inner))
        continue
      }
      if (name !== 'sp' && name !== 'pic' && name !== 'cxnSp' && name !== 'graphicFrame') continue
      const ph = phOf(el)
      if (ph && !withPh) continue
      if (ph && ['dt', 'ftr', 'sldNum'].includes(ph.type) && !withPh) continue
      const lph = ph ? findPh(layout, ph) : null
      const mph = ph ? findPh(master, ph) : null
      const spPr = kid(el, 'spPr')
      const own = name === 'graphicFrame' ? xfrmOf(kid(el, 'xfrm')) : xfrmOf(kid(spPr, 'xfrm'))
      const raw = own ?? xfrmOf(path(lph, 'spPr', 'xfrm')) ?? xfrmOf(path(mph, 'spPr', 'xfrm'))
      if (!raw) continue
      const box = tf(raw)
      if (name === 'pic') {
        out.push(this.picture(el, box, part))
        continue
      }
      if (name === 'graphicFrame') {
        const tbl = el.getElementsByTagNameNS('*', 'tbl')[0]
        if (tbl) out.push(this.table(tbl, box, part, master))
        continue
      }
      const geom = kid(spPr, 'prstGeom')?.getAttribute('prst') ?? (name === 'cxnSp' ? 'line' : 'rect')
      const styleEl = kid(el, 'style')
      let bg = fill(spPr, this.c, part) ?? (lph ? fill(kid(lph, 'spPr'), this.c, layout!) : null)
      if (!bg && styleEl && num(kid(styleEl, 'fillRef'), 'idx') > 0) bg = color(kid(styleEl, 'fillRef'), this.c)
      const ln = kid(spPr, 'ln')
      let lineColor: string | null = null
      if (ln && !kid(ln, 'noFill')) lineColor = color(kid(ln, 'solidFill'), this.c)
      if (!ln && styleEl && num(kid(styleEl, 'lnRef'), 'idx') > 0) lineColor = color(kid(styleEl, 'lnRef'), this.c)
      const lineW = Math.max(0.5, (ln?.hasAttribute('w') ? num(ln, 'w') : 12700) / EMU)
      const W = box.w / EMU
      const H = box.h / EMU
      let shape = ''
      if (geom === 'line' || geom === 'straightConnector1' || geom.startsWith('bentConnector') || geom.startsWith('curvedConnector')) {
        if (lineColor) {
          const head = ln && kid(ln, 'tailEnd') && kid(ln, 'tailEnd')!.getAttribute('type') !== 'none'
          shape = `<svg class="geo" viewBox="0 0 ${Math.max(W, 0.01)} ${Math.max(H, 0.01)}" preserveAspectRatio="none" overflow="visible"><line x1="0" y1="0" x2="${W}" y2="${H}" stroke="${lineColor}" stroke-width="${lineW}" vector-effect="non-scaling-stroke"/>${head ? `<circle cx="${W}" cy="${H}" r="${lineW * 1.6}" fill="${lineColor}"/>` : ''}</svg>`
        }
      } else if (SHAPES[geom]) {
        shape = `<svg class="geo" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${SHAPES[geom](W, H)}" fill="${bg && bg !== 'none' && !bg.startsWith('linear') && !bg.startsWith('url') ? bg : bg?.startsWith('linear') ? '#999' : 'none'}" stroke="${lineColor ?? 'none'}" stroke-width="${lineW}"/></svg>`
      }
      const radius = geom === 'ellipse' ? 'border-radius:50%;' : geom === 'roundRect' ? `border-radius:${Math.min(W, H) * 0.166}pt;` : ''
      const boxBg = !shape && bg && bg !== 'none' ? `background:${bg};` : ''
      const border = !shape && lineColor ? `border:${lineW}pt solid ${lineColor};` : ''
      const kind = ph ? (ph.type === 'title' || ph.type === 'ctrTitle' ? 'title' : ['dt', 'ftr', 'sldNum'].includes(ph.type) ? 'other-ph' : 'body') : 'other'
      const chain = [path(el, 'txBody', 'lstStyle'), path(lph, 'txBody', 'lstStyle'), path(mph, 'txBody', 'lstStyle')]
      const masterRoot = master?.doc.documentElement ?? null
      const text = this.text(kid(el, 'txBody'), chain, masterRoot, kind === 'other-ph' ? 'other' : kind, part)
      if (!shape && !boxBg && !border && !text.includes('<span')) continue
      out.push(`<div class="sp" style="${this.boxCss(box)}${boxBg}${border}${radius}">${shape}${text}</div>`)
    }
    return out.join('')
  }

  picture(el: Element, box: Box, part: Part): string {
    const blipFill = kid(el, 'blipFill')
    const src = this.c.media(part, rid(kid(blipFill, 'blip')))
    if (!src) return ''
    const crop = kid(blipFill, 'srcRect')
    const l = num(crop, 'l') / 100000
    const t = num(crop, 't') / 100000
    const r = num(crop, 'r') / 100000
    const b = num(crop, 'b') / 100000
    const w = 100 / Math.max(0.01, 1 - l - r)
    const h = 100 / Math.max(0.01, 1 - t - b)
    return `<div class="sp" style="${this.boxCss(box)}overflow:hidden"><img src="${src}" style="position:absolute;left:${-l * w}%;top:${-t * h}%;width:${w}%;height:${h}%"></div>`
  }

  table(tbl: Element, box: Box, part: Part, master: Part | null): string {
    const cols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => num(g, 'w') / EMU)
    const rows: string[] = []
    for (const tr of kids(tbl, 'tr')) {
      const cells: string[] = []
      for (const tc of kids(tr, 'tc')) {
        if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') continue
        const tcPr = kid(tc, 'tcPr')
        const bg = fill(tcPr, this.c, part)
        const borders = (['lnL', 'lnR', 'lnT', 'lnB'] as const)
          .map((k, i) => {
            const ln = kid(tcPr, k)
            const col = ln && !kid(ln, 'noFill') ? color(kid(ln, 'solidFill'), this.c) : null
            return col ? `border-${['left', 'right', 'top', 'bottom'][i]}:${Math.max(0.5, num(ln, 'w', 12700) / EMU)}pt solid ${col};` : ''
          })
          .join('')
        const span = `${num(tc, 'gridSpan', 1) > 1 ? ` colspan="${num(tc, 'gridSpan')}"` : ''}${num(tc, 'rowSpan', 1) > 1 ? ` rowspan="${num(tc, 'rowSpan')}"` : ''}`
        const inner = this.text(kid(tc, 'txBody'), [], master?.doc.documentElement ?? null, 'other', part).replace('class="tx"', 'class="tx tx-cell"')
        cells.push(`<td${span} style="${bg && bg !== 'none' ? `background:${bg};` : ''}${borders || 'border:0.75pt solid #c9ccd1;'}">${inner}</td>`)
      }
      rows.push(`<tr style="height:${num(tr, 'h') / EMU}pt">${cells.join('')}</tr>`)
    }
    return `<div class="sp" style="${this.boxCss(box)}"><table class="tbl"><colgroup>${cols.map((w) => `<col style="width:${w}pt">`).join('')}</colgroup>${rows.join('')}</table></div>`
  }

  background(parts: (Part | null)[]): string {
    for (const part of parts) {
      if (!part) continue
      const bg = path(part.doc.documentElement, 'cSld', 'bg')
      if (!bg) continue
      const bgPr = kid(bg, 'bgPr')
      if (bgPr) {
        const f = fill(bgPr, this.c, part)
        if (f && f !== 'none') return f
      }
      const ref = kid(bg, 'bgRef')
      if (ref) {
        const col = color(ref, this.c)
        if (col) return col
      }
    }
    return '#ffffff'
  }
}

/** Every slide of a .pptx as one HTML page, and the slide size in points. */
export async function pptxToHtml(bytes: Uint8Array): Promise<{ html: string; width: number; height: number; slides: number }> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(bytes)
  const parser = new DOMParser()
  const cache = new Map<string, Part | null>()
  const load = async (p: string): Promise<Part | null> => {
    if (cache.has(p)) return cache.get(p)!
    const file = zip.file(p)
    if (!file) return null
    const doc = parser.parseFromString(await file.async('text'), 'application/xml')
    const relsPath = p.replace(/([^/]+)$/, '_rels/$1.rels')
    const rels: Record<string, string> = {}
    const rf = zip.file(relsPath)
    if (rf) for (const r of parser.parseFromString(await rf.async('text'), 'application/xml').getElementsByTagName('Relationship')) if (r.getAttribute('TargetMode') !== 'External') rels[r.getAttribute('Id') ?? ''] = resolve(p, r.getAttribute('Target') ?? '')
    const part = { path: p, doc, rels }
    cache.set(p, part)
    return part
  }
  const pres = await load('ppt/presentation.xml')
  if (!pres) throw new Error('This is not a PowerPoint file.')
  const size = pres.doc.getElementsByTagNameNS('*', 'sldSz')[0]
  const W = num(size, 'cx', 9144000)
  const H = num(size, 'cy', 6858000)
  const slideIds = [...pres.doc.getElementsByTagNameNS('*', 'sldId')].map((s) => s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? s.getAttribute('r:id') ?? '')

  // Pictures as data addresses, once each.
  const media = new Map<string, string | null>()
  const mime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' }
  const pending: Promise<void>[] = []
  const mediaOf = (part: Part, id: string | null): string | null => {
    if (!id) return null
    const target = part.rels[id]
    if (!target) return null
    if (!media.has(target)) {
      const ext = target.split('.').pop()?.toLowerCase() ?? ''
      const file = zip.file(target)
      if (!file || !mime[ext]) media.set(target, null)
      else {
        media.set(target, `@@${target}@@`)
        pending.push(file.async('base64').then((b64) => void media.set(target, `data:${mime[ext]};base64,${b64}`)))
      }
    }
    return media.get(target) ?? null
  }

  const slides: string[] = []
  let theme: Part | null = null
  for (const [i, id] of slideIds.entries()) {
    const slide = await load(pres.rels[id] ?? '')
    if (!slide) continue
    if (slide.doc.documentElement.getAttribute('show') === '0') continue
    const layoutPath = Object.values(slide.rels).find((t) => t.includes('slideLayouts/'))
    const layout = layoutPath ? await load(layoutPath) : null
    const masterPath = layout && Object.values(layout.rels).find((t) => t.includes('slideMasters/'))
    const master = masterPath ? await load(masterPath) : null
    const themePath = master && Object.values(master.rels).find((t) => t.includes('theme/'))
    theme = themePath ? await load(themePath) : theme
    const colors: Record<string, string> = {}
    const scheme = theme?.doc.getElementsByTagNameNS('*', 'clrScheme')[0]
    for (const c of scheme?.children ?? []) {
      const v = c.firstElementChild
      colors[c.localName] = v?.getAttribute('lastClr') ?? v?.getAttribute('val') ?? '000000'
    }
    const clrMap = master?.doc.getElementsByTagNameNS('*', 'clrMap')[0]
    const map: Record<string, string> = {}
    for (const a of clrMap?.attributes ?? []) map[a.name] = a.value
    const fontOf = (k: string): string => theme?.doc.getElementsByTagNameNS('*', k)[0]?.getElementsByTagNameNS('*', 'latin')[0]?.getAttribute('typeface') ?? 'Calibri'
    const ctx: Ctx = { theme: colors, map, fonts: { major: fontOf('majorFont'), minor: fontOf('minorFont') }, media: mediaOf }
    const r = new Renderer(ctx)
    r.slideNo = i + 1
    const showMaster = (p: Part | null): boolean => p?.doc.documentElement.getAttribute('showMasterSp') !== '0'
    const tree = (p: Part | null): Element | null => path(p?.doc.documentElement, 'cSld', 'spTree')
    const parts: string[] = []
    if (showMaster(slide) && showMaster(layout)) parts.push(r.tree(tree(master), master!, null, null, false))
    if (showMaster(slide)) parts.push(r.tree(tree(layout), layout!, null, master, false))
    parts.push(r.tree(tree(slide), slide, layout, master, true))
    slides.push(`<div class="slide" style="background:${r.background([slide, layout, master])}">${parts.join('')}</div>`)
  }
  await Promise.all(pending)
  const body = slides.join('').replace(/@@([^@]+)@@/g, (_, t: string) => media.get(t) ?? '')
  const css = `<style>
@page { size: ${pt(W)} ${pt(H)}; margin: 0; }
html, body { margin: 0; padding: 0; }
.slide { position: relative; width: ${pt(W)}; height: ${pt(H)}; overflow: hidden; break-after: page; }
.slide:last-child { break-after: auto; }
.sp { position: absolute; box-sizing: border-box; }
.geo { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.tx { position: absolute; inset: 0; display: flex; flex-direction: column; box-sizing: border-box; overflow-wrap: break-word; }
.tx-cell { position: static; }
.tx p { margin: 0; white-space: pre-wrap; }
.tbl { border-collapse: collapse; width: 100%; height: 100%; table-layout: fixed; }
.tbl td { vertical-align: top; padding: 0; }
img { display: block; }
</style>`
  return { html: `<!DOCTYPE html><html><head><meta charset="utf-8">${css}</head><body>${body}</body></html>`, width: W / EMU, height: H / EMU, slides: slides.length }
}
