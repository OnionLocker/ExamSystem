"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from itertools import product
from math import dist

from shapely.geometry import Polygon

from figure_families import voxel
from figure_families.core import LETTERS
from figure_families.geom import ROTATIONS, apply

from .common import part, read_board

FACE_FILL = {
    "o": {"front": "#ffffff", "top": "#ededed", "right": "#d9d9d9"},
    "#": {"front": "#6e6e6e", "top": "#858585", "right": "#555555"},
    "@": {"front": "#1a1a1a", "top": "#333333", "right": "#000000"},
}


INVERSE_FILL = {
    fill: shade for shade, faces in FACE_FILL.items() for fill in faces.values()
}


def read_iso(prims):
    polygons = [
        p for p in prims if p.tag == "polygon" and p.attrs.get("fill") in INVERSE_FILL
    ]
    faces = []
    occluder = Polygon()
    for p in reversed(polygons):
        shape = Polygon(p.points)
        if shape.intersection(occluder).area < 0.05:
            faces.append(p)
        occluder = occluder.union(shape)
    s = max(
        abs(a[0] - b[0])
        for p in faces
        for a, b in zip(p.points, p.points[1:] + p.points[:1])
        if abs(a[1] - b[1]) < 0.02
    )
    anchors = []
    kinds = {
        fill: kind for colors in FACE_FILL.values() for kind, fill in colors.items()
    }
    for p in faces:
        shade = p.attrs["fill"]
        kind = kinds[shade]
        if kind == "front":
            x = min(a[0] for a in p.points)
            y = max(a[1] for a in p.points)
        elif kind == "top":
            x = min(a[0] for a in p.points)
            y = max(a[1] for a in p.points) + s
        else:
            x = min(a[0] for a in p.points) - s
            y = max(a[1] for a in p.points)
        anchors.append((x, y, INVERSE_FILL[shade]))
    ox, oy = anchors[0][:2]
    cells = {}
    for x, y, shade in anchors:
        hits = [
            c
            for c in product(range(-4, 5), repeat=3)
            if dist(voxel.project(c, ox, oy, s), (x, y)) < 0.04
        ]
        if len(hits) != 1:
            raise ValueError("可见方形无法对准单位棱格")
        if hits[0] in cells and shade != cells[hits[0]]:
            raise ValueError("同一方块出现不一致的面颜色")
        cells[hits[0]] = shade
    lo = tuple(min(c[i] for c in cells) for i in range(3))
    return sorted([*(x - y for x, y in zip(c, lo)), t] for c, t in cells.items())


def normalize_tagged(cells):
    lo = [min(c[i] for c in cells) for i in range(3)]
    return tuple(
        sorted((c[0] - lo[0], c[1] - lo[1], c[2] - lo[2], c[3]) for c in cells)
    )


def transformed(c, matrix):
    return (*apply(matrix, c[:3]), c[3])


def signatures(cells):
    return {normalize_tagged([transformed(c, m) for c in cells]) for m in ROTATIONS}


def slot(layer1, layer2):
    height = len(layer1)
    return sorted(
        [x, height - r - 1, z, "o"]
        for z, layer in enumerate((layer1, layer2))
        for r, row in enumerate(layer)
        for x, v in enumerate(row)
        if v == "o"
    )


def solve(q):
    mode = q["kind"]
    target = q["cells"] if mode == "turned-piece" else slot(*q["layers"])
    forms = signatures(target)
    matches = [
        k for k, vals in zip(LETTERS, q["options"]) if normalize_tagged(vals) in forms
    ]
    evidence = {}
    for k, vals in zip(LETTERS, q["options"]):
        form = normalize_tagged(vals)
        matrices = [
            i
            for i, m in enumerate(ROTATIONS)
            if normalize_tagged([transformed(c, m) for c in target]) == form
        ]
        evidence[k] = {"转动后重合": bool(matrices), "转动序号": matrices}
    evidence["基准方块"] = target
    return {"matches": matches, "evidence": evidence}


def readback(prims, kind):
    q = {
        "kind": kind,
        "options": [read_iso(part(prims, "option", key)) for key in LETTERS],
    }
    if kind == "turned-piece":
        q["cells"] = read_iso(part(prims, "solid", "main"))
    else:
        q["layers"] = [read_board(part(prims, "layer", str(i))) for i in (1, 2)]
    return solve(q)
