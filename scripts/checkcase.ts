import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { caseGeometries, insetOutline, wellOutlines } from '../client/Board3D.tsx'
import { LAYOUTS } from '../shared/layouts.ts'
// check the case on every layout: faces point the right way, the deck is exactly the top minus the wells,
// and the body's bottom is level with the floor once tilted
const th = 0.11, FLOOR = -0.74, M = 0.42, BEV = 0.05
const triArea = (g: THREE.BufferGeometry, up: boolean) => {
  const pos = g.attributes.position, idx = g.index
  const n = idx ? idx.count : pos.count
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i)
  let sum = 0, good = 0, faces = 0
  for (let i = 0; i < n; i += 3) {
    const a = at(i), b = at(i + 1), c = at(i + 2)
    const nn = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a))
    if (nn.length() < 1e-6) continue // zero-area slivers from straight runs
    faces++
    sum += nn.length() / 2
    if (up && nn.y > 0) good++
  }
  return { sum, good, faces }
}
const ringArea = (r: [number, number][]) => Math.abs(r.reduce((s, [x, z], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * z, 0) / 2)
/** A split's bodies come one after another (shell, walls, deck, shell, ...): the same three, each with both halves in it. */
const joined = (gs: THREE.BufferGeometry[]) => [0, 1, 2].map((k) => mergeGeometries(gs.filter((_, i) => i % 3 === k).map((g) => { const x = g.index ? g.toNonIndexed() : g.clone(); if (k) return x; return g }).map((g) => { for (const a of ['uv', 'normal']) g.deleteAttribute(a); return g }), false)!)
/** Where each shell's lowest ring is in the joined one: every shell is four rings of its outline. */
const bottoms = (sizes: number[]) => { const out: number[] = []; let at = 0; for (const n of sizes) { for (let i = 0; i < n; i++) out.push(at + i); at += 4 * n } return out }
let bad = 0
for (const l of LAYOUTS) {
  const W = l.width, D = l.height
  const py = FLOOR - (0.27 - 0.8) * Math.cos(th) + (D + M) * Math.sin(th)
  const bottomAt = (z: number) => (FLOOR + 0.003 - py + z * Math.sin(th)) / Math.cos(th)
  const wells = wellOutlines(l.keys)
  const [shell, walls, deck] = l.cases ? joined(caseGeometries(W, D, bottomAt, l.keys, l.cases)) : caseGeometries(W, D, bottomAt, l.keys)
  const wellArea = wells.reduce((s, [outer, ...isl]) => s + ringArea(outer) - isl.reduce((t, r) => t + ringArea(r), 0), 0)
  // top outline: rounded rectangle, corner radius 0.32 - BEV
  const ow = W + 2 * M - 2 * BEV, od = D + 2 * M - 2 * BEV, r = 0.32 - BEV
  const d = triArea(deck, true)
  // wall quads must face a key: step a little along each face normal and expect to land inside a well
  const wp = walls.attributes.position
  let inward = 0, quads = 0
  const inRing = (x: number, z: number, ring: [number, number][]) => {
    let c = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i], [xj, zj] = ring[j]
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
    }
    return c
  }
  const inWell = (x: number, z: number) => wells.some(([outer, ...isl]) => inRing(x, z, outer) && !isl.some((h) => inRing(x, z, h)))
  for (let i = 0; i < wp.count; i += 6) {
    const a = new THREE.Vector3().fromBufferAttribute(wp, i), b = new THREE.Vector3().fromBufferAttribute(wp, i + 1), c = new THREE.Vector3().fromBufferAttribute(wp, i + 2)
    const nn = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize()
    const mid = a.clone().add(b).multiplyScalar(0.5).addScaledVector(nn, 0.01)
    quads++
    if (inWell(mid.x, mid.z)) inward++
  }
  const want = (l.cases ? l.cases.reduce((s, c) => s + ringArea(insetOutline(c, BEV)), 0) : ow * od - (4 - Math.PI) * r * r) - wellArea
  const sp = shell.attributes.position
  let lo = Infinity, hi = -Infinity
  for (const i of l.cases ? bottoms(l.cases.map((c) => c.length)) : Array.from({ length: sp.count / 4 }, (_, i) => i)) { const wy = py + sp.getY(i) * Math.cos(th) - sp.getZ(i) * Math.sin(th); lo = Math.min(lo, wy); hi = Math.max(hi, wy) }
  const ok = Math.abs(d.sum - want) < 0.05 && d.good === d.faces && inward === quads && Math.abs(lo - FLOOR) < 0.01 && Math.abs(hi - FLOOR) < 0.01
  if (!ok) bad++
  console.log(ok ? 'ok ' : 'BAD', l.id.padEnd(10), `wells ${wells.length}`.padEnd(9), `islands ${wells.reduce((s, p) => s + p.length - 1, 0)}`, `deck ${d.sum.toFixed(2)} want ${want.toFixed(2)}`, `up ${d.good}/${d.faces}`, `walls in ${inward}/${quads}`, `bottom ${lo.toFixed(3)}..${hi.toFixed(3)}`)
}
console.log(bad ? `${bad} layouts failed` : 'all layouts pass')
