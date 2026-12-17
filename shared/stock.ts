import { hexToRgb } from './svg.ts'
import { GMK_ABS, SP_ABS, SP_PBT } from './stock-data.ts'

// Which colours a maker runs as stock, and how far a kit's colours are from them. This informs a design and never
// limits it: a maker will mix a custom colour, it just costs more (GMK: matched to RAL or Pantone, and the minimum run
// goes from 150 to 250 sets once any custom colour is in it, per GMK's "Guidelines for Custom GMK Keycap Set 14").

export type MakerId = 'gmk' | 'sp-abs' | 'sp-pbt'
export type StockColor = { code: string; hex: string }
export type Maker = { id: MakerId; name: string; short: string; colors: StockColor[]; custom: string }

const parse = (s: string): StockColor[] => s.split(' ').map((x) => ({ code: x.split(':')[0], hex: `#${x.split(':')[1]}` }))

export const MAKERS: Maker[] = [
  { id: 'gmk', name: 'GMK', short: 'GMK', colors: parse(GMK_ABS), custom: 'GMK mixes custom colours to a RAL or Pantone reference. Any custom colour raises the minimum run from 150 to 250 sets.' },
  { id: 'sp-abs', name: 'Signature Plastics ABS', short: 'SP', colors: parse(SP_ABS), custom: 'Signature Plastics colour-matches custom colours for a fee.' },
  { id: 'sp-pbt', name: 'Signature Plastics PBT', short: 'SP PBT', colors: parse(SP_PBT), custom: 'Signature Plastics colour-matches custom colours for a fee.' },
]
export const MAKER_BY_ID = Object.fromEntries(MAKERS.map((m) => [m.id, m])) as Record<MakerId, Maker>

// ---- CIEDE2000 colour difference ----
type Lab = [number, number, number]
function lab(hex: string): Lab {
  const lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = hexToRgb(hex).map(lin)
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}
const rad = Math.PI / 180
/** How different two colours look: about 1 is the smallest difference most people see side by side. */
export const deltaE = (h1: string, h2: string) => deltaELab(lab(h1), lab(h2))
export function deltaELab([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2)
  const Cm = (C1 + C2) / 2
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)))
  const ap1 = a1 * (1 + G), ap2 = a2 * (1 + G)
  const Cp1 = Math.hypot(ap1, b1), Cp2 = Math.hypot(ap2, b2)
  const hp = (a: number, b: number) => (a === 0 && b === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360)
  const hp1 = hp(ap1, b1), hp2 = hp(ap2, b2)
  const dL = L2 - L1, dC = Cp2 - Cp1
  let dh = 0
  if (Cp1 * Cp2 !== 0) dh = Math.abs(hp2 - hp1) <= 180 ? hp2 - hp1 : hp2 - hp1 > 180 ? hp2 - hp1 - 360 : hp2 - hp1 + 360
  const dH = 2 * Math.sqrt(Cp1 * Cp2) * Math.sin((dh / 2) * rad)
  const Lm = (L1 + L2) / 2, Cpm = (Cp1 + Cp2) / 2
  let hm = hp1 + hp2
  if (Cp1 * Cp2 !== 0) hm = Math.abs(hp1 - hp2) <= 180 ? hm / 2 : hm < 360 ? (hm + 360) / 2 : (hm - 360) / 2
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad)
  const dTheta = 30 * Math.exp(-(((hm - 275) / 25) ** 2))
  const Rc = 2 * Math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7))
  const Sl = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2)
  const Sc = 1 + 0.045 * Cpm, Sh = 1 + 0.015 * Cpm * T
  const Rt = -Math.sin(2 * dTheta * rad) * Rc
  return Math.sqrt((dL / Sl) ** 2 + (dC / Sc) ** 2 + (dH / Sh) ** 2 + Rt * (dC / Sc) * (dH / Sh))
}

// Within STOCK the difference is smaller than batch drift and the readings' own error: it is that colour.
// Up to NEAR it reads as a slightly different colour: stock would do if the picture allows.
export const STOCK = 2.5
export const NEAR = 6

export type Match = StockColor & { de: number; kind: 'stock' | 'near' | 'custom' }
const cache = new Map<string, Match>()
/** The maker's stock colour closest to `hex`, and how close it is. */
export function nearestStock(hex: string, maker: MakerId): Match {
  const key = `${maker}${hex.toLowerCase()}`
  const hit = cache.get(key)
  if (hit) return hit
  let best: StockColor = MAKER_BY_ID[maker].colors[0]
  let de = Infinity
  for (const c of MAKER_BY_ID[maker].colors) {
    const d = deltaE(hex, c.hex)
    if (d < de) (de = d), (best = c)
  }
  const m: Match = { ...best, de, kind: de <= STOCK ? 'stock' : de <= NEAR ? 'near' : 'custom' }
  cache.set(key, m)
  return m
}

// The hue, in CIELAB degrees, each family of the chart ends at. Reds wrap past 360.
const HUES = [45, 72, 100, 165, 225, 285, 330]
const charts = new Map<MakerId, StockColor[][]>()
/** A maker's whole stock as a chart: the neutrals, then one group per hue from red round to pink, each light to dark. */
export function stockChart(maker: MakerId): StockColor[][] {
  const hit = charts.get(maker)
  if (hit) return hit
  const groups: { c: StockColor; L: number }[][] = Array.from({ length: HUES.length + 1 }, () => [])
  for (const c of MAKER_BY_ID[maker].colors) {
    const [L, a, b] = lab(c.hex)
    const h = (Math.atan2(b, a) / rad + 360) % 360
    const hue = HUES.findIndex((end) => h < end)
    groups[Math.hypot(a, b) < 7 ? 0 : 1 + (hue < 0 ? 0 : hue)].push({ c, L })
  }
  const out = groups.filter((g) => g.length).map((g) => g.sort((x, y) => y.L - x.L).map((x) => x.c))
  charts.set(maker, out)
  return out
}
