import { KEYS } from './keys.ts'
import type { Addon, Color, Proposal } from './model.ts'
import { LEGEND_STYLES } from './legends.ts'
import { MAKERS } from './stock.ts'

// A kit packed into a link: what it is (name, concept, colours, which caps take them, add-ons) and how it is staged.
// Not its versions, and not where it came from: a picture it was drawn from lives on this machine only.
// JSON, deflated, in base64url. The leading version number lets a later format read old links.

export type Shared = Pick<Proposal, 'name' | 'concept' | 'colors' | 'base' | 'assign' | 'addons' | 'caseColor' | 'focus' | 'backdrop' | 'surface' | 'lighting' | 'pose' | 'legendStyle' | 'maker'>

type Packed = {
  v: 1
  n: string
  t?: string
  c: [string, string, string, string, 0 | 1][] // id, name, hex without #, legend without #, legends shown
  b: string
  a: Record<string, string>
  o?: PackedAddon[]
  k: string
  f?: string
  d?: string
  s?: Proposal['surface']
  l?: Proposal['lighting']
  p?: Proposal['pose']
  g?: Proposal['legendStyle']
  m?: Proposal['maker']
}

type PackedAddon = [string, string, Record<string, string>, 0 | 1, string?] // id, name, overrides, switched on, note

const bare = (hex: string) => hex.replace('#', '')

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(out).arrayBuffer())
}
const toB64url = (b: Uint8Array) => {
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0))
}

export async function encodeKit(p: Shared): Promise<string> {
  const packed: Packed = {
    v: 1,
    n: p.name,
    ...(p.concept ? { t: p.concept } : {}),
    c: p.colors.map((c) => [c.id, c.name, bare(c.hex), bare(c.legend), c.showLegend ? 1 : 0]),
    b: p.base,
    a: p.assign,
    ...(p.addons.length ? { o: p.addons.map((a): PackedAddon => (a.note ? [a.id, a.name, a.overrides, a.enabled ? 1 : 0, a.note] : [a.id, a.name, a.overrides, a.enabled ? 1 : 0])) } : {}),
    k: bare(p.caseColor),
    ...(p.focus ? { f: p.focus } : {}),
    ...(p.backdrop ? { d: bare(p.backdrop) } : {}),
    ...(p.surface ? { s: p.surface } : {}),
    ...(p.lighting ? { l: p.lighting } : {}),
    ...(p.pose ? { p: p.pose } : {}),
    ...(p.legendStyle && p.legendStyle !== 'plain' ? { g: p.legendStyle } : {}),
    ...(p.maker ? { m: p.maker } : {}),
  }
  return toB64url(await pipe(new TextEncoder().encode(JSON.stringify(packed)), new CompressionStream('deflate-raw')))
}

const HEX = /^[0-9a-f]{6}$/i
const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '')
const hex = (v: unknown, or: string) => (typeof v === 'string' && HEX.test(v) ? `#${v.toLowerCase()}` : or)

/** Reads a link's kit. Throws if the text is not one. Unknown keys and colours are dropped, so an old link still opens. */
export async function decodeKit(code: string): Promise<Shared> {
  const raw = JSON.parse(new TextDecoder().decode(await pipe(fromB64url(code.trim()), new DecompressionStream('deflate-raw')))) as Packed
  if (!raw || raw.v !== 1 || !Array.isArray(raw.c) || !raw.c.length) throw new Error('not a Keytastic link')
  const colors: Color[] = raw.c.map((c) => ({ id: str(c[0], 40), name: str(c[1], 80), hex: hex(c[2], '#cccccc'), legend: hex(c[3], '#333333'), showLegend: c[4] !== 0 }))
  const ids = new Set(colors.map((c) => c.id))
  const caps = (m: unknown) => Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {}).filter(([k, v]) => KEYS[k] && ids.has(v as string))) as Record<string, string>
  const addons: Addon[] = (raw.o ?? []).map((a) => ({ id: str(a[0], 40), name: str(a[1], 80), overrides: caps(a[2]), enabled: a[3] !== 0, ...(a[4] ? { note: str(a[4], 400) } : {}) }))
  return {
    name: str(raw.n, 120) || 'Shared kit',
    concept: str(raw.t),
    colors,
    base: ids.has(raw.b) ? raw.b : colors[0].id,
    assign: caps(raw.a),
    addons,
    caseColor: hex(raw.k, '#d9d5cc'),
    focus: str(raw.f, 40) || 'tkl',
    ...(raw.d ? { backdrop: hex(raw.d, '#dae0e7') } : {}),
    ...(raw.s && ['wood', 'steel', 'concrete'].includes(raw.s) ? { surface: raw.s } : {}),
    ...(raw.l && ['area', 'studio', 'octabox'].includes(raw.l) ? { lighting: raw.l } : {}),
    ...(raw.p === 'side' ? { pose: raw.p } : {}),
    ...(raw.g && LEGEND_STYLES.some((s) => s.id === raw.g) ? { legendStyle: raw.g } : {}),
    ...(raw.m && (raw.m === 'none' || MAKERS.some((m) => m.id === raw.m)) ? { maker: raw.m } : {}),
  }
}
