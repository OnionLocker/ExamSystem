"""隔离试题。Agent 给出原创构图，沿用图推 SVG 工具。无模型、数据库和正式签收。"""

from __future__ import annotations

import argparse
import json
import sys
from hashlib import sha256
from itertools import chain, pairwise
from pathlib import Path
from tempfile import TemporaryDirectory

from plane_rules import require, solve, unique

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))

from figure_families.core import (
    LETTERS,
    SCALE,
    Svg,
    parse,
    png_image,
    raster_ok,
    rasterize,
)

STEM = "从所给的四个选项中，选择最合适的一项填入问号处，使之呈现一定的规律性。"
CELL = 132
WIDTH = 840
TOP = 68
STEP = 20
KINDS = ("lines", "motion", "join", "turn")


def rays(shape):
    r = {"square": 50, "diamond": 54, "octagon": 52}[shape]
    d = {"square": 50, "diamond": 27, "octagon": 36.77}[shape]
    return [
        (0, -r),
        (d, -d),
        (r, 0),
        (d, d),
        (0, r),
        (-d, d),
        (-r, 0),
        (-d, -d),
        (0, -r),
    ]


def layout(nrow, ncol):
    for i in range(nrow + 1):
        count = ncol if i < nrow else 4
        for j in range(count):
            yield (
                WIDTH / 2 + (j - (count - 1) / 2) * CELL,
                TOP + (i + 0.5) * CELL + (26 if i == nrow else 0),
            )


def draw(svg, kind, tile, size, shape):
    if tile is None:
        svg.text((0, -2), "?", size=68, weight="bold")
    elif kind == "join":
        h, w = len(tile), len(tile[0])
        require(1 <= w <= 5 and 1 <= h <= 5, "拼块超出画幅")
        for y, row in enumerate(tile):
            require(len(row) == w and set(row) <= set(".GW"), "拼块行错误")
            for x, color in enumerate(row):
                if color != ".":
                    svg.rect(
                        (x - w / 2) * STEP,
                        (y - h / 2) * STEP,
                        STEP,
                        STEP,
                        fill="#a5a5a5" if color == "G" else "#fff",
                        sw=1.9,
                    )
    elif kind == "turn":
        require(
            isinstance(tile, str)
            and len(tile) == 8
            and set(tile) <= set(".GW")
            and tile != "." * 8,
            "扇区错误",
        )
        points = rays(shape)
        for i, color in enumerate(tile):
            if color != ".":
                svg.poly(
                    [(0, 0), points[i], points[i + 1]],
                    closed=True,
                    fill="#111" if color == "G" else "#fff",
                    w=2.2,
                )
    else:
        require(size in ((4, 5) if kind == "motion" else (4, 5, 6)), "网格尺寸不支持")
        unit = 108 / size
        if kind == "motion":
            require(len(tile) == size, "行数错误")
            for y, row in enumerate(tile):
                require(len(row) == size and set(row) <= set("WG"), "黑格矩阵错误")
                for x, color in enumerate(row):
                    if color == "G":
                        svg.rect(
                            x * unit - 54, y * unit - 54, unit, unit, fill="#111", sw=0
                        )
        for i in range(size + 1):
            p = i * unit - 54
            pen = (
                {"w": 1.8, "color": "#181818"}
                if kind == "motion"
                else {"w": 1.25, "color": "#858585"}
            )
            svg.line((p, -54), (p, 54), **pen)
            svg.line((-54, p), (54, p), **pen)
        if kind == "lines":
            require(
                len(tile) in (3, 4)
                and all(
                    len(p) == 2 and all(type(v) is int and 0 <= v <= size for v in p)
                    for p in tile
                ),
                "折线顶点错误",
            )
            svg.poly([(x * unit - 54, y * unit - 54) for x, y in tile], w=3.2)


def render(kind, rows, options, size=None, shape=None):
    require(rows and rows[0], "缺少题干图")
    h, w = len(rows), len(rows[0])
    require(
        kind in KINDS and len(options) == 4 and all(len(row) == w for row in rows),
        "版式错误",
    )
    require(
        (
            (kind in ("lines", "motion") and h == 1 and w in (5, 6))
            or (kind != "motion" and h in (2, 3) and w == 3)
        ),
        "不支持的布局",
    )
    require(
        sum(r.count(None) for r in rows) == rows[-1].count(None) == 1
        and None not in options,
        "问号错误",
    )
    svg = Svg(WIDTH, TOP + (h + 1) * CELL + 78)
    svg.text((WIDTH / 2, 30), STEM, size=21)
    for i, ((x, y), tile) in enumerate(
        zip(layout(h, w), chain(*rows, options), strict=True)
    ):
        with svg.group({"slot": i}, x, y):
            svg.rect(-CELL / 2, -CELL / 2, CELL, CELL, sw=1.8)
            draw(svg, kind, tile, size, shape)
            if i >= w * h:
                svg.text((0, CELL / 2 + 23), LETTERS[i - w * h], size=24, weight="bold")
    return str(svg)


def pixels(im, x, y, kind, size, shape, paths):
    """拼合从黑边界与格心复原。白格须四边齐全，禁止封闭的空洞。"""

    def pixel(dx, dy):
        return im.getpixel((round((x + dx) * SCALE), round((y + dy) * SCALE)))

    if kind == "join":
        box = im.crop(tuple(int(n * SCALE) for n in (x - 57, y - 57, x + 57, y + 57)))
        extent = box.point(lambda p: 255 if p < 70 else 0).getbbox()
        require(extent, "缺少拼块")
        l, t, r, b = extent
        w, h = round((r - l) / SCALE / STEP), round((b - t) / SCALE / STEP)

        def color(i, j):
            a, b = (i - (w - 1) / 2) * STEP, (j - (h - 1) / 2) * STEP
            if pixel(a, b) < 200:
                return "G"
            return (
                "W"
                if all(
                    pixel(a + dx, b + dy) < 80
                    for dx, dy in ((-10, 0), (10, 0), (0, -10), (0, 10))
                )
                else "."
            )

        return ["".join(color(i, j) for i in range(w)) for j in range(h)]
    if kind == "motion":
        centers = [(i + 0.5) * 108 / size - 54 for i in range(size)]
        return [
            "".join("G" if pixel(a, b) < 120 else "W" for a in centers) for b in centers
        ]
    if kind == "turn":
        p = rays(shape)
        out = ""
        for (a, b), (c, d) in pairwise(p):
            mx, my = (a + c) / 2, (b + d) / 2
            out += (
                "G"
                if pixel(mx * 0.6, my * 0.6) < 100
                else "W"
                if pixel(mx, my) < 125
                else "."
            )
        return out
    # 折线中心线从实际 SVG 坐标回读，避免抗锯齿把仅接触顶点的格子算进去。
    require(len(paths) == 1, "折线缺失或重叠")
    return [
        [round((u - x + 54) * size / 108), round((v - y + 54) * size / 108)]
        for u, v in paths[0]
    ]


def audit(svg, png, kind, h, w, size=None, shape=None):
    """入参只含成品与版式，不接收命题答案、坐标表或解析。"""
    im = png_image(png)
    require(
        raster_ok(png)
        and im.size == (WIDTH * SCALE, (TOP + (h + 1) * CELL + 78) * SCALE),
        "裁切或画幅异常",
    )
    prims = parse(svg)
    tiles, images = [], []
    for i, (x, y) in enumerate(layout(h, w)):
        slot = [p for p in prims if p.data.get("slot") == str(i)]
        if any(p.text == "?" for p in slot):
            tiles.append(None)
        else:
            tiles.append(
                pixels(
                    im,
                    x,
                    y,
                    kind,
                    size,
                    shape,
                    [p.points for p in slot if p.tag == "polyline"],
                )
            )
        if i >= h * w:
            images.append(
                im.crop(
                    tuple(int(n * SCALE) for n in (x - 60, y - 60, x + 60, y + 60))
                ).tobytes()
            )
    require(len(set(images)) == 4, "选项成图重复")
    if kind == "lines":
        # 折线反向绘制时抗锯齿可能有像素差，中心线路径不变。
        paths = [tuple(map(tuple, t)) for t in tiles[-4:]]
        require(len({min(p, p[::-1]) for p in paths}) == 4, "折线反向重复")
    rows, opts = [tiles[i : i + w] for i in range(0, h * w, w)], tiles[-4:]
    canonical = render(kind, rows, opts, size, shape)
    require(
        svg == canonical and png == rasterize(canonical),
        "回读与成品不符，检查颜色、留白、图层和裁切",
    )
    result = solve(kind, rows, opts)
    result["answer"] = unique(result)
    result["sha256"] = sha256(png).hexdigest()
    return result


def item(q, directory, name):
    kind, rows, opts = q["kind"], q["rows"], q["options"]
    allowed = {"answer", "rows", "options", "kind", "analysis", "design", "stem"}
    if kind == "turn":
        allowed.add("shape")
    elif kind == "lines":
        allowed.add("size")
    require(q.keys() <= allowed, "有无法表达的附加条件")
    require(q.get("stem", STEM) == STEM, "仅支持无提示通用题干，不能静默删除题设条件")
    require(rows and rows[0] and any(rows[0]), "缺少题干图")
    require(all(q[key].strip() for key in ("analysis", "design")), "缺少解析或命题意图")
    size = len(next(t for t in rows[0] if t)) if kind == "motion" else q.get("size")
    shape = q.get("shape")
    if kind == "turn":
        require(shape in {"square", "diamond", "octagon"}, "未知图形")
    svg = render(kind, rows, opts, size, shape)
    png = rasterize(svg)
    verdict = audit(svg, png, kind, len(rows), len(rows[0]), size, shape)
    require(verdict["answer"] == q["answer"], f"{name} 作者答案与复算不符")
    (directory / f"{name}.svg").write_text(svg, encoding="utf-8")
    (directory / f"{name}.png").write_bytes(png)
    return dict(
        id=name, kind=kind, analysis=q["analysis"], design=q["design"], **verdict
    )


def build(batches, directory):
    """按 Agent 给出的分批顺序出图。整批完成后再落目录，防止混入上轮剩题。"""
    require(
        isinstance(batches, list)
        and batches
        and all(isinstance(g, list) and g for g in batches),
        "输入为至少一组题目的二维数组",
    )
    require(not directory.exists(), "请使用新的试验目录，保留旧稿和盲解记录")
    directory.parent.mkdir(parents=True, exist_ok=True)
    items, seen = [], set()
    with TemporaryDirectory(dir=directory.parent) as stage:
        output = Path(stage) / "figures"
        output.mkdir()
        for j, batch in enumerate(batches, 1):
            for i, q in enumerate(batch, 1):
                name = f"b{j}-q{i}"
                # 题干及图形相同、只改选项时，也视作重复。
                key = json.dumps([q["kind"], q.get("size"), q.get("shape"), q["rows"]])
                require(key not in seen, f"{name} 题干图重复")
                seen.add(key)
                items.append(item(q, output, name))
        require(len({q["sha256"] for q in items}) == len(items), "跨批题图重复")
        (output / "audit.json").write_text(
            json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        output.rename(directory)
    return items


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("batches", type=Path, help="每组题为一个数组，最外层为各组题的数组")
    p.add_argument("output", type=Path)
    args = p.parse_args()
    batches = json.loads(args.batches.read_text(encoding="utf-8"))
    print(f"{len(build(batches, args.output))} 道隔离试题通过有限规则复算")
