// Sanity-check keycap meshes without a browser: winding must face outward, bounds must be sane.
import * as THREE from 'three'
import { capGeometry, isoGeometry } from '../client/Board3D.tsx'

function check(name: string, g: THREE.BufferGeometry) {
  g.computeBoundingBox()
  const b = g.boundingBox!
  const pos = g.attributes.position
  const idx = g.index
  const centre = new THREE.Vector3()
  b.getCenter(centre)
  let out = 0, total = 0
  const a = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3()
  const count = idx ? idx.count : pos.count
  for (let i = 0; i < count; i += 3) {
    const [i0, i1, i2] = idx ? [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)] : [i, i + 1, i + 2]
    a.fromBufferAttribute(pos, i0); c.fromBufferAttribute(pos, i1); d.fromBufferAttribute(pos, i2)
    n.crossVectors(c.clone().sub(a), d.clone().sub(a))
    if (n.lengthSq() < 1e-12) continue
    m.copy(a).add(c).add(d).divideScalar(3).sub(centre)
    total++
    if (n.dot(m) > 0) out++
  }
  const f = (v: number) => v.toFixed(2)
  console.log(`${name.padEnd(14)} outward ${(100 * out / total).toFixed(0)}%  x[${f(b.min.x)},${f(b.max.x)}] y[${f(b.min.y)},${f(b.max.y)}] z[${f(b.min.z)},${f(b.max.z)}]`)
}
check('1u R1', capGeometry(1, 1, 1, false))
check('1u R3', capGeometry(1, 1, 3, false))
check('2.25u R4', capGeometry(2.25, 1, 4, false))
check('space 6.25', capGeometry(6.25, 1, 4, true))
check('numpad 1x2', capGeometry(1, 2, 2, false))
check('iso enter', isoGeometry())
