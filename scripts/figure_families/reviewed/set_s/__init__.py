"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from figure_families.core import LETTERS, parse

from . import s_box as box
from . import s_paper as paper
from . import s_solid as solid


def readback(svg):
    prims = parse(svg)
    stem = "\n".join(p.text for p in prims if p.data.get("part") == "stem")
    given = [p for p in prims if p.data.get("part") == "given"]
    opts = {
        letter: [
            p
            for p in prims
            if p.data.get("part") == "option" and p.data.get("id") == letter
        ]
        for letter in LETTERS
    }
    if not all(opts.values()):
        raise ValueError("需有四个选项")
    if "闭合线" in stem:
        return box.read_seam(given, opts)
    if "全黑面相贴" in stem:
        return box.read_pair(given, opts)
    if "外表面展开图" in stem and "粗线" in stem:
        return box.read_rect(stem, given, opts)
    if "将纸" in stem and "展开" in stem:
        return paper.read_paper(given, opts)
    if "实际截面" in stem:
        layers = {
            str(i): [
                p
                for p in prims
                if p.data.get("part") == "layer" and p.data.get("id") == str(i)
            ]
            for i in range(1, 4)
        }
        return solid.read_section(given, layers, opts)
    if "正视图" in "\n".join(p.text for p in given):
        return solid.read_views(stem, given, opts)
    if "底棱转90°" in stem:
        return solid.read_roll(given, opts)
    if "格角重合" in stem:
        return box.read_corner(given, opts)
    if "路线最短" in stem:
        return solid.read_path(opts)
    raise ValueError("从题干无法识别题型")
