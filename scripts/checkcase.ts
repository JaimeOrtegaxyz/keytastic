import * as THREE from 'three'
import * as B from '../client/Board3D.tsx'
// check the case: normals point the right way, and its bottom is level with the floor once tilted
const W = 18.25, D = 6.5, th = 0.11, FLOOR = -0.74
const py = FLOOR - (0.27 - 0.8) * Math.cos(th) + (D + 0.42) * Math.sin(th)
const bottomAt = (z: number) => (FLOOR + 0.003 - py + z * Math.sin(th)) / Math.cos(th)
const [shell, walls, deck] = (B as any).caseGeometries(W, D, bottomAt) as THREE.BufferGeometry[]
const centre = new THREE.Vector3(W / 2, -0.3, D / 2)
const facing = (g: THREE.BufferGeometry, name: string, want: 'out' | 'in' | 'up') => {
  const pos = g.attributes.position, idx = g.index!
  let ok = 0, n = 0
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nn = new THREE.Vector3(), mid = new THREE.Vector3()
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i)); b.fromBufferAttribute(pos, idx.getX(i + 1)); c.fromBufferAttribute(pos, idx.getX(i + 2))
    nn.crossVectors(b.clone().sub(a), c.clone().sub(a))
    if (nn.lengthSq() < 1e-12) continue
    mid.copy(a).add(b).add(c).divideScalar(3).sub(centre); mid.y = 0
    n++
    if (want === 'up' ? nn.y > 0 : want === 'out' ? nn.dot(mid) > 0 : nn.dot(mid) < 0) ok++
  }
  console.log(name, `${ok}/${n} faces ${want}`)
}
facing(shell, 'shell', 'out'); facing(walls, 'well walls', 'in'); facing(deck, 'deck', 'up')
// world height of the shell's lowest ring after tilt
const pos = shell.attributes.position
let lo = Infinity, hi = -Infinity
for (let i = 0; i < pos.count / 4; i++) { const wy = py + pos.getY(i) * Math.cos(th) - pos.getZ(i) * Math.sin(th); lo = Math.min(lo, wy); hi = Math.max(hi, wy) }
console.log('bottom ring world y', lo.toFixed(3), hi.toFixed(3), '(floor', FLOOR + ')')
console.log('front thickness', (0.27 - bottomAt(D + 0.42)).toFixed(2), 'back thickness', (0.27 - bottomAt(-0.42)).toFixed(2))
