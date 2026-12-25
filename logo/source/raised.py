"""Raised look: an ivory rim and a shadow swept to the lower right, as real outlines.

The rim is the letter grown by RIM, the shadow the letter grown by EDGE and swept
along SHIFT (page space). Shapely works out which parts of which curves survive;
every segment written out is a line or a piece of an exactly offset master curve,
never a traced polyline.
"""
import math
import re
from functools import reduce

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import cKDTree
from shapely import affinity
from shapely.geometry import Point, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

RIM = 1.02            # Astra's option 2: 2.04 stroke, half of it outside the letter
EDGE = 2.2            # shadow colour shows this far around the whole letter
SHIFT = (2.85, 5.65)  # and is swept this far to the lower right, whatever the letter's tilt
TOL = 0.005            # largest allowed gap between an offset curve and the true offset


def cross(a, b):
    return a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]


class Prim:
    """A line (2 points) or cubic (4 points), parametrised over 0..1."""

    def __init__(self, pts, source=None):
        self.p = np.asarray(pts, float)
        self.source = source  # connectors: (index of the curve they leave, t on it)

    @property
    def line(self):
        return len(self.p) == 2

    def at(self, t):
        t = np.asarray(t, float)[..., None]
        p = self.p
        if self.line:
            return p[0] + (p[1] - p[0]) * t
        u = 1 - t
        return u**3 * p[0] + 3 * u**2 * t * p[1] + 3 * u * t**2 * p[2] + t**3 * p[3]

    def d1(self, t):
        t = np.asarray(t, float)[..., None]
        p = self.p
        if self.line:
            return (p[1] - p[0]) + 0 * t
        u = 1 - t
        return 3 * (u**2 * (p[1] - p[0]) + 2 * u * t * (p[2] - p[1]) + t**2 * (p[3] - p[2]))

    def d2(self, t):
        t = np.asarray(t, float)[..., None]
        p = self.p
        if self.line:
            return np.zeros(t.shape[:-1] + (2,))
        return 6 * ((1 - t) * (p[2] - 2 * p[1] + p[0]) + t * (p[3] - 2 * p[2] + p[1]))

    def sub(self, a, b):
        if self.line:
            return Prim([self.at(a), self.at(b)])

        def blossom(*ts):
            q = self.p
            for t in ts:
                q = q[:-1] + (q[1:] - q[:-1]) * t
            return q[0]
        return Prim([blossom(a, a, a), blossom(a, a, b), blossom(a, b, b), blossom(b, b, b)])

    def moved(self, v):
        return Prim(self.p + v, self.source)

    def reversed(self):
        return Prim(self.p[::-1])

    def flat(self, n=256):
        return self.at(np.linspace(0, 1, 2 if self.line else n))

    def length(self):
        pts = self.flat(64)
        return float(np.hypot(*np.diff(pts, axis=0).T).sum())


def parse(d):
    """SVG path with absolute M, L, C, Z only -> closed loops of Prims."""
    loops, loop, start, last = [], None, None, None
    for cmd, body in re.findall(r"([MLCZ])([^MLCZ]*)", d):
        nums = np.array([float(v) for v in re.findall(r"-?\d*\.?\d+(?:e-?\d+)?", body)]).reshape(-1, 2)
        if cmd == "M":
            loop, start, last = [], nums[0], nums[0]
            loops.append(loop)
        elif cmd == "L":
            for q in nums:
                loop.append(Prim([last, q]))
                last = q
        elif cmd == "C":
            for i in range(0, len(nums), 3):
                loop.append(Prim([last, *nums[i:i + 3]]))
                last = nums[i + 2]
        elif cmd == "Z" and np.hypot(*(last - start)) > 1e-9:
            loop.append(Prim([last, start]))
            last = start
    return loops


def fmt(v):
    return f"{round(float(v), 3) or 0:.3f}".rstrip("0").rstrip(".")


def to_d(loops):
    out = []
    for loop in loops:
        out.append("M" + " ".join(map(fmt, loop[0].p[0])))
        for i, seg in enumerate(loop):
            if seg.line and i == len(loop) - 1:
                continue  # Z draws the closing line
            out.append(("L" if seg.line else "C") + " ".join(fmt(v) for q in seg.p[1:] for v in q))
        out.append("Z")
    return "".join(out)


def ring(loop):
    return np.vstack([seg.flat()[:-1] for seg in loop])


def polygon(loops):
    """Even-odd, as the master outlines use opposite winding for counters."""
    return reduce(lambda a, b: a.symmetric_difference(b), (Polygon(ring(l)) for l in loops))


def flipped(loop):
    return [seg.reversed() for seg in loop[::-1]]


def wound(loops):
    """Outer loops one way, counters the other, the way trace() writes them."""
    rings = [Polygon(ring(l)) for l in loops]
    out = []
    for i, (loop, poly) in enumerate(zip(loops, rings)):
        hole = sum(other.contains(poly) for j, other in enumerate(rings) if j != i) % 2
        ccw = orient(poly).exterior.is_ccw == poly.exterior.is_ccw
        out.append(loop if ccw != bool(hole) else flipped(loop))
    return out


def offset_cubic(seg, side, dist, depth=0):
    """Cubics for the offset of one master cubic, subdivided until within TOL."""
    t = np.linspace(0, 1, 65)
    tan = seg.d1(t)
    speed = np.hypot(*tan.T)
    normal = side * np.stack([tan[:, 1], -tan[:, 0]], 1) / speed[:, None]
    true = seg.at(t) + dist * normal
    grow = 1 + dist * side * cross(tan, seg.d2(t)) / speed**3  # how the offset stretches the tangent
    p = seg.p

    def build(k):
        return Prim([true[0], true[0] + (p[1] - p[0]) * k[0], true[-1] + (p[2] - p[3]) * k[1], true[-1]])

    def miss(k):
        fit, ts = build(k), np.linspace(0, 1, 801)
        pts, tans = fit.at(ts), fit.d1(ts)
        j = cKDTree(pts).query(true)[1]
        return cross(true - pts[j], tans[j] / np.hypot(*tans[j].T)[:, None])

    if grow.min() > 0.05:
        k = np.array([grow[0], grow[-1]])
        if abs(miss(k)).max() > TOL / 4:
            k = least_squares(miss, k).x
        if abs(miss(k)).max() <= TOL:
            return [build(k)]
    if depth > 6:
        return []  # tighter than the offset itself: nothing of it survives
    return (offset_cubic(seg.sub(0, 0.5), side, dist, depth + 1)
            + offset_cubic(seg.sub(0.5, 1), side, dist, depth + 1))


def arc_prims(centre, radius, a0, a1):
    spans = max(1, math.ceil(abs(a1 - a0) / (math.pi / 2) - 1e-9))
    out = []
    for i in range(spans):
        a, b = a0 + (a1 - a0) * i / spans, a0 + (a1 - a0) * (i + 1) / spans
        h = 4 / 3 * math.tan((b - a) / 4) * radius
        pa = centre + radius * np.array([math.cos(a), math.sin(a)])
        pb = centre + radius * np.array([math.cos(b), math.sin(b)])
        out.append(Prim([pa, pa + h * np.array([-math.sin(a), math.cos(a)]),
                         pb - h * np.array([-math.sin(b), math.cos(b)]), pb]))
    return out


def offsets(loops, shape, dist):
    """Every curve the grown outline can be made of, before trimming."""
    prims = []
    for loop in loops:
        mid, tan = loop[0].at(0.5), loop[0].d1(0.5)
        n = np.array([tan[1], -tan[0]]) / np.hypot(*tan)
        side = -1 if shape.contains(Point(*(mid + 0.01 * n))) else 1
        for seg, nxt in zip(loop, loop[1:] + loop[:1]):
            if seg.line:
                tan = seg.p[1] - seg.p[0]
                prims.append(seg.moved(dist * side * np.array([tan[1], -tan[0]]) / np.hypot(*tan)))
            else:
                prims.extend(offset_cubic(seg, side, dist))
            # A sharp corner pointing outwards grows into an arc around its node.
            ta, tb = seg.d1(1.0), nxt.d1(0.0)
            ta, tb = ta / np.hypot(*ta), tb / np.hypot(*tb)
            if side * cross(ta, tb) > 1e-3:
                a0 = math.atan2(-side * ta[0], side * ta[1])
                turn = math.atan2(cross(ta, tb), ta @ tb)
                prims.extend(arc_prims(seg.p[-1], dist, a0, a0 + turn))
    return prims


def connectors(prims, v):
    """Straight sides of the sweep: they leave a curve where it runs parallel to v."""
    out, seen = [], []
    for i, seg in enumerate(prims):
        if seg.line:
            continue
        a, b, c = (cross(q, np.asarray(v)) for q in np.diff(seg.p, axis=0))
        for t in np.roots([a - 2 * b + c, 2 * (b - a), a]):
            if abs(t.imag) > 1e-9 or not -1e-9 <= t.real <= 1 + 1e-9:
                continue
            t = min(1.0, max(0.0, t.real))
            at = seg.at(t)
            if any(np.hypot(*(at - q)) < 1e-6 for q in seen):
                continue
            seen.append(at)
            out.append(Prim([at, at + v], source=(i, t)))
    return out


def sweep(shape, v, counters=()):
    parts = [shape, affinity.translate(shape, *v)]
    for poly in getattr(shape, "geoms", [shape]):
        for r in [poly.exterior, *poly.interiors]:
            pts = np.asarray(r.coords)
            for a, b in zip(pts[:-1], pts[1:]):
                quad = Polygon([a, b, b + v, a + v])
                if quad.area > 1e-12:
                    parts.append(quad)
    whole = unary_union(parts)
    # Edges that run along v leave hairline holes in the union. Close them.
    # Only the letter's own counters stay open. Where the sweep closes off the
    # end of a slit, the pocket it leaves is filled.
    def open_(r):
        hole = Polygon(r)
        return hole.area > 1e-3 and any(c.contains(hole.representative_point()) for c in counters)
    solid = [Polygon(p.exterior, [r for r in p.interiors if open_(r)])
             for p in getattr(whole, "geoms", [whole]) if p.area > 1e-3]
    return unary_union(solid)


def turn(a, b):
    """Angle in degrees between the end of a and the start of b."""
    ta, tb = a.p[-1] - a.p[-2], b.p[1] - b.p[0]
    return abs(math.degrees(math.atan2(cross(ta, tb), ta @ tb)))


def joined(a, b):
    """One cubic in place of two that meet smoothly, or None if it would stray."""
    ts = np.linspace(0, 1, 60)
    true = np.vstack([a.at(ts), b.at(ts)])
    d0, d1 = a.p[1] - a.p[0], b.p[2] - b.p[3]
    d0, d1 = d0 / np.hypot(*d0), d1 / np.hypot(*d1)

    def build(k):
        return Prim([a.p[0], a.p[0] + d0 * k[0], b.p[3] + d1 * k[1], b.p[3]])

    def miss(k):
        fit, fine = build(k), np.linspace(0, 1, 801)
        pts, tans = fit.at(fine), fit.d1(fine)
        j = cKDTree(pts).query(true)[1]
        return cross(true - pts[j], tans[j] / np.hypot(*tans[j].T)[:, None])

    third = (a.length() + b.length()) / 3
    k = least_squares(miss, [third, third]).x
    return build(k) if k.min() > 0 and abs(miss(k)).max() < TOL / 2 else None


def tidy(loop, short=0.6):
    """Fold a very short curve into the curve it continues, so no stub is left
    between a master node and the point where the sweep's straight side starts."""
    loop = list(loop)
    while True:
        for i, seg in enumerate(loop):
            if seg.line or seg.length() > short or len(loop) < 4:
                continue
            before, after = loop[i - 1], loop[(i + 1) % len(loop)]
            if before.line and after.line:
                # A stub between two straight sides that differ by a fraction of
                # a degree: let the sides meet in the corner they already imply.
                da, db = before.p[1] - before.p[0], after.p[1] - after.p[0]
                at = before.p[1] + da * cross(after.p[0] - before.p[1], db) / cross(da, db)
                if max(np.hypot(*(at - before.p[1])), np.hypot(*(at - after.p[0]))) < 2 * seg.length():
                    before.p[1], after.p[0] = at, at.copy()
                    del loop[i]
                    break
            for j, first in [(i - 1, False), ((i + 1) % len(loop), True)]:
                other = loop[j]
                pair = (seg, other) if first else (other, seg)
                if other.line or turn(*pair) > 0.5:
                    continue
                one = joined(*pair)
                if one is not None:
                    loop[i] = one
                    del loop[j % len(loop)]
                    break
            else:
                continue
            break
        else:
            return loop


class Tracer:
    """Rewrite a polygon's boundary as pieces of the given lines and cubics."""

    def __init__(self, prims, shifted=None):
        self.prims = prims
        self.shifted = shifted  # index distance from a curve to its swept copy
        self.t = np.linspace(0, 1, 2001)
        pts, tans, owner = [], [], []
        for i, seg in enumerate(prims):
            pts.append(seg.at(self.t))
            tan = seg.d1(self.t)
            tans.append(tan / np.hypot(*tan.T)[:, None])
            owner.append(np.full(len(self.t), i))
        self.pts, self.tans, self.owner = np.vstack(pts), np.vstack(tans), np.concatenate(owner)
        self.tree = cKDTree(self.pts)

    def label(self, a, b):
        mid, along = (a + b) / 2, (b - a) / np.hypot(*(b - a))
        best, which = TOL * 2, -1
        nearest = {}  # each curve is judged at its own closest sample
        for j in self.tree.query_ball_point(mid, 0.12):
            far = np.hypot(*(mid - self.pts[j]))
            if far < nearest.get(self.owner[j], (9, 0))[0]:
                nearest[self.owner[j]] = far, j
        for _, j in nearest.values():
            if abs(cross(along, self.tans[j])) > 0.07:
                continue  # crosses this curve; does not run along it
            off, end = mid - self.pts[j], j % len(self.t)
            past = (off @ self.tans[j]) * (-1 if end == 0 else 1 if end == len(self.t) - 1 else 0)
            gap = np.hypot(*off) if past > 0 else abs(cross(off, self.tans[j]))
            if gap < best:
                best, which = gap, self.owner[j]
        return which

    def touch(self, i, j):
        """If i is a connector that leaves curve j or its swept copy: (t on i, t on j)."""
        link = self.prims[i]
        if link.source is None:
            return None
        src, t = link.source
        if j == src:
            return 0.0, t
        if j == src + self.shifted:
            return 1.0, t
        return None

    def near(self, i, q):
        """Parameter of the point on curve i closest to q."""
        seg = self.prims[i]
        j = np.hypot(*(seg.at(self.t) - q).T).argmin()
        lo, hi = self.t[max(j - 1, 0)], self.t[min(j + 1, len(self.t) - 1)]
        fine = np.linspace(lo, hi, 401)
        return fine[np.hypot(*(seg.at(fine) - q).T).argmin()]

    def node(self, i, j, q):
        """Where consecutive pieces i and j meet, near polygon vertex q: (point, t on i, t on j)."""
        a, b = self.prims[i], self.prims[j]
        for x, y, swap in [(i, j, False), (j, i, True)]:
            hit = self.touch(x, y)
            if hit and np.hypot(*(self.prims[x].at(hit[0]) - q)) < 0.3:
                at = self.prims[x].at(hit[0])
                return (at, hit[1], hit[0]) if swap else (at, hit[0], hit[1])
        for ta in (0.0, 1.0):
            for tb in (0.0, 1.0):
                pa = a.at(ta)
                if np.hypot(*(pa - b.at(tb))) < 1e-6 and np.hypot(*(pa - q)) < 0.3:
                    return pa, ta, tb
        fit = least_squares(lambda x: a.at(x[0]) - b.at(x[1]), [self.near(i, q), self.near(j, q)],
                            bounds=([0, 0], [1, 1]), xtol=1e-14, ftol=1e-14, gtol=1e-14)
        assert np.hypot(*fit.fun) < 1e-6, f"pieces {i} and {j} do not meet near {q}: {fit.fun}"
        return a.at(fit.x[0]), fit.x[0], fit.x[1]

    def loop(self, coords):
        pts = np.asarray(coords)[:-1]
        n = len(pts)
        labels = [self.label(pts[i], pts[(i + 1) % n]) for i in range(n)]
        assert -1 not in labels, f"{labels.count(-1)} of {n} boundary edges lie on no curve"
        first = next(i for i in range(n) if labels[i] != labels[i - 1])
        order = [(first + k) % n for k in range(n)]
        step = np.hypot(*(np.roll(pts, -1, axis=0) - pts).T)
        runs = []  # [curve, vertex where it starts, length]
        for i in order:
            if not runs or runs[-1][0] != labels[i]:
                runs.append([labels[i], i, 0.0])
            runs[-1][2] += step[i]
        # Where two curves touch, a few edges can land on the wrong one. Give
        # such a stray stretch to the curve before it.
        while len(runs) > 2:
            k = min(range(len(runs)), key=lambda k: runs[k][2])
            if runs[k][2] > 0.05:
                break
            runs[k - 1][2] += runs[k][2]
            del runs[k]
            k %= len(runs)
            if runs[k][0] == runs[k - 1][0]:
                runs[k - 1][2] += runs[k][2]
                del runs[k]
        nodes = [self.node(runs[k - 1][0], run[0], pts[run[1]]) for k, run in enumerate(runs)]
        out = []
        for k, (which, _, _) in enumerate(runs):
            start, _, t0 = nodes[k]
            end, t1, _ = nodes[(k + 1) % len(runs)]
            piece = self.prims[which].sub(t0, t1)
            piece.p[0], piece.p[-1] = start, end
            if piece.length() > 1e-6:  # a curve can end exactly where the next begins
                out.append(piece)
        assert all(piece.length() > 1e-3 for piece in out), "empty segment in outline"
        return tidy(out)

    def trace(self, shape):
        loops = []
        for poly in getattr(shape, "geoms", [shape]):
            poly = orient(poly)
            for r in [poly.exterior, *poly.interiors]:
                if Polygon(r).area > 1e-3:  # unions can leave hairline slivers
                    loops.append(self.loop(r.coords))
        return loops


def kink(loops):
    """Worst tangent break, in degrees, at joins meant to be smooth, as written out."""
    worst = 0.0
    for loop in parse(to_d(loops)):
        for a, b in zip(loop, loop[1:] + loop[:1]):
            angle = turn(a, b)
            if angle < 3 and not (a.line and b.line):
                worst = max(worst, angle)
    return worst


def check(loops, shape):
    """Largest distance between the written outline and the shape it stands for."""
    mine = polygon(loops).segmentize(0.05)
    return mine.boundary.hausdorff_distance(shape.segmentize(0.05).boundary)


def grown(loops, shape, dist):
    """The letter grown by dist: (outline as loops, polygon, curves it was made of)."""
    prims = offsets(loops, shape, dist)
    fat = shape.buffer(dist, quad_segs=128)
    return Tracer(prims).trace(fat), fat, prims


def make(data, word, positions):
    """Rim per glyph and shadow per letter of the word, in each letter's own space."""
    rims, base = {}, {}
    for ch in dict.fromkeys(word):
        loops = wound(parse(data[ch]["d"]))
        shape = polygon(loops)
        rim, rim_shape, _ = grown(loops, shape, RIM)
        _, edge_shape, prims = grown(loops, shape, EDGE)
        counters = [Polygon(r) for p in getattr(shape, "geoms", [shape]) for r in p.interiors]
        base[ch] = loops, edge_shape, prims, counters
        rims[ch] = rim
        print(f"  rim {ch}: {sum(map(len, rim))} nodes, off by {check(rim, rim_shape):.4f}, kink {kink(rim):.3f}")
    shadows = []
    for ch, (_, _, deg) in zip(word, positions, strict=True):
        _, edge_shape, prims, counters = base[ch]
        a = math.radians(round(deg, 2))  # the angle as the files and the page write it
        v = np.array([SHIFT[0] * math.cos(a) + SHIFT[1] * math.sin(a),
                      -SHIFT[0] * math.sin(a) + SHIFT[1] * math.cos(a)])
        swept = sweep(edge_shape, v, counters)
        every = prims + [p.moved(v) for p in prims]
        # A connector touches its curve at the start and that curve's swept copy at the end.
        shadow = Tracer(every + connectors(prims, v), shifted=len(prims)).trace(swept)
        shadows.append(shadow)
        short = min(seg.length() for loop in shadow for seg in loop)
        print(f"  shadow {ch} at {deg:.2f}: {sum(map(len, shadow))} nodes, off by {check(shadow, swept):.4f}, "
              f"kink {kink(shadow):.3f}, shortest segment {short:.2f}")
    return dict(
        rim={ch: to_d(rim) for ch, rim in rims.items()},
        shadow=[to_d(s) for s in shadows],
        # Non-overlapping pieces: each layer with the layer above cut out of it.
        rim_piece={ch: to_d(rim + [flipped(l) for l in base[ch][0]]) for ch, rim in rims.items()},
        shadow_piece=[to_d(s + [flipped(l) for l in rims[ch]]) for ch, s in zip(word, shadows)],
        loops=dict(rim=rims, shadow=shadows),
    )
