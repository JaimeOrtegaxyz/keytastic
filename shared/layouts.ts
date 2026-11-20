import { KEYS } from './keys.ts'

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
  group: string
  keys: PlacedKey[]
  width: number
  height: number
  mirror: Record<string, string> // left/right counterpart of each key in the main block
}

const NUM = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'minus', 'equal']
const Q = ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p']
const A = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l']
const Z = ['z', 'x', 'c', 'v', 'b', 'n', 'm']

type Bottom = 'std' | 'tsangan' | 'wkl' | 'hhkb'
const BOTTOMS: Record<Bottom, Item[]> = {
  std: ['lctrl', 'lmeta', 'lalt', 'space', 'ralt', 'rmeta', 'fn', 'rctrl'],
  tsangan: ['lctrl_15', 'lmeta_1u', 'lalt_15', 'space_7', 'ralt_15', 'rmeta_1u', 'rctrl_15'],
  wkl: ['lctrl_15', 1, 'lalt_15', 'space_7', 'ralt_15', 1, 'rctrl_15'],
  hhkb: [1.5, 'lalt_1u', 'lmeta_15', 'space_7', 'rmeta_15', 'ralt_1u', 1.5],
}

type MainOpts = { y?: number; iso?: boolean; bottom?: Bottom | Item[]; first?: string; hhkbTop?: boolean; rshift?: Item[] }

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
    rows.push({ y: y + 3, p: 4, keys: ['lshift', ...Z, 'comma', 'period', 'slash', ...rshift] })
  }
  rows.push({ y: y + 4, p: 4, keys: bottom })
  return rows
}

const FROW: Item[] = ['esc', 1, 'f1', 'f2', 'f3', 'f4', 0.5, 'f5', 'f6', 'f7', 'f8', 0.5, 'f9', 'f10', 'f11', 'f12']
const FROW13: Item[] = ['esc', 0.25, 'f1', 'f2', 'f3', 'f4', 0.25, 'f5', 'f6', 'f7', 'f8', 0.25, 'f9', 'f10', 'f11', 'f12', 0.25, 'f13']

function nav(x: number): Row[] {
  return [
    { y: 0, p: 1, x, keys: ['prtsc', 'scrlk', 'pause'] },
    { y: 1.5, p: 1, x, keys: ['ins', 'home', 'pgup'] },
    { y: 2.5, p: 2, x, keys: ['del', 'end', 'pgdn'] },
    { y: 4.5, p: 4, x: x + 1, keys: ['up'] },
    { y: 5.5, p: 4, x, keys: ['left', 'down', 'right'] },
  ]
}

function numpad(x: number): Row[] {
  return [
    { y: 1.5, p: 1, x, keys: ['numlock', 'np_div', 'np_mul', 'np_sub'] },
    { y: 2.5, p: 2, x, keys: ['np7', 'np8', 'np9', 'np_add'] },
    { y: 3.5, p: 3, x, keys: ['np4', 'np5', 'np6'] },
    { y: 4.5, p: 4, x, keys: ['np1', 'np2', 'np3', 'np_enter'] },
    { y: 5.5, p: 4, x, keys: ['np0', 'np_dot'] },
  ]
}

function tkl(o: MainOpts = {}, frow: Item[] = FROW): Block[] {
  return [{ rows: [{ y: 0, p: 1, keys: frow }, ...main({ ...o, y: 1.5 }), ...nav(15.25)] }]
}

const compactBottom: Item[] = ['lctrl', 'lmeta', 'lalt', 'space', 'ralt_1u', 'fn_1u', 'rctrl_1u', 'left', 'down', 'right']

/** 65% / 75% share a main cluster with a right-hand column and inset arrows. */
function compact(y: number, col: [string, string, string, string]): Row[] {
  const rows = main({ y, bottom: compactBottom, rshift: ['rshift_175', 'up', col[3]] })
  rows[0].keys.push(col[0])
  rows[1].keys.push(col[1])
  rows[2].keys.push(col[2])
  return rows
}

// Alice: outer columns stay square, the two alpha halves rotate ±12° around their top outer corners.
function alice(): Block[] {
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
      { y: 4, p: 4, x: L + 1.5, keys: ['lalt_15', 'space_225', 'fn_1u'] },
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
      { y: 0, p: 1, x: L - 2.25, keys: ['esc', '1'] },
      { y: 1, p: 2, x: L - 2.45, keys: ['tab', 'q'] },
      { y: 2, p: 3, x: L - 2.65, keys: ['caps', 'a'] },
      { y: 3, p: 4, x: L - 3.15, keys: ['lshift', 'z'] },
      { y: 4, p: 4, x: L - 3.15, keys: ['lctrl_15'] },
      { y: 0, p: 1, x: P + 0.25, keys: ['bksp'] },
      { y: 1, p: 2, x: P - 0.05, keys: ['rbracket', 'bslash'] },
      { y: 2, p: 3, x: P + 0.4, keys: ['enter'] },
      { y: 3, p: 4, x: P + 0.1, keys: ['rshift_175', 'fn_r4'] },
      { y: 4, p: 4, x: P + 1.35, keys: ['rctrl_15'] },
    ],
  }
  return [outer, left, right]
}

// `main` is the width of the symmetric main block (default 15u); 0 turns mirroring off
type Spec = { id: string; name: string; group: string; blocks: Block[]; main?: number }

const SPECS: Spec[] = [
  // largest to smallest: the dial, the arrow keys and the all-layouts sheet all follow this order
  {
    id: 'full',
    name: 'Full-size',
    group: 'Large',
    blocks: [{ rows: [{ y: 0, p: 1, keys: FROW }, ...main({ y: 1.5 }), ...nav(15.25), ...numpad(18.5)] }],
  },
  { id: 'tkl', name: 'TKL', group: 'TKL', blocks: tkl() },
  { id: 'tkl-iso', name: 'TKL ISO', group: 'TKL', blocks: tkl({ iso: true }) },
  { id: 'tkl-wkl', name: 'TKL WKL', group: 'TKL', blocks: tkl({ bottom: 'wkl' }) },
  { id: 'tkl-tsangan', name: 'TKL 7u', group: 'TKL', blocks: tkl({ bottom: 'tsangan' }) },
  { id: 'tkl-f13', name: 'TKL F13', group: 'TKL', blocks: tkl({ bottom: 'tsangan' }, FROW13) },
  {
    id: '75',
    name: '75%',
    group: 'Compact',
    blocks: [
      {
        rows: [
          { y: 0, p: 1, keys: ['esc', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'prtsc', 'pause', 'del'] },
          ...compact(1, ['home', 'pgup', 'pgdn', 'end']),
        ],
      },
    ],
  },
  { id: '65', name: '65%', group: 'Compact', blocks: [{ rows: compact(0, ['del', 'pgup', 'pgdn', 'end']) }] },
  { id: '60', name: '60%', group: '60%', blocks: [{ rows: main({ first: 'esc' }) }] },
  { id: '60-iso', name: '60% ISO', group: '60%', blocks: [{ rows: main({ first: 'esc', iso: true }) }] },
  { id: '60-tsangan', name: '60% 7u', group: '60%', blocks: [{ rows: main({ first: 'esc', bottom: 'tsangan' }) }] },
  { id: '60-wkl', name: '60% WKL', group: '60%', blocks: [{ rows: main({ first: 'esc', bottom: 'wkl' }) }] },
  { id: 'hhkb', name: 'HHKB', group: '60%', blocks: [{ rows: main({ hhkbTop: true, bottom: 'hhkb' }) }] },
  {
    id: '40',
    name: '40% staggered',
    group: 'Small',
    main: 13,
    blocks: [
      {
        rows: [
          { y: 0, p: 2, keys: ['tab', ...Q, 'bksp_15'] },
          { y: 1, p: 3, keys: ['caps', ...A, 'enter'] },
          { y: 2, p: 4, keys: ['lshift', ...Z, 'comma', 'period', 'rshift_175'] },
          { y: 3, p: 4, keys: ['lctrl_15', 'lmeta', 'lalt', 'space_275', 'space_225', 'ralt', 'rmeta', 'rctrl_15'] },
        ],
      },
    ],
  },
  {
    id: 'planck',
    name: 'Ortho 4×12',
    group: 'Small',
    main: 12,
    blocks: [
      {
        rows: [
          { y: 0, p: 2, keys: ['tab_1u', ...Q, 'bksp_1u'] },
          { y: 1, p: 3, keys: ['caps_1u', ...A, 'semicolon', 'quote'] },
          { y: 2, p: 4, keys: ['lshift_1u', ...Z, 'comma', 'period', 'slash', 'enter_1u'] },
          { y: 3, p: 4, keys: ['lctrl_1u', 'fn_1u', 'lmeta_1u', 'lalt_1u', 'lower_1u', 'space_2', 'raise_1u', 'left', 'down', 'up', 'right'] },
        ],
      },
    ],
  },
  {
    id: 'preonic',
    name: 'Ortho 5×12',
    group: 'Small',
    main: 12,
    blocks: [
      {
        rows: [
          { y: 0, p: 1, keys: ['grave', ...NUM.slice(0, 10), 'bksp_1u'] },
          { y: 1, p: 2, keys: ['tab_1u', ...Q, 'bslash_1u'] },
          { y: 2, p: 3, keys: ['caps_1u', ...A, 'semicolon', 'quote'] },
          { y: 3, p: 4, keys: ['lshift_1u', ...Z, 'comma', 'period', 'slash', 'enter_1u'] },
          { y: 4, p: 4, keys: ['lctrl_1u', 'fn_1u', 'lmeta_1u', 'lalt_1u', 'lower_1u', 'space_2', 'raise_1u', 'left', 'down', 'up', 'right'] },
        ],
      },
    ],
  },
  { id: 'alice', name: 'Alice', group: 'Small', blocks: alice(), main: 0 },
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

function compile(spec: Spec): Layout {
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
  return { id: spec.id, name: spec.name, group: spec.group, keys, width: maxX - minX, height: maxY - minY, mirror: mirrorMap(keys, spec.main ?? 15) }
}

export const LAYOUTS: Layout[] = SPECS.map(compile)
export const LAYOUT_BY_ID: Record<string, Layout> = Object.fromEntries(LAYOUTS.map((l) => [l.id, l]))
export const LAYOUT_GROUPS = [...new Set(LAYOUTS.map((l) => l.group))]

/** Every layout a keycap appears on. */
export const KEY_LAYOUTS: Record<string, string[]> = {}
for (const l of LAYOUTS) for (const key of l.keys) (KEY_LAYOUTS[key.id] ??= []).push(l.id)
