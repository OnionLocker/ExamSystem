"""只从可见题图提取判题事实。命题数据和生成过程不参与复算。"""

from __future__ import annotations

from figure_families.core import parse

from . import pieces, sections, views


def readback(svg):
    prims = parse(svg)
    stem = " ".join(p.text for p in prims if p.tag == "text" and not p.data)
    signals = {
        "possible-front": "可能是正视图",
        "fewest-cubes": "至少有多少个小正方体",
        "fewest-dark": "至少用了几个灰块",
        "back-view": "后视图是哪一个",
        "cube-cut": "截这个正方体",
        "step-cut": "水平放置后的截面形状",
        "diagonal-cut": "右图箭线所在的竖直平面",
        "inverse-cut": "哪条箭线是这个切面",
        "turned-piece": "哪一项可以由它转动得到",
        "fill-slot": "零件能恰好填满",
    }
    (kind,) = (key for key, text in signals.items() if text in stem)
    if kind in ("possible-front", "fewest-cubes", "fewest-dark", "back-view"):
        return views.readback(prims, kind)
    if kind in ("cube-cut", "step-cut", "diagonal-cut", "inverse-cut"):
        return sections.readback(prims, kind)
    return pieces.readback(prims, kind)
