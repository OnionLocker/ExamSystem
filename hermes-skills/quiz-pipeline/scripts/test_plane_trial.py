"""原卷条件回放和实验反例。仅在图推开发环境运行，不连接题库。"""

import unittest
from io import BytesIO
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

from kaofa_probes import joins
from plane_rules import crossed, overlay, solve, unique
from plane_trial import audit, build, png_image, rasterize, render
from shapely.affinity import rotate
from shapely.geometry import Polygon
from shapely.ops import unary_union

# 按卷面转录，不含考生信息。PDF 与题号详见平面试验记录。
LINES = [
    [
        [[1, 1], [2, 5], [4, 2]],
        [[0, 2], [3, 4], [5, 1]],
        [[0, 0], [4, 3], [0, 2]],
        [[1, 5], [3, 2], [5, 5]],
        None,
    ]
]
LINE_OPTS = [
    [[1, 0], [4, 3], [1, 5]],
    [[1, 4], [4, 1], [5, 5]],
    [[1, 5], [3, 1], [4, 5]],
    [[0, 3], [2, 0], [5, 3]],
]
JOIN = [
    [["GG", "W."], ["..W.", "GGGG"], [".GG.", ".WW.", "GGGG"]],
    [["GW.", ".G.", ".GG"], ["G.", "GW", "GG"], ["GGW.", "GWG.", "GGGG"]],
    [["GW", "G.", "G."], [".G", "WG", ".G"], None],
]
JOIN_OPTS = [
    ["WGG.", ".GGW", ".GG."],
    ["GWG", "GWG", "G.G"],
    ["WGGW", ".GG.", ".GG."],
    ["G.G", "GWG", "GWG"],
]
MOTION = [
    [
        ["WWWG", "WGWG", "WWWW", "WWWW"],
        ["WWWG", "WWWG", "WGWW", "WWWW"],
        ["WWGW", "WWWW", "WWGG", "WWWW"],
        ["WGWW", "WWGW", "WWWW", "WWWG"],
        None,
    ]
]
MOTION_OPTS = [
    ["GWWW", "WWWW", "WWGW", "WWGW"],
    ["GWWW", "WGWW", "WWWW", "WWGW"],
    ["WGWW", "WGWW", "WWGW", "WWWW"],
    ["WWGW", "WGWW", "WWWW", "WWGW"],
]


def readback(kind, grid, opts, size=None, shape=None):
    svg = render(kind, grid, opts, size, shape)
    return audit(svg, rasterize(svg), kind, len(grid), len(grid[0]), size, shape)


class SourceReplay(unittest.TestCase):
    def test_gd_2024_p7_q47(self):
        v = readback("lines", LINES, LINE_OPTS, 5)
        self.assertEqual(v["answer"], "C")
        self.assertEqual(v["counts"], [[8, 8, 8, 8, None], [7, 7, 8, 7]])
        self.assertEqual(crossed([[0, 0], [3, 3]]), 3)

    def test_gd_2025_p8_q49(self):
        v = readback("motion", MOTION, MOTION_OPTS, 4)
        self.assertEqual(v["answer"], "B")
        self.assertEqual(v["matches"]["B"][0], [[(3, 1), (4, -1)]])

    def test_gd_2027_p12_q47(self):
        self.assertEqual(readback("join", JOIN, JOIN_OPTS)["answer"], "B")

    def test_gd_2025_p8_q48(self):
        # 原卷是长短边不同的多边形，按外框归一化。以屏幕坐标系顺时针为正。
        # 分别比较黑、白两层的平面区域，不把原图硬切成等角扇区。
        tl, tr, br, bl, m = (0, 0), (10, 0), (10, 10), (0, 10), (5, 5)
        a = (Polygon([bl, (2, 6), br]), Polygon([tl, (5, 0), bl]))
        b = (Polygon([(0, 5), (6, 8), (5, 10), bl]), Polygon([tr, br, (5, 10)]))
        c = (
            unary_union(
                [Polygon([tl, (4, 2), bl]), Polygon([(5, 10), (8, 4), (10, 5), br])]
            ),
            Polygon([tl, tr, (10, 5)]),
        )
        d = (Polygon([tl, m, bl]), Polygon([tl, tr, m]))
        e = (Polygon([tr, m, br]), Polygon([bl, m, br]))
        lo, hi = Polygon([(5, 10), m, (10, 5)]), Polygon([(0, 5), m, (5, 0)])
        top, right = Polygon([tl, tr, m]), Polygon([tr, br, m])
        opts = [(lo, hi), (hi, lo), (right, top), (top, right)]

        def matches(p, q, target, x, y):
            return all(
                rotate(u, x, origin=m).union(rotate(v, y, origin=m)).equals(t)
                for u, v, t in zip(p, q, target)
            )

        angles = [
            (x, y)
            for x, y in product(range(0, 360, 90), repeat=2)
            if matches(a, b, c, x, y)
        ]
        self.assertEqual(angles, [(90, 270)])
        self.assertEqual(
            [k for k, opt in zip("ABCD", opts) if matches(d, e, opt, *angles[0])], ["D"]
        )


class Counterexamples(unittest.TestCase):
    def test_rotation_recolor_overlap(self):
        self.assertTrue(joins(["GW"], ["G"], ["GGW"]))
        for target in (["WGG"], ["GGG"], ["G", "W", "G"], ["GW"]):
            with self.subTest(target=target):
                self.assertFalse(joins(["GW"], ["G"], target))
        self.assertIsNone(overlay("G.......", "W.......", 0, 0))

    def test_duplicated_picture(self):
        with self.assertRaisesRegex(ValueError, "选项成图重复"):
            readback("join", JOIN, JOIN_OPTS[:3] + [JOIN_OPTS[0]])

    def test_two_or_zero_valid_options(self):
        with self.assertRaisesRegex(ValueError, "非唯一解"):
            unique(
                solve("join", [[["G"], ["W"], None]], [["GW"], ["WG"], ["GG"], ["WW"]])
            )
        with self.assertRaisesRegex(ValueError, "非唯一解"):
            unique(
                solve("join", [[["G"], ["W"], None]], [["GG"], ["WW"], ["W"], ["G"]])
            )

    def test_crop_and_substitution(self):
        svg = render("join", JOIN, JOIN_OPTS)
        raw = png_image(rasterize(svg))
        buf = BytesIO()
        raw.crop((2, 0, raw.width, raw.height)).save(buf, "PNG")
        with self.assertRaisesRegex(ValueError, "裁切"):
            audit(svg, buf.getvalue(), "join", 3, 3)
        with self.assertRaisesRegex(ValueError, "回读与成品不符"):
            audit(svg, rasterize(svg.replace("#a5a5a5", "#fff", 1)), "join", 3, 3)

    def test_turn_inverse(self):
        rows = [["..GW.G..", "..WG..G.", "GWGG..WG"], [None, "WG..W...", "WGG.WGW."]]
        opts = [".GG...W.", "G...W..G", "W..GG...", "G..GW..."]
        self.assertEqual(
            readback("turn", rows, opts, shape="diamond")["matches"],
            {"C": [(270, 180)]},
        )

    def test_reversed_or_duplicate_path(self):
        reversed_path = [*LINE_OPTS[:3], LINE_OPTS[0][::-1]]
        with self.assertRaisesRegex(ValueError, "重复"):
            readback("lines", LINES, reversed_path, 5)

    def test_reject_wrong_key_duplicate_and_silent_prompt_changes(self):
        q = {
            "kind": "lines",
            "size": 5,
            "answer": "C",
            "rows": LINES,
            "options": LINE_OPTS,
            "analysis": "逐格计数",
            "design": "定值",
        }
        with TemporaryDirectory() as path:
            out = Path(path) / "proof"
            for change, error in (
                ({"answer": "A"}, "作者答案"),
                ({"stem": "只数边格"}, "通用题干"),
                ({"spin": True}, "附加条件"),
            ):
                with (
                    self.subTest(change=change),
                    self.assertRaisesRegex(ValueError, error),
                ):
                    build([[dict(q, **change)]], out)
                self.assertFalse(out.exists())
            with self.assertRaisesRegex(ValueError, "题干图重复"):
                build([[q], [dict(q, options=LINE_OPTS[::-1], answer="B")]], out)
            self.assertFalse(out.exists())
            self.assertEqual(len(build([[q]], out)), 1)
            with self.assertRaisesRegex(ValueError, "新的试验目录"):
                build([[q]], out)

    def test_unknown_or_oversized(self):
        with self.assertRaises(ValueError):
            render("unknown", JOIN, JOIN_OPTS)
        with self.assertRaises(ValueError):
            render("lines", LINES, LINE_OPTS, 4)


if __name__ == "__main__":
    unittest.main()
