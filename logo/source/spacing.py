"""Measure the facing contours in the frame halfway between two letters.

Distances are in 100-unit cap space. The table stores horizontal extents,
not prescribed advances. A pair's rotation depends on its final spacing.
"""
import math

import numpy as np

STEP = 2  # relative rotation in degrees between table entries
SOFTNESS = 8  # emphasize pinches without ignoring the open parts of a pair
# Include the full projected height of the rotated glyphs for collision checks.
ROWS = np.arange(-44, 110) + 0.5
CAP_ROWS = (ROWS > 0) & (ROWS < 100)


def samples(path, width):
    """Sample the existing contours about the baseline centre, height positive up."""
    points = []
    for loop in path.contours:
        for verb, pts in loop.segments:
            if verb == "moveTo":
                start = last = np.array(pts[0])
                continue
            end = np.array(pts[-1]) if pts else start
            if verb == "curveTo":
                a, b = map(np.array, pts[:2])
                t = np.arange(80)[:, None] / 80
                u = 1 - t
                points.append(u**3*last + 3*u*u*t*a + 3*u*t*t*b + t**3*end)
            elif np.any(end != last):
                count = math.ceil(2 * np.linalg.norm(end - last))
                points.append(np.linspace(last, end, count, endpoint=False))
            last = end
    x, y = np.vstack(points).T
    return x - width / 2, 100 - y


def profile(points, angle, side):
    """Facing ink at each height, reflecting the right letter into the left frame.

    A nearby point can contribute with a quadratic distance penalty. This way a
    slit or the break above the bang's dot doesn't count as an empty row.
    """
    x, h = points
    c, s = math.cos(angle / 2), math.sin(angle / 2)
    reach = side*x*c - h*s
    height = h*c + side*x*s
    return (reach - (ROWS[:, None] - height)**2 / 16).max(axis=1)


def measure(left, right):
    """Subtract these two reaches from the chord to get optical and minimum gaps."""
    combined = left + right
    optical = SOFTNESS * np.log(np.exp(combined[CAP_ROWS] / SOFTNESS).mean())
    return float(optical), float(combined.max())


def make_table(shapes):
    outlines = {ch: samples(*shape) for ch, shape in shapes.items()}
    pairs = {l+r: [] for l in shapes for r in shapes}
    for degrees in range(0, 171, STEP):
        angle = math.radians(degrees)
        left = {ch: profile(p, angle, 1) for ch, p in outlines.items()}
        right = {ch: profile(p, angle, -1) for ch, p in outlines.items()}
        for pair, entries in pairs.items():
            values = measure(left[pair[0]], right[pair[1]])
            entries.append([round(v, 2) for v in values])
    return dict(step=STEP, pairs=pairs, base=11, fan=40, clearance=2.5)


def advances(word, widths, arc, tracking, table):
    """Baseline centre distances. Keep in sync with opticalSteps in the page."""
    mean = arc / len(widths)
    target = table["base"] + tracking + table["fan"] * mean / math.hypot(1, 2*mean)
    minimum = table["clearance"] + min(tracking, 0.3 * tracking)
    steps = [(a+b)/2 + tracking for a, b in zip(widths, widths[1:])]
    for _ in range(32):
        total = sum(steps) + (widths[0]+widths[-1])/2
        change = 0
        for i, old in enumerate(steps):
            pair = table["pairs"].get(word[i:i+2])
            if not pair:  # preserve explicit spaces
                continue
            angle = arc * old / total
            index = math.degrees(angle) / table["step"]
            j = int(index)
            optical, peak = (a + (b-a)*(index-j) for a, b in zip(pair[j], pair[j+1]))
            chord = max(optical + target, peak + minimum)
            desired = chord * angle / (2*math.sin(angle/2)) if angle else chord
            steps[i] = (old + desired)/2 if angle else desired
            change = max(change, abs(desired - old))
        if not arc or change < 0.00001:
            break
    return steps


def layout(word, data, degrees, tracking, table):
    """Centre the full sweep, including the half advances at both ends."""
    widths = [30 if ch == " " else data[ch]["w"] for ch in word]
    arc = math.radians(degrees)
    steps = advances(word, widths, arc, tracking, table)
    total = sum(steps) + (widths[0]+widths[-1])/2
    mid = (widths[0] - total) / 2
    for step in [*steps, 0]:
        if arc:
            radius = total / arc
            theta = mid / radius
            yield radius * math.sin(theta), -radius * math.cos(theta), math.degrees(theta)
        else:
            yield mid, 0, 0
        mid += step
