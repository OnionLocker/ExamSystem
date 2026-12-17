"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from functools import lru_cache
from itertools import combinations, pairwise, product
from math import hypot

from figure_families.core import LETTERS
from figure_families.geom import cross, dot

from .s_geometry import (
    FRONT,
    INK,
    SIDE,
    TOP,
    add,
    frame_to,
    mul,
    read_faces,
    read_grid,
    sub,
)


def section_cut(layers, marks):
    p, q, r = [tuple(p) for p in marks]
    a = sub(q, p)
    b = sub(r, p)
    n = cross(a, b)
    if a[1:] != (0, 0) or n[0] != 0 or n[1] == 0:
        raise ValueError("切面和截面横向标记不匹配")
    span = len(layers)
    width = len(layers[0][0])
    depth = len(layers[0])
    result = []
    for z in range(span - 1, -1, -1):
        endpoints = [(dot(n, p) - n[2] * height) / n[1] for height in (z, z + 1)]
        row = int(sum(endpoints) / 2)
        if not all(row <= y <= row + 1 for y in endpoints) or not 0 <= row < depth:
            raise ValueError("切平面在一层内跨过了两行")
        result.append("".join(layers[z][depth - 1 - row][x] for x in range(width)))
    return result


def _judge_grid(result, options):
    errors = {
        letter: sum(a != b for r, s in zip(result, rows) for a, b in zip(r, s))
        for letter, rows in zip(LETTERS, options)
    }
    return {"matches": [k for k, v in errors.items() if not v], "evidence": errors}


def read_section(given, layer_groups, opts):
    frames = read_faces(given)
    dots = [p.points[0] for p in given if p.data.get("mark") == "cut-point"]
    marks = []
    names = [p for p in given if p.tag == "text"]
    layers = [read_grid(g) for g in layer_groups.values()]
    span, depth, width = (len(layers), len(layers[0]), len(layers[0][0]))
    # 三个标点都在正面或右面的边缘；从有刻度的正、右面反投影。
    for label in "PQR":
        name = next(p for p in names if p.text == label)
        point = min(dots, key=lambda p: hypot(*sub(p, name.points[0])))
        if label == "P":
            ((u, v),) = frame_to([point], *frames[FRONT])
            marks.append((round(u * width), 0, round(v * span)))
        else:
            ((u, v),) = frame_to([point], *frames[SIDE])
            marks.append((width, round(u * depth), round(v * span)))
    options = []
    for group in opts.values():
        cells = sorted(
            (p for p in group if p.data.get("mark") == "square"),
            key=lambda p: (p.points[0][1], p.points[0][0]),
        )
        options.append(
            [
                "".join(
                    "1" if p.attrs["fill"] == INK else "0" for p in cells[i : i + width]
                )
                for i in range(0, len(cells), width)
            ]
        )
    return _judge_grid(section_cut(layers, marks), options)


def projections(cells, black):
    occ = set(cells)
    fronts = {
        (x, z): min(y for xx, y, zz in occ if xx == x and zz == z) for x, _, z in occ
    }
    rights = {
        (y, z): max(x for x, yy, zz in occ if yy == y and zz == z) for _, y, z in occ
    }
    tops = {
        (x, y): max(z for xx, yy, z in occ if xx == x and yy == y) for x, y, _ in occ
    }
    color = lambda p: "1" if p in black else "0"
    front = tuple(
        "".join(
            color((x, fronts[x, z], z)) if (x, z) in fronts else "-" for x in range(3)
        )
        for z in (1, 0)
    )
    right = tuple(
        "".join(
            color((rights[y, z], y, z)) if (y, z) in rights else "-" for y in range(3)
        )
        for z in (1, 0)
    )
    top = tuple(
        "".join(color((x, y, tops[x, y])) if (x, y) in tops else "-" for x in range(3))
        for y in (2, 1, 0)
    )
    return front, right, top


@lru_cache(maxsize=32)
def layouts_for(front, right, n, k):
    front_heights = tuple(sum(row[x] != "-" for row in front) for x in range(3))
    right_heights = tuple(sum(row[y] != "-" for row in right) for y in range(3))
    visible = {}
    coords = list(product(range(3), repeat=2))
    for values in product(
        *(range(min(front_heights[x], right_heights[y]) + 1) for x, y in coords)
    ):
        if sum(values) != n:
            continue
        heights = dict(zip(coords, values))
        if (
            tuple(max(heights[x, y] for y in range(3)) for x in range(3))
            != front_heights
        ):
            continue
        if (
            tuple(max(heights[x, y] for x in range(3)) for y in range(3))
            != right_heights
        ):
            continue
        cells = {(x, y, z) for (x, y), h in heights.items() for z in range(h)}
        front_ray = {
            (x, z): min(y for xx, y, zz in cells if xx == x and zz == z)
            for x, _, z in cells
        }
        right_ray = {
            (y, z): max(x for x, yy, zz in cells if yy == y and zz == z)
            for _, y, z in cells
        }
        forces = {}
        contradiction = False
        for (x, z), y in front_ray.items():
            forces[x, y, z] = front[1 - z][x]
        for (y, z), x in right_ray.items():
            assigned = right[1 - z][y]
            current = forces.setdefault((x, y, z), assigned)
            contradiction |= current != assigned
        if contradiction:
            continue
        black = {p for p in forces if forces[p] == "1"}
        left = k - len(black)
        if left < 0:
            continue
        for extra in combinations(sorted(cells - forces.keys()), left):
            choices = black | set(extra)
            f, r, t = projections(cells, choices)
            if f == front and r == right:
                visible.setdefault(t, []).append((values, tuple(sorted(choices))))
    return visible


def _view_target(front, right, options, n, k):
    models = layouts_for(tuple(front), tuple(right), n, k)
    matches = [k for k, rows in zip(LETTERS, options) if tuple(rows) in models]
    evidence = {k: len(models.get(tuple(o), [])) for k, o in zip(LETTERS, options)}
    return {"matches": matches, "evidence": evidence}


def _text_counts(stem):
    a, b = stem.split("枚白色小方块和")
    m = int(a.split("由")[-1])
    k = int(b.split("枚黑色小方块")[0])
    return m + k, k


def read_views(stem, given, opts):
    front = read_grid([p for p in given if p.data.get("view") == "正视图"], 3, 2)
    right = read_grid([p for p in given if p.data.get("view") == "右视图"], 3, 2)
    return _view_target(
        front,
        right,
        [read_grid(group, 3, 3) for group in opts.values()],
        *_text_counts(stem),
    )


def _rolling(route, axis, direction):
    history = []
    for dx, dy in route:
        hinge = (-dy, dx, 0)
        rotate = lambda v, hinge=hinge: add(cross(hinge, v), mul(hinge, dot(hinge, v)))
        axis = rotate(axis)
        direction = rotate(direction)
        history.append((axis, direction))
    return history


def _roll_judge(route, initial, options):
    trace = _rolling(route, *initial)
    normal, direction = trace[-1]
    result = direction[:2]
    matches = [
        letter
        for letter, v in zip(LETTERS, options)
        if tuple(v) == result and normal == (0, 0, 1)
    ]
    return {"matches": matches, "evidence": {"trace": trace, "options": list(options)}}


def read_roll(given, opts):
    frames = read_faces(given)
    marker = next(p for p in given if p.data.get("mark") == "initial-arrow")
    for face, frame in frames.items():
        local = frame_to(marker.points, *frame)
        if all(0 < u < 1 and 0 < v < 1 for u, v in local):
            break
    dirs = {
        FRONT: ((1, 0, 0), (0, 0, 1)),
        SIDE: ((0, 1, 0), (0, 0, 1)),
        TOP: ((1, 0, 0), (0, 1, 0)),
    }
    r, u = dirs[face]
    dx, dy = (round(v / 0.56) for v in sub(local[1], local[0]))
    stops = sorted(
        (p for p in given if p.data.get("mark") == "stop-number"),
        key=lambda p: int(p.text),
    )
    deltas = [sub(b.points[0], a.points[0]) for a, b in pairwise(stops)]
    pitch = max(hypot(*p) for p in deltas)
    route = [(round(x / pitch), round(-y / pitch)) for x, y in deltas]
    moves = [p for p in given if p.data.get("mark") == "move"]
    if len(moves) != len(route):
        raise ValueError("轨迹缺少翻滚方向")
    for start, delta in zip(stops, deltas):
        middle = add(start.points[0], mul(delta, 0.5))
        line = min(moves, key=lambda p: hypot(*sub(mul(add(*p.points), 0.5), middle)))
        if dot(sub(*reversed(line.points)), delta) <= 0:
            raise ValueError("编号与翻滚箭头不一致")
    options = []
    for group in opts.values():
        arr = next(p for p in group if p.data.get("mark") == "target-arrow")
        x, y = sub(arr.points[1], arr.points[0])
        options.append((round(x / hypot(x, y)), round(-y / hypot(x, y))))
    return _roll_judge(route, (cross(r, u), add(mul(r, dx), mul(u, dy))), options)


def _map_path(points):
    a, b, c, d = points
    return (tuple(a), (1, b[1]), (1 + c[0], 1), (1 + d[1], 2 - d[0]))


def _score_path(points):
    flat = _map_path(points)
    direct = hypot(*sub(flat[-1], flat[0]))
    length = sum(hypot(*sub(b, a)) for a, b in pairwise(flat))
    return round(length - direct, 5)


def _path_judge(groups):
    scores = {letter: _score_path(p) for letter, p in zip(LETTERS, groups)}
    return {"matches": [k for k, v in scores.items() if v < 0.0001], "evidence": scores}


def read_path(opts):
    groups = []
    for group in opts.values():
        path = next(p for p in group if p.data.get("mark") == "route")
        frames = read_faces(group)
        points = [
            frame_to([p], *frames[face])[0]
            for p, face in zip(path.points, (FRONT, FRONT, SIDE, TOP))
        ]
        if abs(points[1][0] - 1) > 0.001 or abs(points[2][1] - 1) > 0.001:
            raise ValueError("路线没有在对应的棱上跨面")
        groups.append(points)
    return _path_judge(groups)
