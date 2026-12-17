"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from itertools import product
from math import dist, sqrt

import numpy as np
from shapely.geometry import Polygon
from shapely.ops import unary_union

from figure_families import voxel
from figure_families.core import LETTERS
from figure_families.cube_section import EDGES, flat, section, shape_seq

from .common import DARK, compare, part, read_board


def close_shape(a, b):
    if len(a) != len(b):
        return False
    seq = shape_seq(a)
    for pts in (b, b[::-1]):
        other = shape_seq(pts)
        for i in range(len(a)):
            if all(
                abs(x - u) < 0.8 and abs(y - v) < 0.004
                for (x, y), (u, v) in zip(seq, other[i:] + other[:i])
            ):
                return True
    return False


def poly_compare(target, opts):
    matches = [k for k, o in zip(LETTERS, opts) if close_shape(target, o)]
    return {
        "matches": matches,
        "evidence": {
            k: {"边数": len(v), "与截面相似": k in matches}
            for k, v in zip(LETTERS, opts)
        },
    }


def step_plane(marks):
    p, q, r = np.array(marks, float)
    n = np.cross(q - p, r - p)
    return n, n.dot(p)


def steps_section(heights, marks):
    n, offset = step_plane(marks)
    lengths = [(n.dot((0, y, 0)) - offset) / (-n[2]) for y in range(len(heights) + 1)]
    factor = sqrt(1 + (n[2] / n[1]) ** 2)
    patches = []
    for r, row in enumerate(heights):
        zlo, zhi = sorted(lengths[r : r + 2])
        for x, h in enumerate(row):
            low, high = max(0, zlo), min(h, zhi)
            if high - low > 1e-8:
                patches.append(
                    Polygon(
                        [
                            (x, low * factor),
                            (x + 1, low * factor),
                            (x + 1, high * factor),
                            (x, high * factor),
                        ]
                    )
                )
    return simplify(unary_union(patches).exterior.coords)


def simplify(coords):
    src = list(coords)[:-1]
    out = []
    for i, p in enumerate(src):
        a, b = src[i - 1], src[(i + 1) % len(src)]
        if abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-7:
            out.append(p)
    return out


def diagonal(layers, line):
    (c, r), (d, s) = line
    if abs(d - c) != abs(s - r) or c == d:
        raise ValueError("切线应穿过小方格对角线")
    dx, dr = (1 if d > c else -1), (1 if s > r else -1)
    indices = [
        (min(c + i * dx, c + (i + 1) * dx), min(r + i * dr, r + (i + 1) * dr))
        for i in range(abs(d - c))
    ]
    return ["".join(layer[rr][cc] for cc, rr in indices) for layer in reversed(layers)]


def solve(q):
    mode = q["kind"]
    if mode == "cube-cut":
        target = flat(section(*q["marks"]))
        report = poly_compare(target, q["options"])
        report["evidence"]["棱交点"] = [
            [round(float(c), 4) for c in p] for p in section(*q["marks"])
        ]
        return report
    if mode == "step-cut":
        target = steps_section(q["heights"], q["marks"])
        return poly_compare(target, q["options"])
    if mode == "diagonal-cut":
        target = diagonal(q["layers"], q["line"])
        return compare(target, q["options"])
    realized = [diagonal(q["layers"], line) for line in q["options"]]
    report = compare(q["section"], realized)
    return report


def cube_marks_reader(prims):
    edges = part(prims, "wire", "cube")
    coords = [p for e in edges for p in e.points]
    ox, oy = min(p[0] for p in coords), max(p[1] for p in coords)
    s = max(
        abs(e.points[1][0] - e.points[0][0])
        for e in edges
        if abs(e.points[1][1] - e.points[0][1]) < 0.02
    )
    geom = lambda p: voxel.project(p, ox, oy, s)
    out = []
    for p in [p for p in part(prims, "marks", "cut") if p.tag == "circle"]:
        spot = np.array(p.points[0])
        candidates = []
        for a, b in EDGES:
            sa, sb = map(np.array, (geom(a), geom(b)))
            v = sb - sa
            t = (spot - sa).dot(v) / v.dot(v)
            if -0.001 < t < 1.001 and np.linalg.norm(sa + t * v - spot) < 0.03:
                c = (np.array(a) + t * (np.array(b) - a)).round(3).tolist()
                if c not in candidates:
                    candidates.append(c)
        if len(candidates) != 1:
            raise ValueError(f"标点定位不唯一 {candidates}")
        out.append(candidates[0])
    return out


def step_geom(prims):
    h = [
        [int(t) if t.isdigit() else 0 for t in row]
        for row in reversed(read_board(part(prims, "heights", "main")))
    ]
    axes = [p for p in part(prims, "axes", "main") if p.tag == "line"]
    point = axes[0].points[0]
    s = abs(axes[0].points[1][0] - point[0])
    marks = []
    for p in [p for p in part(prims, "marks", "cut") if p.tag == "circle"]:
        x, y = p.points[0]
        candidates = [
            m
            for m in product(
                range(len(h[0]) + 1),
                range(len(h) + 1),
                [z / 2 for z in range(2 * max(map(max, h)) + 1)],
            )
            if dist(voxel.project(m, *point, s), (x, y)) < 0.025
        ]
        if len(candidates) != 1:
            raise ValueError(f"斜截点定位不唯一 {candidates}")
        marks.append(candidates[0])
    return h, marks


def cross_read(prims):
    outer = next(p for p in prims if p.tag == "rect")
    rings = [p for p in prims if p.tag == "circle"]
    if len(rings) != 2:
        raise ValueError("截平面方向缺失")
    div = min(
        dist(p.points[0], p.points[1])
        for p in prims
        if p.tag == "line" and p.attrs.get("stroke-width") == "0.8"
    )
    side = (
        sum(
            1 for p in prims if p.tag == "line" and p.attrs.get("stroke-width") == "0.8"
        )
        // 2
        + 1
    )
    scale = div / side
    x0, y0 = outer.points[0]
    return [
        [round((p.points[0][0] - x0) / scale), round((p.points[0][1] - y0) / scale)]
        for p in rings
    ]


def cross_board_read(prims):
    grids = [
        p for p in prims if p.tag == "rect" and p.attrs.get("stroke-dasharray") == "2 3"
    ]
    x0, y0 = min(p.points[0][0] for p in grids), min(p.points[0][1] for p in grids)
    w, h = (
        grids[0].points[2][0] - grids[0].points[0][0],
        grids[0].points[2][1] - grids[0].points[0][1],
    )
    coln = round((max(p.points[2][0] for p in grids) - x0) / w)
    rown = round((max(p.points[2][1] for p in grids) - y0) / h)
    matrix = [["."] * coln for _ in range(rown)]
    for p in prims:
        if p.tag == "rect" and p.attrs.get("stroke-width") == "1.75":
            c, r = round((p.points[0][0] - x0) / w), round((p.points[0][1] - y0) / h)
            matrix[r][c] = "#" if p.attrs["fill"] == DARK else "o"
    return ["".join(row) for row in matrix]


def readback(prims, kind):
    q = {"kind": kind}
    if kind in ("cube-cut", "step-cut"):
        q["options"] = [
            next(p.points for p in part(prims, "option", key) if p.tag == "polygon")
            for key in LETTERS
        ]
        if kind == "cube-cut":
            q["marks"] = cube_marks_reader(prims)
        else:
            q["heights"], q["marks"] = step_geom(prims)
    else:
        q["layers"] = [read_board(part(prims, "layer", str(i))) for i in (1, 2, 3)]
        if kind == "diagonal-cut":
            q["options"] = [
                cross_board_read(part(prims, "option", key)) for key in LETTERS
            ]
            q["line"] = cross_read(part(prims, "line", "cut"))
        else:
            q["options"] = [cross_read(part(prims, "option", key)) for key in LETTERS]
            q["section"] = cross_board_read(part(prims, "cross", "target"))
    return solve(q)
