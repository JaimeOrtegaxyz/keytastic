import * as THREE from 'three'

/**
 * The real parts of a split keyboard, as their makers modelled them (see public/parts/README.txt): one geometry for
 * each kind of material in a part. They are in key units, y up, and stand on the circuit board at their origin, with
 * a colour at every point.
 */
export type Part = { plastic?: THREE.BufferGeometry; metal?: THREE.BufferGeometry; glass?: THREE.BufferGeometry }
export type PartName = 'oled' | 'promicro' | 'switch' | 'trrs' | 'usbc' | 'reset' | 'encoder' | 'screw'
export type PartSet = Record<PartName, Part>
export type Finish = keyof Part

let set: PartSet | null = null
let loading: Promise<PartSet> | null = null

/** The parts, once they have been loaded. */
export const partSet = () => set

export function loadParts(): Promise<PartSet> {
  loading ??= fetch('/parts/split-parts.bin')
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`parts: ${r.status}`))))
    .then((buf) => (set = parse(buf)))
  return loading
}

type Piece = { verts: number; position: number; normal: number; colour: number; indices: number; wide: boolean; index: number }

function parse(buf: ArrayBuffer): PartSet {
  const length = new DataView(buf).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, length))) as { parts: Record<string, { pieces: Record<string, Piece> }> }
  const base = 4 + length
  const linear = Float32Array.from({ length: 256 }, (_, v) => new THREE.Color().setRGB(v / 255, 0, 0, THREE.SRGBColorSpace).r)
  const out = {} as Record<string, Part>
  for (const [name, part] of Object.entries(header.parts)) {
    out[name] = {}
    for (const [finish, p] of Object.entries(part.pieces)) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, base + p.position, p.verts * 3), 3))
      g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(new Int8Array(buf, base + p.normal, p.verts * 3), (v) => v / 127), 3))
      // the file's colours are as they look on a screen; the renderer works in light
      const rgba = new Uint8Array(buf, base + p.colour, p.verts * 4), colour = new Float32Array(p.verts * 3)
      for (let i = 0; i < p.verts; i++) for (let a = 0; a < 3; a++) colour[i * 3 + a] = linear[rgba[i * 4 + a]]
      g.setAttribute('color', new THREE.BufferAttribute(colour, 3))
      g.setIndex(new THREE.BufferAttribute(p.wide ? new Uint32Array(buf, base + p.index, p.indices) : new Uint16Array(buf, base + p.index, p.indices), 1))
      out[name][finish as Finish] = g
    }
  }
  return out as PartSet
}

/**
 * Copies of parts gathered into one geometry for each finish, so that a board full of switches is three meshes and
 * not hundreds.
 */
export class Fitted {
  private made: Record<Finish, { p: number[]; n: number[]; c: number[]; i: number[] }> = {
    plastic: { p: [], n: [], c: [], i: [] },
    metal: { p: [], n: [], c: [], i: [] },
    glass: { p: [], n: [], c: [], i: [] },
  }

  /**
   * Stands a part with its origin at (x, y, z). `turn` is in degrees, clockwise seen from above, as a key's is.
   * `over` first turns it upside down about its own long axis, for a part that hangs under what it is fixed to.
   */
  add(part: Part, x: number, y: number, z: number, turn = 0, over = false) {
    const a = (-turn * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), flip = over ? -1 : 1
    for (const finish of Object.keys(part) as Finish[]) {
      const g = part[finish]!, to = this.made[finish], first = to.p.length / 3
      const pos = g.getAttribute('position').array, nor = g.getAttribute('normal').array, col = g.getAttribute('color').array
      for (let i = 0; i < pos.length; i += 3) {
        const px = pos[i] * flip, py = pos[i + 1] * flip, pz = pos[i + 2]
        to.p.push(x + px * cos + pz * sin, y + py, z - px * sin + pz * cos)
        const nx = nor[i] * flip, ny = nor[i + 1] * flip, nz = nor[i + 2]
        to.n.push(nx * cos + nz * sin, ny, -nx * sin + nz * cos)
        to.c.push(col[i], col[i + 1], col[i + 2])
      }
      const index = g.getIndex()!.array
      for (let i = 0; i < index.length; i++) to.i.push(first + index[i])
    }
  }

  /** What was gathered in one finish, or nothing if no part had any. */
  geometry(finish: Finish): THREE.BufferGeometry | null {
    const { p, n, c, i } = this.made[finish]
    if (!i.length) return null
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3))
    g.setIndex(i)
    return g
  }
}
