"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

import re
from collections import defaultdict
from itertools import product

from figure_families.core import LETTERS

from .common import compare, part, read_board
from .pieces import read_iso

VIEW_NAMES = {
    "top": "俯视图（上后下前）",
    "left": "左视图（左后右前）",
    "front": "正视图",
    "back": "后视图",
}


def heights(b):
    return [sum(row[c] != "." for row in b) for c in range(len(b[0]))]


def configs(top, left, front=None, back=None, total=None):
    """俯视图定占位，再试高；各投影的首个方块有颜色约束。"""
    rows, cols, layers = len(top), len(top[0]), len(left or front or back)
    rh = heights(left) if left else [layers] * rows
    ch = (
        heights(front or [row[::-1] for row in back])
        if front or back
        else [layers] * cols
    )
    for r, c in product(range(rows), range(cols)):
        if top[r][c] != "." and min(rh[r], ch[c]) == 0:
            return
    positions = [(r, c) for r in range(rows) for c in range(cols) if top[r][c] != "."]
    limits = [range(1, min(rh[r], ch[c]) + 1) for r, c in positions]
    for values in product(*limits):
        if total is not None and sum(values) != total:
            continue
        h = dict(zip(positions, values))
        if left and any(
            max((h.get((r, c), 0) for c in range(cols)), default=0) != rh[r]
            for r in range(rows)
        ):
            continue
        if (front or back) and any(
            max((h.get((r, c), 0) for r in range(rows)), default=0) != ch[c]
            for c in range(cols)
        ):
            continue
        cover = {(r, c, z) for (r, c), n in h.items() for z in range(n)}
        seen = defaultdict(set)
        for (r, c), n in h.items():
            t = top[r][c]
            if t != "*":
                seen[r, c, n - 1].add(t)
        for z, r in product(range(layers), range(rows)):
            xs = [c for c in range(cols) if (r, c, z) in cover]
            if left and xs and (t := left[layers - 1 - z][r]) != "*":
                seen[r, min(xs), z].add(t)
        for view, from_front in ((front, True), (back, False)):
            if view is None:
                continue
            for z, c in product(range(layers), range(cols)):
                ys = [r for r in range(rows) if (r, c, z) in cover]
                if not ys:
                    continue
                t = view[layers - 1 - z][c if from_front else cols - 1 - c]
                if t != "*":
                    seen[(max(ys) if from_front else min(ys)), c, z].add(t)
        if any(len(colors) > 1 for colors in seen.values()):
            continue
        yield {
            "height": [[h.get((r, c), 0) for c in range(cols)] for r in range(rows)],
            "count": len(cover),
            "dark": [
                list(cell) for cell, colors in sorted(seen.items()) if "#" in colors
            ],
            "free": [list(cell) for cell in sorted(cover - seen.keys())],
        }


def project(cells, direction, dims=None):
    """世界 y 从前向后。矩阵中俯视后排在上，正背视高层在上。"""
    cols, rows, layers = dims or tuple(max(c[i] for c in cells) + 1 for i in range(3))
    out = []
    space = {
        "top": (rows, cols),
        "left": (layers, rows),
        "front": (layers, cols),
        "back": (layers, cols),
    }
    for row in range(space[direction][0]):
        band = []
        for col in range(space[direction][1]):
            if direction == "top":
                ray = [(col, rows - 1 - row, z) for z in range(layers - 1, -1, -1)]
            elif direction == "left":
                ray = [(x, rows - 1 - col, layers - 1 - row) for x in range(cols)]
            else:
                x = col if direction == "front" else cols - 1 - col
                ys = range(rows) if direction == "front" else range(rows - 1, -1, -1)
                ray = [(x, y, layers - 1 - row) for y in ys]
            band.append(next((cells[c] for c in ray if c in cells), "."))
        out.append("".join(band))
    return out


def silhouette(v):
    return [row.replace("o", "*").replace("#", "*") for row in v]


def solve(q):
    mode = q["kind"]
    if mode == "back-view":
        expected = project({tuple(c[:3]): c[3] for c in q["cells"]}, "back")
        return compare(expected, q["options"])
    v = q["views"]
    if mode == "possible-front":
        evidence = {}
        for letter, option in zip(LETTERS, q["options"]):
            fit = [
                f
                for f in configs(v["top"], v["left"], option, total=q["total"])
                if len(f["dark"]) <= q["dark"] <= len(f["dark"]) + len(f["free"])
            ]
            evidence[letter] = {"可行摆法数": len(fit), "示例": fit[0] if fit else None}
        return {
            "matches": [k for k, e in evidence.items() if e["可行摆法数"]],
            "evidence": evidence,
        }
    if mode == "fewest-cubes":
        fits = list(
            configs(silhouette(v["top"]), silhouette(v["left"]), silhouette(v["front"]))
        )
        measure = lambda f: f["count"]
    else:
        fits = list(configs(v["top"], None, v["front"], v["back"], total=q["total"]))
        measure = lambda f: len(f["dark"])
    witness = min(fits, key=measure)
    result = compare(measure(witness), q["options"])
    result["evidence"]["最小值摆法"] = witness
    result["evidence"]["其他可能数量"] = sorted(set(map(measure, fits)))
    return result


def readback(prims, kind):
    if kind == "back-view":
        return solve(
            {
                "kind": kind,
                "cells": read_iso(part(prims, "solid", "main")),
                "options": [read_board(part(prims, "option", key)) for key in LETTERS],
            }
        )
    v = {}
    for view in VIEW_NAMES:
        group = part(prims, "view", view)
        if group:
            v[view] = read_board(group)
    stems = " ".join(p.text for p in prims if p.tag == "text" and not p.data)
    q = {"kind": kind, "views": v}
    if kind == "possible-front":
        white, dark = map(
            int, re.search(r"([0-9]+) 个白色和 ([0-9]+) 个灰色", stems).groups()
        )
        q.update(
            total=white + dark,
            dark=dark,
            options=[read_board(part(prims, "option", key)) for key in LETTERS],
        )
    else:
        if kind == "fewest-dark":
            q["total"] = int(re.search(r"由 ([0-9]+) 个", stems).group(1))
        q["options"] = [
            int(
                next(
                    p.text
                    for p in part(prims, "option", key)
                    if p.tag == "text" and p.text.isdigit()
                )
            )
            for key in LETTERS
        ]
    return solve(q)
