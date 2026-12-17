#!/usr/bin/env python3
"""开发样张。用原有 SVG 工具画合成条件，再从 PNG 读回格色和液位。没有入库入口。"""
import argparse
import json
import sys
from pathlib import Path

from kaofa_probes import joins, minimum_blocks, relative_density

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))
from figure_families.core import SCALE, Svg, png_image, raster_ok, rasterize

SAMPLE = {
    "pieces": [[".G", "GG", "W."], ["G.", "WG", ".G"], [".GG.", "GGWG", "W..G"]],
    "views": [[".G.", "WGW", "GGW"], [".G.", "GGW", "WWG"]],
    "volumes": [40, 45, 65, 50],
}
TILE = 30
CENTERS = (166, 410, 654)
CYLINDERS = (134, 318, 502, 686)
BOTTOM = 792
GRAY = "#a0a0a0"
MUTED = "#525e70"


def grid(svg, cx, top, rows, label):
    # 浅灰衬底用于区分白格和空位，包括四周都被包围的空位。
    if not 1 <= len(rows) <= 4 or not 1 <= len(rows[0]) <= 5:
        raise ValueError("样张只容纳 5 列、4 行以内的格子")
    svg.rect(cx-92, top, 184, 136, fill="#f1f1f1", sw=0)
    x, y = cx-len(rows[0])*TILE/2, top+68-len(rows)*TILE/2
    for i, row in enumerate(rows):
        for j, cell in enumerate(row):
            if cell != ".":
                svg.rect(x+j*TILE, y+i*TILE, TILE, TILE, fill=GRAY if cell == "G" else "#fff", sw=1.8)
    svg.text((cx, top+156), label, size=16, color=MUTED)


def cylinders(svg, volumes):
    if len(volumes) != 4 or any(type(v) is not int or not 1 <= v <= 95 for v in volumes):
        raise ValueError("样张需要 4 个正整数读数，最大 95 mL")
    initial, cup, loaded, sunk = volumes
    relative_density(*volumes)
    # 按等厚剖面安排杯的浸入量和金属块面积。刻度高 2px/mL，量筒宽 60px。
    block_h = (sunk-initial)*4
    cup_h = (loaded-initial)*120/42 + 12
    if block_h > cup_h-6 or cup_h + initial*2 > 211:
        raise ValueError("此组读数超出样张杯高或量筒容量")
    for i, (x, v) in enumerate(zip(CYLINDERS, volumes)):
        water = BOTTOM - 2*v
        svg.rect(x-30, water, 60, 2*v, fill="#ccc", sw=0)
        svg.poly([(x-30, BOTTOM-210), (x-30, BOTTOM), (x+30, BOTTOM), (x+30, BOTTOM-210)], w=2)
        svg.line((x-38, BOTTOM), (x+38, BOTTOM), w=3)
        for tick in range(5, 101, 5):
            pos = BOTTOM - tick*2
            svg.line((x+30, pos), (x+30+(10 if tick % 20 == 0 else 5), pos), w=1.2)
            if tick % 20 == 0:
                svg.text((x+45, pos), tick, size=12, anchor="start", color=MUTED)
        if i in (1, 2):
            floor = water+(v-initial)*120/42
            svg.rect(x-21, floor-cup_h, 42, cup_h, fill="#fff", sw=0)
            svg.poly([(x-21, floor-cup_h), (x-21, floor), (x+21, floor), (x+21, floor-cup_h)], w=1.8)
        if i in (2, 3):
            svg.rect(x-15, (floor if i == 2 else BOTTOM)-block_h, 30, block_h, fill="#333", sw=1)
        svg.text((x, BOTTOM+28), ("初始水量", "空杯漂浮", "载物漂浮", "取杯后物块沉底")[i], size=16, color=MUTED)


def render(spec):
    first, second, result = spec["pieces"]
    front, left = spec["views"]
    if not joins(first, second, result):
        raise ValueError("拼合图不符合保向平移条件")
    minimum_blocks(front, left)
    svg = Svg(820, 858)
    svg.text((42, 42), "带图考法开发样张", size=27, anchor="start", weight="bold")
    svg.text((778, 43), "合成数据   /   仅供验算", size=15, anchor="end", color=MUTED)
    for top, title in [(77, "01    平面拼合"), (310, "02    双视图"), (543, "03    量筒读数（mL）")]:
        svg.line((42, top), (778, top), color="#c4cbd3", w=1)
        svg.text((43, top+25), title, size=18, anchor="start", weight="bold")
    for x, rows, label in zip(CENTERS, spec["pieces"], ["构件一", "构件二", "拼合图"]):
        grid(svg, x, 122, rows, label)
    svg.text((288, 190), "+", size=24)
    svg.text((532, 190), "=", size=24)
    grid(svg, 265, 355, left, "左视图")
    grid(svg, 555, 355, front, "主视图")
    cylinders(svg, spec["volumes"])
    return rasterize(str(svg))


def check_png(png, spec):
    img = png_image(png)
    if not raster_ok(png) or img.size != (820*SCALE, 858*SCALE):
        raise ValueError("图幅或边缘异常")

    def read_grid(cx, top, shape):
        h, w = len(shape), len(shape[0])
        def cell(i, j):
            x, y = cx+(j-(w-1)/2)*TILE, top+68+(i-(h-1)/2)*TILE
            return {160: "G", 241: ".", 255: "W"}.get(img.getpixel((int(x*SCALE), int(y*SCALE))), "?")
        return ["".join(cell(i, j) for j in range(w)) for i in range(h)]

    pieces = [read_grid(x, 122, rows) for x, rows in zip(CENTERS, spec["pieces"])]
    views = [read_grid(x, 355, rows) for x, rows in zip((555, 265), spec["views"])]
    if pieces != spec["pieces"] or views != spec["views"] or not joins(*pieces):
        raise ValueError("格色或拼合关系异常")
    readings = []
    for x in CYLINDERS:
        # 杯与量筒之间留空，从高到低扫描水柱左缘。
        heights = [y for y in range(1, 201) if img.getpixel(((x-25)*SCALE, (BOTTOM-y)*SCALE)) == 204]
        readings.append(max(heights, default=0)/2)
    if readings != spec["volumes"]:
        raise ValueError("量筒读数与合成条件不一致")
    return {"grid_match": True, "minimum": len(minimum_blocks(*views)),
            "volumes": readings, "relative_density": str(relative_density(*readings))}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", type=Path, help="合成条件 JSON，省略用内置样例")
    parser.add_argument("--output", type=Path, required=True, help="新 PNG 文件")
    args = parser.parse_args()
    spec = json.loads(args.spec.read_text(encoding="utf-8")) if args.spec else SAMPLE
    png = render(spec)
    report = check_png(png, spec)
    with args.output.open("xb") as handle:
        handle.write(png)
    print(json.dumps(report, ensure_ascii=False))
