#!/usr/bin/env python3
import math
import re
from pathlib import Path
from unittest.mock import patch
from PIL import Image, ImageDraw
from render_ziliao_figure import BG, INK, render_bars, render_pie, render_table

tmp = Path("/tmp/ziliao-render-test")
tmp.mkdir(exist_ok=True)
table = tmp / "t.png"
bars = tmp / "b.png"
pie = tmp / "p.png"
render_table("表1 测试", ["区域", "2024年"], [["东部", "80.0"], ["西部", "20.0"]], table, "单位：亿件")
render_bars("图1 测试", "亿件", ["东部", "西部"], [("2024年", [80.0, 20.0])], bars)
try:
    render_bars("图2 混合单位", "万人次/亿元", ["2025年"], [("诊疗", [20]), ("补助", [10])], tmp / "bad.png")
    raise AssertionError("mixed-unit ylabel should be rejected")
except ValueError as exc:
    assert "单位" in str(exc)
render_pie("图2 测试", [("快充", 27.0), ("慢充", 18.0)], pie)
assert Image.open(table).size[0] > 100
assert Image.open(bars).size[0] > 200
assert Image.open(pie).size[0] > 100
assert Image.open(table).getpixel((2, 2)) == BG

patterned = tmp / "pie-patterns.png"
render_pie("", [("甲", 40), ("乙", 25), ("丙", 20), ("丁", 15)], patterned, show_values=False)
pie_img = Image.open(patterned).convert("RGB")
box, pad_top = 400, 20
x0, y0 = (pie_img.width - box) // 2, pad_top
circle_colors = {pie_img.getpixel((x, y)) for y in range(y0, y0 + box) for x in range(x0, x0 + box)}
assert circle_colors <= {INK, BG}, circle_colors
cx, cy = x0 + box / 2, y0 + box / 2
radius = box / 2


def wedge_ink(start, sweep):
    black = []
    total = 0
    for y in range(int(y0) + 4, int(y0 + box) - 3):
        for x in range(int(x0) + 4, int(x0 + box) - 3):
            dx, dy = x - cx, y - cy
            dist = math.hypot(dx, dy)
            if dist > radius - 6 or dist < 10:
                continue
            delta = (math.degrees(math.atan2(dy, dx)) - start) % 360
            if delta < 2 or delta > sweep - 2:
                continue
            total += 1
            if pie_img.getpixel((x, y)) == INK:
                black.append((x, y))
    found = set()
    parts = 0
    black_set = set(black)
    for point in black:
        if point in found:
            continue
        parts += 1
        stack = [point]
        found.add(point)
        while stack:
            px, py = stack.pop()
            for nxt in ((px + 1, py), (px - 1, py), (px, py + 1), (px, py - 1)):
                if nxt in black_set and nxt not in found:
                    found.add(nxt)
                    stack.append(nxt)
    return (len(black) / total if total else 0), parts


shares = [40, 25, 20, 15]
densities, parts = [], []
cursor = -90.0
for share in shares:
    sweep = 360.0 * share / 100
    density, part = wedge_ink(cursor, sweep)
    densities.append(density)
    parts.append(part)
    cursor += sweep
# 实心、斜线、马赛克、网点：实心最满且连成一块，马赛克比斜线和网点更密，网点比斜线更碎。
assert densities[0] > 0.85 and parts[0] == 1, (densities, parts)
assert densities[2] > densities[1] + 0.08 and densities[2] > densities[3] + 0.08, (densities, parts)
assert parts[3] > parts[1] + 20, (densities, parts)

# Reproduce the long customs-category labels and near-ceiling value from a live batch.
drawn = []
original_text = ImageDraw.ImageDraw.text
def record_text(draw, xy, text, *args, **kwargs):
    drawn.append((text, draw.textbbox(xy, text, font=kwargs.get("font"), anchor=kwargs.get("anchor"))))
    return original_text(draw, xy, text, *args, **kwargs)

long_bars = tmp / "long-labels.png"
with patch.object(ImageDraw.ImageDraw, "text", record_text):
    render_bars("图3 测试", "亿元", ["一般贸易", "加工贸易", "保税物流", "跨境电商网购保税", "保税研发与维修", "其他"],
                [("2023年", [816.9, 372.45, 168.74, 54.63, 28.16, 13.85])], long_bars)
labels = [(text, box) for text, box in drawn if text not in {"图3 测试", "亿元", "2023年"} and not re.fullmatch(r"[-+0-9.e]+", text)]
assert "".join(text for text, _ in labels) == "一般贸易加工贸易保税物流跨境电商网购保税保税研发与维修其他"
for i, (_, a) in enumerate(labels):
    for _, b in labels[i + 1:]:
        assert a[2] < b[0] or b[2] < a[0] or a[3] < b[1] or b[3] < a[1], (a, b)
assert next(box for text, box in drawn if text == "816.9")[1] > 74

# Monetary labels near a tick must remain clear: use axis ticks, not full-width grid lines.
lines = []
original_line = ImageDraw.ImageDraw.line
def record_line(draw, xy, *args, **kwargs):
    lines.append(xy)
    return original_line(draw, xy, *args, **kwargs)
with patch.object(ImageDraw.ImageDraw, "line", record_line):
    render_bars("出口额", "亿元", [str(y) for y in range(2018, 2024)],
                [("出口额", [8936.4, 9612.8, 10248.5, 11824.2, 12581.6, 13952.9])], tmp / "near-ticks.png")
assert sum(y0 == y1 and x1 - x0 > 100 for x0, y0, x1, y1 in lines) == 1  # Baseline only.

wide_headers = ["地区", "高新技术企业数（家）", "营业收入（亿元）", "营业收入同比增量（亿元）", "研发经费内部支出（亿元）", "研发经费内部支出同比增速（%）", "期末有效发明专利拥有量（件）"]
wide_table = tmp / "long-headers.png"
drawn.clear()
with patch.object(ImageDraw.ImageDraw, "text", record_text):
    render_table("长表头测试", wide_headers, [["珠三角九市合计", "71683", "86080.0", "5184.2", "3984.8", "10.3", "304000"]], wide_table)
assert Image.open(wide_table).width <= 1024
assert all(header in "".join(text for text, _ in drawn[1:]) for header in wide_headers)
assert all(str(v) in [text for text, _ in drawn] for v in ["71683", "86080.0", "5184.2", "3984.8", "10.3", "304000"])
for i, (_, a) in enumerate(drawn):
    for _, b in drawn[i + 1:]:
        assert a[2] < b[0] or b[2] < a[0] or a[3] < b[1] or b[3] < a[1], (a, b)
# 多系列折线：黑白印刷下所有折线都是黑墨，系列只能靠点型区分。图例色块必须复刻同一点型，
# 且点型随系列序号轮换。2026-11-06 的 m04-line.png 就是图例只画一根线、第二条线还用了灰阶，
# 考生无法把图例对应到折线；这里把这两种回归都钉死。
render_calls = []
_original_draws = (ImageDraw.ImageDraw.line, ImageDraw.ImageDraw.ellipse,
                   ImageDraw.ImageDraw.rectangle, ImageDraw.ImageDraw.polygon)


def _spy(kind, fn):
    def wrapper(draw, xy, *args, **kwargs):
        render_calls.append((kind, xy, kwargs.get("fill"), kwargs.get("outline")))
        return fn(draw, xy, *args, **kwargs)
    return wrapper


def _points(xy):
    if isinstance(xy[0], (list, tuple)):
        return [(float(p[0]), float(p[1])) for p in xy]
    return [(float(xy[0]), float(xy[1])), (float(xy[2]), float(xy[3]))]


def _shape_key(call):
    points = _points(call[1])
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return call[0], len(points), round(max(xs) - min(xs)), round(max(ys) - min(ys))


def _is_marker(call):
    """点型一定带墨：实心用 INK 填充，空心用 INK 描边；数值标签的白色底衬两者都没有。"""
    if call[0] == "line":
        return False
    _, _, fill, outline = call
    return fill == INK or outline == INK


def _render_line_chart(name, series):
    render_calls.clear()
    path = tmp / name
    drawn.clear()
    with patch.object(ImageDraw.ImageDraw, "text", record_text), \
            patch.object(ImageDraw.ImageDraw, "line", _spy("line", _original_draws[0])), \
            patch.object(ImageDraw.ImageDraw, "ellipse", _spy("ellipse", _original_draws[1])), \
            patch.object(ImageDraw.ImageDraw, "rectangle", _spy("rectangle", _original_draws[2])), \
            patch.object(ImageDraw.ImageDraw, "polygon", _spy("polygon", _original_draws[3])):
        render_bars("图4 测试", "亿千瓦时", ["2024年", "2025年"], series, path, kind="line")
    legend_y = min(box[1] for text, box in drawn if text in {name for name, _ in series})
    plot = [c for c in render_calls if max(p[1] for p in _points(c[1])) < legend_y]
    legend = [c for c in render_calls if min(p[1] for p in _points(c[1])) >= legend_y]
    return plot, legend


def _legend_pairs(legend_calls):
    """每个图例色块配到的点型；色块里没有点型就是空列表。"""
    swatches = [c for c in legend_calls if c[0] == "line"]
    markers = [c for c in legend_calls if c[0] != "line"]
    pairs = []
    for swatch in swatches:
        left, right = sorted((min(p[0] for p in _points(swatch[1])), max(p[0] for p in _points(swatch[1]))))
        inside = [m for m in markers
                  if left <= (min(p[0] for p in _points(m[1])) + max(p[0] for p in _points(m[1]))) / 2 <= right
                  and abs(sum(p[1] for p in _points(m[1])) / len(_points(m[1])) - _points(swatch[1])[0][1]) < 8]
        pairs.append(inside)
    return pairs


plot_two, legend_two = _render_line_chart(
    "line-two-series.png", [("全社会用电量", [759.8, 791.6]), ("工业用电量", [468.9, 462.3])])
assert {c[2] for c in plot_two if c[0] == "line"} == {INK}  # 不许再拿灰阶当区分手段
pairs_two = _legend_pairs(legend_two)
assert len(pairs_two) == 2 and all(len(pair) == 1 for pair in pairs_two), pairs_two
first, second = pairs_two[0][0], pairs_two[1][0]
assert first[0] == "ellipse" and first[2] == INK  # 第一系列：实心圆
assert second[0] == "rectangle" and second[2] == BG and second[3] == INK  # 第二系列：空心方块
assert {_shape_key(c) for c in plot_two if _is_marker(c)} == {_shape_key(first), _shape_key(second)}

plot_four, legend_four = _render_line_chart(
    "line-four-series.png", [("甲", [10, 20]), ("乙", [12, 21]), ("丙", [8, 19]), ("丁", [9, 22])])
pairs_four = _legend_pairs(legend_four)
assert len(pairs_four) == 4 and all(len(pair) == 1 for pair in pairs_four), pairs_four
shapes_four = [_shape_key(pair[0]) for pair in pairs_four]
assert len(set(shapes_four)) == 4, shapes_four  # 四个系列的点型必须两两不同
assert {_shape_key(c) for c in plot_four if _is_marker(c)} == set(shapes_four)
assert {c[2] for c in plot_four if c[0] == "line"} == {INK}

try:
    render_bars("图5 测试", "亿千瓦时", ["2024年"], [(f"系列{i}", [10.0 + i]) for i in range(5)],
                tmp / "line-too-many.png", kind="line")
    raise AssertionError("line charts with five series should be rejected")
except ValueError as exc:
    assert "系列" in str(exc)

# Narrow-screen regression: measure the fonts actually drawn, not copied constants.
# Material images also have a 480px height cap; options have a 320px cap.
def check_narrow(name, render, max_height=480):
    records = []
    def capture(draw, xy, text, *args, **kwargs):
        records.append((text, kwargs["font"].size,
                        draw.textbbox(xy, text, font=kwargs["font"], anchor=kwargs.get("anchor"))))
        return original_text(draw, xy, text, *args, **kwargs)
    path = tmp / name
    with patch.object(ImageDraw.ImageDraw, "text", capture):
        render(path)
    with Image.open(path) as img:
        scale = min(320 / img.width, max_height / img.height, 1)
        assert records and min(size * scale for _, size, _ in records) >= 12, (name, img.size)
        for text, _, box in records:
            assert 0 <= box[0] < box[2] <= img.width and 0 <= box[1] < box[3] <= img.height, (name, text, box)
        img.resize((round(img.width * scale), round(img.height * scale)), Image.Resampling.LANCZOS).save(
            tmp / name.replace(".png", "-320.png"))
    for i, (a_text, _, a) in enumerate(records):
        for b_text, _, b in records[i + 1:]:
            assert a[2] <= b[0] or b[2] <= a[0] or a[3] <= b[1] or b[3] <= a[1], (name, a_text, b_text, a, b)
    return records

check_narrow("blocker-line.png", lambda out: render_bars(
    "2018—2025年广州市货物运输量", "万吨", [str(y) for y in range(2018, 2026)],
    [("货物运输量", [84261, 86504, 88190, 90233, 92418, 95106, 97842, 100315])], out, kind="line"))
check_narrow("blocker-bars.png", lambda out: render_bars(
    "2020—2025年佛山市城市公共交通客运量", "万人次", [str(y) for y in range(2020, 2026)],
    [("客运量", [51204, 53184, 55723, 58441, 61309, 64127])], out))
check_narrow("blocker-table.png", lambda out: render_table(
    "2025年1—6月深圳市天然气产量与消费量", ["月份", "天然气产量", "天然气消费量", "消费量累计同比（%）"],
    [["1月", "12.68", "25.31", "6.4"], ["2月", "11.92", "22.87", "5.9"],
     ["3月", "12.05", "23.44", "6.1"], ["4月", "11.37", "21.08", "5.6"],
     ["5月", "10.84", "19.72", "5.2"], ["6月", "11.26", "20.15", "5.8"],
     ["1—6月", "70.12", "132.57", "5.9"]], out, "单位：万立方米", "注：数据为规模以上口径。"))
years = [f"{year}年" for year in range(2021, 2026)]
annual_records = check_narrow("annual-single-table.png", lambda out: render_table(
    "广东省能耗、常住人口及GDP", ["指标", *years],
    [["工业能耗", "16580", "16720", "16840", "16320", "16910"],
     ["交通能耗", "4480", "4520", "4570", "4710", "4890"],
     ["居民生活能耗", "3950", "4250", "4180", "4410", "4430"],
     ["常住人口", "12560", "12610", "12785", "12750", "12860"],
     ["全省总能耗", "34050", "—", "—", "36050", "37240"],
     ["可比价GDP", "124000", "—", "—", "136000", "141600"]],
    out, "能耗：万吨标准煤；常住人口：万人；GDP：亿元",
    "注：2019、2020年工业能耗分别为16250、16300。—表示未列数据。"))
year_headers = [(text, box) for text, _, box in annual_records if text in years]
assert [text for text, _ in year_headers] == years
assert len({box[1] for _, box in year_headers}) == 1, year_headers
assert [text for text, _, _ in annual_records].count("指标") == 1

wide_values = [str(123456789012340 + i) for i in range(6)]
panel_records = check_narrow("table-needs-panels.png", lambda out: render_table(
    "超宽表测试", ["指标", *[f"列{i}" for i in range(6)]], [["合计", *wide_values]], out))
panel_text = [text for text, _, _ in panel_records]
assert panel_text.count("指标") > 1
assert [text for text in panel_text if text in wide_values] == wide_values

check_narrow("negative.png", lambda out: render_bars("变动额", "亿元", ["甲", "乙", "丙", "丁"],
    [("第一系列", [-20, 15, 0, 100]), ("第二系列", [-10, 20, 5, 80])], out))
for kind in ("bars", "line"):
    records = check_narrow("option-" + kind + ".png", lambda out: render_bars(
        "", "", [str(y) for y in range(2020, 2026)], [("数值", [12, 8, 15, 6, 11, 9])],
        out, kind=kind, show_values=False, compact=True), max_height=320)
    assert [text for text, _, _ in records] == [str(y) for y in range(2020, 2026)]
check_narrow("option-pie.png", lambda out: render_pie("", [("第一产业", 15), ("第二产业", 35),
    ("第三产业", 50)], out, show_values=False), max_height=320)

print("ok", Image.open(table).size, Image.open(bars).size, Image.open(pie).size)
