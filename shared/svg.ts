import { KEYS } from './keys.ts'
import { LAYOUT_BY_ID, type Layout, type PlacedKey } from './layouts.ts'
import { legendLines, type LegendStyle } from './legends.ts'
import { colorOf, type KitState } from './model.ts'

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
const toHex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')

/** amount > 0 lightens toward white, < 0 darkens toward black. */
export function shade(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex)
  const t = amount > 0 ? 255 : 0
  const a = Math.abs(amount)
  return toHex(r + (t - r) * a, g + (t - g) * a, b + (t - b) * a)
}
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 0 = grey, 1 = fully saturated. */
export function chroma(hex: string): number {
  const [r, g, b] = hexToRgb(hex)
  return (Math.max(r, g, b) - Math.min(r, g, b)) / 255
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export type SvgOpts = {
  unit?: number // px per 1u
  legends?: boolean
  showCase?: boolean
  withAddons?: boolean
  title?: string
  /** 'full' adds soft shadows and grain (editor, exports); 'lite' keeps the same lighting without filters (thumbnails). */
  quality?: 'full' | 'lite'
  /**
   * Draw one sheet of the three a render is made of: the case with every shadow, the caps, the grain. Stacked they are
   * the whole drawing, and only the caps change as keys are painted, so a page can leave the costly sheets alone.
   */
  layer?: 'under' | 'caps' | 'over' | 'marks'
  /** the keys the 'marks' sheet rings: a fourth sheet, for showing which keys are selected */
  marks?: string[]
  /** each key answers the pointer over its whole cell, not just its cap, so crossing from one cap to the next never lands on nothing */
  hit?: boolean
}

// Everything is drawn in fixed internal units (100 = 1u) and scaled by the viewBox, so shared
// definitions are identical in every SVG on a page and their ids can safely repeat.
const U = 100
const PAD = 42 // case margin around the keys
const GAP = 2.5 // half the gap between neighbouring caps
const R_OUT = 9
const R_TOP = 13
const SIDE = 16.5 // how far the top face sits in from the left/right edges
const BACK: Record<number, number> = { 1: 6, 2: 7, 3: 8.5, 4: 10 } // visible back wall, by sculpt row
const WALLS = 28 // back + front wall together
const WELL = 5.5
const TURN = 0.85 // how much of the top face's corner radius the wall-to-wall turn spans // the plate well reaches this far past the keys

const n = (v: number) => (Math.round(v * 10) / 10).toString()

/** Tones of one cap colour under a soft light from the upper left. */
function tones(hex: string) {
  const L = luminance(hex)
  const lift = L < 0.06 ? 0.15 : L < 0.18 ? 0.08 : 0 // very dark caps need lifted walls to keep their shape
  const t = (d: number) => shade(hex, d + (d < 0 ? lift * 0.9 : lift))
  return { topA: t(0.045), topB: t(0.005), back: t(0.05), left: t(-0.03), right: t(-0.14), front: t(-0.2) }
}

/** Gradient for one cap colour's top face. */
function colorDefs(hex: string): string {
  const c = tones(hex)
  return `<linearGradient id="tg${hex.slice(1)}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.topA}"/><stop offset="1" stop-color="${c.topB}"/></linearGradient>`
}

const key4 = (w: number, h: number) => `${Math.round(w * 100)}x${Math.round(h * 100)}`

function isoOutline(inset: number, r: number): string {
  // ISO enter in a 150 x 200 box: full-width top half, 125-wide bottom half, right aligned
  const x0 = inset, x1 = 25 + inset, x2 = 150 - inset
  const y0 = inset, y1 = 100 - inset, y2 = 200 - inset
  return `M${x0 + r},${y0} H${x2 - r} Q${x2},${y0} ${x2},${y0 + r} V${y2 - r} Q${x2},${y2} ${x2 - r},${y2} H${x1 + r} Q${x1},${y2} ${x1},${y2 - r} V${y1 + r} Q${x1},${y1} ${x1 - r},${y1} H${x0 + r} Q${x0},${y1} ${x0},${y1 - r} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} Z`
}

/**
 * One cap, drawn at the origin: four lit walls and a near-flat top face.
 * The walls meet on the diagonals between the outer corners and the top face's corners. A cap's vertical corners
 * are rounder than its top edges, so each wall's tone turns into its neighbour's across the width of the top
 * face's rounded corner instead of along a hard line.
 */
function capDef(id: string, w: number, h: number, p: number, hex: string, iso: boolean): string {
  const c = tones(hex)
  const W = w * U, H = h * U
  const back = BACK[p] ?? 7
  const tx0 = SIDE, tx1 = W - SIDE, ty0 = GAP + back, ty1 = H - GAP - (WALLS - back)
  const tg = `tg${hex.slice(1)}`
  if (iso) {
    return (
      `<g id="${id}"><path d="${isoOutline(GAP, R_OUT)}" fill="${c.front}"/>` +
      `<path d="${isoOutline(GAP, R_OUT)}" fill="none" stroke="${c.left}" stroke-width="6" clip-path="url(#cliso)" opacity=".6"/>` +
      `<g transform="translate(12.5 3) scale(0.82 0.89)"><path d="${isoOutline(GAP, R_TOP)}" fill="url(#${tg})"/><path d="${isoOutline(GAP, R_TOP)}" fill="url(#glow)"/><path d="${isoOutline(GAP, R_TOP)}" fill="none" stroke="url(#edge)" stroke-width="1.3"/></g></g>`
    )
  }
  const o = `x="${GAP}" y="${GAP}" width="${n(W - 2 * GAP)}" height="${n(H - 2 * GAP)}" rx="${R_OUT}"`
  const top = `x="${n(tx0)}" y="${n(ty0)}" width="${n(tx1 - tx0)}" height="${n(ty1 - ty0)}" rx="${R_TOP}"`
  const pts = (...xy: number[]) => xy.map((v, i) => n(v) + (i % 2 ? ' ' : ',')).join('').trim()
  // the soft turn between two walls at one corner. sx/sy: which corner; a/b: tones of the horizontal and vertical wall
  const turn = (sx: 1 | -1, sy: 1 | -1, a: string, b: string, k: string): string => {
    const px = sx > 0 ? tx1 : tx0, py = sy > 0 ? ty1 : ty0
    const ox = sx > 0 ? W : 0, oy = sy > 0 ? H : 0
    const len = Math.hypot(ox - px, oy - py)
    const ux = (ox - px) / len, uy = (oy - py) / len
    // normal to the seam, pointing into the vertical wall
    let nx = -uy, ny = ux
    if (-sy * R_TOP * ny < 0) (nx = -nx), (ny = -ny)
    // the turn spans the top face's rounded corner: from where it leaves one edge to where it joins the other
    const dv = Math.abs(sy * R_TOP * ny) * TURN
    const dh = Math.abs(sx * R_TOP * nx) * TURN
    const ix = px - ux * 2 * R_TOP, iy = py - uy * 2 * R_TOP // start under the top face
    const ex = ox + ux * 6, ey = oy + uy * 6 // run past the outer corner; the outline clips it
    const gid = `${id}${k}`
    return (
      `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${n(px - nx * dh)}" y1="${n(py - ny * dh)}" x2="${n(px + nx * dv)}" y2="${n(py + ny * dv)}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>` +
      `<polygon points="${pts(ix - nx * dh, iy - ny * dh, ex - nx * dh, ey - ny * dh, ex + nx * dv, ey + ny * dv, ix + nx * dv, iy + ny * dv)}" fill="url(#${gid})"/>`
    )
  }
  return (
    `<g id="${id}"><g clip-path="url(#cl${key4(w, h)})">` +
    `<rect ${o} fill="${c.front}"/>` +
    `<polygon points="${pts(0, 0, W, 0, tx1, ty0, tx1, ty0 + R_TOP, tx0, ty0 + R_TOP, tx0, ty0)}" fill="${c.back}"/>` +
    `<polygon points="${pts(0, H, tx0, ty1, tx0, ty1 - R_TOP, tx1, ty1 - R_TOP, tx1, ty1, W, H)}" fill="${c.front}"/>` +
    `<polygon points="${pts(0, 0, tx0, ty0, tx0 + R_TOP, ty0, tx0 + R_TOP, ty1, tx0, ty1, 0, H)}" fill="${c.left}"/>` +
    `<polygon points="${pts(W, 0, W, H, tx1, ty1, tx1 - R_TOP, ty1, tx1 - R_TOP, ty0, tx1, ty0)}" fill="${c.right}"/>` +
    turn(-1, -1, c.back, c.left, 'a') + turn(1, -1, c.back, c.right, 'b') + turn(-1, 1, c.front, c.left, 'c') + turn(1, 1, c.front, c.right, 'd') +
    // every wall darkens from the top edge down to where it meets the plate
    `<polygon points="${pts(0, 0, W, 0, tx1, ty0, tx0, ty0)}" fill="url(#fb)"/>` +
    `<polygon points="${pts(0, H, tx0, ty1, tx1, ty1, W, H)}" fill="url(#ff)"/>` +
    `<polygon points="${pts(0, 0, tx0, ty0, tx0, ty1, 0, H)}" fill="url(#fl)"/>` +
    `<polygon points="${pts(W, 0, W, H, tx1, ty1, tx1, ty0)}" fill="url(#fr)"/>` +
    `</g>` +
    `<rect ${top} fill="url(#${tg})"/><rect ${top} fill="url(#glow)"/>` +
    `<rect ${top} fill="none" stroke="url(#edge)" stroke-width="1.3"/></g>`
  )
}

/** Keys with a homing bar: the small raised ridge under the legend that the index fingers rest on. */
export const HOMING = new Set(['f', 'j'])

function homingBar(w: number, p: number, hex: string): string {
  const bw = 22, bh = 4
  const x = (w * U - bw) / 2
  const y = U - GAP - (WALLS - (BACK[p] ?? 7)) - 9.5 // near the front edge, clear of the legend
  // lit from the upper left: the ridge throws a short shadow below itself and catches light along its top
  return (
    `<rect x="${n(x + 0.6)}" y="${n(y + 1.8)}" width="${bw}" height="${bh}" rx="2" fill="#000" fill-opacity=".3"/>` +
    `<rect x="${n(x)}" y="${n(y)}" width="${bw}" height="${bh}" rx="2" fill="${tones(hex).topA}"/>` +
    `<rect x="${n(x + 1.5)}" y="${n(y + 0.5)}" width="${bw - 3}" height="1.3" rx=".65" fill="#fff" fill-opacity=".3"/>`
  )
}

function legendSvg(label: string, x: number, y: number, w: number, color: string, keyId: string, style: LegendStyle): string {
  if (!label) return ''
  if (style !== 'plain') {
    // the top face starts SIDE in from the cap's sides and GAP below y, and is 67 deep
    const x0 = x + SIDE, y0 = y + GAP
    return legendLines(keyId, style, (w * U - 2 * SIDE) / U, 0.67)
      .map((l) => `<text x="${n(x0 + l.x * U)}" y="${n(y0 + l.y * U)}" font-size="${n(l.size * U)}" font-weight="${l.weight}" font-family="${esc(l.family)}" text-anchor="${l.anchor}" fill="${color}" fill-opacity=".95">${esc(l.text)}</text>`)
      .join('')
  }
  const lines = label.split('\n')
  const tx = x + SIDE + 7
  const text = (s: string, ty: number, size: number, weight = 600) =>
    `<text x="${n(tx)}" y="${n(ty)}" font-size="${n(size)}" font-weight="${weight}" fill="${color}" fill-opacity=".93">${esc(s)}</text>`
  // the top face runs from y + 2.5 to y + 69.5: both lines sit inside it with the same margin above and below,
  // the way the 3D caps carry them (the lower one used to rest on the front edge)
  if (lines.length === 2) return text(lines[0], y + 29, 21) + text(lines[1], y + 57, 21)
  const s = lines[0]
  if (s.length === 1) return text(s, y + 49, /[A-Z]/.test(s) ? 33 : 29, 700)
  const size = Math.min(19, ((w * U - 2 * SIDE - 12) / (s.length * 0.58)))
  return text(s, y + 39, size, 500)
}

const foot = (id: string, x1: number, y1: number, x2: number, y2: number) =>
  `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".17"/></linearGradient>`

const SHARED_DEFS =
  foot('fb', 0, 1, 0, 0) + foot('ff', 0, 0, 0, 1) + foot('fl', 1, 0, 0, 0) + foot('fr', 0, 0, 1, 0) +
  // the top face is close to planar: only a faint falloff away from the light
  `<radialGradient id="glow" cx=".4" cy=".25" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".055"/><stop offset=".7" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".02"/></radialGradient>` +
  // where the top face rolls into the walls: a soft line, lighter toward the light
  `<linearGradient id="edge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".45" stop-color="#fff" stop-opacity=".04"/><stop offset=".6" stop-color="#000" stop-opacity=".02"/><stop offset="1" stop-color="#000" stop-opacity=".1"/></linearGradient>` +
  // the case's chamfer catches more light than a cap edge does
  `<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".8"/><stop offset=".4" stop-color="#fff" stop-opacity=".08"/><stop offset=".62" stop-color="#000" stop-opacity=".05"/><stop offset="1" stop-color="#000" stop-opacity=".38"/></linearGradient>` +
  `<clipPath id="cliso"><path d="${isoOutline(GAP, R_OUT)}"/></clipPath>` +
  `<filter id="soft" x="-5%" y="-10%" width="110%" height="125%"><feGaussianBlur stdDeviation="2.6"/></filter>` +
  `<filter id="wide" x="-5%" y="-10%" width="110%" height="130%"><feGaussianBlur stdDeviation="7"/></filter>` +
  `<filter id="softer" x="-10%" y="-20%" width="120%" height="150%"><feGaussianBlur stdDeviation="14"/></filter>` +
  // fine grain: dark and light specks from one noise field
  `<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.3" numOctaves="2" seed="7" result="t"/>` +
  `<feColorMatrix in="t" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1.1 0 0 0 -.55" result="d"/>` +
  `<feColorMatrix in="t" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -1.1 0 0 0 .55" result="l"/>` +
  `<feMerge><feMergeNode in="d"/><feMergeNode in="l"/></feMerge></filter>`

/** Outlines given in key units, as one path from the drawing's corner. */
const outlinePath = (rings: [number, number][][]) => rings.map((c) => `M${c.map(([x, y]) => `${n(x * U + PAD)} ${n(y * U + PAD)}`).join('L')}z`).join('')

/**
 * What stands on a split's circuit board, seen from above, as the 3D view shows it (client/Board3D.tsx): the
 * controller's flat back with its two rows of solder joints, the display over it, the jack, the reset button and
 * the screws in the plate. A part that hangs under the board is not seen from here. Sizes are the parts' own, in mm.
 */
function fittingsSVG(parts: NonNullable<Layout['parts']>): string {
  const mm = U / 19.05, out: string[] = []
  const at = (v: number) => v * U + PAD
  // a box w by h mm whose centre is dx, dy mm from (x, y)
  const box = (x: number, y: number, dx: number, dy: number, w: number, h: number, fill: string, rx = 0.5, more = '') =>
    `<rect x="${n(at(x) + (dx - w / 2) * mm)}" y="${n(at(y) + (dy - h / 2) * mm)}" width="${n(w * mm)}" height="${n(h * mm)}" rx="${n(rx * mm)}" fill="${fill}"${more}/>`
  const dot = (x: number, y: number, dx: number, dy: number, r: number, fill: string, more = '') => `<circle cx="${n(at(x) + dx * mm)}" cy="${n(at(y) + dy * mm)}" r="${n(r * mm)}" fill="${fill}"${more}/>`
  const board = '#16213f', black = '#17181b', silver = '#c4c7cc', gold = '#c9a24a'
  for (const [x, y] of parts.posts) out.push(dot(x, y, 0, 0, 1.75, silver, ' stroke="#00000055" stroke-width="1"'), dot(x, y, 0, 0, 0.7, '#6f7378'))
  for (const [x, y] of parts.resets) out.push(box(x, y, 0, 0, 3, 5, silver, 0.4), dot(x, y, 0, 0, 0.9, black))
  for (const j of parts.jacks) {
    if (j.under) continue
    const along = j.dx !== 0
    out.push(box(j.x, j.y, j.dx * -1, j.dy * -1, along ? 2 : 5, along ? 5 : 2, black, 0.8))
    out.push(box(j.x, j.y, j.dx * 6, j.dy * 6, along ? 12 : 6, along ? 6 : 12, black, 0.6))
    for (const d of [3.2, 5.7, 9]) out.push(box(j.x, j.y, j.dx * d + (along ? 0 : j.dy * -1.2), j.dy * d + (along ? j.dx * 1.2 : 0), along ? 1.8 : 1.5, along ? 1.5 : 1.8, '#a9acb1', 0.1))
  }
  for (const c of parts.controllers) {
    out.push(box(c.x, c.y, 1, 1.6, 17.8, 33, '#000', 0.6, ' fill-opacity=".3"'), box(c.x, c.y, 0, -17.3, 7.5, 1.8, silver, 0.3), box(c.x, c.y, 0, 0, 17.8, 33, board, 0.6))
    for (const side of [-7.62, 7.62]) for (let i = 0; i < 12; i++) out.push(dot(c.x, c.y, side, -13.97 + i * 2.54, 0.8, silver))
  }
  for (const d of parts.screens) {
    // the header is at (x, y); the module runs 36.5 mm up the board from it, and its glass covers the far 30 mm
    out.push(box(d.x, d.y, 1.4, -15.6, 12.1, 37.9, '#000', 0.5, ' fill-opacity=".34"'), box(d.x, d.y, 0, -17.55, 12.1, 37.9, board, 0.5))
    out.push(box(d.x, d.y, 0, -21.45, 12.1, 30.1, '#07080b', 0.3), box(d.x, d.y, 0, -21.45, 11.3, 27.5, '#020203', 0.2), box(d.x, d.y, -2.6, -21.45, 2.2, 27.5, '#fff', 0.2, ' fill-opacity=".05"'))
    out.push(box(d.x, d.y, 3.81, 0, 1.9, 1.9, gold, 0.1))
    for (const dx of [-3.81, -1.27, 1.27, 3.81]) out.push(dot(d.x, d.y, dx, 0, 0.75, silver))
  }
  return out.join('')
}

/** Pixel size of a rendered layout. */
export function svgSize(layoutId: string, o: SvgOpts = {}): { width: number; height: number } {
  const layout: Layout = LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl
  const k = (o.unit ?? 54) / U
  const m = o.quality === 'full' ? 34 : 0
  return { width: (layout.width * U + 2 * PAD + 2 * m) * k, height: (layout.height * U + 2 * PAD + 2 * m + (o.title ? 60 : 0)) * k }
}

/**
 * Top-down render of a proposal on one layout, lit like a product shot: caps with four shaded walls and a
 * near-flat top, sitting in a dark plate well cut into the case. Used by the UI, thumbnails, exports and the critic.
 */
export function renderSVG(p: KitState, layoutId: string, o: SvgOpts = {}): string {
  const layout: Layout = LAYOUT_BY_ID[layoutId] ?? LAYOUT_BY_ID.tkl
  const full = o.quality === 'full'
  const m = full ? 34 : 0 // room for the case's own shadow
  const on = (layer: NonNullable<SvgOpts['layer']>) => !o.layer || o.layer === layer
  const titleH = o.title ? 60 : 0
  const cw = layout.width * U + 2 * PAD
  const ch = layout.height * U + 2 * PAD
  const W = cw + 2 * m
  const H = ch + 2 * m + titleH
  const { width, height } = svgSize(layoutId, o)
  const caseHex = p.caseColor || '#d9d5cc'
  const caseL = luminance(caseHex)
  const plate = shade(caseHex, caseL < 0.1 ? -0.55 : -0.8)

  const defs = new Map<string, string>()
  const place = (key: PlacedKey, inner: string, dx = 0, dy = 0) => {
    const t = `translate(${n(key.x * U + dx)} ${n(key.y * U + dy)})`
    return key.r ? `<g transform="translate(${dx} ${dy}) rotate(${key.r} ${n(key.rx * U)} ${n(key.ry * U)}) translate(${n(key.x * U)} ${n(key.y * U)})">${inner}</g>` : `<g transform="${t}">${inner}</g>`
  }
  const outline = (key: PlacedKey, grow: number, fill: string, r = R_OUT + grow, more = '') => {
    const def = KEYS[key.id]
    if (def.shape === 'iso') return `<path d="${isoOutline(GAP - grow, r)}" fill="${fill}"${more}/>`
    return `<rect x="${n(GAP - grow)}" y="${n(GAP - grow)}" width="${n(key.w * U - 2 * GAP + 2 * grow)}" height="${n(key.h * U - 2 * GAP + 2 * grow)}" rx="${n(r)}" fill="${fill}"${more}/>`
  }

  const caps: string[] = []
  for (const key of on('caps') ? layout.keys : []) {
    const def = KEYS[key.id]
    const c = colorOf(p, key.id, o.withAddons !== false)
    const iso = def.shape === 'iso'
    const id = `k${iso ? 'iso' : key4(key.w, key.h)}p${key.p}c${c.hex.slice(1)}`
    if (!defs.has(id)) defs.set(id, capDef(id, key.w, key.h, key.p, c.hex, iso))
    const tg = `tg${c.hex.slice(1)}`
    if (!defs.has(tg)) defs.set(tg, colorDefs(c.hex))
    const cl = `cl${key4(key.w, key.h)}`
    if (!iso && !defs.has(cl)) defs.set(cl, `<clipPath id="${cl}"><rect x="${GAP}" y="${GAP}" width="${n(key.w * U - 2 * GAP)}" height="${n(key.h * U - 2 * GAP)}" rx="${R_OUT}"/></clipPath>`)
    const legend = o.legends !== false && c.showLegend ? legendSvg(def.label, iso ? 12 : 0, BACK[key.p] ?? 7, key.w, c.legend, key.id, p.legendStyle ?? 'plain') : ''
    const cell = !o.hit ? '' : iso ? `<path d="${isoOutline(0, 0)}" fill="none" pointer-events="all"/>` : `<rect width="${n(key.w * U)}" height="${n(key.h * U)}" fill="none" pointer-events="all"/>`
    const inner = `${cell}<use href="#${id}"/>${legend}${HOMING.has(key.id) ? homingBar(key.w, key.p, c.hex) : ''}`
    const rot = key.r ? ` transform="rotate(${key.r} ${n(key.rx * U)} ${n(key.ry * U)})"` : ''
    // data-c and the --kx/--ky position let the page light one colour or run a wave across the board with CSS alone
    caps.push(`<g class="key" data-key="${key.id}" data-c="${c.hex.slice(1)}" style="--kx:${n(key.x)};--ky:${n(key.y)}"${rot}><g transform="translate(${n(key.x * U)} ${n(key.y * U)})">${inner}</g></g>`)
  }

  // one outline under every key. The plain ones go into a single path: four of these per board, times every board in the
  // gallery, is most of what a page has to build
  const all = (grow: number, fill: string, dx = 0, dy = 0, r = R_OUT + grow) => {
    const odd = layout.keys.filter((k) => k.r || KEYS[k.id].shape === 'iso')
    const d = layout.keys.filter((k) => !odd.includes(k)).map((k) => {
      const w = k.w * U - 2 * GAP + 2 * grow, h = k.h * U - 2 * GAP + 2 * grow
      return `M${n(k.x * U + dx + GAP - grow + r)} ${n(k.y * U + dy + GAP - grow)}h${n(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}v${n(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${n(2 * r - w)}a${r} ${r} 0 0 1 ${-r} ${-r}v${n(2 * r - h)}a${r} ${r} 0 0 1 ${r} ${-r}z`
    })
    return `<path d="${d.join('')}" fill="${fill}"/>${odd.map((k) => place(k, outline(k, grow, fill, r), dx, dy)).join('')}`
  }
  const cg = `cg${caseHex.slice(1)}`
  defs.set(cg, `<linearGradient id="${cg}" x1="0" y1="0" x2="0.25" y2="1"><stop offset="0" stop-color="${shade(caseHex, 0.07)}"/><stop offset="1" stop-color="${shade(caseHex, -0.09)}"/></linearGradient>`)

  const out: string[] = []
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(W)} ${n(H)}" width="${Math.round(width)}" height="${Math.round(height)}" font-family="Helvetica Neue, Helvetica, Arial, sans-serif">`,
  )
  out.push(`<defs>${SHARED_DEFS}${[...defs.values()].join('')}</defs>`)
  if (o.title) out.push(`<text x="${m + 4}" y="40" font-size="30" font-weight="600" fill="#888">${esc(o.title)}</text>`)
  out.push(`<g transform="translate(${m} ${m + titleH})">`)
  if (on('under') && o.showCase !== false) {
    // the case's own shadow on the desk, its chamfered edge, then its top surface
    if (layout.cases && layout.parts) {
      // a split has no case: its circuit board, dark, on a bottom plate with the same outline, then the switch
      // plate in the kit's colour, cut back where the controller and the display stand on the board
      const under = outlinePath(layout.parts.unders), d = outlinePath(layout.parts.plates)
      if (full) out.push(`<path d="${under}" transform="translate(0 10)" fill="#000" fill-opacity=".36" filter="url(#softer)"/>`)
      out.push(`<path d="${under}" fill="${shade(caseHex, -0.86)}"/>`)
      out.push(`<path d="${d}" transform="translate(1 3)" fill="#000" fill-opacity=".3"/><path d="${d}" fill="url(#${cg})" stroke="${shade(caseHex, -0.22)}" stroke-width="1.5"/>`)
      out.push(fittingsSVG(layout.parts))
      for (const k of layout.knobs ?? []) {
        const at = `cx="${n(k.x * U + PAD)}" cy="${n(k.y * U + PAD)}"`
        out.push(`<circle ${at} r="${n(k.r * U + 3)}" transform="translate(1.5 7)" fill="#000" fill-opacity=".35"/><circle ${at} r="${n(k.r * U)}" fill="${shade(caseHex, -0.35)}"/><circle ${at} r="${n(k.r * U - 5)}" fill="url(#${cg})" stroke="${shade(caseHex, 0.18)}" stroke-width="1.4"/>`)
      }
    } else {
    if (full) out.push(`<rect x="12" y="30" width="${n(cw - 24)}" height="${n(ch - 16)}" rx="30" fill="#000" fill-opacity=".36" filter="url(#softer)"/>`)
    out.push(`<rect width="${n(cw)}" height="${n(ch)}" rx="26" fill="${shade(caseHex, -0.2)}"/>`)
    out.push(`<rect width="${n(cw)}" height="${n(ch)}" rx="26" fill="none" stroke="url(#rim)" stroke-width="3"/>`)
    out.push(`<rect x="5" y="4" width="${n(cw - 10)}" height="${n(ch - 10)}" rx="22" fill="url(#${cg})"/>`)
    }
  }
  out.push(`<g transform="translate(${PAD} ${PAD})">`)
  if (on('under') && o.showCase !== false && !layout.cases) {
    // the well cut into the case: a lit chamfer on its lower-right lip, then the dark plate
    out.push(all(WELL, shade(caseHex, 0.25), 1.4, 2, 4))
    out.push(all(WELL, shade(caseHex, -0.3), -1, -1.4, 4))
    out.push(all(WELL, plate, 0, 0, 4))
  }
  // each cap's shadow: a broad soft one that reaches the case, a tighter one on the plate, a contact line
  if (on('under')) {
    if (full) out.push(`<g filter="url(#wide)" opacity=".3">${all(0, '#000', 4, 11)}</g>`)
    if (full) out.push(`<g filter="url(#soft)" opacity=".6">${all(1, '#000', 1.5, 5.5)}</g>`)
    out.push(`<g opacity="${full ? '.4' : '.5'}">${all(0.5, '#000', 0.5, 2.2)}</g>`)
  }
  out.push(caps.join(''))
  if (o.layer === 'marks') {
    // a white ring over a dark one, so it reads on a cap of any colour; every dark ring first, so none covers a white one
    const picked = new Set(o.marks)
    const ring = (more: string, fill = 'none') => layout.keys.filter((k) => picked.has(k.id)).map((k) => place(k, outline(k, 1, fill, undefined, more))).join('')
    out.push(`<g pointer-events="none">${ring(' stroke="#0a0c10" stroke-opacity=".6" stroke-width="8"')}${ring(' fill-opacity=".16" stroke="#fff" stroke-width="3.5"', '#fff')}</g>`)
  }
  out.push('</g>')
  // grain is noise over a whole rectangle, so on a split it has to be cut to the halves
  if (on('over') && full && o.showCase !== false) out.push(`${layout.parts ? `<clipPath id="bodies-${layout.id}"><path d="${outlinePath(layout.parts.plates)}"/></clipPath>` : ''}<rect${layout.cases ? ' clip-path="url(#bodies-${layout.id})"' : ''} width="${n(cw)}" height="${n(ch)}" rx="26" filter="url(#grain)" opacity=".22" pointer-events="none"/>`)
  out.push('</g></svg>')
  return out.join('')
}

/** Several layouts stacked in one image, for the generator's self-critique and the all-layouts export. */
export function renderSheet(p: KitState, layoutIds: string[], unit = 36, legends = false, quality: 'full' | 'lite' = 'lite'): string {
  let y = 12
  let W = 0
  const parts: string[] = []
  for (const id of layoutIds) {
    const o: SvgOpts = { unit, legends, quality, title: LAYOUT_BY_ID[id].name }
    const { width, height } = svgSize(id, o)
    parts.push(`<svg x="12" y="${y}" ${renderSVG(p, id, o).slice(4)}`)
    y += height + 16
    W = Math.max(W, width)
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(W + 24)}" height="${Math.ceil(y)}" viewBox="0 0 ${Math.ceil(W + 24)} ${Math.ceil(y)}"><rect width="100%" height="100%" fill="#eff1f4"/>${parts.join('')}</svg>`
}
