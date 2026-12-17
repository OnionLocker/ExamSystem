"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from figure_families.core import LETTERS

DARK = "#777777"


def part(prims, name, key=None):
    return [
        p
        for p in prims
        if p.data.get("part") == name and (key is None or p.data.get("id") == key)
    ]


def read_board(prims):
    grids = [
        p for p in prims if p.tag == "rect" and p.attrs.get("stroke-dasharray") == "2 3"
    ]
    x0, y0 = min(p.points[0][0] for p in grids), min(p.points[0][1] for p in grids)
    s = grids[0].points[2][0] - grids[0].points[0][0]
    n = round((max(p.points[2][0] for p in grids) - x0) / s)
    m = round((max(p.points[2][1] for p in grids) - y0) / s)
    matrix = [["."] * n for _ in range(m)]
    for p in prims:
        if p.tag != "rect" or float(p.attrs.get("stroke-width", 0)) < 1.7:
            continue
        c = round((p.points[0][0] - x0) / s)
        r = round((p.points[0][1] - y0) / s)
        matrix[r][c] = "#" if p.attrs["fill"] == DARK else "o"
    for p in prims:
        if p.tag != "text" or len(p.text) != 1 or not p.text.isdigit():
            continue
        x, y = p.points[0]
        c, r = round((x - x0) / s - 0.5), round((y - y0) / s - 0.7)
        matrix[r][c] = p.text
    return ["".join(row) for row in matrix]


def compare(target, values):
    return {
        "matches": [k for k, v in zip(LETTERS, values) if v == target],
        "evidence": {
            k: {"一致": v == target, "选项": v} for k, v in zip(LETTERS, values)
        },
    }
