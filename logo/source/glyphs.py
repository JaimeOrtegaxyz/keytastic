"""Master outlines in 100-unit cap space, y down. All coordinates are local."""
import json
import math
from pathlib import Path as File

import numpy as np
from pathops import Path, PathOp, op
from PIL import Image, ImageChops, ImageDraw

HERE = File(__file__).parent
CUTS = [round(i * 100 / 6, 2) for i in range(7)]


def point(x, y):
    return round(x, 2) or 0, round(y, 2) or 0


def arc(cx, cy, r, start, end):
    """Circular cubic spans in degrees clockwise, breaking only at axis extrema."""
    sign = 1 if end > start else -1
    lo, hi = sorted((start, end))
    quadrants = range(math.floor(lo / 90) + 1, math.ceil(hi / 90))
    angles = [start, *(90 * q for q in quadrants[::sign]), end]

    def at(angle, handle=0):
        a = math.radians(angle)
        c, s = math.cos(a), math.sin(a)
        # Round the anchor first so paired diagonal handles share its tangent.
        x, y = point(cx + r*c, cy + r*s)
        return point(x - handle*s, y + handle*c)

    yield at(start)
    for a, b in zip(angles, angles[1:]):
        h = 4 * r / 3 * math.tan(math.radians(b - a) / 4)
        yield at(a, h) + at(b, -h) + at(b)


def contour(*spans):
    """Connect consecutive arcs or corners by a single straight edge."""
    p = Path()
    current = None
    for span in spans:
        end = span[-2:]
        if current is None:
            p.moveTo(*end)
        elif len(span) == 6:
            p.cubicTo(*span)
        elif end != current:
            p.lineTo(*end)
        current = end
    p.close()
    return p


def capsule(bottom):
    return contour(*arc(16, 16, 16, 180, 360), *arc(16, bottom, 16, 0, 180))


def make_s():
    # Twelve extrema and two transitions along the spine. The latter have
    # collinear handles of slopes 0.275 and 0.3. Preserve the different bowls
    # and rounded slit ends of the sign, ignoring the rim and the mask notch.
    return contour(
        (36.86, 0),
        (52.95, 0, 67.36, 9.24, 67.36, 21.06),
        (67.36, 28.55, 61.30, 33.33, 54.79, 33.33),
        (46.38, 33.33, 41.08, 25.14, 35.75, 25.14),
        (33.4, 25.14, 31.91, 26.73, 31.91, 28.71),
        (31.91, 33.77, 41.55, 35.52, 46.75, 36.95),
        (67.95, 42.78, 72, 60.48, 72, 68.92),
        (72, 81.95, 62.25, 100, 35.59, 100),
        (13.02, 100, 0, 86.83, 0, 76.31),
        (0, 69.27, 5.75, 62.85, 13.55, 62.85),
        (22.95, 62.85, 29.87, 72.2, 35.5, 72.2),
        (38.01, 72.2, 39.62, 70.29, 39.62, 67.8),
        (39.62, 63.37, 34.48, 61.87, 30.98, 60.82),
        (14.68, 55.93, 1.72, 50.93, 1.72, 31.33),
        (1.72, 9.41, 20.45, 0, 36.86, 0),
    )


def make_c():
    # 40/8 concentric shoulders and 16-radius terminals tangent at 45 degrees.
    d = 24 / math.sqrt(2)
    return contour(*arc(40, 40, 40, 180, 315),
                   *arc(40+d, 40-d, 16, -45, 135),
                   *arc(40, 40, 8, -45, -180),
                   *arc(40, 60, 8, 180, 45),
                   *arc(40+d, 60+d, 16, -135, 45),
                   *arc(40, 60, 40, 45, 180))


def build():
    bang = capsule(48)
    bang.addPath(contour(*arc(16, 85, 15, 0, 360)))

    e = contour(*arc(10, 10, 10, 180, 270), *arc(51, 15, 15, -90, 90),
                (33, 30), (33, 38), *arc(48, 49, 11, -90, 90),
                (33, 60), (33, 69), *arc(52.5, 84.5, 15.5, -90, 90),
                *arc(10, 90, 10, 90, 180))
    t = contour(*arc(56, 16, 16, -90, 90), (52, 32),
                *arc(36, 84, 16, 0, 180), (20, 32), *arc(16, 16, 16, 90, 270))

    # The arcs meeting diagonals have hand-set handles. Rounding a circular
    # construction to hundredths independently breaks collinearity at the
    # joints. Use grid-aligned tangent vectors instead, e.g. (13, -18) on Y.
    y = contour((42, 24.67), (55, 6.67),
                (57.99, 2.53, 62.77, 0, 68, 0), *arc(68, 16, 16, -90, 0),
                (84, 19.35, 82.94, 22.64, 80.99, 25.34),
                (58.5, 56.48), *arc(42, 83.5, 16.5, 0, 180),
                (25.5, 56.48), (3.01, 25.34),
                (1.06, 22.64, 0, 19.35, 0, 16), *arc(16, 16, 16, 180, 270),
                (21.23, 0, 26.01, 2.53, 29, 6.67))

    k = contour(*arc(16, 16, 16, 180, 360), (32, 24.67), (48.28, 5.86),
                (51.24, 2.44, 55.51, 0.5, 60, 0.5), *arc(60, 16, 15.5, -90, 0),
                (75.5, 19.7, 74.18, 23.29, 71.73, 26.13),
                (52.13, 48.85), (73.73, 73.87),
                (76.13, 76.65, 77.5, 80.22, 77.5, 84), *arc(62, 84, 15.5, 0, 90),
                (57.48, 99.5, 53.24, 97.55, 50.29, 94.15),
                (32, 73.07), *arc(16, 84, 16, 0, 180))

    a = contour((25.99, 10.48), (28.23, 4.39, 34.06, 0, 41, 0), (47, 0),
                (53.94, 0, 59.77, 4.39, 62.01, 10.48), (86.97, 78.34),
                (87.61, 80.08, 88, 81.88, 88, 84), *arc(72, 84, 16, 0, 90),
                (65.23, 100, 59.27, 95.75, 56.97, 89.5),
                (50.53, 72), (37.47, 72), (31.03, 89.5),
                (28.73, 95.75, 22.77, 100, 16, 100), *arc(16, 84, 16, 90, 180),
                (0, 81.88, 0.39, 80.08, 1.03, 78.34))
    # Opposite winding keeps the triangular counter open under nonzero fill.
    a.addPath(contour((44, 26), (35, 50), (53, 50)))

    return {"K": (k, 78), "E": (e, 68), "Y": (y, 84), "T": (t, 72),
            "A": (a, 88), "S": (make_s(), 72), "I": (capsule(84), 32),
            "C": (make_c(), 73), "!": (bang, 32)}


def to_d(path, digits=2):
    commands = {"moveTo": "M", "lineTo": "L", "curveTo": "C", "closePath": "Z"}
    def fmt(v):
        return f"{round(v, digits) or 0:.{digits}f}".rstrip("0").rstrip(".")
    out = []
    for verb, pts in path.segments:
        coords = " ".join(fmt(v) for xy in pts for v in xy)
        if verb == "moveTo":
            start = coords
        if verb == "lineTo" and coords == start:
            continue  # Z supplies the closing line
        out.append(commands[verb] + coords)
    return "".join(out)


def intersect(path, top, bottom):
    # Skia intersects the cubics directly, never a flattened polyline.
    slab = contour((-1, top), (101, top), (101, bottom), (-1, bottom))
    return op(path, slab, PathOp.INTERSECTION, fix_winding=True)


def guides(path, bands):
    """Only master nodes are editable landmarks. Show the actual cuts separately."""
    nodes, handles, cuts = [], [], []
    for loop in path.contours:
        for verb, pts in loop.segments:
            if verb == "moveTo":
                start = last = point(*pts[0])
                nodes.append(start)
            elif pts:
                end = point(*pts[-1])
                if verb == "curveTo":
                    handles.extend([(last, point(*pts[0])), (end, point(*pts[1]))])
                if end != start:
                    nodes.append(end)
                last = end
    for band, y in zip(bands, CUTS[1:-1]):
        for loop in band.contours:
            for verb, pts in loop.segments:
                if verb == "moveTo":
                    start = last = point(*pts[0])
                    continue
                end = point(*pts[-1]) if pts else start
                if verb != "curveTo" and last[1] == end[1] == y and last != end:
                    cuts.append((last, end))
                last = end
    return dict(nodes=nodes, handles=handles, cuts=cuts)


def describe(path, width):
    d = to_d(path)
    # Cut points rarely land on the hundredths grid of the master. Three
    # decimals keep the stripes on the outline they were cut from.
    stacked = [d] + [to_d(intersect(path, y, 101), 3) for y in CUTS[1:-1]]
    bands = [intersect(path, top, bottom)
             for top, bottom in zip([-1] + CUTS[1:-1], CUTS[1:-1] + [101])]
    return dict(w=width, d=d, bounds=[round(v, 2) for v in path.bounds],
                stacked=stacked, pieces=[to_d(band, 3) for band in bands], **guides(path, bands))


def raster(path, width, scale=4, height=100):
    """Even-odd PIL proof with subpixel sampling of cubic arcs."""
    img = Image.new("L", (round(width * scale), height * scale))
    for loop in path.contours:
        pts = []
        for verb, args in loop.segments:
            if verb in ("moveTo", "lineTo"):
                pts.append(np.array(args[0]))
            elif verb == "curveTo":
                p, q, r, s = pts[-1], *map(np.array, args)
                t = np.linspace(0, 1, max(33, 6*scale))[1:, None]
                u = 1-t
                pts.extend(u**3*p + 3*u**2*t*q + 3*u*t**2*r + t**3*s)
        layer = Image.new("L", img.size)
        ImageDraw.Draw(layer).polygon((np.array(pts)*scale).flatten().tolist(), fill=255)
        img = ImageChops.difference(img, layer)
    return img


def compare(glyphs):
    tiles = []
    for ch, ref in [("E", "E"), ("Y", "Y"), ("S", "S"), ("E", "E2")]:
        mine = raster(*glyphs[ch])
        original = Image.open(HERE / "ref" / f"{ref}.png").convert("L")
        a = np.asarray(mine) > 127
        b = np.asarray(original.resize(mine.size, Image.Resampling.LANCZOS)) > 127
        print(f"{ch} vs {ref}: IoU {(a & b).sum() / (a | b).sum():.3f}")
        rgb = np.full(a.shape + (3,), 255, np.uint8)
        rgb[a & b] = (150, 150, 150)
        rgb[b & ~a] = (230, 40, 40)
        rgb[a & ~b] = (40, 90, 230)
        tiles.append(Image.fromarray(rgb))
    sheet = Image.new("RGB", (sum(t.width + 20 for t in tiles) + 20, 440), "white")
    x = 20
    for tile in tiles:
        sheet.paste(tile, (x, 20))
        x += tile.width + 20
    sheet.save(HERE / "ref" / "compare.png")


if __name__ == "__main__":
    glyphs = build()
    data = {ch: describe(*g) for ch, g in glyphs.items()}
    (HERE / "glyphs.json").write_text(json.dumps(data, indent=2) + "\n")
    compare(glyphs)
