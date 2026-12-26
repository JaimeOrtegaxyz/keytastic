"""Run .venv/bin/python build.py to rebuild the proofs, the page and the SVGs."""
import json
import math
import xml.etree.ElementTree as ET

import numpy as np
from shapely.geometry import Polygon
from shapely.ops import unary_union

import raised
from raised import ring

from glyphs import HERE, build, compare, describe
from spacing import layout, make_table

# Stripes top to bottom, as they appear in the Sotheby's photograph of the sign
# (ref/sothebys/hell-yes.jpg): median of each stripe over every letter, edges left out.
COLORS = ["#D61424", "#F05910", "#E2EA09", "#02A04F", "#0168D8", "#7D18A1"]


WORD = "KEYTASTIC!"
ARC = 80       # degrees the word spans
TRACKING = 4   # the approved spacing


IVORY = "#FFFAEE"
SHADE = {"light": "#22143C", "dark": "#5E5E69"}  # shadow on light and on dark grounds
PAD = 12


def pose(position, width):
    x, y, deg = (round(v, 2) for v in position)
    return x, y, deg, f"translate({x} {y}) rotate({deg}) translate({-width / 2:g} -100)"


def placed(points, position, width):
    """Local letter coordinates -> page coordinates."""
    x, y, deg, _ = pose(position, width)
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    u, v = points[:, 0] - width / 2, points[:, 1] - 100
    return np.stack([x + u*c - v*s, y + u*s + v*c], 1)


def export(data, positions, mode, filename, look=None, shade=None):
    """Use the same positions for screen and print. Bound the artwork itself for the
    raised look, the rotated cap boxes for the plain one."""
    root = ET.Element("svg", xmlns="http://www.w3.org/2000/svg")
    ET.SubElement(root, "title").text = WORD
    extent = []
    cut = mode == "pieces"
    for i, (ch, position) in enumerate(zip(WORD, positions, strict=True)):
        glyph = data[ch]
        group = ET.SubElement(root, "g", transform=pose(position, glyph["w"])[3])
        if look:
            ET.SubElement(group, "path", fill=shade, d=look["shadow_piece" if cut else "shadow"][i])
            ET.SubElement(group, "path", fill=IVORY, d=look["rim_piece" if cut else "rim"][ch])
            outline = np.vstack([ring(loop) for loop in look["loops"]["shadow"][i]])
        else:
            outline = np.array([(u, v) for u in (0, glyph["w"]) for v in (0, 100)], float)
        for color, d in zip(COLORS, glyph[mode], strict=True):
            ET.SubElement(group, "path", fill=color, d=d)
        extent.append(placed(outline, position, glyph["w"]))
    lo, hi = np.vstack(extent).min(0) - PAD, np.vstack(extent).max(0) + PAD
    root.set("viewBox", " ".join(f"{v:.2f}" for v in (*lo, *(hi - lo))))
    ET.indent(root)
    ET.ElementTree(root).write(HERE / filename, encoding="utf-8")


def clearance(data, positions, look):
    """Smallest gap between one letter's shadow and its neighbours'."""
    shapes = [unary_union([Polygon(placed(ring(l), position, data[ch]["w"])) for l in loops])
              for ch, position, loops in zip(WORD, positions, look["loops"]["shadow"], strict=True)]
    return min(a.distance(b) for a, b in zip(shapes, shapes[1:]))


if __name__ == "__main__":
    shapes = build()
    compare(shapes)
    data = {ch: describe(*shape) for ch, shape in shapes.items()}
    (HERE / "glyphs.json").write_text(json.dumps(data, indent=2) + "\n")
    table = make_table(shapes)
    html = (HERE / "drawn.template.html").read_text()
    positions = list(layout(WORD, data, ARC, TRACKING, table))
    look = raised.make(data, WORD, positions)
    gap = clearance(data, positions, look)
    assert gap > 1, f"shadows of neighbouring letters come within {gap:.2f}"
    print(f"Closest neighbouring shadows: {gap:.2f}")
    page = dict(word=WORD, arc=ARC, trk=TRACKING, rim_width=raised.RIM, edge=raised.EDGE,
                shift=raised.SHIFT, ivory=IVORY, shade=SHADE,
                **{k: look[k] for k in ("rim", "shadow", "rim_piece", "shadow_piece")})
    for marker, value in [("/*GLYPHS*/{}", data), ("/*STRIPES*/[]", COLORS),
                          ("/*SPACING*/{}", table), ("/*RAISED*/{}", page)]:
        assert html.count(marker) == 1, f"missing template marker {marker}"
        html = html.replace(marker, json.dumps(value, separators=(",", ":")))
    (HERE / "drawn.html").write_text(html)
    export(data, positions, "stacked", "keytastic.svg")
    export(data, positions, "pieces", "keytastic-print.svg")
    export(data, positions, "stacked", "keytastic-raised.svg", look, SHADE["light"])
    export(data, positions, "stacked", "keytastic-raised-dark.svg", look, SHADE["dark"])
    export(data, positions, "pieces", "keytastic-raised-print.svg", look, SHADE["light"])
    print("Master nodes:", {k: len(v["nodes"]) for k, v in data.items()})
