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
    face_title = font(22)
    face_unit = font(15)
    face = font(19)
    face_note = font(14)
    pad_x, pad_y = 14, 8
    probe = ImageDraw.Draw(Image.new("RGB", (10, 10), BG))
    cols = list(zip(*([headers] + rows)))
    widths = [max(min(measure(probe, col[0], face)[0], 114),
                  max((measure(probe, cell, face)[0] for cell in col[1:]), default=0)) + pad_x * 2 for col in cols]
    row_h = max(measure(probe, "\u9ad8", face)[1] + pad_y * 2, 34)
    title_h = measure(probe, title, face_title)[1] + 14 if title else 0
    unit_h = measure(probe, unit, face_unit)[1] + 8 if unit else 0
    note_h = measure(probe, note, face_note)[1] + 12 if note else 0
    width = max(sum(widths) + 4, measure(probe, title, face_title)[0] + 24, measure(probe, note, face_note)[0] + 16)
    extra = width - (sum(widths) + 4)
    if extra > 0:
        widths = [w + extra // len(widths) for w in widths]
        widths[-1] += extra % len(widths)
    header_lines = [wrap_text(probe, head, face, w - pad_x * 2) for head, w in zip(headers, widths)]
    header_h = max(row_h, max(map(len, header_lines), default=1) * 24 + pad_y * 2)
    height = title_h + unit_h + header_h + row_h * len(rows) + note_h + 6
    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img)
    y = 6
    if title:
        tw, _ = measure(draw, title, face_title)
        draw.text(((width - tw) // 2, y), title, fill=INK, font=face_title)
        y = title_h
    if unit:
        uw, _ = measure(draw, unit, face_unit)
        draw.text((width - uw - 8, y - 1), unit, fill=INK, font=face_unit)
        y += unit_h

    def cell(x0, y0, w, h, text, *, header=False, first=False, total=False):
        draw.rectangle((x0, y0, x0 + w, y0 + h), outline=LINE, width=1)
        lines = text if header else [text]
        for index, line in enumerate(lines):
            cw, ch = measure(draw, line, face)
            tx = x0 + (w - cw) // 2 if header else x0 + 10 if first else x0 + w - cw - 10
            draw.text((tx, y0 + (h - ch - 24 * (len(lines) - 1)) // 2 - 1 + index * 24), line, fill=INK, font=face)
        if header or total:
            draw.line((x0, y0 + h - 1, x0 + w, y0 + h - 1), fill=INK, width=2)

    x = 2
    for w, head in zip(widths, header_lines):
        cell(x, y, w, header_h, head, header=True)
        x += w
    y += header_h
    for row in rows:
        is_total = str(row[0]).startswith("\u5408\u8ba1")
        x = 2
        for i, (w, text) in enumerate(zip(widths, row)):
            cell(x, y, w, row_h, text, first=(i == 0), total=is_total)
            x += w
        y += row_h
    if note:
        draw.text((8, y + 6), note, fill=INK, font=face_note)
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
    if len(series) > 1 and any(separator in ylabel for separator in ("/", "／")):
        raise ValueError("多系列图不得把不同单位合并写在同一纵轴；请把单位分别写入系列名称")
    if kind == "line" and len(series) > MAX_LINE_SERIES:
        raise ValueError(f"折线图最多 {MAX_LINE_SERIES} 个系列：黑白卷面下线色相同，"
                         "再多就无法靠点型区分；请合并系列或拆图")
    face_title = font(22)
    face = font(16 if compact else 18)
    face_value = font(13)
    left, right, top, bottom = (40 if not show_values else 64), 24, (30 if compact and not title else 70), 92
    plot_w, plot_h = (420, 200) if compact else (700, 250)
    probe = ImageDraw.Draw(Image.new("RGB", (10, 10), BG))
    title_lines = wrap_text(probe, title, face_title, left + plot_w + right - 24)
    group_w = plot_w / max(len(categories), 1)
    category_lines = [wrap_text(probe, category, face, group_w - 12) for category in categories]
    bottom = max(bottom, 24 * max(map(len, category_lines), default=1) + 58)
    top += max(0, len(title_lines) - 1) * 30
    width, height = left + plot_w + right, top + plot_h + bottom
    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img)
    for index, title_line in enumerate(title_lines):
        tw, _ = measure(draw, title_line, face_title)
        draw.text(((width - tw) // 2, 12 + index * 30), title_line, fill=INK, font=face_title)

    values = [v for _, vals in series for v in vals]
    raw_min = min(values) if values else 0
    raw_max = max(values) if values else 1
    raw_span = max(max(0, raw_max) - min(0, raw_min), 1)
    step = nice_step(raw_span / 4)
    # Leave room for the value labels inside the plot, including negative bars.
    padding = raw_span * 0.12
    axis_min = math.floor((raw_min - padding if raw_min < 0 else 0) / step) * step
    axis_max = math.ceil((raw_max + padding if raw_max > 0 else 0) / step) * step
    if axis_min == axis_max:
        axis_max = axis_min + step * 4
    span = axis_max - axis_min
    n_ser = max(len(series), 1)
    bar_w = group_w * 0.62 / n_ser
    origin_y = top + plot_h * axis_max / span

    draw.line((left, top, left, top + plot_h), fill=LINE, width=2)
    draw.line((left, origin_y, left + plot_w, origin_y), fill=LINE, width=2)
    tick_count = max(1, round(span / step))
    if show_values:
        for i in range(tick_count + 1):
            val = axis_min + step * i
            yy = top + plot_h - plot_h * i / tick_count
            draw.line((left - 4, yy, left, yy), fill=LINE, width=1)
            label = f"{val:g}" if float(val).is_integer() else f"{val:.1f}"
            lw, lh = measure(draw, label, face)
            draw.text((left - lw - 8, yy - lh // 2), label, fill=INK, font=face)
    if ylabel and show_values:
        _, yh = measure(draw, ylabel, face)
        draw.text((left, top - yh - 8), ylabel, fill=INK, font=face)

    value_labels: list[tuple[float, float, float, str, bool]] = []
    points: list[list[tuple[float, float]]] = [[] for _ in series]
    for ci, category in enumerate(categories):
        gx = left + group_w * ci + group_w * 0.19
        for si, (_, vals) in enumerate(series):
            val = vals[ci] if ci < len(vals) else 0
            value_y = origin_y - plot_h * val / span
            if kind == "line":
                cx = left + group_w * ci + group_w / 2
                points[si].append((cx, value_y))
                value_labels.append((cx, value_y - 6, value_y + 6, f"{val:g}", True))
                continue
            x0 = gx + si * bar_w
            x1 = x0 + bar_w - 3
            y0, y1 = sorted((origin_y, value_y))
            draw.rectangle((x0, y0, x1, y1), fill=BAR_FILLS[si % 3], outline=INK)
            value_labels.append(((x0 + x1) / 2, y0, y1, f"{val:g}", val >= 0))
        for line_index, category_line in enumerate(category_lines[ci]):
            cw, _ = measure(draw, category_line, face)
            draw.text((left + group_w * ci + (group_w - cw) / 2, top + plot_h + 10 + line_index * 24), category_line, fill=INK, font=face)

    for si, line_points in enumerate(points):
        if len(line_points) < 2:
            continue
        draw.line(line_points, fill=INK, width=3)
        for x, y in line_points:
            draw_line_marker(draw, x, y, si)

    # Draw value labels last so bars cannot cover them. A solid backing masks grid
    # lines, and a fixed gap keeps glyphs clear of each bar top after scaling.
    placed: list[tuple[int, int, int, int]] = []
    for center_x, bar_top, bar_bottom, label, positive in (value_labels if show_values else []):
        label_y = bar_top - 6 if positive else bar_bottom + 18
        bbox = draw.textbbox((center_x, label_y), label, font=face_value, anchor="mb")
        while any(not (bbox[2] < box[0] or bbox[0] > box[2] or bbox[3] < box[1] or bbox[1] > box[3]) for box in placed):
            label_y -= bbox[3] - bbox[1] + 4
            bbox = draw.textbbox((center_x, label_y), label, font=face_value, anchor="mb")
        backing = (bbox[0] - 2, bbox[1] - 1, bbox[2] + 2, bbox[3] + 1)
        draw.rectangle(backing, fill=BG)
        draw.text((center_x, label_y), label, fill=INK, font=face_value, anchor="mb")
        placed.append(backing)

    lx = left
    ly = height - 28
    for si, (name, _) in enumerate(series if (show_values or len(series) > 1) else []):
        if kind == "line":
            # 图例必须复刻数据点的点型：黑白印刷下所有折线都是黑墨，只靠点型区分，
            # 不能只画一根线（会与图中的空心方块对不上，考生无法把图例对应到折线）。
            draw.line((lx, ly + 6, lx + 22, ly + 6), fill=INK, width=3)
            draw_line_marker(draw, lx + 11, ly + 6, si)
        else:
            draw.rectangle((lx, ly, lx + 16, ly + 12), fill=BAR_FILLS[si % 3], outline=INK)
        draw.text((lx + 28, ly - 2), name, fill=INK, font=face)
        nw, _ = measure(draw, name, face)
        lx += 28 + nw + 18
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
    face_title = font(20)
    face = font(15)
    total = sum(val for _, val in slices) or 1
    box = 220
    pad_top, pad_side, legend_h = (48 if title else 16), 20, 22 * max(len(slices), 1) + 16
    swatch_w, swatch_h, swatch_gap = 22, 14, 8
    probe = ImageDraw.Draw(Image.new("RGB", (10, 10), BG))
    legend_w = max((measure(probe, f"{name}  {val:g}{unit} (100.0%)" if show_values else name, face)[0] + swatch_w + swatch_gap
                    for name, val in slices), default=0)
    width = max(pad_side * 2 + box, pad_side * 2 + legend_w, measure(probe, title, face_title)[0] + 24 if title else 0)
    height = pad_top + box + legend_h
    img = Image.new("RGB", (width, height), BG)
    draw = ImageDraw.Draw(img)
    if title:
        tw, _ = measure(draw, title, face_title)
        draw.text(((width - tw) // 2, 10), title, fill=INK, font=face_title)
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
    ly = pad_top + box + 8
    for index, (name, val) in enumerate(slices):
        pct = 100.0 * val / total
        paint_swatch(img, (pad_side, ly + 2, pad_side + swatch_w - 1, ly + 2 + swatch_h - 1),
                     PIE_PATTERNS[index % len(PIE_PATTERNS)])
        label = f"{name}  {val:g}{unit} ({pct:.1f}%)" if show_values else name
        draw.text((pad_side + swatch_w + swatch_gap, ly), label, fill=INK, font=face)
        ly += 22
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
