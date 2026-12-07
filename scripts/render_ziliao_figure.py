#!/usr/bin/env python3
"""Render compact exam-style tables, bar charts, and pie charts as PNG."""

from __future__ import annotations

import argparse
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FONT_PATH = Path("/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc")
if not FONT_PATH.exists():
    FONT_PATH = Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc")
INK = (0, 0, 0)
LINE = (0, 0, 0)
BG = (255, 255, 255)
BAR_FILLS = [(25, 25, 25), (90, 90, 90), (155, 155, 155), (220, 220, 220), (55, 55, 55), (125, 125, 125)]
# 折线图黑白印刷：线一律黑墨，系列只靠点型区分。点型必须随系列序号换形状，
# 否则第三、四个系列会退化成两个同样的实心圆（2026-11-06 批次 m04-line.png 的实测缺陷）。
LINE_MARKERS = ("circle", "square", "triangle", "diamond")
MAX_LINE_SERIES = len(LINE_MARKERS)
# 饼图用黑白纹样，不用灰阶。相邻扇区以及首尾相接的两块都要能分开。
PIE_PATTERNS = ("solid", "slash", "mosaic", "dots", "horizontal", "blank")
# Render at 2x the narrowest supported display width; never shrink text to fit.
IMAGE_WIDTH = 640
TEXT_SIZE = 26
TITLE_SIZE = 32


def font(size: int) -> ImageFont.FreeTypeFont:
    last = None
    for index in (2, 0, 1, 3, 4):
        try:
            return ImageFont.truetype(str(FONT_PATH), size, index=index)
        except OSError as exc:
            last = exc
    raise SystemExit(f"CJK font missing: {FONT_PATH} ({last})")


def measure(draw: ImageDraw.ImageDraw, text: str, face: ImageFont.FreeTypeFont) -> tuple[int, int]:
    box = draw.textbbox((0, 0), text, font=face)
    return box[2] - box[0], box[3] - box[1]


def wrap_text(draw, text, face, width):
    lines, line = [], ""
    for char in text:
        if line and measure(draw, line + char, face)[0] > width:
            lines.append(line)
            line = ""
        line += char
    return lines + ([line] if line else [])


def draw_line_marker(draw: ImageDraw.ImageDraw, cx: float, cy: float, index: int, radius: int = 5) -> None:
    """Draw the series marker used on the polyline and reused unchanged in the legend."""
    shape = LINE_MARKERS[index % MAX_LINE_SERIES]
    if shape == "circle":
        draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=INK)
    elif shape == "square":
        draw.rectangle((cx - radius, cy - radius, cx + radius, cy + radius), fill=BG, outline=INK, width=2)
    elif shape == "triangle":
        draw.polygon(((cx, cy - radius - 1), (cx - radius - 1, cy + radius), (cx + radius + 1, cy + radius)), fill=INK)
    else:
        draw.polygon(((cx, cy - radius - 1), (cx + radius + 1, cy), (cx, cy + radius + 1), (cx - radius - 1, cy)), fill=INK)


def nice_max(value: float) -> float:
    if value <= 0:
        return 1
    mag = 10 ** math.floor(math.log10(value))
    for step in (1, 1.2, 1.5, 2, 2.5, 5, 10):
        cand = step * mag
        if cand >= value:
            return cand
    return 10 * mag


def nice_step(value: float) -> float:
    """Choose a readable tick interval for four grid divisions."""
    if value <= 0:
        return 1
    mag = 10 ** math.floor(math.log10(value))
    for step in (1, 1.2, 1.5, 2, 2.5, 3, 5, 10):
        if step * mag >= value:
            return step * mag
    return 10 * mag


def render_table(
    title: str,
    headers: list[str],
    rows: list[list[str]],
    out: Path,
    unit: str = "",
    note: str = "",
) -> None:
    if not headers or any(len(row) != len(headers) for row in rows):
        raise ValueError("表格须有表头，且每行列数一致")
    face_title, face = font(TITLE_SIZE), font(TEXT_SIZE)
    probe = ImageDraw.Draw(Image.new("RGB", (10, 10), BG))
    width, margin, pad, line_h = IMAGE_WIDTH, 12, 10, 36
    available = width - 2 * margin
    data = [[str(c) for c in headers], *[[str(c) for c in row] for row in rows]]
    columns = list(zip(*data))
    numeric_widths = [
        max((measure(probe, c, face)[0] for c in col[1:]
             if c and all(ch in "0123456789.,%+-−—/ " for ch in c)), default=0)
        for col in columns
    ]
    widths = [max(104, numeric) + 2 * pad for numeric in numeric_widths]

    def layout(panels, widths, image_width, padding):
        inner_width = image_width - 2 * margin
        blocks = [(wrap_text(probe, title, face_title, inner_width), face_title, 44),
                  (wrap_text(probe, unit, face, inner_width), face, line_h)]
        layouts = []
        y = margin + sum(len(lines) * height for lines, _, height in blocks)
        for indices in panels:
            sizes = [widths[j] for j in indices]
            extra = inner_width - sum(sizes)
            sizes = [w + extra // len(sizes) for w in sizes]
            sizes[-1] += extra % len(sizes)
            wrapped = [[wrap_text(probe, row[j], face, w - 2 * padding) or [""]
                        for j, w in zip(indices, sizes)] for row in data]
            heights = [max(map(len, row)) * line_h + 2 * padding for row in wrapped]
            layouts.append((y, sizes, wrapped, heights))
            y += sum(heights) + 20
        note_lines = wrap_text(probe, note, face, inner_width)
        return blocks, layouts, y, note_lines, y + len(note_lines) * line_h + margin

    all_columns = list(range(len(headers)))
    result = None
    if sum(widths) <= available:
        result = layout([all_columns], widths, width, pad)
    else:
        # Keep one header row whenever it fits at 12px in the narrow material view.
        compact_pad = 6
        max_width = 320 * TEXT_SIZE // 12
        minimums = [max(52, numeric) + 2 * compact_pad for numeric in numeric_widths]
        spare = max_width - 2 * margin - sum(minimums)
        if spare >= 0:
            preferred = [
                max(low, min(156 if i == 0 else 104,
                             max(measure(probe, c, face)[0] for c in col)) + 2 * compact_pad)
                for i, (col, low) in enumerate(zip(columns, minimums))
            ]
            growth = sum(preferred) - sum(minimums)
            compact_widths = preferred if growth <= spare else [
                low + (high - low) * spare // growth for low, high in zip(minimums, preferred)
            ]
            compact_width = max(width, sum(compact_widths) + 2 * margin)
            candidate = layout([all_columns], compact_widths, compact_width, compact_pad)
            if candidate[-1] <= 480 * TEXT_SIZE // 12:
                width, pad, result = compact_width, compact_pad, candidate
    if result is None:
        if any(w > available - (widths[0] if i else 0) for i, w in enumerate(widths)):
            raise ValueError("表格数值过宽，无法在可读字号下完整展示；请合理换算单位")
        panels, panel = [], [0]
        for i in all_columns[1:]:
            if sum(widths[j] for j in panel) + widths[i] > available:
                panels.append(panel)
                panel = [0]
            panel.append(i)
        panels.append(panel)
        result = layout(panels, widths, width, pad)
    blocks, layouts, y, note_lines, height = result
    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img)
    top = margin
    for lines, f, height in blocks:
        for line in lines:
            draw.text((width / 2, top), line, fill=INK, font=f, anchor="mt")
            top += height
    for top, sizes, wrapped, heights in layouts:
        for row_index, (row, height) in enumerate(zip(wrapped, heights)):
            x = margin
            for col_index, (lines, cell_width) in enumerate(zip(row, sizes)):
                draw.rectangle((x, top, x + cell_width, top + height), outline=LINE, width=2)
                for i, line in enumerate(lines):
                    text_y = top + (height - len(lines) * line_h) / 2 + i * line_h
                    anchor = "mt" if row_index == 0 else "lt" if col_index == 0 else "rt"
                    text_x = x + cell_width / 2 if row_index == 0 else x + pad if col_index == 0 else x + cell_width - pad
                    draw.text((text_x, text_y), line, fill=INK, font=face, anchor=anchor)
                x += cell_width
            top += height
    for i, line in enumerate(note_lines):
        draw.text((margin, y + i * line_h), line, fill=INK, font=face, anchor="lt")
    img.save(out, "PNG")


def render_bars(
    title: str,
    ylabel: str,
    categories: list[str],
    series: list[tuple[str, list[float]]],
    out: Path,
    kind: str = "bars",
    show_values: bool = True,
    compact: bool = False,
) -> None:
    if not categories or not series or any(len(vals) != len(categories) for _, vals in series):
        raise ValueError("图表须有类别与系列，且每个系列与类别数一致")
    if any(not math.isfinite(v) for _, vals in series for v in vals):
        raise ValueError("图表数值须为有限数")
    if len(series) > 1 and any(separator in ylabel for separator in ("/", "／")):
        raise ValueError("多系列图不得把不同单位合并写在同一纵轴；请把单位分别写入系列名称")
    if kind == "line" and len(series) > MAX_LINE_SERIES:
        raise ValueError(f"折线图最多 {MAX_LINE_SERIES} 个系列：黑白卷面下线色相同，请合并系列或拆图")
    width, margin, line_h = IMAGE_WIDTH, 16, 36
    face_title, face, face_value = font(TITLE_SIZE), font(TEXT_SIZE), font(TEXT_SIZE)
    probe = ImageDraw.Draw(Image.new("RGB", (10, 10), BG))
    values = [v for _, vals in series for v in vals]
    raw_min, raw_max = min(values), max(values)
    raw_span = max(max(0, raw_max) - min(0, raw_min), 1)
    step = nice_step(raw_span / 4)
    padding = raw_span * 0.12
    axis_min = math.floor((raw_min - padding if raw_min < 0 else 0) / step) * step
    axis_max = math.ceil((raw_max + padding if raw_max > 0 else 0) / step) * step
    if axis_min == axis_max:
        axis_max = axis_min + step * 4
    span = axis_max - axis_min
    tick_count = max(1, round(span / step))
    ticks = [f"{axis_min + step * i:g}" for i in range(tick_count + 1)]
    left = margin + max((measure(probe, t, face)[0] for t in ticks), default=0) + 12 if show_values else margin
    right = margin
    plot_w, plot_h = width - left - right, 300 if compact else 380
    if plot_w < 160:
        raise ValueError("刻度过长，无法保留可读图面；请合理换算单位")
    group_w = plot_w / len(categories)
    title_lines = wrap_text(probe, title, face_title, width - 2 * margin)
    unit_lines = wrap_text(probe, ylabel, face, width - 2 * margin) if show_values else []
    category_lines = [wrap_text(probe, c, face, max(TEXT_SIZE, group_w - 2)) for c in categories]
    header_h = margin + len(title_lines) * 44 + len(unit_lines) * line_h
    n_ser = len(series)
    bar_w = group_w * 0.62 / n_ser
    if kind != "line" and bar_w < 4:
        raise ValueError("柱形系列过密，无法在可读图面内区分")
    origin_y = plot_h * axis_max / span
    values_to_draw, points = [], [[] for _ in series]
    for ci in range(len(categories)):
        gx = left + group_w * ci + group_w * 0.19
        for si, (_, vals) in enumerate(series):
            val = vals[ci]
            value_y = origin_y - plot_h * val / span
            cx = left + group_w * (ci + .5) if kind == "line" else gx + (si + .5) * bar_w
            points[si].append((cx, value_y))
            values_to_draw.append((cx, value_y, val))
    # Lay labels out before sizing the image so collision avoidance cannot push
    # them into the title or out of the canvas.
    labels, placed = [], []
    for cx, vy, val in (values_to_draw if show_values else []):
        label = f"{val:g}"
        lw, _ = measure(probe, label, face_value)
        if lw > plot_w - 8:
            raise ValueError("数据标签过长，请合理换算单位")
        tx = max(left + 4 + lw / 2, min(width - margin - lw / 2, cx))
        ty = vy - 14
        box = probe.textbbox((tx, ty), label, font=face_value, anchor="mb")
        while any(not (box[2] + 8 < b[0] or box[0] - 8 > b[2] or box[3] + 8 < b[1] or box[1] - 8 > b[3]) for b in placed):
            ty -= line_h
            box = probe.textbbox((tx, ty), label, font=face_value, anchor="mb")
        placed.append(box)
        labels.append((tx, ty, label, box, cx, vy))
    top = header_h + max(24, -min((b[1] for b in placed), default=0) + 12)
    category_top = top + plot_h + 20
    legend_top = category_top + max(map(len, category_lines), default=1) * line_h + 20
    legend, lx, ly = [], margin, legend_top
    for si, (name, _) in enumerate(series if show_values or len(series) > 1 else []):
        name_lines = wrap_text(probe, name, face, width - 2 * margin - 44) or [""]
        item_w = max(measure(probe, t, face)[0] for t in name_lines) + 60
        if lx > margin and lx + item_w > width - margin:
            lx, ly = margin, max(y + len(lines) * line_h + 12 for _, _, y, lines in legend)
        legend.append((si, lx, ly, name_lines))
        lx += item_w
    height = max([legend_top, *[y + len(lines) * line_h for _, _, y, lines in legend]]) + margin
    img = Image.new("RGB", (width, math.ceil(height)), BG)
    draw = ImageDraw.Draw(img)
    y = margin
    for line in title_lines:
        draw.text((width / 2, y), line, fill=INK, font=face_title, anchor="mt")
        y += 44
    for line in unit_lines:
        draw.text((margin, y), line, fill=INK, font=face, anchor="lt")
        y += line_h
    draw.line((left, top, left, top + plot_h), fill=LINE, width=2)
    draw.line((left, top + origin_y, left + plot_w, top + origin_y), fill=LINE, width=2)
    if show_values:
        for i, label in enumerate(ticks):
            yy = top + plot_h - plot_h * i / tick_count
            draw.line((left - 4, yy, left, yy), fill=LINE, width=1)
            draw.text((left - 10, yy), label, fill=INK, font=face, anchor="rm")
    for si, line_points in enumerate(points):
        if kind == "line":
            shifted = [(x, y + top) for x, y in line_points]
            if len(shifted) > 1:
                draw.line(shifted, fill=INK, width=3)
            for x, y in shifted:
                draw_line_marker(draw, x, y, si)
        else:
            for cx, vy in line_points:
                y0, y1 = sorted((top + origin_y, top + vy))
                draw.rectangle((cx - bar_w / 2, y0, cx + bar_w / 2 - 2, y1), fill=BAR_FILLS[si % len(BAR_FILLS)], outline=INK)
    for ci, lines in enumerate(category_lines):
        for i, line in enumerate(lines):
            draw.text((left + group_w * (ci + .5), category_top + i * line_h), line, fill=INK, font=face, anchor="mt")
    for tx, ty, label, box, cx, vy in labels:
        # A leader retains the data-to-label association when a crowded label moves.
        if abs(ty - (vy - 14)) > 1 or abs(tx - cx) > 1:
            draw.line((cx, top + vy - 6, tx, top + ty + 3), fill=INK, width=1)
        draw.rectangle((box[0] - 3, box[1] + top - 2, box[2] + 3, box[3] + top + 2), fill=BG)
        draw.text((tx, ty + top), label, fill=INK, font=face_value, anchor="mb")
    for si, lx, ly, lines in legend:
        if kind == "line":
            draw.line((lx, ly + 12, lx + 28, ly + 12), fill=INK, width=3)
            draw_line_marker(draw, lx + 14, ly + 12, si)
        else:
            draw.rectangle((lx, ly + 2, lx + 24, ly + 22), fill=BAR_FILLS[si % len(BAR_FILLS)], outline=INK)
        for i, line in enumerate(lines):
            draw.text((lx + 44, ly + i * line_h), line, fill=INK, font=face, anchor="lt")
    img.save(out, "PNG")


def pattern_image(width: int, height: int, kind: str) -> Image.Image:
    """Black-and-white fill. Spacing is in pixels so a pie wedge and its legend swatch match."""
    image = Image.new("RGB", (max(width, 1), max(height, 1)), BG)
    draw = ImageDraw.Draw(image)
    if kind == "solid":
        draw.rectangle((0, 0, width, height), fill=INK)
    elif kind == "slash":
        step = 9
        for offset in range(-height, width + height, step):
            draw.line((offset, height, offset + height, 0), fill=INK, width=2)
    elif kind == "horizontal":
        for y in range(3, height, 8):
            draw.line((0, y, width, y), fill=INK, width=2)
    elif kind == "dots":
        step, radius = 8, 2
        for row, y in enumerate(range(radius + 1, height, step)):
            shift = step // 2 if row % 2 else 0
            for x in range(radius + 1 + shift, width, step):
                draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=INK)
    elif kind == "mosaic":
        cell = 8
        for y in range(0, height, cell):
            for x in range(0, width, cell):
                if ((x // cell) + (y // cell)) % 2 == 0:
                    draw.rectangle((x, y, min(x + cell, width) - 1, min(y + cell, height) - 1), fill=INK)
    elif kind != "blank":
        raise ValueError(f"unknown pie pattern: {kind}")
    return image


def paint_masked(base: Image.Image, mask: Image.Image, kind: str) -> None:
    base.paste(pattern_image(base.width, base.height, kind), (0, 0), mask)


def paint_swatch(base: Image.Image, box: tuple[int, int, int, int], kind: str) -> None:
    x0, y0, x1, y1 = box
    swatch = pattern_image(x1 - x0 + 1, y1 - y0 + 1, kind)
    mask = Image.new("L", base.size, 0)
    ImageDraw.Draw(mask).rectangle(box, fill=255)
    layer = Image.new("RGB", base.size, BG)
    layer.paste(swatch, (x0, y0))
    base.paste(layer, (0, 0), mask)
    ImageDraw.Draw(base).rectangle(box, outline=INK)


def _sector_mask(size: tuple[int, int], bbox: tuple[int, int, int, int], start: float, sweep: float) -> Image.Image:
    mask = Image.new("L", size, 0)
    if sweep > 0:
        ImageDraw.Draw(mask).pieslice(bbox, start, start + sweep, fill=255)
    return mask


def render_pie(title: str, slices: list[tuple[str, float]], out: Path, show_values: bool = True, unit: str = "") -> None:
    if not slices or any(not math.isfinite(v) or v < 0 for _, v in slices) or sum(v for _, v in slices) <= 0:
        raise ValueError("饼图须有非负有限数值且合计大于0")
    face_title, face = font(TITLE_SIZE), font(TEXT_SIZE)
    total = sum(val for _, val in slices)
    width, box, pad_side, line_h = IMAGE_WIDTH, 400, 20, 36
    swatch_w, swatch_h, swatch_gap = 28, 22, 12
    probe = ImageDraw.Draw(Image.new("RGB", (10, 10), BG))
    title_lines = wrap_text(probe, title, face_title, width - 2 * pad_side)
    pad_top = 20 + len(title_lines) * 44
    legend = [wrap_text(probe, f"{name}  {val:g}{unit} ({100 * val / total:.1f}%)" if show_values else name,
                        face, width - 2 * pad_side - swatch_w - swatch_gap) or [""] for name, val in slices]
    height = pad_top + box + 20 + sum(len(lines) * line_h + 8 for lines in legend) + 20
    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(title_lines):
        draw.text((width / 2, 12 + i * 44), line, fill=INK, font=face_title, anchor="mt")
    x0, y0 = (width - box) // 2, pad_top
    bbox = (x0, y0, x0 + box, y0 + box)
    start = -90.0
    for index, (_, val) in enumerate(slices):
        sweep = 360.0 * val / total
        if sweep > 0:
            paint_masked(img, _sector_mask(img.size, bbox, start, sweep), PIE_PATTERNS[index % len(PIE_PATTERNS)])
        start += sweep
    draw = ImageDraw.Draw(img)
    cx = (bbox[0] + bbox[2]) / 2
    cy = (bbox[1] + bbox[3]) / 2
    radius = (bbox[2] - bbox[0]) / 2
    start = -90.0
    for _, val in slices:
        sweep = 360.0 * val / total
        if sweep > 0:
            rad = math.radians(start)
            draw.line((cx, cy, cx + radius * math.cos(rad), cy + radius * math.sin(rad)), fill=INK, width=2)
        start += sweep
    draw.ellipse(bbox, outline=INK, width=2)
    ly = pad_top + box + 20
    for index, lines in enumerate(legend):
        paint_swatch(img, (pad_side, ly + 2, pad_side + swatch_w - 1, ly + 2 + swatch_h - 1),
                     PIE_PATTERNS[index % len(PIE_PATTERNS)])
        for i, line in enumerate(lines):
            draw.text((pad_side + swatch_w + swatch_gap, ly + i * line_h), line, fill=INK, font=face, anchor="lt")
        ly += len(lines) * line_h + 8
    img.save(out, "PNG")


def parse_rows(raw: list[str]) -> list[list[str]]:
    return [item.split(",") for item in raw]


def parse_series(raw: list[str]) -> list[tuple[str, list[float]]]:
    out = []
    for item in raw:
        name, nums = item.split(":", 1)
        out.append((name, [float(x) for x in nums.split(",")]))
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    table = sub.add_parser("table")
    table.add_argument("--title", default="")
    table.add_argument("--unit", default="")
    table.add_argument("--note", default="")
    table.add_argument("--headers", required=True)
    table.add_argument("--rows", nargs="+", required=True)
    table.add_argument("--out", type=Path, required=True)
    for name in ("bars", "line"):
        chart = sub.add_parser(name)
        chart.add_argument("--title", default="")
        chart.add_argument("--ylabel", default="")
        chart.add_argument("--categories", required=True)
        chart.add_argument("--series", nargs="+", required=True)
        chart.add_argument("--no-values", action="store_true")
        chart.add_argument("--compact", action="store_true")
        chart.add_argument("--out", type=Path, required=True)
    pie = sub.add_parser("pie")
    pie.add_argument("--title", default="")
    pie.add_argument("--unit", default="")
    pie.add_argument("--slices", nargs="+", required=True)
    pie.add_argument("--no-values", action="store_true")
    pie.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    if args.cmd == "table":
        render_table(args.title, args.headers.split(","), parse_rows(args.rows), args.out, args.unit, args.note)
    elif args.cmd in ("bars", "line"):
        render_bars(args.title, args.ylabel, args.categories.split(","), parse_series(args.series), args.out,
                    kind=args.cmd, show_values=not args.no_values, compact=args.compact)
    else:
        render_pie(args.title, [(name, float(val)) for name, val in (item.rsplit(",", 1) for item in args.slices)],
                   args.out, show_values=not args.no_values, unit=args.unit)
    print(args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
