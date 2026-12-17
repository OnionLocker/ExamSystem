"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from collections import defaultdict
from itertools import combinations, pairwise, product
from math import atan2, cos, hypot, pi, sin

from shapely.geometry import LineString
from shapely.ops import polygonize, unary_union

from figure_families.core import INK, LETTERS, parse


def spin(point, step=1, extent=4):
    x, y = point
    for _ in range(step % 4):
        x, y = extent - y, x
    return [x, y]


RIM = (
    [[x, 0] for x in range(5)]
    + [[4, y] for y in range(1, 5)]
    + [[x, 4] for x in range(3, -1, -1)]
    + [[0, y] for y in range(3, 0, -1)]
)


SEGMENTS = [
    ((0, 0), (1, 0)),
    ((1, 0), (2, 0)),
    ((0, 1), (1, 1)),
    ((1, 1), (2, 1)),
    ((0, 2), (1, 2)),
    ((1, 2), (2, 2)),
    ((0, 0), (0, 1)),
    ((0, 1), (0, 2)),
    ((1, 0), (1, 1)),
    ((1, 1), (1, 2)),
    ((2, 0), (2, 1)),
    ((2, 1), (2, 2)),
    ((0, 0), (1, 1)),
    ((0, 1), (1, 2)),
    ((1, 0), (2, 1)),
    ((1, 1), (2, 2)),
    ((0, 1), (1, 0)),
    ((0, 2), (1, 1)),
    ((1, 1), (2, 0)),
    ((1, 2), (2, 1)),
]


def edges(indices):
    return [[list(point) for point in SEGMENTS[i]] for i in indices]


def pair(squares, dots):
    return {"squares": squares, "dots": dots}


NUMERALS = "①②③④⑤⑥"


NEIGHBORS = ((-1, 0), (1, 0), (0, -1), (0, 1))


def pointset(points):
    return {tuple(p) for p in points}


def adj(points):
    return {(x + dx, y + dy) for x, y in points for dx, dy in NEIGHBORS}


def component(seed, avail):
    reached = set(seed)
    while new := (adj(reached) & avail) - reached:
        reached.update(new)
    return reached


def poly_edges(path):
    return {tuple(sorted((tuple(u), tuple(v)))) for u, v in pairwise(path)}


def paths_geometry(panel):
    return unary_union([LineString(path) for path in panel])


def graph_lines(geometry):
    return (
        list(geometry.geoms) if geometry.geom_type == "MultiLineString" else [geometry]
    )


def corners(points):
    before = points[-1:] + points[:-1]
    after = points[1:] + points[:1]
    return [
        b
        for a, b, c in zip(before, points, after)
        if abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 0.05
    ]


def faces(panel):
    return list(polygonize(paths_geometry(panel)))


def triangles_in(panel):
    return [p for p in faces(panel) if len(corners(list(p.exterior.coords)[:-1])) == 3]


def right_corners(panel):
    return [
        mid
        for prev, mid, nxt in zip(panel, panel[1:], panel[2:])
        if sum((a - b) * (c - b) for a, b, c in zip(prev, mid, nxt)) == 0
    ]


def perimeter(panel):
    mask = pointset(panel)
    return sum((x + dx, y + dy) not in mask for x, y in mask for dx, dy in NEIGHBORS)


def stroke_graph(panel):
    neighbors = defaultdict(set)
    for path in graph_lines(paths_geometry(panel)):
        for a, b in zip(path.coords, list(path.coords)[1:]):
            neighbors[a].add(b)
            neighbors[b].add(a)
    odds = sorted(point for point, links in neighbors.items() if len(links) % 2)
    start = next(iter(neighbors), None)
    reached = {start}
    frontier = [start] if start is not None else []
    while frontier:
        new = neighbors[frontier.pop()] - reached
        reached.update(new)
        frontier.extend(new)
    return odds, len(reached) == len(neighbors)


def holes_in(panel):
    white = set(product(range(5), repeat=2)) - pointset(panel)
    outer = {p for p in white if 0 in p or 4 in p}
    return sorted(white - component(outer, white))


def middle(points):
    a, b = points
    return [(u + v) / 2 for u, v in zip(a, b)]


def triangle_squares(panel):
    return sorted(
        sum((u - v) ** 2 for u, v in zip(a, b)) for a, b in combinations(panel, 2)
    )


def unit_vector(p):
    length = hypot(*p)
    return (p[0] / length, p[1] / length)


def flag_symmetry(panel):
    cx = sum(f["center"][0] for f in panel) / len(panel)
    cy = sum(f["center"][1] for f in panel) / len(panel)
    flags_ = [
        ((x - cx, y - cy), tuple(f["vector"])) for f in panel for x, y in [f["center"]]
    ]

    def matches(transform):
        for p, v in flags_:
            u, w = transform(p), transform(v)
            if not any(
                hypot(u[0] - q[0], u[1] - q[1]) < 0.08
                and hypot(w[0] - e[0], w[1] - e[1]) < 0.02
                for q, e in flags_
            ):
                return False
        return True

    axes = set()
    p = flags_[0][0]
    radius = hypot(*p)
    for q, _ in flags_:
        if abs(hypot(*q) - radius) > 0.08:
            continue
        angle = (atan2(p[1], p[0]) + atan2(q[1], q[0])) / 2
        c, s = cos(2 * angle), sin(2 * angle)
        if matches(lambda xy, c=c, s=s: (c * xy[0] + s * xy[1], s * xy[0] - c * xy[1])):
            axes.add(round(angle * 180 / pi) % 180)
    return {"axes": sorted(axes), "half_turn": matches(lambda p: (-p[0], -p[1]))}


def canon_partition(groups):
    return sorted(sorted(group) for group in groups)


def classify_data(kind, panels):
    if kind == "holes":
        values = [holes_in(panel) for panel in panels]
        return values, list(map(bool, values))
    if kind == "midpoint":
        mids = [(middle(panel["squares"]), middle(panel["dots"])) for panel in panels]
        return mids, [a == b for a, b in mids]
    if kind == "strokes":
        values = [stroke_graph(panel) for panel in panels]
        return values, [
            connected and len(points) in (0, 2) for points, connected in values
        ]
    if kind == "triangles":
        values = [triangle_squares(panel) for panel in panels]
        return values, [a + b > c for a, b, c in values]
    if kind == "flags":
        values = [flag_symmetry(panel) for panel in panels]
        flags_ = [
            bool(value["axes"]) if bool(value["axes"]) != value["half_turn"] else None
            for value in values
        ]
        return values, flags_
    raise ValueError(kind)


def evaluate_classification(kind, panels, options):
    values, flags_ = classify_data(kind, panels)
    groups = canon_partition(
        [i for i, f in enumerate(flags_, 1) if f == flag] for flag in (True, False)
    )
    matches = [
        letter
        for letter, option in zip(LETTERS, options)
        if canon_partition(option) == groups
    ]
    return {"matches": matches, "evidence": {"observed": values, "partition": groups}}


def evaluate_progression(kind, panels, options):
    counting = {
        "faces": lambda panel: len(triangles_in(panel)),
        "turns": lambda panel: len(right_corners(panel)),
        "perimeter": perimeter,
    }[kind]
    example_values = [counting(panel) for panel in panels]
    diffs = {y - x for x, y in pairwise(example_values)}
    expected = example_values[-1] + next(iter(diffs)) if len(diffs) == 1 else None
    candidates = {letter: counting(panel) for letter, panel in zip(LETTERS, options)}
    return {
        "matches": [letter for letter, n in candidates.items() if n == expected],
        "evidence": {
            "examples": example_values,
            "expected": expected,
            "options": candidates,
        },
    }


def evaluate_orbit(panels, options):
    rim = [RIM.index(panel["dot"]) for panel in panels]
    steps = {(b - a) % len(RIM) for a, b in pairwise(rim)}
    spins = [
        k
        for k in range(4)
        if all(
            poly_edges([spin(p, k) for p in a["path"]]) == poly_edges(b["path"])
            for a, b in pairwise(panels)
        )
    ]
    predicted = []
    for step, k in product(steps if len(steps) == 1 else [], spins):
        dot = RIM[(rim[-1] + step) % len(RIM)]
        path = [spin(p, k) for p in panels[-1]["path"]]
        predicted.append((dot, path))
    candidates = {
        letter: {"dot": panel["dot"], "path": panel["path"]}
        for letter, panel in zip(LETTERS, options)
    }
    return {
        "matches": [
            letter
            for letter, panel in candidates.items()
            if any(
                panel["dot"] == dot and poly_edges(panel["path"]) == poly_edges(path)
                for dot, path in predicted
            )
        ],
        "evidence": {
            "turns": spins,
            "steps": sorted(steps),
            "next": predicted,
            "options": candidates,
        },
    }


def dihedral(p, turn, flip, size):
    x, y = p
    return spin([size - 1 - x if flip else x, y], turn, extent=size - 1)


def evaluate_inks(panels, options):
    basis = set(product(range(5), repeat=2))
    panels = list(map(pointset, panels))

    def change(mask, t, flip, dx, dy, invert):
        moved = {
            ((x + dx) % 5, (y + dy) % 5)
            for x, y in (dihedral(p, t, flip, 5) for p in mask)
        }
        return basis - moved if invert else moved

    possible = [
        (t, flip, dx, dy, invert)
        for t, flip, dx, dy, invert in product(
            range(4), (False, True), range(5), range(5), (False, True)
        )
        if all(change(a, t, flip, dx, dy, invert) == b for a, b in pairwise(panels))
    ]
    expected = [change(panels[-1], *rule) for rule in possible]
    result = {
        letter: [len(pointset(p) ^ e) for e in expected]
        for letter, p in zip(LETTERS, options)
    }
    return {
        "matches": [letter for letter, distances in result.items() if 0 in distances],
        "evidence": {
            "transforms": possible,
            "next": [sorted(points) for points in expected],
            "different_cells": result,
        },
    }


def evaluate_xor(panels, options):
    masks = [
        {tuple(sorted(map(tuple, e))) for e in p} if p is not None else None
        for p in panels
    ]
    rules = {
        "不同": set.symmetric_difference,
        "并集": set.union,
        "都出现": set.intersection,
        "第一格独有": set.difference,
        "第二格独有": lambda a, b: b - a,
    }

    def change(mask, t, flip):
        return {
            tuple(sorted(tuple(dihedral(p, t, flip, 3)) for p in edge)) for edge in mask
        }

    valid = []
    for (name, combine), t, flip in product(rules.items(), range(4), (False, True)):
        if all(
            combine(masks[i], change(masks[i + 1], t, flip)) == masks[i + 2]
            for i in (0, 3)
        ):
            expected = combine(masks[6], change(masks[7], t, flip))
            valid.append(((name, t, flip), expected))
    candidates = {
        letter: {tuple(sorted(map(tuple, e))) for e in p}
        for letter, p in zip(LETTERS, options)
    }
    return {
        "matches": [
            letter
            for letter, mask in candidates.items()
            if any(mask == expected for _, expected in valid)
        ],
        "evidence": {
            "rules": [rule for rule, _ in valid],
            "next": [sorted(expected) for _, expected in valid],
            "options": {letter: sorted(mask) for letter, mask in candidates.items()},
        },
    }


def normalize(shape):
    x0 = min(x for x, y in shape)
    y0 = min(y for x, y in shape)
    return frozenset((x - x0, y - y0) for x, y in shape)


def tile_options(source, mirror):
    patterns = [
        normalize(pointset(dihedral(p, t, flip, 5) for p in source))
        for t, flip in product(range(4), (False, True) if mirror else (False,))
    ]
    return sorted(set(patterns), key=sorted)


def tile_search(pieces, target, mirror=False):
    shapes = [tile_options(p, mirror) for p in pieces]
    target = pointset(target)
    if sum(map(len, pieces)) != len(target):
        return None

    def place(i, free):
        if i == len(shapes):
            return []
        for shape in shapes[i]:
            x0, y0 = min(shape)
            for x, y in sorted(free):
                cells_ = {(a + x - x0, b + y - y0) for a, b in shape}
                if cells_ <= free:
                    tail = place(i + 1, free - cells_)
                    if tail is not None:
                        return [sorted(cells_)] + tail
        return None

    return place(0, target)


def evaluate_assembly(pieces, options):
    placements = {
        letter: tile_search(pieces, panel) for letter, panel in zip(LETTERS, options)
    }
    flip_only = [
        letter
        for letter, panel in zip(LETTERS, options)
        if not placements[letter] and tile_search(pieces, panel, mirror=True)
    ]
    return {
        "matches": [letter for letter, placement in placements.items() if placement],
        "evidence": {"placements": placements, "flip_only": flip_only},
    }


def extract_groups(svg):
    parts = defaultdict(lambda: defaultdict(list))
    for p in parse(svg):
        if "part" in p.data and "id" in p.data:
            parts[p.data["part"]][p.data["id"]].append(p)
    return parts


def detect_kind(parts):
    if "piece" in parts:
        return "assembly", "pieces"
    if "matrix" in parts:
        return "xor", "matrix"
    if "class" in parts:
        sample = parts["class"]["1"]
        if any(p.tag == "polygon" for p in sample):
            kind = "flags"
        elif any(p.tag == "rect" and p.attrs["fill"] == INK for p in sample):
            kind = "holes"
        elif any(p.tag == "rect" and p.attrs["fill"] == "#fff" for p in sample):
            kind = "midpoint"
        elif any(p.tag == "polyline" for p in sample):
            kind = "strokes"
        else:
            kind = "triangles"
        return kind, "class"
    sample = parts["example"]["1"]
    if any(p.tag == "rect" and p.attrs["fill"] == INK for p in sample):
        kind = "perimeter"
    elif any(p.tag == "polyline" for p in sample):
        if not any(p.tag == "circle" for p in sample):
            kind = "faces"
        else:
            kind = (
                "orbit"
                if any(p.tag == "circle" and p.attrs["fill"] == INK for p in sample)
                else "turns"
            )
    else:
        kind = "inks"
    return kind, "sequence"


def panel_axes(fig):
    circles = [p.points[0] for p in fig if p.tag == "circle"]
    return [sorted(set(axis)) for axis in zip(*circles)]


def nearest_grid(point, axes):
    return [
        min(range(len(coords)), key=lambda i: abs(coords[i] - value))
        for value, coords in zip(point, axes)
    ]


def decode_cells(fig, fill, full_board):
    black = [p for p in fig if p.tag == "rect" and p.attrs["fill"] == fill]
    if not black:
        return []
    pitch = float(black[0].attrs["width"])
    if full_board:
        edges = [
            p.points for p in fig if p.tag == "line" and p.attrs["stroke"] == "#777"
        ]
        x = min(point[0] for pair in edges for point in pair)
        y = min(point[1] for pair in edges for point in pair)
    else:
        x = min(p.points[0][0] for p in black)
        y = min(p.points[0][1] for p in black)
    return [
        [round((p.points[0][0] - x) / pitch), round((p.points[0][1] - y) / pitch)]
        for p in black
    ]


def visible_flag(primitive):
    points = primitive.local()
    squared = lambda p, q: sum((a - b) ** 2 for a, b in zip(p, q))
    tip = min(range(3), key=lambda i: squared(points[(i + 1) % 3], points[(i + 2) % 3]))
    ctr = [sum(coords) / 3 for coords in zip(*points)]
    vector = unit_vector([coord - center for coord, center in zip(points[tip], ctr)])
    return {"center": ctr, "vector": vector}


def decode_panel(kind, fig):
    if any(p.tag == "text" and p.text == "?" for p in fig):
        return None
    if kind in {"holes", "perimeter", "assembly"}:
        return decode_cells(
            fig, "#eee" if kind == "assembly" else INK, kind != "assembly"
        )
    if kind in {"faces", "strokes"}:
        return [p.local() for p in fig if p.tag == "polyline"]
    if kind == "flags":
        return [
            visible_flag(p)
            for p in fig
            if p.tag == "polygon" and p.attrs["fill"] == INK
        ]

    axes = panel_axes(fig)
    black = [
        nearest_grid(p.points[0], axes)
        for p in fig
        if p.tag == "circle" and p.attrs["fill"] == INK
    ]
    if kind in {"triangles", "inks"}:
        return black
    if kind in {"orbit", "turns"}:
        line = next(p for p in fig if p.tag == "polyline")
        route = [nearest_grid(p, axes) for p in line.points]
        return {"dot": black[0], "path": route} if kind == "orbit" else route
    if kind == "xor":
        return [
            [nearest_grid(point, axes) for point in p.points]
            for p in fig
            if p.tag == "line"
        ]
    if kind == "midpoint":
        squares = []
        for p in fig:
            if p.tag == "rect" and p.attrs["fill"] == "#fff":
                squares.append(nearest_grid(middle([p.points[0], p.points[2]]), axes))
        return {"squares": squares, "dots": black}
    raise ValueError(kind)


def decode_class_option(fig):
    text = next(p.text for p in fig if p.tag == "text")
    return [
        [NUMERALS.index(c) + 1 for c in half if c in NUMERALS]
        for half in text.split("/")
    ]


def readback(svg):
    """从 SVG 中可见图案和分组选项文字重建题面。"""
    parts = extract_groups(svg)
    kind, layout = detect_kind(parts)
    origins = {
        "class": "class",
        "matrix": "matrix",
        "sequence": "example",
        "pieces": "piece",
    }
    key = origins[layout]
    examples = [
        decode_panel(kind, fig)
        for _, fig in sorted(parts[key].items(), key=lambda kv: int(kv[0]))
    ]
    option_groups = parts["option"]
    if layout == "class":
        options = [decode_class_option(option_groups[letter]) for letter in LETTERS]
        return evaluate_classification(kind, examples, options)
    options = [decode_panel(kind, option_groups[letter]) for letter in LETTERS]
    if layout == "pieces":
        return evaluate_assembly(examples, options)
    if layout == "matrix":
        return evaluate_xor(examples, options)
    examples = [fig for fig in examples if fig is not None]
    if kind == "inks":
        return evaluate_inks(examples, options)
    if kind == "orbit":
        return evaluate_orbit(examples, options)
    return evaluate_progression(kind, examples, options)
