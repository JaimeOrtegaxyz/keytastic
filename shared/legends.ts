import { KEYS } from './keys.ts'

// How a set's legends are printed. 'plain' is Keytastic's own drawing (Helvetica, top-left). The other two follow the
// two legend traditions most sets are made in:
//   cherry: GMK's doubleshot legends. Alphas top-left, numbers stacked, modifiers as words in the middle of the cap.
//           Open Cherry (MIT, dakotafelder) stands in for Cherry's plotter font, which is based on Helvetica.
//   sa:     Signature Plastics' SA legends in Gorton Modified. Everything centred, modifiers as small bold capitals.
//           Open Gorton (MIT, dakotafelder) stands in for Gorton, which has no digital original.
// Neither maker publishes legend sizes: the proportions below are measured off renders, to within a few percent.
// Cherry's margins come from GMK's own render of a base kit (Olivia, as kept at matrixzj.github.io), from the edge of
// the top face to the ink, as shares of a 1u face: letters 0.135 to 0.145 in from the left and 0.10 down; a stacked
// pair 0.10 in, its upper sign 0.19 down and its lower one ending 0.11 above the front edge; a word 0.085 in on a 1u
// cap and 0.16 to 0.18 in on a wider one (Caps Lock alone 0.10).
// Both fonts are ASCII only, so arrows fall back to Helvetica.

export type LegendStyle = 'plain' | 'cherry' | 'sa'
export const LEGEND_STYLES: { id: LegendStyle; name: string }[] = [
  { id: 'plain', name: 'Plain' },
  { id: 'cherry', name: 'GMK Cherry' },
  { id: 'sa', name: 'SA Gorton' },
]

export const LEGEND_FONTS = [
  { family: 'Open Cherry', weight: 400, file: 'OpenCherry-Regular.otf' },
  { family: 'Open Gorton', weight: 400, file: 'OpenGorton-Regular.otf' },
  { family: 'Open Gorton', weight: 700, file: 'OpenGorton-Bold.otf' },
]
const FALLBACK = '"Helvetica Neue", Helvetica, Arial, sans-serif'
export const FAMILY: Record<Exclude<LegendStyle, 'plain'>, string> = {
  cherry: `"Open Cherry", ${FALLBACK}`,
  sa: `"Open Gorton", ${FALLBACK}`,
}

/** One line of a legend. Lengths in key units, measured from the top-left of the cap's top face; y is the baseline. */
export type LegendLine = { text: string; x: number; y: number; size: number; weight: number; anchor: 'start' | 'middle' | 'end'; family: string }

const CAP = 0.7 // cap height of both fonts, as a share of the font size
const ADVANCE = 0.66 // a monoline capital's average advance, as a share of the font size: enough to keep words inside the cap
const ONE_U_FACE = 0.67 // the top face of a 1u cap is about this wide and deep

// caps on the right of the board whose word sits against the right edge on a GMK set, the way the left ones sit against the left
const RIGHT = new Set(['enter', 'enter_iso', 'bksp', 'rshift', 'rshift_175', 'ralt', 'ralt_15', 'rmeta', 'rmeta_15', 'fn', 'rctrl', 'rctrl_15', 'rctrl_175', 'bksp_175', 'enter_15'])
const ARROWS: Record<string, string> = { '↑': '▲', '←': '◀', '↓': '▼', '→': '▶' }

/** The lines of one cap's legend in a style other than 'plain'. `fw`, `fh`: the top face's size in key units. */
export function legendLines(keyId: string, style: Exclude<LegendStyle, 'plain'>, fw: number, fh: number): LegendLine[] {
  const def = KEYS[keyId]
  if (!def?.label) return []
  const family = FAMILY[style]
  const lines = def.label.split('\n')
  const word = lines.length === 1 && lines[0].length > 1 && !/^F\d+$/.test(lines[0])
  const fkey = /^F\d+$/.test(lines[0])
  const arrow = lines.length === 1 && lines[0] in ARROWS
  /** The largest size up to `size` at which `text` fits in `room`. */
  const fit = (text: string, size: number, room: number) => Math.min(size, room / Math.max(1, text.length * ADVANCE))

  if (style === 'cherry') {
    const cap = 0.3 * fh
    const size = cap / CAP
    // each is where the text starts: the ink begins about 0.01 of a face further in
    const mx = 0.125 * ONE_U_FACE // letters
    const top = 0.11 * fh // our face is a little shallower than GMK's: the same distance in millimetres
    const room = fw - 2 * mx
    if (arrow) return [{ text: lines[0], x: fw / 2, y: fh / 2 + cap / 2, size, weight: 400, anchor: 'middle', family }]
    if (lines.length === 2) {
      const s = size * 0.73
      const c = s * CAP
      const px = 0.095 * ONE_U_FACE
      return [
        { text: lines[0], x: px, y: 0.19 * fh + c, size: s, weight: 400, anchor: 'start', family },
        { text: lines[1], x: px, y: 0.89 * fh, size: s, weight: 400, anchor: 'start', family },
      ]
    }
    if (word) {
      const wx = (def.w > 1 ? (keyId === 'caps' ? 0.09 : 0.155) : 0.08) * ONE_U_FACE
      const s = fit(lines[0], size * 0.6, fw - 2 * wx)
      const right = RIGHT.has(keyId) && def.w >= 1.5
      return [{ text: lines[0], x: right ? fw - wx : wx, y: fh / 2 + (s * CAP) / 2, size: s, weight: 400, anchor: right ? 'end' : 'start', family }]
    }
    const s = fit(fkey ? 'F12' : lines[0], size, room) // the F keys share one size: that of the longest
    return [{ text: lines[0], x: mx, y: top + s * CAP, size: s, weight: 400, anchor: 'start', family }]
  }

  // SA: centred on the face, a touch above the middle
  const cap = 0.38 * fh
  const size = cap / CAP
  const mid = 0.48 * fh
  const room = fw - 0.16 * ONE_U_FACE
  if (arrow) {
    const s = size * 0.55
    return [{ text: ARROWS[lines[0]], x: fw / 2, y: mid + (s * CAP) / 2, size: s, weight: 400, anchor: 'middle', family: FALLBACK }]
  }
  if (lines.length === 2) {
    const s = size * 0.6
    const c = s * CAP
    const gap = c * 0.75
    return [
      { text: lines[0], x: fw / 2, y: mid - gap / 2, size: s, weight: 400, anchor: 'middle', family },
      { text: lines[1], x: fw / 2, y: mid + gap / 2 + c, size: s, weight: 400, anchor: 'middle', family },
    ]
  }
  // Gorton's space is wide: a two-word modifier stacks, the way SA prints PAGE / UP
  if (word && lines[0].includes(' ')) {
    const [a, b] = lines[0].toUpperCase().split(' ', 2)
    const s = Math.min(fit(a, size * 0.45, room), fit(b, size * 0.45, room))
    const c = s * CAP
    const gap = c * 0.8
    return [
      { text: a, x: fw / 2, y: mid - gap / 2, size: s, weight: 700, anchor: 'middle', family },
      { text: b, x: fw / 2, y: mid + gap / 2 + c, size: s, weight: 700, anchor: 'middle', family },
    ]
  }
  if (word || fkey) {
    const text = lines[0].toUpperCase()
    const s = fit(text, size * (fkey ? 0.6 : 0.45), room)
    return [{ text, x: fw / 2, y: mid + (s * CAP) / 2, size: s, weight: fkey ? 400 : 700, anchor: 'middle', family }]
  }
  const s = fit(lines[0], size, room)
  return [{ text: lines[0], x: fw / 2, y: mid + (s * CAP) / 2, size: s, weight: 400, anchor: 'middle', family }]
}
