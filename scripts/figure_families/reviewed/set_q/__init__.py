"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from collections import Counter, defaultdict, deque
from itertools import combinations, pairwise, product
from math import atan2, pi

from shapely.geometry import LineString
from shapely.ops import polygonize, unary_union

from figure_families.core import INK, LETTERS, parse

SERIES = "选出最合适的一项填入问号处，使图形呈现一定的规律。"


def overlay(a, b):
    p = {(x, y): v for x, y, v in a}
    p.update({(x, y): v for x, y, v in b})
    return sorted((x, y, v) for (x, y), v in p.items())


def rotate_all(points, n):
    return sorted((n - 1 - y, x) for x, y in points)


def spin_quads(points, size=3):
    return sorted(
        (x // size * size + size - 1 - y % size, y // size * size + x % size)
        for x, y in points
    )


def flip_cross(points, x, y, n=5):
    return sorted(
        set(map(tuple, points))
        ^ {(i, y) for i in range(n) if i != x}
        ^ {(x, j) for j in range(n) if j != y}
    )


def item(
    sources,
    family,
    principle,
    rule,
    step,
    transfer,
    kind,
    given,
    options,
    answer,
    analysis,
    stem=SERIES,
):
    return {
        "sources": sources,
        "family": family,
        "principle": principle,
        "rule": rule,
        "step": step,
        "transfer": transfer,
        "kind": kind,
        "given": given,
        "stem": stem,
        "options": options,
        "answer": answer,
        "analysis": analysis,
    }


def cross(a, b, p):
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])


def noded(lines):
    split = unary_union([LineString(line) for line in lines])
    return list(split.geoms) if split.geom_type == "MultiLineString" else [split]


def odd_nodes(lines):
    degree = Counter(
        p for line in noded(lines) for p in (line.coords[0], line.coords[-1])
    )
    return sorted(p for p, n in degree.items() if n % 2)


def oriented_sides(points):
    a, b = points[0]
    return [int(cross(a, b, p)) for p in points[1]]


def shortest(lines, first, last):
    neighbors = defaultdict(list)
    for a, b in lines:
        neighbors[tuple(a)].append(tuple(b))
        neighbors[tuple(b)].append(tuple(a))
    distance = {tuple(first): 0}
    path = {tuple(first): [tuple(first)]}
    queue = deque(distance)
    while queue:
        a = queue.popleft()
        for b in neighbors[a]:
            if b not in distance:
                distance[b] = distance[a] + 1
                path[b] = [*path[a], b]
                queue.append(b)
    return distance[tuple(last)], path[tuple(last)]


def stripe_delta(a, b, n):
    difference = set(map(tuple, a)) ^ set(map(tuple, b))
    positions = [
        (x, y)
        for x, y in product(range(n), repeat=2)
        if set(flip_cross([], x, y, n)) == difference
    ]
    if len(positions) != 1:
        raise ValueError("相邻两幅的变色位置无法定位")
    return positions[0]


def partitions(options, flags, facts):
    actual = tuple(
        tuple(i for i, flag in enumerate(flags, 1) if flag == target)
        for target in (False, True)
    )
    expected = sorted(actual)
    matches = [
        key
        for key, option in zip(LETTERS, options)
        if sorted(tuple(sorted(g)) for g in option) == expected
    ]
    return {"matches": matches, "evidence": {"panels": facts, "partition": expected}}


def equal_options(options, target, facts):
    expected = set(map(tuple, target))
    difference = {
        key: len(set(map(tuple, opt)) ^ expected) for key, opt in zip(LETTERS, options)
    }
    return {
        "matches": [key for key, delta in difference.items() if delta == 0],
        "evidence": {**facts, "difference": difference},
    }


def scalar_series(givens, options):
    step = [b - a for a, b in pairwise(givens)]
    if len(set(step)) != 1:
        raise ValueError("相邻图量差不恒定")
    target = givens[-1] + step[0]
    return {
        "matches": [key for key, value in zip(LETTERS, options) if value == target],
        "evidence": {"panels": givens, "options": options, "next": target},
    }


def odd_counts(points, n=5):
    return [
        [sum(p[1] == y for p in points) for y in range(n)],
        [sum(p[0] == x for p in points) for x in range(n)],
    ]


def variants(shape):
    cells = [tuple(p) for p in shape]
    rotations = set()
    for _ in range(4):
        left, top, _, _ = bounds(cells)
        rotations.add(tuple(sorted((x - left, y - top) for x, y in cells)))
        cells = [(-y, x) for x, y in cells]
    return sorted(rotations)


def bounds(points):
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


def placements(shape, target):
    left, top, right, bottom = bounds(target)
    for cells in variants(shape):
        _, _, w, h = bounds(cells)
        for dx in range(left, right - w + 1):
            for dy in range(top, bottom - h + 1):
                candidate = {(x + dx, y + dy) for x, y in cells}
                if candidate <= target:
                    yield candidate


def fits_pair(parts, shape):
    target = set(map(tuple, shape))
    left = list(placements(parts[0], target))
    right = list(placements(parts[1], target))
    fits = [
        (sorted(a), sorted(b))
        for a, b in product(left, right)
        if not a & b and a | b == target
    ]
    return {"placements": [len(left), len(right)], "fits": fits}


def concave_points(points):
    signed_area = sum(
        a[0] * b[1] - a[1] * b[0] for a, b in zip(points, [*points[1:], points[0]])
    )
    return [
        b
        for a, b, c in zip([points[-1], *points[:-1]], points, [*points[1:], points[0]])
        if cross(a, b, c) * signed_area < -1e-3
    ]


def face_details(panel):
    outline, cuts = panel
    lines = [[a, b] for a, b in zip(outline, [*outline[1:], outline[0]])] + cuts
    regions = sorted(
        polygonize(noded(lines)), key=lambda p: (p.centroid.x, p.centroid.y)
    )
    if len(regions) != 4:
        raise ValueError("封闭分区并非四块")
    neighbors = [0] * len(regions)
    for i, j in combinations(range(len(regions)), 2):
        if regions[i].boundary.intersection(regions[j].boundary).length > 0.001:
            neighbors[i] += 1
            neighbors[j] += 1
    return {
        "degrees": neighbors,
        "centers": [
            (r.representative_point().x, r.representative_point().y) for r in regions
        ],
    }


def geometry_result(kind, given, options):
    if kind == "strokes":
        points = [odd_nodes(g) for g in given]
        counts = [len(p) for p in points]
        return partitions(options, [n <= 2 for n in counts], counts)
    if kind == "separate":
        products = [oriented_sides(g) for g in given]
        if any(0 in pair for pair in products):
            raise ValueError("实心点压界")
        return partitions(options, [a * b < 0 for a, b in products], products)
    if kind == "layer":
        for a, b, c in given[:-1]:
            if overlay(a, b) != sorted(map(tuple, c)):
                raise ValueError("横行叠图示例不符")
        expected = overlay(*given[-1][:2])
        return equal_options(options, expected, {"expected": expected})
    if kind == "quarter":
        turns = [
            [
                rotate_all(g, 5) == sorted(map(tuple, g)),
                rotate_all(rotate_all(g, 5), 5) == sorted(map(tuple, g)),
            ]
            for g in given
        ]
        if not all(half for full, half in turns):
            raise ValueError("半转对称的前提不满足")
        return partitions(options, [full for full, half in turns], turns)
    if kind == "routes":
        paths = [shortest(*g) for g in given + options]
        return scalar_series(
            [count for count, _ in paths[: len(given)]],
            [count for count, _ in paths[len(given) :]],
        )
    if kind == "angles":
        return scalar_series(
            [(b - a) % 8 for a, b in given], [(b - a) % 8 for a, b in options]
        )
    if kind == "parity":
        fixed, unknown = (set(map(tuple, points)) for points in given)
        counts = [odd_counts(o) for o in options]
        matches = [
            key
            for key, o, (rows, cols) in zip(LETTERS, options, counts)
            if set(map(tuple, o)) - unknown == fixed
            and all(n % 2 == 0 for n in rows + cols)
        ]
        fills = [
            [
                p
                for p in sorted(unknown, key=lambda p: (p[1], p[0]))
                if p in set(map(tuple, o))
            ]
            for o in options
        ]
        return {"matches": matches, "evidence": {"options": counts, "fills": fills}}
    if kind == "tiling":
        choices = {key: fits_pair(parts, given) for key, parts in zip(LETTERS, options)}
        return {
            "matches": [key for key, fit in choices.items() if fit["fits"]],
            "evidence": choices,
        }
    if kind == "dents":
        return scalar_series(
            [len(concave_points(g[0])) for g in given],
            [len(concave_points(g[0])) for g in options],
        )
    if kind == "faces":
        degrees = [face_details(g)["degrees"] for g in given]
        return partitions(options, [max(d) == 3 for d in degrees], degrees)
    if kind == "quarters":
        for a, b, c in given[:-1]:
            if spin_quads(a) != sorted(map(tuple, b)) or spin_quads(b) != sorted(
                map(tuple, c)
            ):
                raise ValueError("横行旋转示例不符")
        expected = spin_quads(given[-1][1])
        return equal_options(options, expected, {"expected": expected})
    if kind == "crosses":
        transitions = [stripe_delta(a, b, 5) for a, b in pairwise(given)]
        jumps = {((c - a) % 5, (d - b) % 5) for (a, b), (c, d) in pairwise(transitions)}
        if len(jumps) != 1:
            raise ValueError("每次移动的行列步长不一致")
        dx, dy = jumps.pop()
        x, y = transitions[-1]
        next_stripes = ((x + dx) % 5, (y + dy) % 5)
        return equal_options(
            options,
            flip_cross(given[-1], *next_stripes),
            {"panels": transitions, "next": next_stripes},
        )
    raise ValueError("未识别题图几何样式")


CLASS_KINDS = {"strokes", "separate", "quarter", "faces"}


MATRIX_KINDS = {"layer", "quarters"}


def visually_group(primitives, part):
    groups = defaultdict(list)
    for primitive in primitives:
        if primitive.data.get("part") == part:
            groups[primitive.data["id"]].append(primitive)
    return [
        groups[key]
        for key in sorted(groups, key=lambda k: int(k) if k.isdigit() else k)
    ]


def primitive_centers(primitives, tag="circle"):
    for primitive in primitives:
        if primitive.tag == tag:
            if tag == "rect":
                a, _, b, _ = primitive.local()
                center = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            else:
                center = primitive.local()[0]
            yield (center, primitive)


def visible_kind(first, class_choices, given_count, stem):
    if "无重叠、无空隙" in stem:
        return "tiling"
    if "各行" in stem or ("每行" in stem and "偶数" in stem):
        return "parity"
    tags = {p.tag for p in first}
    has_black_rect = any(p.tag == "rect" and p.attrs.get("fill") == INK for p in first)
    if class_choices:
        if "polygon" in tags:
            return "faces"
        if "circle" in tags:
            return "separate"
        if has_black_rect:
            return "quarter"
        return "strokes"
    if given_count == 9:
        return "layer" if "circle" in tags else "quarters"
    if "polygon" in tags:
        return "dents"
    if has_black_rect:
        return "crosses"
    if "circle" in tags:
        return "angles" if "指针" in stem else "routes"
    raise ValueError("未找到可供识别的题目图元")


def rect_grid(primitives):
    lines = [p.local() for p in primitives if p.tag == "line"]
    vertical = sorted({a[0] for a, b in lines if a[0] == b[0]})
    horizontal = sorted({a[1] for a, b in lines if a[1] == b[1]})
    if len(vertical) != len(horizontal) or len(vertical) < 2:
        raise ValueError("未找到格线")
    step = min(b - a for a, b in pairwise(vertical))
    return lambda p: (
        round((p[0] - vertical[0]) / step - 0.5),
        round((p[1] - horizontal[0]) / step - 0.5),
    )


def cell_rects(primitives):
    return [
        (center, p)
        for center, p in primitive_centers(primitives, "rect")
        if p.attrs.get("fill") != INK
        and float(p.attrs["width"]) < 40
        and float(p.attrs["height"]) < 40
    ]


def tile_from_rects(rects):
    left = min(point[0] for point, _ in rects)
    top = min(point[1] for point, _ in rects)
    step = min(float(p.attrs["width"]) for _, p in rects)
    return sorted(
        (round((x - left) / step), round((y - top) / step)) for (x, y), _ in rects
    )


def read_panel(current, kind, option=False):
    lines = [tuple(p.local()) for p in current if p.tag == "line"]
    circles = list(primitive_centers(current))
    question_marks = [p.local()[0] for p in current if p.text == "?"]
    if not option and len(current) == 2 and question_marks:
        return None
    if kind == "strokes":
        return lines
    if kind == "separate":
        # 十字形底点的水平线中心给出点阵列坐标；竖线中心给出点阵行坐标。
        xs = sorted({round((a[0] + b[0]) / 2, 1) for a, b in lines if a[1] == b[1]})
        ys = sorted({round((a[1] + b[1]) / 2, 1) for a, b in lines if a[0] == b[0]})
        marks = defaultdict(list)
        for (x, y), p in circles:
            marks[p.attrs["fill"]].append((xs.index(x), ys.index(y)))
        return [marks["#fff"], marks[INK]]
    if kind == "layer":
        rects = cell_rects(current)
        left = min(center[0] for center, _ in rects)
        top = min(center[1] for center, _ in rects)
        width = min(float(p.attrs["width"]) for _, p in rects)
        return sorted(
            (
                round((x - left) / width),
                round((y - top) / width),
                "x" if p.attrs.get("fill") == INK else "o",
            )
            for (x, y), p in circles
        )
    if kind in {"quarter", "parity", "quarters", "crosses"}:
        cells = rect_grid(current)
        filled = sorted(
            cells(pos)
            for pos, p in primitive_centers(current, "rect")
            if p.attrs["fill"] == INK
        )
        if kind == "parity" and not option:
            # 字形有基线偏移，按可见文本记录的字号还原中心。
            aliases = [
                cells(
                    (
                        p.local()[0][0],
                        p.local()[0][1] - float(p.attrs["font-size"]) * 0.36,
                    )
                )
                for p in current
                if p.text == "?"
            ]
            return [filled, sorted(aliases, key=lambda p: (p[1], p[0]))]
        return filled
    if kind == "routes":
        points = Counter(pos for pos, _ in circles)
        start = next(pos for pos, p in circles if p.attrs.get("fill") == INK)
        end = next(pos for pos, count in points.items() if count == 2)
        return [lines, start, end]
    if kind == "angles":
        (x, y), _ = max(circles, key=lambda item: float(item[1].attrs["r"]))
        arms = [
            (px - x, py - y, p.attrs["fill"])
            for (px, py), p in circles
            if (px, py) != (x, y)
        ]
        by_fill = {fill: round(atan2(dx, -dy) / (pi / 4)) % 8 for dx, dy, fill in arms}
        return [by_fill[INK], by_fill["#fff"]]
    if kind == "tiling":
        rects = cell_rects(current)
        if option:
            return [
                tile_from_rects([(p, r) for p, r in rects if (p[0] < 0) == is_left])
                for is_left in (True, False)
            ]
        return tile_from_rects(rects)
    if kind in {"dents", "faces"}:
        outline = next(p.local() for p in current if p.tag == "polygon")
        return [outline, lines]
    raise ValueError("未找到可供复算的图元")


def readback(svg):
    primitives = parse(svg)
    givens = visually_group(primitives, "given")
    options = visually_group(primitives, "option")
    stem = " ".join(
        p.text
        for p in primitives
        if p.tag == "text" and not p.data and p.points[0][1] < 73
    )
    numbers = "①②③④⑤⑥"
    classification = any(any(ch in numbers for ch in p.text) for p in options[0])
    kind = visible_kind(givens[0], classification, len(givens), stem)
    given_figures = [read_panel(panel, kind) for panel in givens]
    if classification:
        choices = [
            [
                [numbers.index(ch) + 1 for ch in group if ch in numbers]
                for group in next(
                    p.text for p in panel if any(ch in numbers for ch in p.text)
                ).split("／")
            ]
            for panel in options
        ]
    else:
        choices = [read_panel(panel, kind, option=True) for panel in options]
    if kind in MATRIX_KINDS:
        given_figures = [
            given_figures[i : i + 3] for i in range(0, len(given_figures), 3)
        ]
    elif kind in {"tiling", "parity"}:
        given_figures = given_figures[0]
    elif kind not in CLASS_KINDS:
        given_figures = [p for p in given_figures if p is not None]
    return geometry_result(kind, given_figures, choices)
