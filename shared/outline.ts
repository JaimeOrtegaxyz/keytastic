import polygonClipping from 'polygon-clipping'
import type { Pt } from './splits.ts'

export const PLATE_EDGE = 0.157 // a split's outline is drawn for a walled case, 3 mm out from its bottom plate

/** An outline (positive area) moved inward by `d`, point for point. `d` stays under the radius of its corners. */
export function insetOutline(r: Pt[], d: number): Pt[] {
  if (!d) return r
  return r.map(([x, z], i) => {
    const [ax, az] = r[(i + r.length - 1) % r.length], [bx, bz] = r[(i + 1) % r.length]
    const l1 = Math.hypot(x - ax, z - az), l2 = Math.hypot(bx - x, bz - z)
    const n1: Pt = [-(z - az) / l1, (x - ax) / l1], n2: Pt = [-(bz - z) / l2, (bx - x) / l2]
    const k = d / (1 + n1[0] * n2[0] + n1[1] * n2[1])
    return [x + k * (n1[0] + n2[0]), z + k * (n1[1] + n2[1])]
  })
}

/** Where the bottom plate of a split ends, given the outline of one of its halves. */
export function plateOutline(c: Pt[], over?: Pt[]): Pt[] {
  // moved in this far, the tightest corners of the outline fold over themselves: merging the ring with itself
  // drops the folds, and the largest piece left is the plate. With the switch plate given, the two are merged, so
  // that wherever they run together the layers of the stack end on one line and none shows as a sliver past another
  const raw = insetOutline(c, PLATE_EDGE + (over ? 0.03 : 0))
  const ring = (r: Pt[]) => [[...r, r[0]]]
  const pieces = (over ? polygonClipping.union(ring(raw), ring(over)) : polygonClipping.union(ring(raw))).map((poly) => tidy(poly[0].slice(0, -1) as Pt[]))
  const plate = pieces.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0]
  return area(plate) > 0 ? plate : plate.reverse()
}

/** Drop repeated points and points lying on a straight run: merging rotated blocks leaves both behind. */
export function tidy(r: Pt[]): Pt[] {
  const pts = r.filter(([x, z], i) => Math.hypot(x - r[(i + 1) % r.length][0], z - r[(i + 1) % r.length][1]) > 1e-6)
  return pts.filter(([x, z], i) => {
    const [ax, az] = pts[(i + pts.length - 1) % pts.length], [bx, bz] = pts[(i + 1) % pts.length]
    return Math.abs((x - ax) * (bz - z) - (z - az) * (bx - x)) > 1e-7
  })
}

/** The area an outline encloses, signed by the way it runs. */
export function area(r: Pt[]): number {
  return r.reduce((s, [x, z], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * z, 0) / 2
}
