// Generates the Dev Star mark: a bold D split by a beam (a narrow wedge) that
// starts at a four-point star in the top right and widens towards the bottom left.
// Writes resources/icon.svg and src/renderer/src/logoMark.ts. Run: node scripts/make-logo.cjs
// then `npm run icon` to rebuild the .ico/.png from the SVG.
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

// ---- Design parameters (256 user units, before fitting) ----
const LEFT = 44, TOP = 40, BOTTOM = 216 // the D's stem and height
const CX = 118, R = (BOTTOM - TOP) / 2, CY = TOP + R // the D's bowl (right half-disc)
const ROUND = 9 // corner radius of every piece
const STAR = { x: 190, y: 38 } // star centre = apex of the beam
const AIM = { x: 50, y: 206 } // the beam's bisector points here
const HALF = (7.5 * Math.PI) / 180 // half the beam's opening angle
const STAR_R = 20 // star outer radius
const FIT = 176 // the mark's largest side once fitted into 256
const PAD = 128 // fitted mark is centred on (128,128)

// ---- Geometry helpers ----
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a, b) => a.x * b.y - a.y * b.x
const rot = (v, t) => ({ x: v.x * Math.cos(t) - v.y * Math.sin(t), y: v.x * Math.sin(t) + v.y * Math.cos(t) })

/** The D shrunk by `inset` on every side, as a convex polygon (clockwise in y-down coordinates). */
function dShape(inset) {
  const r = R - inset, pts = []
  pts.push({ x: LEFT + inset, y: TOP + inset })
  for (let i = 0; i <= 96; i++) {
    const t = -Math.PI / 2 + (Math.PI * i) / 96
    pts.push({ x: CX + r * Math.cos(t), y: CY + r * Math.sin(t) })
  }
  pts.push({ x: LEFT + inset, y: BOTTOM - inset })
  return pts
}

/** Keeps the part of a convex polygon where cross(dir, p - origin) has the sign `side` (Sutherland–Hodgman). */
function clip(poly, origin, dir, side, offset) {
  // Shift the line by `offset` into the kept side, so the piece grows back onto the line after rounding.
  const n = { x: -dir.y, y: dir.x }
  const len = Math.hypot(n.x, n.y)
  const o = { x: origin.x + (side * n.x * offset) / len, y: origin.y + (side * n.y * offset) / len }
  const f = (p) => side * cross(dir, sub(p, o))
  const out = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    const fa = f(a), fb = f(b)
    if (fa >= 0) out.push(a)
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb)
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
  }
  return out.filter((p, i) => Math.hypot(p.x - out[(i + 1) % out.length].x, p.y - out[(i + 1) % out.length].y) > 1e-6)
}

/** Grows a convex polygon by r (Minkowski sum with a disc): straight edges pushed out, round corners. */
function grow(poly, r) {
  const n = poly.length
  // Orientation: positive area in y-down = clockwise on screen.
  let area = 0
  for (let i = 0; i < n; i++) area += cross(poly[i], poly[(i + 1) % n])
  const s = area > 0 ? 1 : -1
  const normal = (a, b) => {
    const d = sub(b, a), l = Math.hypot(d.x, d.y)
    return { x: (s * -d.y) / l * -1, y: (s * d.x) / l * -1 }
  }
  const parts = []
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n], p = poly[i], next = poly[(i + 1) % n]
    const n1 = normal(prev, p), n2 = normal(p, next)
    parts.push({ a: { x: p.x + n1.x * r, y: p.y + n1.y * r }, b: { x: p.x + n2.x * r, y: p.y + n2.y * r } })
  }
  return { parts, r, sweep: s > 0 ? 1 : 0 }
}

// ---- Build ----
const dir = sub(AIM, STAR)
// lineA is the wedge edge nearer the top-left corner (bounds the upper piece), lineB the other.
let lineA = rot(dir, -HALF), lineB = rot(dir, HALF)
{
  const tl = sub({ x: LEFT, y: TOP }, STAR)
  const angTo = (v) => Math.abs(Math.atan2(cross(v, tl), v.x * tl.x + v.y * tl.y))
  if (angTo(lineB) < angTo(lineA)) [lineA, lineB] = [lineB, lineA]
}
const base = dShape(ROUND)
// Which side of each line holds the top-left / bottom-right piece.
const topLeft = { x: LEFT, y: TOP }
const sideA = Math.sign(cross(lineA, sub(topLeft, STAR)))
const sideB = -Math.sign(cross(lineB, sub(topLeft, STAR)))
const upper = grow(clip(base, STAR, lineA, sideA, ROUND), ROUND)
const lower = grow(clip(base, STAR, lineB, sideB, ROUND), ROUND)

// Fit everything (pieces + star) into FIT, centred on PAD.
const all = [...upper.parts, ...lower.parts].flatMap((c) => [c.a, c.b])
all.push({ x: STAR.x, y: STAR.y - STAR_R }, { x: STAR.x + STAR_R, y: STAR.y })
let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
for (const p of all) {
  minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
  minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
}
const k = FIT / Math.max(maxX - minX, maxY - minY)
const ox = PAD - ((minX + maxX) / 2) * k, oy = PAD - ((minY + maxY) / 2) * k
const T = (p) => ({ x: p.x * k + ox, y: p.y * k + oy })
const f = (v) => +v.toFixed(2)

function pathOf(g) {
  const r = f(g.r * k)
  let d = ''
  g.parts.forEach((c, i) => {
    const a = T(c.a), b = T(c.b)
    d += (i === 0 ? `M${f(a.x)} ${f(a.y)}` : `L${f(a.x)} ${f(a.y)}`)
    if (Math.hypot(a.x - b.x, a.y - b.y) > 0.01) d += `A${r} ${r} 0 0 ${g.sweep} ${f(b.x)} ${f(b.y)}`
  })
  return d + 'Z'
}

const S = T(STAR)
const sr = STAR_R * k, sk = sr * 0.16
const star =
  `M${f(S.x)} ${f(S.y - sr)}Q${f(S.x + sk)} ${f(S.y - sk)} ${f(S.x + sr)} ${f(S.y)}` +
  `Q${f(S.x + sk)} ${f(S.y + sk)} ${f(S.x)} ${f(S.y + sr)}Q${f(S.x - sk)} ${f(S.y + sk)} ${f(S.x - sr)} ${f(S.y)}` +
  `Q${f(S.x - sk)} ${f(S.y - sk)} ${f(S.x)} ${f(S.y - sr)}Z`

// Beam: the wedge itself, from the apex to well past the D, for the launch flash.
const far = 330 / k
const beamPts = [STAR, { x: STAR.x + lineA.x / Math.hypot(lineA.x, lineA.y) * far, y: STAR.y + lineA.y / Math.hypot(lineA.x, lineA.y) * far },
  { x: STAR.x + lineB.x / Math.hypot(lineB.x, lineB.y) * far, y: STAR.y + lineB.y / Math.hypot(lineB.x, lineB.y) * far }].map(T)
const beam = `M${beamPts.map((p) => `${f(p.x)} ${f(p.y)}`).join('L')}Z`

// Rotation (degrees, SVG positive = clockwise) that turns each piece about the star so the beam closes.
const ang = (v) => Math.atan2(v.y, v.x)
const deg = (r) => f((r * 180) / Math.PI)
const closeUpper = deg(ang(dir) - ang(lineA))
const closeLower = deg(ang(dir) - ang(lineB))
const unit = { x: dir.x / Math.hypot(dir.x, dir.y), y: dir.y / Math.hypot(dir.x, dir.y) }

const P = { upper: pathOf(upper), lower: pathOf(lower), star, beam }

writeFileSync(join(__dirname, '..', 'resources', 'icon.svg'),
  `<!-- Dev Star: a bold D split by a beam of light that starts at a star. Generated by scripts/make-logo.cjs. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="60" fill="#F4F2EC"/>
  <g fill="#111111">
    <path d="${P.upper}"/>
    <path d="${P.lower}"/>
    <path d="${P.star}"/>
  </g>
</svg>
`)

writeFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'logoMark.ts'),
  `// Generated by scripts/make-logo.cjs: do not edit by hand.
// The mark in a 256 x 256 box: a D split by a beam that starts at a star.

export const MARK = {
  /** Top-left piece of the D. */
  upper: '${P.upper}',
  /** Bottom-right piece of the D. */
  lower: '${P.lower}',
  /** The four-point star at the beam's apex. */
  star: '${P.star}',
  /** The beam (the gap between the pieces), extended past the D. */
  beam: '${P.beam}',
  /** Star centre = beam apex, the pivot of the opening animation. */
  apex: { x: ${f(S.x)}, y: ${f(S.y)} },
  /** Unit vector along the beam, from the apex outwards. */
  dir: { x: ${f(unit.x)}, y: ${f(unit.y)} },
  /** Rotations (deg) about the apex that close the beam. */
  closeUpper: ${closeUpper},
  closeLower: ${closeLower}
} as const
`)
console.log('Logo written: resources/icon.svg, src/renderer/src/logoMark.ts', { k: f(k), closeUpper, closeLower })
