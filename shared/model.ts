import { KEYS, inheritChain } from './keys.ts'
import { LAYOUT_BY_ID } from './layouts.ts'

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
}

export type Snapshot = { id: string; name: string; at: string; state: KitState }

export type Source = {
  kind: 'prompt' | 'image' | 'manual' | 'daily'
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
  surface?: 'wood' | 'steel' | 'concrete' // what the board stands on in the 3D view; unset = the plain backdrop colour
  lighting?: 'studio' | 'highkey' | 'octabox' | 'strips' // the 3D view's lighting; unset = studio
  snapshots: Snapshot[]
}

export const uid = (p = '') => p + Math.random().toString(36).slice(2, 10)

export function kitState(p: KitState): KitState {
  return structuredClone({ colors: p.colors, base: p.base, assign: p.assign, addons: p.addons, caseColor: p.caseColor })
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
