"""从排好版的 SVG 回读可见几何，核对成图。此处不导入作者代码。"""

from collections import defaultdict
from itertools import pairwise
from math import dist
from statistics import mean

from shapely.geometry import LineString, Point, Polygon

from figure_families.core import LETTERS, parse


def decode(svg):
    slots = defaultdict(list)
    labels = []
    for g in parse(svg):
        if "cell" in g.data:
            idx = int(g.data["cell"])
            g.points = g.local()
            slots[idx].append(g)
        elif g.tag == "text":
            labels.append(g.text)
    assert set(slots) == set(range(len(slots)))
    panels = [
        None if any(g.text == "?" for g in slot) else slot
        for _, slot in sorted(slots.items())
    ]
    choices = []
    if None not in panels:
        assert len(panels) == 6
        for letter in LETTERS:
            start = labels.index(letter)
            digits = [int(a) for a in labels[start + 1 : start + 8] if a.isdigit()]
            assert sorted(digits) == list(range(1, 7))
            choices.append(digits)
    return panels, choices


def members(panel, tag):
    return [g for g in panel if g.tag == tag]


def unique(matches):
    assert sum(matches) == 1, matches
    return LETTERS[matches.index(True)]


def grouped(choices, vals):
    assert len(set(vals)) == 2, vals
    return unique(
        [
            len({vals[i - 1] for i in pair[:3]})
            == len({vals[i - 1] for i in pair[3:]})
            == 1
            for pair in choices
        ]
    )


def points(g):
    return tuple(round(mean(c), 3) for c in zip(*g.points))


def area(panel):
    return sum(Polygon(g.points).area for g in members(panel, "polygon"))


def boundary(panel):
    shapes = members(panel, "polygon")
    dark, board = [Polygon(g.points) for g in shapes]
    assert board.buffer(0.03).covers(dark)
    return sum(
        dark.boundary.intersection(LineString([a, b])).length > 0.1
        for a, b in pairwise(board.exterior.coords)
    )


def movement(panel):
    route = members(panel, "polyline")[0].points
    circ = next(
        g.points[0] for g in members(panel, "circle") if float(g.attrs["r"]) > 4
    )
    diamond = points(members(panel, "polygon")[0])
    return route.index(circ), route.index(diamond)


def line_set(panel):
    return {tuple(sorted(g.points)) for g in members(panel, "line")}


def reflect(lines):
    return {tuple(sorted((120 - x, y) for x, y in edge)) for edge in lines}


def open_units(panel):
    dark = members(panel, "rect")
    borders = [
        LineString(g.points)
        for g in members(panel, "line")
        if float(g.attrs["stroke-width"]) > 2
    ]
    return round(
        sum(
            Polygon(g.points).boundary.intersection(side).length
            for g in dark
            for side in borders
        )
        / 26
    )


def check_c(key, panels, choices):
    if key == "c1":
        sizes = [round(area(p) / 338) if p else None for p in panels]
        assert all(b == a + 1 for a, b in pairwise(sizes[:5]))
        return unique([v == sizes[4] + 1 for v in sizes[-4:]]), sizes
    if key == "c2":
        vals = list(map(boundary, panels))
        return grouped(choices, vals), vals
    if key == "c3":
        vals = [movement(p) if p else None for p in panels]
        diffs = {tuple(v - u for u, v in zip(a, b)) for a, b in pairwise(vals[:4])}
        assert len(diffs) == 1
        expected = tuple(u + v for u, v in zip(vals[3], diffs.pop()))
        return unique([v == expected for v in vals[-4:]]), vals
    if key == "c4":
        lines = [line_set(p) if p else None for p in panels]
        targets = [reflect(lines[i] ^ lines[i + 1]) for i in [0, 3, 6]]
        assert targets[0] == lines[2] and targets[1] == lines[5]
        return unique([v == targets[-1] for v in lines[-4:]]), [
            sorted(s) for s in targets
        ]
    if key == "c5":
        vals = [
            round((dist(*(g.points[0] for g in members(p, "circle"))) / 21) ** 2)
            for p in panels
        ]
        return grouped(choices, vals), vals
    if key == "c6":
        vals = [open_units(p) if p else None for p in panels]
        assert vals[0] + vals[1] == vals[2] and vals[3] + vals[4] == vals[5]
        return unique([v == vals[6] + vals[7] for v in vals[-4:]]), vals
    raise ValueError(key)


def concat(q):
    return {g.points[0] for g in members(q, "circle") if float(g.attrs["r"]) > 4}


def trace_ab(p):
    track = members(p, "polygon")[0].points
    dot = next(iter(concat(p)))
    marker = points(
        members(p, "rect")[0] if members(p, "rect") else members(p, "polygon")[1]
    )
    return track.index(dot), track.index(marker)


def ratio_a(p):
    from shapely.ops import polygonize

    board = sum(
        g.area for g in polygonize([LineString(g.points) for g in members(p, "line")])
    )
    return round(area(p) / board, 5)


def shift_a(p, dx, dy):
    cells = {points(g) for g in members(p, "rect")}
    gray = {points(g) for g in members(p, "rect") if g.attrs.get("fill") == "#747474"}

    def mv(x, y):
        xx = sorted(a for a, b in cells if b == y)
        yy = sorted(b for a, b in cells if a == x)
        return (xx[(xx.index(x) + dx) % len(xx)], yy[(yy.index(y) + dy) % len(yy)])

    return sorted(mv(*pt) for pt in gray)


def connected(panel):
    adj = defaultdict(set)
    for g in members(panel, "line"):
        p, r = g.points
        adj[p].add(r)
        adj[r].add(p)
    return adj


def straight_a(p):
    a, b = concat(p)
    adj = connected(p)
    candidates = adj[a] & adj[b]
    assert candidates
    return any(abs(dist(c, a) + dist(b, c) - dist(a, b)) < 0.03 for c in candidates)


def congruent_a(panel):
    from shapely.affinity import rotate, scale, translate

    dark, *others = [Polygon(g.points) for g in members(panel, "polygon")]

    def find(g):
        return any(
            rotate(g, i * 90, origin=(60, 29))
            .symmetric_difference(translate(other, 60 - x, 29 - 83))
            .area
            < 0.05
            for i in range(4)
            for other, x in zip(others, [32, 88])
        )

    same, flipped = find(dark), find(scale(dark, xfact=-1, origin=(60, 29)))
    assert same != flipped, (same, flipped)
    return same


def check_a(key, panels, choices):
    from shapely.ops import unary_union

    if key == "a1":
        segs = [
            unary_union([LineString(g.points) for g in members(p, "line")])
            if p
            else None
            for p in panels
        ]
        left = [segs[i].symmetric_difference(segs[i + 1]) for i in [0, 3, 6]]
        assert all(left[i].equals(segs[3 * i + 2]) for i in (0, 1))
        return unique([v.equals(left[2]) for v in segs[-4:]]), [s.length for s in left]
    if key in ("a2", "b3"):
        n = len(members(panels[0], "polygon")[0].points)
        vals = [trace_ab(p) if p else None for p in panels]
        seq = vals[:-5]
        speeds = {tuple((b - a) % n for a, b in zip(u, v)) for u, v in pairwise(seq)}
        assert len(speeds) == 1
        expected = tuple((i + j) % n for i, j in zip(seq[-1], speeds.pop()))
        return unique([opt == expected for opt in vals[-4:]]), vals
    if key == "a3":
        vals = [ratio_a(p) if p else None for p in panels]
        deltas = {b - a for a, b in pairwise(vals[:-5])}
        assert len(deltas) == 1
        return unique(
            [abs(v - vals[-6] - next(iter(deltas))) < 1e-4 for v in vals[-4:]]
        ), vals
    if key == "a4":
        gray = [shift_a(p, 0, 0) if p else None for p in panels]
        moves = []
        for j in (0, 1):
            moves.append(
                [
                    (x, y)
                    for x, y in ((1, 0), (0, 1), (-1, 0), (0, -1))
                    if all(
                        shift_a(panels[i + j], x, y) == gray[i + j + 1]
                        for i in (0, 3, 6)
                        if gray[i + j + 1]
                    )
                ]
            )
            assert len(moves[j]) == 1
        expected = shift_a(panels[7], *moves[1][0])
        return unique([v == expected for v in gray[-4:]]), moves
    if key in ("a5", "a6"):
        vals = list(map(straight_a if key == "a5" else congruent_a, panels))
        return grouped(choices, vals), vals
    raise ValueError(key)


def paths_b(panel):
    adj = connected(panel)
    a, b = concat(panel)
    frontier = [[a]]
    while frontier:
        frontier = [
            route + [nxt]
            for route in frontier
            for nxt in adj[route[-1]]
            if nxt not in route
        ]
        hits = [path for path in frontier if path[-1] == b]
        if hits:
            return len(hits[0]) - 1, len(hits)
    raise ValueError("不连通")


def rooms_b(panel):
    obstacles = [Polygon(g.points) for g in members(panel, "polygon")]
    rooms = obstacles.pop()
    for obstacle in obstacles:
        rooms = rooms.difference(obstacle.buffer(0.02))
    return len(getattr(rooms, "geoms", [rooms]))


def check_b(key, panels, choices):
    if key == "b1":
        vals = [
            round(
                sum(
                    Polygon(g.points).area
                    for g in members(p, "polygon")
                    if g.attrs["fill"] == "#111111"
                )
                / area(p),
                4,
            )
            if p
            else None
            for p in panels
        ]
        assert max(vals[:-5]) - min(vals[:-5]) < 0.001
        return unique([abs(v - vals[0]) < 0.001 for v in vals[-4:]]), vals
    if key == "b2":
        return check_c("c2", panels, choices)
    if key == "b3":
        return check_a(key, panels, choices)
    if key == "b4":
        vals = list(map(paths_b, panels))
        return grouped(choices, [num for _, num in vals]), vals
    if key == "b5":
        sets = [
            {
                tuple(round(value) for value in points(g))
                for g in members(p, "polygon")
                if g.attrs["fill"] == "#111111"
            }
            if p
            else None
            for p in panels
        ]

        def overlaps(a, b, c):
            return len(a & b), len(b & c), len(c & a)

        sample = overlaps(*sets[:3])
        assert sample == overlaps(*sets[3:6])
        vals = [overlaps(sets[6], sets[7], opt) for opt in sets[-4:]]
        return unique([v == sample for v in vals]), [sample, vals]
    if key == "b6":
        vals = [rooms_b(p) if p else None for p in panels]
        steps = {b - a for a, b in pairwise(vals[:-5])}
        assert len(steps) == 1
        return unique([v - vals[-6] in steps for v in vals[-4:]]), vals
    raise ValueError(key)


def right_corners(poly):
    # 以实心多边形内部局部取样区分 90° 与 270°。
    from shapely.geometry import Point

    shape = Polygon(poly)
    assert shape.is_valid
    total = 0
    for i, p in enumerate(poly):
        a, b = poly[i - 1], poly[(i + 1) % len(poly)]
        if abs(dist(a, p) ** 2 + dist(p, b) ** 2 - dist(a, b) ** 2) < 0.0001:
            interior = Point(
                p[0] + 0.01 * (a[0] + b[0] - 2 * p[0]),
                p[1] + 0.01 * (a[1] + b[1] - 2 * p[1]),
            )
            total += int(shape.contains(interior))
    return total


def common_neighbor(panel):
    faces = members(panel, "polygon")
    dark = [Polygon(g.points) for g in faces if g.attrs["fill"] == "#111111"]
    white = [Polygon(g.points) for g in faces if g.attrs["fill"] == "white"]
    assert len(dark) == 2 and white
    return any(
        all(w.boundary.intersection(b.boundary).length > 0 for b in dark) for w in white
    )


def parallel(panel):
    circles = [g for g in members(panel, "circle") if float(g.attrs["r"]) > 4]

    def slope(fill):
        p, q = [g.points[0] for g in circles if g.attrs["fill"] == fill]
        return q[0] - p[0], q[1] - p[1]

    a, b = slope("white")
    c, d = slope("#111111")
    return a * d == b * c


def corner_arrow(panel):
    route = members(panel, "polyline")[0].points
    head = members(panel, "polygon")[0].points[0]
    pos = next(
        g.points[0]
        for g in members(panel, "circle")
        if g.attrs.get("fill") == "#111111"
    )
    idx = route.index(pos)
    return route, idx, head


def check_d(key, panels, choices):
    if key in ["d1", "d3"]:

        def measure(g):
            return (
                right_corners(g.points) if key == "d1" else Polygon(g.points).area / 144
            )

        vals = [
            [measure(g) for g in members(p, "polygon")] if p else None for p in panels
        ]
        assert all(len(v) == 2 and v[0] == v[1] for v in vals[:-5])
        return unique([a == b for a, b in vals[-4:]]), vals
    if key in ["d2", "d5"]:
        vals = list(map(common_neighbor if key == "d2" else parallel, panels))
        return grouped(choices, vals), vals
    if key == "d4":
        from shapely.ops import unary_union

        segs = [
            unary_union([LineString(g.points) for g in members(p, "line")])
            if p
            else None
            for p in panels
        ]
        targets = [segs[i].intersection(segs[i + 1]) for i in [0, 3, 6]]
        assert all(
            targets[i].symmetric_difference(segs[3 * i + 2]).length < 0.001
            for i in [0, 1]
        )
        return unique(
            [v.symmetric_difference(targets[2]).length < 0.001 for v in segs[-4:]]
        ), [s.length for s in targets]
    if key == "d6":
        data = [corner_arrow(p) if p else None for p in panels]
        route = data[0][0]
        direction = 1 if data[1][1] > data[0][1] else -1
        corners = [
            i
            for i in range(1, len(route) - 1)
            if LineString([route[i - 1], route[i + 1]]).distance(Point(route[i])) > 0.01
        ]

        def forward(record):
            line, idx, head = record
            assert line == route
            a, b = line[idx], line[idx + direction]
            return abs(dist(a, head) + dist(head, b) - dist(a, b)) < 0.01

        known = data[:-5]
        assert all(forward(g) for g in known)
        indices = [corners.index(v[1]) for v in known]
        assert all(j - i == direction for i, j in pairwise(indices))
        nxt = corners[indices[-1] + direction]
        return unique([v[1] == nxt and forward(v) for v in data[-4:]]), [corners, nxt]
    raise ValueError(key)


def judge(item_id, svg):
    key = item_id.removeprefix("r2-")
    answer, info = {"a": check_a, "b": check_b, "c": check_c, "d": check_d}[key[0]](
        key, *decode(svg)
    )
    return {"matches": [answer], "evidence": info}
