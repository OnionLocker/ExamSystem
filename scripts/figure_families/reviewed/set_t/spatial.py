"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from math import floor, hypot

from shapely.geometry import Point, Polygon

from figure_families.geom import ROTATIONS, apply

K = 0.37


FILL = {
    ("front", 0): "#ffffff",
    ("right", 0): "#e4e4e4",
    ("top", 0): "#f4f4f4",
    ("front", 1): "#9e9e9e",
    ("right", 1): "#767676",
    ("top", 1): "#aeaeae",
}


SHADE = {color: face for face, color in FILL.items()}


DIRECTIONS = {
    "上": (0, 0, 1),
    "前": (0, -1, 0),
    "后": (0, 1, 0),
    "左": (-1, 0, 0),
    "右": (1, 0, 0),
}


def occupancy(rows):
    return {tuple(row[:3]): row[3] if len(row) == 4 else 0 for row in rows}


def rows(cells):
    return [list(c) + [n] for c, n in sorted(cells.items())]


def normalize(cells):
    low = [min(c[i] for c in cells) for i in range(3)]
    return {tuple(c[i] - low[i] for i in range(3)): color for c, color in cells.items()}


def rotate(cells, rotation):
    return normalize({apply(rotation, c): color for c, color in cells.items()})


def signature(cells):
    return min(tuple(sorted(rotate(cells, r).items())) for r in ROTATIONS)


def bbox(cells):
    return [max(c[i] for c in cells) - min(c[i] for c in cells) + 1 for i in range(3)]


def _coords(points, face, axis):
    if face == "front":
        return [(x - K * axis, v - K * axis) for x, v in points]
    if face == "right":
        return [((x - axis) / K, v - x + axis) for x, v in points]
    return [(x - v + axis, (v - axis) / K) for x, v in points]


def _voxel_at(points, face):
    candidates = []
    for axis in range(7):
        if face != "front" and axis == 0:
            continue
        loc = _coords(points, face, axis)
        u0 = floor(sum(u for u, _ in loc) / len(loc) + 0.0001)
        v0 = floor(sum(v for _, v in loc) / len(loc) + 0.0001)
        eps = 0.0022
        if min(u0, v0) < 0 or not all(
            u0 - eps <= u <= u0 + 1 + eps and v0 - eps <= v <= v0 + 1 + eps
            for u, v in loc
        ):
            continue
        score = 0.0
        for (x1, y1), (x2, y2) in zip(loc, loc[1:] + loc[:1]):
            along_vert = min(abs(x1 - e) + abs(x2 - e) for e in (u0, u0 + 1)) < eps
            along_horiz = min(abs(y1 - e) + abs(y2 - e) for e in (v0, v0 + 1)) < eps
            if along_vert or along_horiz:
                score += hypot(x1 - x2, y1 - y2)
        cell = {
            "front": (u0, axis, v0),
            "right": (axis - 1, u0, v0),
            "top": (u0, v0, axis - 1),
        }[face]
        if score >= 0.2:
            candidates.append((score, cell))
    candidates.sort(reverse=True)
    if candidates and (
        len(candidates) == 1 or candidates[0][0] - candidates[1][0] > 0.08
    ):
        return candidates[0][1]
    return None


def _guess_unit(fragments):
    # A full horizontal side of any top or front tile spans one cube.
    spans = [
        abs(a[0] - b[0])
        for p in fragments
        if SHADE[p.attrs["fill"]][0] != "right"
        for a, b in zip(p.points, p.points[1:] + p.points[:1])
        if abs(a[1] - b[1]) < 0.01
    ]
    if not spans:
        raise ValueError("找不到单位正方体的水平棱")
    return max(spans)


def unpack(prims, part, ident, count=None):
    group = [
        p for p in prims if p.data.get("part") == part and p.data.get("id") == ident
    ]
    fragments = [p for p in group if p.tag == "polygon" and p.attrs["fill"] in SHADE]
    if not fragments:
        raise ValueError(f"{ident} 没有可见方块面")
    size = _guess_unit(fragments)
    found = {}
    visible = []
    for p in fragments:
        face, tone = SHADE[p.attrs["fill"]]
        points = [(x / size, -y / size) for x, y in p.local()]
        if Polygon(points).area < 0.027:
            continue
        cell = _voxel_at(points, face)
        if cell is not None:
            if cell in found and found[cell] != tone:
                raise ValueError(f"{ident} 同一方块可见面颜色矛盾")
            found[cell] = tone
            visible.append((cell, p))
    if count is not None and len(found) != count:
        raise ValueError(f"{ident} 的可见方块数为 {len(found)}，应为 {count}")
    marks = {}
    for p in group:
        if p.tag != "text" or p.text not in "甲乙丙丁":
            continue
        x, y = p.local()[0]
        anchor = Point(x, y - 0.36 * float(p.attrs["font-size"]))
        hit = [
            cell
            for cell, fragment in visible
            if Polygon(fragment.local()).contains(anchor)
        ]
        if len(hit) != 1:
            raise ValueError(f"{p.text} 标记不能唯一落在一个可见方块面上")
        marks[p.text] = hit[0]
    return found, marks


def undo_back(front, other):
    max_x = max(max(c[0] for c in front), max(c[0] for c in other))
    max_y = max(max(c[1] for c in front), max(c[1] for c in other))
    cells = dict(front)
    for (x, y, z), color in other.items():
        c = (max_x - x, max_y - y, z)
        if c in cells and cells[c] != color:
            raise ValueError("前后图方块颜色矛盾")
        cells[c] = color
    return cells


def placements(piece, target):
    results = []
    colored = set(target.items())
    for form in {tuple(sorted(rotate(piece, r).items())) for r in ROTATIONS}:
        anchor, tone = form[0]
        for base, color in target.items():
            if tone != color:
                continue
            dx, dy, dz = [base[i] - anchor[i] for i in range(3)]
            shift = frozenset(
                ((x + dx, y + dy, z + dz), hue) for (x, y, z), hue in form
            )
            if shift <= colored:
                results.append(shift)
    return sorted(set(results), key=lambda candidate: sorted(candidate))


def packing(pieces, target):
    if sum(map(len, pieces)) != len(target):
        return None
    candidates = [placements(piece, target) for piece in pieces]
    order = sorted(range(len(pieces)), key=lambda i: len(candidates[i]))

    def visit(free, chosen, depth):
        if depth == len(order):
            return chosen if not free else None
        i = order[depth]
        for placement in candidates[i]:
            if placement <= free:
                match = visit(
                    free - placement, {**chosen, i: sorted(placement)}, depth + 1
                )
                if match:
                    return match
        return None

    return visit(frozenset(target.items()), {}, 0)


def read_grid(prims, part, ident):
    squares = [
        p
        for p in prims
        if p.tag == "rect" and p.data.get("part") == part and p.data.get("id") == ident
    ]
    out = {}
    for p in squares:
        a, b, c, _ = p.local()
        w, h = b[0] - a[0], c[1] - b[1]
        out[(round(a[0] / w), round(-c[1] / h))] = int(p.attrs["fill"] == "#9e9e9e")
    return out
