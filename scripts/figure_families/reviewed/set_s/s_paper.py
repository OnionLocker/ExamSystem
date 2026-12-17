"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from shapely.geometry import Polygon
from shapely.ops import unary_union

from figure_families.core import LETTERS
from figure_families.paper_cut import fold, unfold

from .s_geometry import box2

PAPER = [[0, 0], [8, 0], [8, 8], [0, 8]]


def as_geom(parts):
    return unary_union([Polygon(p) for p in parts]).buffer(0)


def zip_list(folds, stages):
    return list(zip(folds, stages[:-1]))


def _judge(folds, stages, cuts, options):
    if not all(
        any(
            fold(before, line, side).symmetric_difference(after).area < 0.013
            for side in (-1, 1)
        )
        for line, before, after in zip(folds, stages, stages[1:])
    ):
        raise ValueError("折叠方向或轮廓不一致")
    finished = cuts.intersection(stages[-1])
    if cuts.symmetric_difference(finished).area > 0.015:
        raise ValueError("剪口超过纸面")
    result = unfold(finished, zip_list(folds, stages))
    differences = {
        letter: round(result.symmetric_difference(shape).area, 4)
        for letter, shape in zip(LETTERS, options)
    }
    return {
        "matches": [k for k, v in differences.items() if v < 0.025],
        "evidence": differences,
    }


def read_paper(given, opts):
    levels = {}
    for p in given:
        levels.setdefault(int(p.data["step"]), []).append(p)
    box = next(p for p in levels[1] if p.data.get("mark") == "paper")
    x0, _, x1, _ = box2(box.points)
    s = (x1 - x0) / 8

    # 各面板在同一全局纸面坐标系内平移。左折、上折后，共有的右下角不动。
    def use_frame(group, mark="paper"):
        outline = next(p for p in group if p.data.get("mark") == mark)
        _, _, right, bottom = box2(outline.points)
        return lambda a: (8 + (a[0] - right) / s, 8 + (a[1] - bottom) / s)

    shapes = []
    crease = []
    cuts = []
    for _, group in sorted(levels.items()):
        pmap = use_frame(group)
        for prim in group:
            mark = prim.data.get("mark")
            points = [pmap(p) for p in prim.points]
            if mark == "paper":
                shapes.append(Polygon(points))
            elif mark == "crease":
                crease.append(points)
            elif mark == "cut":
                cuts.append(points)
    options = []
    for group in opts.values():
        frame = use_frame(group, "remaining")
        filled = as_geom(
            [
                [frame(p) for p in prim.points]
                for prim in group
                if prim.data.get("mark") == "remaining"
            ]
        )
        holes = as_geom(
            [
                [frame(p) for p in prim.points]
                for prim in group
                if prim.data.get("mark") == "hole"
            ]
        )
        options.append(Polygon(PAPER).difference(filled).union(holes))
    return _judge(crease, shapes, as_geom(cuts), options)
