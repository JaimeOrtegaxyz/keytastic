import { KEYS } from './keys.ts'
import { HALVES, type Pt } from './splits.ts'
import { plateOutline } from './outline.ts'

// A layout is rows of keycap ids and gaps. Sizes come from the keycap, never the layout.
type Item = string | number // key id, or a horizontal gap in units
type Row = { y: number; p: 1 | 2 | 3 | 4; x?: number; keys: Item[] }
type Block = { r?: number; rx?: number; ry?: number; rows: Row[] }

export type PlacedKey = {
  id: string
  x: number
  y: number
  w: number
  h: number
  p: 1 | 2 | 3 | 4 // sculpt row
  r: number // rotation in degrees, clockwise on screen
  rx: number
  ry: number
}

export type Layout = {
  id: string
  name: string
  short: string // what it is called next to its group's name
  group: string
  keys: PlacedKey[]
  width: number
  height: number
  mirror: Record<string, string> // left/right counterpart of each key in the main block
  // A board whose case is not one rectangle around its keys: the outline of each of its bodies, with positive area. The
  // layout's size is then theirs, less the margin a plain case leaves around the keys (CASE_MARGIN)
  cases?: Pt[][]
  // What a board without a case is made of, in the layout's own frame: see shared/splits.ts
  parts?: {
    plates: Pt[][] // the switch plate of each body
    unders: Pt[][] // under it, the outline that its circuit board and its bottom plate share
    posts: Pt[]
    controllers: { x: number; y: number; down: boolean }[]
    screens: { x: number; y: number; low: boolean }[] // low: it stands on the board itself, with no controller under it
    jacks: { x: number; y: number; dx: number; dy: number; under: boolean }[]
    plugs: Pt[]
    resets: Pt[]
  }
  knobs?: { x: number; y: number; r: number }[]
}
/** How far a plain case reaches past its keys, in key units. */
export const CASE_MARGIN = 0.42

const NUM = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'minus', 'equal']
const Q = ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p']
const A = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l']
const Z = ['z', 'x', 'c', 'v', 'b', 'n', 'm']

type Bottom = 'std' | 'tsangan' | 'wkl' | 'hhkb' | 'arrows' | 'blocker' | 'blocker7'
const BOTTOMS: Record<Bottom, Item[]> = {
  std: ['lctrl', 'lmeta', 'lalt', 'space', 'ralt', 'rmeta', 'fn', 'rctrl'],
  tsangan: ['lctrl_15', 'lmeta_1u', 'lalt_15', 'space_7', 'ralt_15', 'rmeta_1u', 'rctrl_15'],
  wkl: ['lctrl_15', 1, 'lalt_15', 'space_7', 'ralt_15', 1, 'rctrl_15'],
  hhkb: [1.5, 'lalt_1u', 'lmeta_15', 'space_7', 'rmeta_15', 'ralt_1u', 1.5],
  // with the arrows tucked in: three 1u modifiers hard against them, or full-size ones and a gap (the "blocker")
  arrows: ['lctrl', 'lmeta', 'lalt', 'space', 'ralt_1u', 'fn_1u', 'rctrl_1u', 'left', 'down', 'right'],
  blocker: ['lctrl', 'lmeta', 'lalt', 'space', 'ralt', 'rctrl', 0.5, 'left', 'down', 'right'],
  blocker7: ['lctrl_15', 'lmeta_1u', 'lalt_15', 'space_7', 'ralt_15', 0.5, 'left', 'down', 'right'],
}

type MainOpts = { y?: number; iso?: boolean; bottom?: Bottom | Item[]; first?: string; hhkbTop?: boolean; lshift?: string; rshift?: Item[] }

/** The 15u main cluster: number row to bottom row. */
function main(o: MainOpts = {}): Row[] {
  const y = o.y ?? 0
  const first = o.first ?? 'grave'
  const bottom = Array.isArray(o.bottom) ? o.bottom : BOTTOMS[o.bottom ?? 'std']
  const rshift = o.rshift ?? ['rshift']
  const rows: Row[] = []
  if (o.hhkbTop) {
    rows.push({ y, p: 1, keys: ['esc', ...NUM, 'bslash_1u', 'grave'] })
    rows.push({ y: y + 1, p: 2, keys: ['tab', ...Q, 'lbracket', 'rbracket', 'bksp_15'] })
    rows.push({ y: y + 2, p: 3, keys: ['ctrl_175', ...A, 'semicolon', 'quote', 'enter'] })
    rows.push({ y: y + 3, p: 4, keys: ['lshift', ...Z, 'comma', 'period', 'slash', 'rshift_175', 'fn_r4'] })
  } else if (o.iso) {
    rows.push({ y, p: 1, keys: [first, ...NUM, 'bksp'] })
    rows.push({ y: y + 1, p: 2, keys: ['tab', ...Q, 'lbracket', 'rbracket', 'enter_iso'] })
    rows.push({ y: y + 2, p: 3, keys: ['caps', ...A, 'semicolon', 'quote', 'hash_iso'] })
    rows.push({ y: y + 3, p: 4, keys: ['lshift_125', 'bslash_iso', ...Z, 'comma', 'period', 'slash', ...rshift] })
  } else {
    rows.push({ y, p: 1, keys: [first, ...NUM, 'bksp'] })
    rows.push({ y: y + 1, p: 2, keys: ['tab', ...Q, 'lbracket', 'rbracket', 'bslash'] })
    rows.push({ y: y + 2, p: 3, keys: ['caps', ...A, 'semicolon', 'quote', 'enter'] })
    rows.push({ y: y + 3, p: 4, keys: [o.lshift ?? 'lshift', ...Z, 'comma', 'period', 'slash', ...rshift] })
  }
  rows.push({ y: y + 4, p: 4, keys: bottom })
  return rows
}

const FROW: Item[] = ['esc', 1, 'f1', 'f2', 'f3', 'f4', 0.5, 'f5', 'f6', 'f7', 'f8', 0.5, 'f9', 'f10', 'f11', 'f12']
const FROW13: Item[] = ['esc', 0.25, 'f1', 'f2', 'f3', 'f4', 0.25, 'f5', 'f6', 'f7', 'f8', 0.25, 'f9', 'f10', 'f11', 'f12', 0.25, 'f13']

const FROW_EXPLODED: Item[] = [...FROW13.slice(0, -1), 'del', 0.25, 'ins']

/** The nav cluster and arrows of a TKL. `y` is the number row's. Without an F row its top three keys go too. */
function nav(x: number, y = 1.5): Row[] {
  const rows: Row[] = [
    { y, p: 1, x, keys: ['ins', 'home', 'pgup'] },
    { y: y + 1, p: 2, x, keys: ['del', 'end', 'pgdn'] },
    { y: y + 3, p: 4, x: x + 1, keys: ['up'] },
    { y: y + 4, p: 4, x, keys: ['left', 'down', 'right'] },
  ]
  return y ? [{ y: 0, p: 1, x, keys: ['prtsc', 'scrlk', 'pause'] }, ...rows] : rows
}

/** The numpad. `y` is the number row's. A wide zero, or where an arrow takes its left half, a 1u one. */
function numpad(x: number, y = 1.5, zero: 'wide' | '1u' = 'wide'): Row[] {
  return [
    { y, p: 1, x, keys: ['numlock', 'np_div', 'np_mul', 'np_sub'] },
    { y: y + 1, p: 2, x, keys: ['np7', 'np8', 'np9', 'np_add'] },
    { y: y + 2, p: 3, x, keys: ['np4', 'np5', 'np6'] },
    { y: y + 3, p: 4, x, keys: ['np1', 'np2', 'np3', 'np_enter'] },
    zero === 'wide' ? { y: y + 4, p: 4, x, keys: ['np0', 'np_dot'] } : { y: y + 4, p: 4, x: x + 1, keys: ['np0_1u', 'np_dot'] },
  ]
}

/** `y`: how far the number row sits under the F row. A normal board leaves half a unit, an F13 one a quarter. */
function tkl(o: MainOpts = {}, frow: Item[] = FROW, y = 1.5): Block[] {
  return [{ rows: [{ y: 0, p: 1, keys: frow }, ...main({ ...o, y }), ...nav(15.25, y)] }]
}

/** A 65%, which is also the body of a 75%: the main cluster, a column on its right, and the arrows inset. */
function compact(y: number, col: [string, string, string, string], bottom: Bottom = 'arrows'): Row[] {
  const rows = main({ y, bottom, first: y ? 'grave' : 'esc', rshift: ['rshift_175', 'up', col[3]] })
  for (const i of [0, 1, 2]) rows[i].keys.push(col[i])
  return rows
}

/** The arrows pushed out of the main cluster by a quarter unit, right and down, as on an exploded board. `y`: the shift row's. */
const looseArrows = (y: number): Row[] => [
  { y: y + 0.25, p: 4, x: 14.25, keys: ['up'] },
  { y: y + 1.25, p: 4, x: 13.25, keys: ['left', 'down', 'right'] },
]
const looseMain = (y: number) => main({ y, bottom: ['lctrl', 'lmeta', 'lalt', 'space', 'ralt_1u', 'fn_1u', 'rctrl_1u'], rshift: ['rshift_175'], first: y ? 'grave' : 'esc' })

/**
 * Alice: outer columns stay square, the two alpha halves rotate ±12° around their top outer corners, and three keys run
 * down the left edge. An Arisu is the same board with those three on the right, over a set of arrows.
 */
function alice(arisu = false): Block[] {
  const R = 12
  const L = 3.15 // pivot x of the left half (top-left of "2")
  const P = 14.41 // pivot x of the right half (top-right of "=")
  const left: Block = {
    r: R,
    rx: L,
    ry: 0,
    rows: [
      { y: 0, p: 1, x: L, keys: ['2', '3', '4', '5', '6'] },
      { y: 1, p: 2, x: L + 0.5, keys: ['w', 'e', 'r', 't'] },
      { y: 2, p: 3, x: L + 0.75, keys: ['s', 'd', 'f', 'g'] },
      { y: 3, p: 4, x: L + 1.25, keys: ['x', 'c', 'v', 'b'] },
      { y: 4, p: 4, x: L + 1.5, keys: ['lalt_15', 'space_2', 'fn'] },
    ],
  }
  const right: Block = {
    r: -R,
    rx: P,
    ry: 0,
    rows: [
      { y: 0, p: 1, x: P - 6, keys: ['7', '8', '9', '0', 'minus', 'equal'] },
      { y: 1, p: 2, x: P - 6.5, keys: ['y', 'u', 'i', 'o', 'p', 'lbracket'] },
      { y: 2, p: 3, x: P - 6.25, keys: ['h', 'j', 'k', 'l', 'semicolon', 'quote'] },
      { y: 3, p: 4, x: P - 6.75, keys: ['b_alt', 'n', 'm', 'comma', 'period', 'slash'] },
      { y: 4, p: 4, x: P - 5.5, keys: ['space_275', 'ralt_15'] },
    ],
  }
  const outer: Block = {
    rows: [
      { y: 0, p: 1, x: L - 2.25, keys: [arisu ? 'esc' : 'grave', '1'] },
      { y: 1, p: 2, x: L - 2.45, keys: ['tab', 'q'] },
      { y: 2, p: 3, x: L - 2.65, keys: ['caps', 'a'] },
      { y: 3, p: 4, x: L - 3.15, keys: ['lshift', 'z'] },
      { y: 4, p: 4, x: L - 3.15, keys: ['lctrl_15'] },
      { y: 0, p: 1, x: P + 0.25, keys: ['bksp'] },
      { y: 1, p: 2, x: P - 0.05, keys: ['rbracket', 'bslash'] },
      { y: 2, p: 3, x: P + 0.4, keys: ['enter'] },
      ...(arisu
        ? ([
            { y: 3, p: 4, x: P + 0.15, keys: ['rshift_175'] },
            { y: 0, p: 1, x: P + 2.55, keys: ['del'] },
            { y: 1, p: 2, x: P + 2.75, keys: ['pgup'] },
            { y: 2, p: 3, x: P + 2.95, keys: ['pgdn'] },
            { y: 3.25, p: 4, x: P + 2.15, keys: ['up'] },
            { y: 4.25, p: 4, x: P + 1.15, keys: ['left', 'down', 'right'] },
          ] as Row[])
        : ([
            { y: 3, p: 4, x: P + 0.15, keys: ['rshift_175', 'fn_r4'] },
            { y: 4, p: 4, x: P + 1.35, keys: ['rctrl_15'] },
            { y: 0, p: 1, x: L - 3.4, keys: ['esc'] },
            { y: 1, p: 2, x: L - 3.6, keys: ['pgup'] },
            { y: 2, p: 3, x: L - 3.8, keys: ['pgdn'] },
          ] as Row[])),
    ],
  }
  return [outer, left, right]
}

// `main` is the width of the symmetric main block (default 15u); 0 turns mirroring off
type Spec = { id: string; name: string; short: string; group: string; blocks: Block[]; main?: number } | { id: string; name: string; short: string; group: string; split: Split }
/** The caps of a split board, half by half: by column from the outside in, each from the top down, then the thumb's. */
type Split = { half: keyof typeof HALVES; left: [string[], string[]]; right: [string[], string[]] }

const rows = (...r: Row[]): Block[] => [{ rows: r }]

// The layouts custom boards are made in. Key positions follow QMK's community layouts where there is one, and otherwise a
// board known for it: GMMK Pro and Keychron Q1 (exploded 75), Mode 75S (75 with a blocker), Brutal v2 1800, Arisu, Minivan.
const SPECS: Spec[] = [
  // largest to smallest: the picker, the arrow keys and the all-layouts sheet all follow this order
  { id: 'full', name: 'Full-size', short: 'Standard', group: 'Full', blocks: rows({ y: 0, p: 1, keys: FROW }, ...main({ y: 1.5 }), ...nav(15.25), ...numpad(18.5)) },
  {
    id: '1800',
    name: '1800',
    short: '1800',
    group: 'Full',
    blocks: rows({ y: 0, p: 1, keys: [...FROW13.slice(0, -1), 'del', 0.5, 'home', 'end', 'pgup', 'pgdn'] }, ...looseMain(1.25), ...looseArrows(4.25), ...numpad(15.5, 1.25, '1u')),
  },
  {
    id: '96',
    name: '96%',
    short: '96%',
    group: 'Full',
    blocks: rows(
      { y: 0, p: 1, keys: ['esc', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'prtsc', 'del', 'home', 'end', 'pgup', 'pgdn'] },
      ...main({ y: 1, bottom: 'arrows', rshift: ['rshift_175', 'up'] }),
      ...numpad(15, 1, '1u'),
    ),
  },
  { id: '1800-frl', name: 'FRL 1800', short: 'FRL 1800', group: 'Full', blocks: rows(...looseMain(0), ...looseArrows(3), ...numpad(15.5, 0, '1u')) },
  { id: 'tkl', name: 'TKL', short: 'Standard', group: 'TKL', blocks: tkl() },
  { id: 'tkl-f13', name: 'TKL F13', short: 'F13', group: 'TKL', blocks: tkl({ bottom: 'tsangan' }, FROW13, 1.25) },
  { id: 'tkl-wkl', name: 'TKL WKL', short: 'WKL', group: 'TKL', blocks: tkl({ bottom: 'wkl' }) },
  { id: 'tkl-tsangan', name: 'TKL 7u', short: '7u', group: 'TKL', blocks: tkl({ bottom: 'tsangan' }) },
  { id: 'tkl-frl', name: 'FRL TKL', short: 'FRL', group: 'TKL', blocks: rows(...main({ first: 'esc' }), ...nav(15.25, 0)) },
  { id: 'tkl-iso', name: 'TKL ISO', short: 'ISO', group: 'TKL', blocks: tkl({ iso: true }) },
  {
    id: '75',
    name: '75%',
    short: 'Compact',
    group: '75%',
    blocks: rows(
      { y: 0, p: 1, keys: ['esc', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'prtsc', 'pause', 'del'] },
      ...compact(1, ['home', 'pgup', 'pgdn', 'end']),
    ),
  },
  {
    id: '75-exploded',
    name: 'Exploded 75%',
    short: 'Exploded',
    group: '75%',
    blocks: rows(
      { y: 0, p: 1, keys: FROW_EXPLODED },
      ...looseMain(1.25),
      ...looseArrows(4.25),
      ...(['home', 'pgup', 'pgdn'].map((id, i) => ({ y: 1.25 + i, p: i + 1, x: 15.25, keys: [id] })) as Row[]),
    ),
  },
  {
    id: '75-blocker',
    name: '75% blocker',
    short: 'Blocker',
    group: '75%',
    blocks: rows(
      { y: 0, p: 1, keys: ['esc', 0.5, 'f1', 'f2', 'f3', 'f4', 0.5, 'f5', 'f6', 'f7', 'f8', 0.5, 'f9', 'f10', 'f11', 'f12', 0.5, 'del'] },
      ...compact(1.5, ['home', 'pgup', 'pgdn', 'end'], 'blocker'),
    ),
  },
  { id: '65', name: '65%', short: 'Standard', group: '65%', blocks: rows(...compact(0, ['del', 'pgup', 'pgdn', 'end'])) },
  { id: '65-blocker', name: '65% blocker', short: 'Blocker', group: '65%', blocks: rows(...compact(0, ['del', 'pgup', 'pgdn', 'end'], 'blocker')) },
  { id: '65-blocker-7u', name: '65% blocker 7u', short: 'Blocker 7u', group: '65%', blocks: rows(...compact(0, ['del', 'pgup', 'pgdn', 'end'], 'blocker7')) },
  { id: '60', name: '60%', short: 'Standard', group: '60%', blocks: rows(...main({ first: 'esc' })) },
  { id: 'hhkb', name: 'HHKB', short: 'HHKB', group: '60%', blocks: rows(...main({ hhkbTop: true, bottom: 'hhkb' })) },
  { id: '60-wkl', name: '60% WKL', short: 'WKL', group: '60%', blocks: rows(...main({ first: 'esc', bottom: 'wkl' })) },
  { id: '60-tsangan', name: '60% 7u', short: '7u', group: '60%', blocks: rows(...main({ first: 'esc', bottom: 'tsangan' })) },
  {
    id: '60-arrows',
    name: '60% arrows',
    short: 'Arrows',
    group: '60%',
    blocks: rows(...main({ first: 'esc', lshift: 'lshift_2', rshift: ['rshift_1u', 'up', 'del'], bottom: ['lctrl', 'lmeta', 'lalt', 'space', 'ralt_1u', 'fn_1u', 'left', 'down', 'right'] })),
  },
  { id: '60-iso', name: '60% ISO', short: 'ISO', group: '60%', blocks: rows(...main({ first: 'esc', iso: true })) },
  { id: 'alice', name: 'Alice', short: 'Alice', group: 'Alice', blocks: alice(), main: 0 },
  { id: 'arisu', name: 'Arisu', short: 'Arisu', group: 'Alice', blocks: alice(true), main: 0 },
  {
    id: 'sofle',
    name: 'Sofle',
    short: 'Sofle',
    group: 'Split',
    split: {
      half: 'sofle',
      left: [['grave esc tab_1u lshift_1u', '1 q a z', '2 w s x', '3 e d c', '4 r f v', '5 t g b'], ['lmeta_1u', 'lalt_1u', 'lctrl_1u', 'lower_1u', 'enter_15v']],
      right: [['minus bksp_1u quote rshift_1u', '0 p semicolon slash', '9 o l period', '8 i k comma', '7 u j m', '6 y h n'], ['rmeta_1u', 'ralt_1u', 'rctrl_1u', 'raise_1u', 'space_15']],
    },
  },
  {
    id: 'lily58',
    name: 'Lily58',
    short: 'Lily58',
    group: 'Split',
    split: {
      half: 'lily58',
      left: [['esc tab_1u lctrl_1u lshift_1u', '1 q a z', '2 w s x', '3 e d c', '4 r f v', '5 t g b', 'lbracket'], ['lalt_1u', 'lmeta_1u', 'lower_1u', 'space_15']],
      right: [['grave minus quote rshift_1u', '0 p semicolon slash', '9 o l period', '8 i k comma', '7 u j m', '6 y h n', 'rbracket'], ['rmeta_1u', 'bksp_1u', 'raise_1u', 'enter_15v']],
    },
  },
  {
    id: 'corne',
    name: 'Corne',
    short: 'Corne',
    group: 'Split',
    split: {
      half: 'corne',
      left: [['tab_1u caps_1u lshift_1u', 'q a z', 'w s x', 'e d c', 'r f v', 't g b'], ['lmeta_1u', 'lower_1u', 'space_15']],
      right: [['bksp_1u quote rshift_1u', 'p semicolon slash', 'o l period', 'i k comma', 'u j m', 'y h n'], ['ralt_1u', 'raise_1u', 'enter_15v']],
    },
  },
  {
    id: 'sweep',
    name: 'Ferris Sweep',
    short: 'Sweep',
    group: 'Split',
    split: {
      half: 'sweep',
      left: [['q a z', 'w s x', 'e d c', 'r f v', 't g b'], ['lower_1u', 'space_1u']],
      right: [['p semicolon slash', 'o l period', 'i k comma', 'u j m', 'y h n'], ['raise_1u', 'enter_1u']],
    },
  },
  {
    id: '40',
    name: 'Minivan',
    short: 'Minivan',
    group: '40s',
    main: 12.75,
    blocks: rows(
      { y: 0, p: 2, keys: ['tab_1u', ...Q, 'bksp_175'] },
      { y: 1, p: 3, keys: ['caps_125', ...A, 'semicolon', 'enter_15'] },
      { y: 2, p: 4, keys: ['lshift_175', ...Z, 'comma', 'period', 'slash', 'rshift_1u'] },
      { y: 3, p: 4, keys: ['lctrl', 'lalt_15', 'lmeta', 'space_225', 'space_2', 'rmeta', 'ralt_15', 'rctrl_175'] },
    ),
  },
  {
    id: 'planck',
    name: 'Ortho 4×12',
    short: 'Ortho 4×12',
    group: '40s',
    main: 12,
    blocks: rows(
      { y: 0, p: 2, keys: ['tab_1u', ...Q, 'bksp_1u'] },
      { y: 1, p: 3, keys: ['caps_1u', ...A, 'semicolon', 'quote'] },
      { y: 2, p: 4, keys: ['lshift_1u', ...Z, 'comma', 'period', 'slash', 'enter_1u'] },
      { y: 3, p: 4, keys: ['lctrl_1u', 'fn_1u', 'lmeta_1u', 'lalt_1u', 'lower_1u', 'space_2', 'raise_1u', 'left', 'down', 'up', 'right'] },
    ),
  },
  {
    id: 'preonic',
    name: 'Ortho 5×12',
    short: 'Ortho 5×12',
    group: '40s',
    main: 12,
    blocks: rows(
      { y: 0, p: 1, keys: ['grave', ...NUM.slice(0, 10), 'bksp_1u'] },
      { y: 1, p: 2, keys: ['tab_1u', ...Q, 'bslash_1u'] },
      { y: 2, p: 3, keys: ['caps_1u', ...A, 'semicolon', 'quote'] },
      { y: 3, p: 4, keys: ['lshift_1u', ...Z, 'comma', 'period', 'slash', 'enter_1u'] },
      { y: 4, p: 4, keys: ['lctrl_1u', 'fn_1u', 'lmeta_1u', 'lalt_1u', 'lower_1u', 'space_2', 'raise_1u', 'left', 'down', 'up', 'right'] },
    ),
  },
]

export function rotatePoint(x: number, y: number, r: number, rx: number, ry: number): [number, number] {
  if (!r) return [x, y]
  const a = (r * Math.PI) / 180
  const dx = x - rx
  const dy = y - ry
  return [rx + dx * Math.cos(a) - dy * Math.sin(a), ry + dx * Math.sin(a) + dy * Math.cos(a)]
}

/**
 * Pair each key with its counterpart across the centre of the main block, row by row.
 * Stagger makes exact mirrors impossible, so each key takes the nearest free key on the other side.
 */
function mirrorMap(keys: PlacedKey[], main: number): Record<string, string> {
  const map: Record<string, string> = {}
  if (!main) return map
  const A = main / 2
  const c = (k: PlacedKey) => k.x + k.w / 2
  const rows = new Map<number, PlacedKey[]>()
  for (const k of keys) {
    if (k.r || k.x + k.w > main + 0.01 || KEYS[k.id].kind === 'nav') continue
    rows.set(k.y, [...(rows.get(k.y) ?? []), k])
  }
  for (const row of rows.values()) {
    const centred = (k: PlacedKey) => Math.abs(c(k) - A) < 0.3 && c(k) <= A + 1e-9
    const left = row.filter((k) => c(k) < A && !centred(k)).sort((a, b) => c(b) - c(a)) // from the axis outward
    const right = row.filter((k) => c(k) > A + 1e-9).sort((a, b) => c(a) - c(b))
    const used = new Set<string>()
    for (const k of left) {
      const target = 2 * A - c(k)
      let best: PlacedKey | null = null
      let bd = 0.8
      for (const r of right) {
        const d = Math.abs(c(r) - target)
        if (!used.has(r.id) && d < bd - 1e-9) {
          best = r
          bd = d
        }
      }
      if (best) {
        used.add(best.id)
        map[k.id] = best.id
        map[best.id] = k.id
      }
    }
  }
  return map
}

const APART = 1 // how far the halves of a split stand from each other

function compileSplit(spec: Extract<Spec, { split: Split }>): Layout {
  const half = HALVES[spec.split.half]
  const wide = 2 * Math.max(...half.outline.map(([x]) => x)) + APART
  const tall = Math.max(...half.outline.map(([, y]) => y))
  const M = CASE_MARGIN
  const keys: PlacedKey[] = []
  const mirror: Record<string, string> = {}
  const ids = ([cols, thumbs]: [string[], string[]]) => [...cols.flatMap((c) => c.split(' ')), ...thumbs]
  const spots = [
    ...half.columns.flatMap((c) => c.map(([x, y], j) => ({ x, y, r: 0, p: Math.min(4, j + 5 - Math.max(...half.columns.map((k) => k.length))) as PlacedKey['p'] }))),
    ...half.thumbs.map(([x, y, r]) => ({ x, y, r, p: 4 as const })),
  ]
  const [left, right] = [ids(spec.split.left), ids(spec.split.right)]
  if (left.length !== spots.length || right.length !== spots.length) throw new Error(`layout ${spec.id}: ${left.length} and ${right.length} caps for ${spots.length} switches`)
  const put = (id: string, x: number, y: number, r: number, p: PlacedKey['p']) => {
    const def = KEYS[id]
    if (!def) throw new Error(`layout ${spec.id}: unknown key ${id}`)
    keys.push({ id, x: x - def.w / 2 - M, y: y - def.h / 2 - M, w: def.w, h: def.h, p, r, rx: x - M, ry: y - M })
  }
  spots.forEach((s, i) => {
    put(left[i], s.x, s.y, s.r, s.p)
    put(right[i], wide - s.x, s.y, -s.r, s.p)
    mirror[left[i]] = right[i]
    mirror[right[i]] = left[i]
  })
  const body = half.outline.map(([x, y]) => [x - M, y - M] as Pt)
  // a place on the left half, and the same place on the right one
  const both = (pts: Pt[]) => [...pts.map(([x, y]) => [x - M, y - M] as Pt), ...pts.map(([x, y]) => [wide - x - M, y - M] as Pt)]
  const twin = half.outline.map(([x, y]) => [wide - x - M, y - M] as Pt).reverse()
  const plates = [half.plate.map(([x, y]) => [x - M, y - M] as Pt), half.plate.map(([x, y]) => [wide - x - M, y - M] as Pt).reverse()]
  return {
    id: spec.id, name: spec.name, short: spec.short, group: spec.group, keys, mirror,
    width: wide - 2 * M,
    height: tall - 2 * M,
    cases: [body, twin],
    parts: {
      plates,
      unders: [body, twin].map((c, i) => plateOutline(c, plates[i])),
      posts: both(half.posts),
      controllers: both(half.controller ? [half.controller.at] : []).map(([x, y]) => ({ x, y, down: half.controller!.down })),
      screens: both(half.screen ? [half.screen] : []).map(([x, y]) => ({ x, y, low: !half.controller })),
      jacks: half.jack ? both([half.jack.at]).map(([x, y], i) => ({ x, y, dx: i ? -half.jack!.run[0] : half.jack!.run[0], dy: half.jack!.run[1], under: half.jack!.under })) : [],
      plugs: both(half.plug ? [half.plug] : []),
      resets: both(half.reset ? [half.reset] : []),
    },
    knobs: half.knob && [half.knob[0], wide - half.knob[0]].map((x) => ({ x: x - M, y: half.knob![1] - M, r: 0.36 })),
  }
}

function compile(spec: Spec): Layout {
  if ('split' in spec) return compileSplit(spec)
  const keys: PlacedKey[] = []
  for (const b of spec.blocks) {
    for (const row of b.rows) {
      let x = row.x ?? 0
      for (const item of row.keys) {
        if (typeof item === 'number') {
          x += item
          continue
        }
        const def = KEYS[item]
        if (!def) throw new Error(`layout ${spec.id}: unknown key ${item}`)
        keys.push({ id: item, x, y: row.y, w: def.w, h: def.h, p: row.p, r: b.r ?? 0, rx: b.rx ?? 0, ry: b.ry ?? 0 })
        x += def.w
      }
    }
  }
  // normalise to a 0,0 origin, accounting for rotation
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const key of keys) {
    for (const [cx, cy] of [[key.x, key.y], [key.x + key.w, key.y], [key.x, key.y + key.h], [key.x + key.w, key.y + key.h]]) {
      const [px, py] = rotatePoint(cx, cy, key.r, key.rx, key.ry)
      minX = Math.min(minX, px); minY = Math.min(minY, py); maxX = Math.max(maxX, px); maxY = Math.max(maxY, py)
    }
  }
  for (const key of keys) {
    key.x -= minX; key.y -= minY; key.rx -= minX; key.ry -= minY
  }
  return { id: spec.id, name: spec.name, short: spec.short, group: spec.group, keys, width: maxX - minX, height: maxY - minY, mirror: mirrorMap(keys, spec.main ?? 15) }
}

export const LAYOUTS: Layout[] = SPECS.map(compile)
export const LAYOUT_BY_ID: Record<string, Layout> = Object.fromEntries(LAYOUTS.map((l) => [l.id, l]))
export const LAYOUT_GROUPS = [...new Set(LAYOUTS.map((l) => l.group))]

/** Every layout a keycap appears on. */
export const KEY_LAYOUTS: Record<string, string[]> = {}
for (const l of LAYOUTS) for (const key of l.keys) (KEY_LAYOUTS[key.id] ??= []).push(l.id)
