"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

import re

from figure_families import voxel
from figure_families.core import LETTERS, parse

from .fold import fold_patterns, read_net, read_pair
from .spatial import (
    DIRECTIONS,
    bbox,
    normalize,
    occupancy,
    packing,
    read_grid,
    rows,
    signature,
    undo_back,
    unpack,
)

KIND = {
    "哪项不能恰好拼成": "impossible",
    "哪项能补全": "completion",
    "哪项未被用到": "discard",
    "哪项完全重合": "chiral",
    "再向右翻倒": "roll",
    "单位正方形面最多": "contact",
    "三个轮廓都和取走前一样": "removal",
    "摆放时的样子": "section",
    "哪个长方体": "fold",
    "能让整个灰件退出": "slide",
}


PAIR_TARGET = {"completion", "discard", "roll", "removal", "section", "slide"}


DOUBLE_OPTIONS = {"impossible", "contact"}


SOLID_OPTIONS = DOUBLE_OPTIONS | {"completion", "discard", "chiral"}


GRID_OPTIONS = {"roll", "section"}


ROLL = {
    "前": lambda x, y, z: (x, -z, y),
    "后": lambda x, y, z: (x, z, -y),
    "右": lambda x, y, z: (z, y, -x),
    "左": lambda x, y, z: (-z, y, x),
}


def _grid(cells):
    return {(x, y): c for x, y, c in cells}


def _triplets(text):
    return re.findall(r"向([前后左右])翻倒", text)


def _roll(cells, turns):
    poses = [cells]
    for step in turns:
        poses.append(normalize({ROLL[step](*c): tone for c, tone in poses[-1].items()}))
    return poses


def _top(cells):
    result = {}
    for x, y, z in sorted(cells, key=lambda c: c[2]):
        result[(x, y)] = cells[(x, y, z)]
    return result


def _contacts(cells):
    gray = {c for c in cells if cells[c]}
    white = set(cells) - gray
    pairs = []
    for a in sorted(gray):
        for b in voxel.neighbors(a):
            if b in white:
                pairs.append([list(a), list(b)])
    return pairs


def _witnesses(cells, mark):
    witnesses = []
    for axis in range(3):
        same_ray = [
            c
            for c in cells
            if c[axis] != mark[axis]
            and all(c[i] == mark[i] for i in range(3) if i != axis)
        ]
        witnesses.append([list(c) for c in sorted(same_ray)])
    return witnesses


def _paths(cells, direction):
    d = DIRECTIONS[direction]
    bound = max(bbox(cells))
    hits = []
    for c, tone in sorted(cells.items()):
        if not tone:
            continue
        for t in range(1, bound):
            q = tuple(c[i] + d[i] * t for i in range(3))
            if cells.get(q) == 0:
                hits.append([list(c), list(q), t])
    return hits


def _section(cells, trace):
    start, finish = trace
    cols = sorted({c[:2] for c in cells})
    delta = [finish[i] - start[i] for i in range(2)]
    column_spans = []
    for col in cols:
        t0, t1 = 0.0, 1.0
        for i in range(2):
            if delta[i] == 0:
                if not col[i] < start[i] < col[i] + 1:
                    t0 = t1
                continue
            a, b = sorted(
                ((col[i] - start[i]) / delta[i], (col[i] + 1 - start[i]) / delta[i])
            )
            t0, t1 = max(t0, a), min(t1, b)
        if t1 - t0 > 1e-7:
            column_spans.append((t0, t1, col))
    ordered = sorted(column_spans)
    section = {
        (j, z): tone
        for j, (_, _, col) in enumerate(ordered)
        for (*p, z), tone in cells.items()
        if tuple(p) == col
    }
    return section, [list(col) for _, _, col in ordered]


def solve(q):
    kind = q["kind"]
    options = q["options"]
    target = occupancy(q.get("target", []))
    pieces = [occupancy(p) for p in q.get("pieces", [])]
    matches, evidence = [], {}
    if kind == "contact":
        options_as_cells = [occupancy(o) for o in options]
        expected = {int(sum(p.values()) > 0): signature(p) for p in pieces}
        for letter, cells in zip(LETTERS, options_as_cells):
            shapes = {
                shade: {c: n for c, n in cells.items() if n == shade}
                for shade in (0, 1)
            }
            valid = all(
                group and signature(group) == expected[shade]
                for shade, group in shapes.items()
            )
            evidence[letter] = {
                "valid": valid,
                "contacts": _contacts(cells),
                "area": len(_contacts(cells)),
            }
        best = max(
            (record["area"] for record in evidence.values() if record["valid"]),
            default=-1,
        )
        matches = [
            letter for letter, r in evidence.items() if r["valid"] and r["area"] == best
        ]
    elif kind == "roll":
        turns = _triplets(q["stem"])
        silhouette = _top(_roll(target, turns)[-1])
        matches = [
            letter for letter, o in zip(LETTERS, options) if _grid(o) == silhouette
        ]
        evidence = {
            "turns": turns,
            "top": [list(c) + [tone] for c, tone in sorted(silhouette.items())],
        }
    elif kind == "section":
        section, collist = _section(target, q["trace"])
        matches = [letter for letter, o in zip(LETTERS, options) if _grid(o) == section]
        evidence = {
            "columns": collist,
            "section": [list(c) + [tone] for c, tone in sorted(section.items())],
        }
    elif kind == "fold":
        poses = fold_patterns(q["net"])
        for letter, o in zip(LETTERS, options):
            left = [list(v) for v in sorted(poses) if list(v[:2]) == o[:2]]
            right = [list(v) for v in sorted(poses) if list(v) == o[2:]]
            evidence[letter] = {"left": left, "right": right}
            if left and right:
                matches.append(letter)
    else:
        for index, (letter, option) in enumerate(zip(LETTERS, options)):
            if kind == "impossible":
                goal = occupancy(option)
                detail = packing(pieces, goal)
                valid = detail is None
            elif kind == "completion":
                detail = packing([*pieces, occupancy(option)], target)
                valid = detail is not None
            elif kind == "discard":
                detail = packing(
                    [occupancy(o) for i, o in enumerate(options) if i != index], target
                )
                valid = detail is not None
            elif kind == "chiral":
                option_signature = signature(occupancy(option))
                detail = [list(c) + [tone] for c, tone in option_signature]
                valid = option_signature == signature(target)
            elif kind == "removal":
                detail = _witnesses(target, q["labels"][option])
                valid = all(detail)
            elif kind == "slide":
                detail = _paths(target, option)
                valid = not detail
            else:
                raise ValueError(f"未知命题类型 {kind}")
            evidence[letter] = detail
            if valid:
                matches.append(letter)
    return {"matches": matches, "evidence": evidence}


def _read_pair_scene(prims, part, ident, other):
    first, first_marks = unpack(prims, part, ident)
    second, second_marks = unpack(prims, other, ident)
    whole = undo_back(first, second)
    dx, dy, _ = bbox(whole)
    labels = {
        **first_marks,
        **{k: (dx - 1 - x, dy - 1 - y, z) for k, (x, y, z) in second_marks.items()},
    }
    return whole, labels


def _read_trace(prims):
    floor = [p for p in prims if p.tag == "rect" and p.data.get("part") == "floor"]
    s = floor[0].points[1][0] - floor[0].points[0][0]
    trace = next(p for p in prims if p.tag == "line" and p.data.get("part") == "trace")
    ends = [(round(x / s), round(-y / s)) for x, y in trace.local()]
    labels = [
        p
        for p in prims
        if p.tag == "text" and p.data.get("part") == "trace" and p.text == "P"
    ]
    px, py = labels[0].local()[0]
    if (px - trace.local()[1][0]) ** 2 + (py - trace.local()[1][1]) ** 2 < (
        (px - trace.local()[0][0]) ** 2 + (py - trace.local()[0][1]) ** 2
    ):
        ends.reverse()
    return ends


def _read_question(svg_text):
    prims = parse(svg_text)
    stem = "\n".join(
        p.text for p in prims if p.data.get("part") == "stem" and p.tag == "text"
    )
    kind = next((kind for phrase, kind in KIND.items() if phrase in stem), None)
    if kind is None:
        raise ValueError("题干未给出需要判断的动作")
    q = {"stem": stem, "kind": kind, "options": []}
    if kind in PAIR_TARGET:
        target, marks = _read_pair_scene(prims, "target", "whole", "turn")
        q["target"] = rows(target)
        q["labels"] = marks
    elif kind == "chiral":
        q["target"] = rows(unpack(prims, "target", "whole")[0])
    if kind in DOUBLE_OPTIONS or kind == "completion":
        n = 3 if kind == "impossible" else 2
        q["pieces"] = [rows(unpack(prims, "piece", str(i))[0]) for i in range(n)]
    if kind == "section":
        q["trace"] = _read_trace(prims)
        if set(read_grid(prims, "floor", "plan")) != {
            c[:2] for c in occupancy(q["target"])
        }:
            raise ValueError("俯视图与立体占格不符")
    if kind == "fold":
        q["net"] = read_net(prims)
    for letter in LETTERS:
        if kind in DOUBLE_OPTIONS:
            shape, _ = _read_pair_scene(prims, "option", letter, "option-turn")
            option = rows(shape)
        elif kind in SOLID_OPTIONS:
            option = rows(unpack(prims, "option", letter)[0])
        elif kind in GRID_OPTIONS:
            option = [
                list(c) + [tone]
                for c, tone in sorted(read_grid(prims, "option", letter).items())
            ]
        elif kind == "fold":
            option = read_pair(prims, letter)
        elif kind in {"removal", "slide"}:
            group = [
                p
                for p in prims
                if p.data.get("part") == "option"
                and p.data.get("id") == letter
                and p.tag == "text"
                and p.text != letter
            ]
            option = group[0].text[0]
        q["options"].append(option)
    return q


def readback(svg_text):
    return solve(_read_question(svg_text))
