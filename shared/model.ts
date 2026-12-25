import { KEYS, inheritChain } from './keys.ts'
import { LAYOUT_BY_ID, type Layout, type PlacedKey } from './layouts.ts'
import type { LegendStyle } from './legends.ts'
import type { MakerId } from './stock.ts'

export type Color = {
  id: string
  name: string
  hex: string
  legend: string // legend color
  showLegend: boolean // false = blank caps for this color group
}

/** An add-on kit: extra caps that replace specific keys of the base kit (tears, cheeks, accents). */
export type Addon = {
  id: string
  name: string
  note?: string
  enabled: boolean
  overrides: Record<string, string> // keyId -> colorId
}

export type KitState = {
  colors: Color[]
  base: string // colorId every unassigned key gets
  assign: Record<string, string> // keyId -> colorId (explicit only)
  addons: Addon[]
  caseColor: string
  legendStyle?: LegendStyle // how the legends are printed; unset = 'plain'
}

export type Snapshot = { id: string; name: string; at: string; state: KitState }

export type Source = {
  kind: 'prompt' | 'image' | 'manual' | 'daily' | 'link'
  prompt?: string
  image?: string // /uploads/... path
  credit?: string // where a scraped image came from
  creditUrl?: string
}

export type Proposal = KitState & {
  id: string
  name: string
  concept: string
  createdAt: string
  updatedAt: string
  source: Source
  starred: boolean
  seen: boolean
  focus: string // layout the idea was composed for
  backdrop?: string // stage / card colour; unset = picked from the palette
  surface?: 'wood' | 'steel' | 'concrete' // what the board stands on in the 3D view; unset = no floor
  lighting?: 'area' | 'studio' | 'octabox' // the 3D view's lighting; unset = area
  pose?: 'side' // the 3D view: the board stands on its left side; unset = it lies on its back
  maker?: MakerId | 'none' // whose stock colours the palette is measured against; unset = GMK
  snapshots: Snapshot[]
}

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 10)

export function kitState(p: KitState): KitState {
  // the legend style is always written out, so putting back a kit from before it existed also puts back the plain legends
  return structuredClone({ colors: p.colors, base: p.base, assign: p.assign, addons: p.addons, caseColor: p.caseColor, legendStyle: p.legendStyle ?? 'plain' })
}

/** Color id for a keycap: the key's own explicit color (add-ons win), else its counterpart's, else base. */
export function resolveColorId(p: KitState, keyId: string, withAddons = true): string {
  for (const id of inheritChain(keyId)) {
    if (withAddons) {
      for (let i = p.addons.length - 1; i >= 0; i--) {
        const a = p.addons[i]
        if (a.enabled && a.overrides[id]) return a.overrides[id]
      }
    }
    if (p.assign[id]) return p.assign[id]
  }
  return p.base
}

export function colorOf(p: KitState, keyId: string, withAddons = true): Color {
  const id = resolveColorId(p, keyId, withAddons)
  return p.colors.find((c) => c.id === id) ?? p.colors.find((c) => c.id === p.base) ?? p.colors[0] ?? FALLBACK
}

const FALLBACK: Color = { id: '_', name: 'None', hex: '#cccccc', legend: '#333333', showLegend: true }

/**
 * Changes the caps you see, the way a brush does: each key takes a colour, or with null goes back to what is under it.
 * `target` is the kit being painted: 'base', or the id of an add-on.
 */
export function paintKeys(d: KitState, layout: Layout, target: string, ops: Map<string, string | null>) {
  const addon = d.addons.find((a) => a.id === target && a.enabled)
  const rank = addon ? d.addons.indexOf(addon) : -1
  // Where an add-on that is switched on covers the selected kit on a key, paint put into the selected kit would stay
  // hidden under it, so it lands on that add-on instead.
  const kitFor = (id: string) => {
    for (let i = d.addons.length - 1; i > rank; i--) if (d.addons[i].enabled && d.addons[i].overrides[id]) return d.addons[i].overrides
    return addon ? addon.overrides : d.assign
  }
  // a cap that follows another one is done after it, so it is weighed against what that one ends up showing
  const order = [...ops.keys()].sort((a, b) => inheritChain(a).length - inheritChain(b).length)
  for (const id of order) {
    const color = ops.get(id) ?? null
    const map = kitFor(id)
    const layered = map !== d.assign
    // A cap that follows another one usually replaces it, but a few sit beside it on the same board
    // (F13 next to F12, Alice's second B). Those keep the color they show: only the keys named here change.
    const shownAs = (k: string) => resolveColorId(d, k, layered)
    const beside = layout.keys
      .map((k) => k.id)
      .filter((k) => !ops.has(k) && inheritChain(k).slice(1).includes(id))
      .map((k) => [k, shownAs(k)] as const)
    if (color === null) delete map[id]
    else {
      map[id] = color
      // painting a plain key with the base colour is the same as leaving it unassigned
      if (!layered && color === d.base && !KEYS[id].inherits) delete map[id]
      // and a cap in an add-on that matches what is under it is no cap at all: the key drops out of the add-on
      if (layered) {
        delete map[id]
        if (resolveColorId(d, id) !== color) map[id] = color
      }
    }
    for (const [k, was] of beside) if (shownAs(k) !== was) map[k] = was
  }
}

/**
 * Where the colours of `keys` land when they slide `dx` units to the right and `dy` rows down: each key that takes a
 * colour, and the key it takes it from. Rows are staggered and their keys differ in width, so a key takes the colour
 * of the one that lies most under it; a row with fewer keys than the one it lands on is stretched over it, and one
 * with more loses a key.
 */
export function slide(layout: Layout, keys: string[], dx: number, dy: number): Record<string, string> {
  const picked = new Set(keys)
  const rows = [...new Set(layout.keys.map((k) => k.y))].sort((a, b) => a - b)
  const frame = (k: PlacedKey) => `${k.r},${k.rx},${k.ry}` // Alice's turned halves each slide along their own rows
  const from: Record<string, string> = {}
  for (const to of layout.keys) {
    const y = rows[rows.indexOf(to.y) - dy]
    if (y === undefined) continue
    let best: PlacedKey | null = null
    let most = 0
    const off = (k: PlacedKey) => Math.abs(k.x + k.w / 2 - (to.x - dx + to.w / 2)) // how far a key's middle is from this one's
    for (const k of layout.keys) {
      if (k.y !== y || frame(k) !== frame(to)) continue
      const shared = Math.min(k.x + k.w, to.x + to.w - dx) - Math.max(k.x, to.x - dx)
      // a sliver is not enough: the two have to share half of the narrower one, or a wide key would hand its colour on and keep it too
      if (shared < Math.min(k.w, to.w) / 2 - 1e-6) continue
      let wins = !best || shared > most + 1e-6
      if (best && Math.abs(shared - most) <= 1e-6) {
        // Several keys lying whole under a wide one (the spacebar under a row of letters): the middle one.
        // Half a unit of stagger leaves a key squarely between two: columns lean to the right going down
        // (1, Q, A, Z), so the key in its own column.
        if (shared > k.w - 1e-6 && Math.abs(off(k) - off(best)) > 1e-6) wins = off(k) < off(best)
        else wins = dy < 0 ? k.x > best.x : k.x < best.x
      }
      if (wins) {
        best = k
        most = shared
      }
    }
    if (best && picked.has(best.id)) from[to.id] = best.id
  }
  return from
}

/**
 * Slides what `keys` show to other keys of the layout. The keys left behind are erased unless `copy` is set.
 * Returns the keys the colours landed on.
 */
export function moveKeys(d: KitState, layout: Layout, target: string, keys: string[], dx: number, dy: number, copy = false): string[] {
  const from = slide(layout, keys, dx, dy)
  const shown = Object.fromEntries(keys.map((k) => [k, resolveColorId(d, k)]))
  const ops = new Map<string, string | null>()
  if (!copy) for (const k of keys) ops.set(k, null)
  for (const [to, src] of Object.entries(from)) ops.set(to, shown[src])
  paintKeys(d, layout, target, ops)
  return Object.keys(from)
}

export function blankProposal(name = 'Untitled'): Proposal {
  const now = new Date().toISOString()
  return {
    id: uid('p_'),
    name,
    concept: '',
    createdAt: now,
    updatedAt: now,
    source: { kind: 'manual' },
    starred: false,
    seen: true,
    focus: 'tkl',
    snapshots: [],
    colors: [
      { id: 'c1', name: 'Base', hex: '#e9e4d8', legend: '#3a3a3a', showLegend: true },
      { id: 'c2', name: 'Accent', hex: '#2f3a4a', legend: '#e9e4d8', showLegend: true },
    ],
    base: 'c1',
    assign: {},
    addons: [],
    caseColor: '#d9d5cc',
  }
}

/** Remove references to colors/keys that no longer exist. */
export function sanitize(p: Proposal): Proposal {
  const ids = new Set(p.colors.map((c) => c.id))
  if (!ids.has(p.base) && p.colors[0]) p.base = p.colors[0].id
  const clean = (m: Record<string, string>) => {
    for (const [key, col] of Object.entries(m)) if (!KEYS[key] || !ids.has(col)) delete m[key]
  }
  clean(p.assign)
  for (const a of p.addons) clean(a.overrides)
  return p
}

export type KitStats = {
  colorsUsed: number
  perColor: Record<string, number> // caps of each color needed across the base kit on this layout
}

/** How many caps of each color a layout shows (add-ons applied). */
export function layoutStats(p: KitState, layoutId: string): KitStats {
  const layout = LAYOUT_BY_ID[layoutId]
  const perColor: Record<string, number> = {}
  for (const key of layout?.keys ?? []) {
    const id = resolveColorId(p, key.id)
    perColor[id] = (perColor[id] ?? 0) + 1
  }
  return { colorsUsed: Object.keys(perColor).length, perColor }
}
