import { FONTS, rememberSystemFace, systemFonts } from '../engine'
import { LINE_HEIGHT, type TextObj } from './model'

/* Fonts as the editor shows them: the same font files the PDF gets, so text looks in the editor
   as it will in the file (no kerning, like the PDF engine). Fonts of the computer (Calibri,
   Arial…) are used when text of the PDF is changed, so the change matches the rest. */

export interface LocalFace {
  family: string
  fullName: string
  postscriptName: string
  style: string
  blob(): Promise<Blob>
}

export interface CssFont {
  family: string
  weight: number
  style: 'normal' | 'italic'
}

const GEORGIAN_CSS = "'Noto Sans Georgian PDF'"
/** CSS families made for faces of the computer, by font key. */
const sysCss = new Map<string, string>()
const sysFaces = new Map<string, LocalFace>()

/** Which of bold and italic a font can do in the PDF (the others would only be faked on screen). */
export function fontCan(key: string): { bold: boolean; italic: boolean } {
  if (key === 'sans' || key === 'serif') return { bold: true, italic: true }
  if (key === 'mono') return { bold: true, italic: false }
  return { bold: false, italic: false }
}

export function cssFont(key: string, bold: boolean, italic: boolean): CssFont {
  if (key.startsWith('system:')) {
    const fam = sysCss.get(key)
    return { family: `${fam ? `'${fam}', ` : ''}${GEORGIAN_CSS}, sans-serif`, weight: 400, style: 'normal' }
  }
  const f = FONTS.find((x) => x.key === key) ?? FONTS[0]
  const can = fontCan(key)
  const generic = key === 'serif' ? 'serif' : key === 'mono' ? 'monospace' : 'sans-serif'
  return { family: key === 'sans' ? f.css : `${f.css.replace(/,\s*(serif|monospace|cursive|sans-serif)$/, '')}, ${GEORGIAN_CSS}, ${generic}`, weight: bold && can.bold ? 700 : 400, style: italic && can.italic ? 'italic' : 'normal' }
}

/** The name shown for a font key. */
export function fontLabel(key: string): string {
  if (key.startsWith('system:')) {
    const f = sysFaces.get(key)
    return f ? f.fullName : key.slice(7)
  }
  return FONTS.find((x) => x.key === key)?.label ?? key
}

let ctx: CanvasRenderingContext2D | null = null
/** Width in points of one line of text at `size` points. */
export function measure(text: string, size: number, key: string, bold: boolean, italic: boolean): number {
  ctx ??= document.createElement('canvas').getContext('2d')!
  const f = cssFont(key, bold, italic)
  ctx.font = `${f.style} ${f.weight} ${size}px ${f.family}`
  ctx.fontKerning = 'none'
  return ctx.measureText(text).width
}

/** Where the baseline of a line of text sits under its top, as a part of the font size: where the
    browser puts it in a line box 1.25 high, so the PDF gets text just where it is seen. */
export function baselineRatio(key: string, bold: boolean, italic: boolean): number {
  ctx ??= document.createElement('canvas').getContext('2d')!
  const f = cssFont(key, bold, italic)
  ctx.font = `${f.style} ${f.weight} 100px ${f.family}`
  const m = ctx.measureText('Hg')
  const asc = m.fontBoundingBoxAscent
  const desc = m.fontBoundingBoxDescent
  if (!(asc > 0)) return 0.95
  return ((LINE_HEIGHT * 100 - (asc + desc)) / 2 + asc) / 100
}

/** The lines of a text box as drawn (the same rule as the PDF writer's). */
export function layoutText(o: TextObj): string[] {
  const typed = o.text.split('\n')
  if (!o.wrap) return typed
  const out: string[] = []
  for (const para of typed) {
    let line = ''
    for (const w of para.split(/(\s+)/)) {
      const next = line + w
      if (line && measure(next.trimEnd(), o.size, o.font, o.bold, o.italic) > o.w + 0.5) {
        out.push(line.trimEnd())
        line = w.trimStart()
      } else line = next
    }
    out.push(line)
  }
  return out
}

/** The box a text needs: as wide as its longest line (unless it wraps), as tall as its lines. */
export function fitText(o: TextObj): { w: number; h: number } {
  const lines = layoutText(o)
  const h = Math.max(1, lines.length) * o.size * LINE_HEIGHT
  if (o.wrap) return { w: o.w, h }
  const w = Math.max(o.size * 0.6, ...lines.map((l) => measure(l, o.size, o.font, o.bold, o.italic))) + 1
  return { w, h }
}

/* ---------------- The computer's fonts ---------------- */

let faces: LocalFace[] | null = null
/** Fonts of the computer (empty if they can not be listed: not allowed, or not supported). */
export async function localFaces(): Promise<LocalFace[]> {
  if (faces) return faces
  const list = (await systemFonts()).flatMap((f) => f.faces) as LocalFace[]
  if (list.length) faces = list
  return list
}

export const faceStyle = (f: LocalFace): { bold: boolean; italic: boolean } => ({ bold: /bold|black|heavy|semibold|demi/i.test(f.style), italic: /italic|oblique/i.test(f.style) })

/** A face of the computer as a font key, ready to show and to embed. */
export async function faceKey(face: LocalFace): Promise<string> {
  const key = `system:${face.postscriptName}`
  if (!sysCss.has(key)) {
    const fam = `Sys ${face.postscriptName}`
    try {
      const ff = new FontFace(fam, `local("${face.fullName}"), local("${face.postscriptName}")`)
      document.fonts.add(await ff.load())
      sysCss.set(key, fam)
    } catch {
      sysCss.set(key, face.family)
    }
    sysFaces.set(key, face)
    rememberSystemFace(face)
  }
  return key
}

/** The face of the computer for text of the PDF: the very font if it is installed, else its family. */
export async function matchFace(ps: string | undefined, family: string, bold: boolean, italic: boolean): Promise<LocalFace | null> {
  const all = await localFaces()
  if (!all.length) return null
  if (ps) {
    const exact = all.find((f) => f.postscriptName === ps)
    if (exact) return exact
  }
  const fam = all.filter((f) => f.family.toLowerCase() === family.toLowerCase())
  if (!fam.length) return null
  return fam.find((f) => faceStyle(f).bold === bold && faceStyle(f).italic === italic) ?? fam.find((f) => /^(regular|normal|book|roman)$/i.test(f.style)) ?? fam[0]
}

/** The same family in another style (bold, italic), if the computer has it. */
export async function sibling(key: string, bold: boolean, italic: boolean): Promise<string | null> {
  const face = sysFaces.get(key)
  if (!face) return null
  const all = await localFaces()
  const match = all.find((f) => f.family === face.family && faceStyle(f).bold === bold && faceStyle(f).italic === italic)
  return match ? faceKey(match) : null
}

/** Families of the computer, each with its everyday face. */
export async function localFamilies(): Promise<{ family: string; face: LocalFace }[]> {
  const all = await localFaces()
  const map = new Map<string, LocalFace[]>()
  for (const f of all) map.set(f.family, [...(map.get(f.family) ?? []), f])
  return [...map]
    .map(([family, list]) => ({ family, face: list.find((f) => /^(regular|normal|book|roman)$/i.test(f.style)) ?? list[0] }))
    .sort((a, b) => a.family.localeCompare(b.family))
}

export const faceOf = (key: string): LocalFace | undefined => sysFaces.get(key)
