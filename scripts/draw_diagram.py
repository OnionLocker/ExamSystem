#!/usr/bin/env python3
"""讲解示意图：按模板把 JSON 规格渲染成 SVG，供 Hermes 在回答里用 Markdown 图片引用。

用法：
  python3 scripts/draw_diagram.py --spec-file spec.json
  python3 scripts/draw_diagram.py <<'EOF'
  {"template": "venn3", ...}
  EOF

成功时输出 {"ok": true, "markdown": "![...](/q-images/diagrams/...svg)", ...}；
数字自相矛盾或规格错误时输出 {"ok": false, "errors": [...]}，退出码 1，不出图。
模板与字段见 hermes-skills/gd-gongkao-coach/references/diagram-drawing.md。
"""
import argparse
import hashlib
import json
import math
import re
import sys
from datetime import datetime
from fractions import Fraction
from html import escape, unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "q-images" / "diagrams"
URL_PREFIX = "/q-images/diagrams"

FONT = ("'PingFang SC','Microsoft YaHei','Noto Sans CJK SC','Noto Sans CJK JP','Source Han Sans SC',"
        "'Droid Sans Fallback',sans-serif")
INK = "#1a1a1a"
INK_SOFT = "#6b5428"
MUTED = "#8a7a5c"
LINE = "#c4aa6a"
PAPER = "#fbf5e8"
FRAME = "#fffaf1"
ROLE = {  # 区域角色 -> (填充, 文字色)
    "base": ("#efe0bc", INK),
    "given": ("#dfb86a", INK),
    "key": ("#c9794a", "#fffaf0"),
    "answer": ("#9a7346", "#fffaf0"),
    "dim": ("#f7efdc", MUTED),
}
ROLE_LABEL = {"given": "题目给的", "key": "关键量", "answer": "所求"}


class SpecError(Exception):
    pass


def text_width(s, size):
    return sum(size if ord(ch) > 0x2E7F else size * 0.6 for ch in str(s))


def text_box(x, y, s, size, anchor="middle"):
    """svg_text 画出来占的矩形 (x0, y0, x1, y1)；y 是多行文字整体的中心。"""
    lines = str(s).split("\n")
    w = max(text_width(line, size) for line in lines)
    h = size * 1.15 + (len(lines) - 1) * size * 1.3
    x0 = x - w / 2 if anchor == "middle" else x - w if anchor == "end" else x
    return (x0, y - h / 2, x0 + w, y + h / 2)


def clash(a, b, pad=4):
    """两个矩形是否相交，或间距不到 pad。"""
    return a[0] < b[2] + pad and b[0] < a[2] + pad and a[1] < b[3] + pad and b[1] < a[3] + pad


def wrap_label(s):
    """“+15 (第1次)” 这类“数值 说明”的标签折成两行；折不了返回 None。"""
    s = str(s)
    if "\n" in s:
        return None
    m = re.match(r"^(.+?)\s*([（(].*)$", s) or re.match(r"^(\S+)\s+(.+)$", s)
    return f"{m.group(1)}\n{m.group(2)}" if m else None


def num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    return None


def fmt(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v)


def svg_text(x, y, s, size=15, weight=400, color=INK, anchor="middle"):
    lines = str(s).split("\n")
    lh = size * 1.3
    y0 = y - (len(lines) - 1) * lh / 2
    out = []
    for i, line in enumerate(lines):
        out.append(
            f'<text x="{x:.1f}" y="{y0 + i * lh:.1f}" font-size="{size}" font-weight="{weight}" '
            f'fill="{color}" text-anchor="{anchor}" dominant-baseline="central">{escape(line)}</text>'
        )
    return "".join(out)


def region(spec_regions, key):
    """区域可写成数字、字符串或 {v, text, role}。返回 (数值或None, 显示文字, 角色)。"""
    raw = spec_regions.get(key)
    if raw is None:
        return None, "", "base"
    if isinstance(raw, dict):
        v = num(raw.get("v"))
        text = raw.get("text")
        if text is None:
            text = fmt(raw["v"]) if raw.get("v") is not None else ""
        role = raw.get("role", "base")
    else:
        v = num(raw)
        text = fmt(raw)
        role = "base"
    if role not in ROLE:
        raise SpecError(f"区域 {key} 的 role 只能是 {sorted(ROLE)}，收到 {role!r}")
    return v, str(text), role


def header(spec, width):
    parts, y = [], 0
    if spec.get("title"):
        tlines = wrap_lines(spec["title"], 20, width - 48)
        y += 34 + 30 * (len(tlines) - 1)
        for i, line in enumerate(tlines):
            parts.append(svg_text(width / 2, y - 6 - 30 * (len(tlines) - 1 - i), line, 20, 700, INK))
    if spec.get("subtitle"):
        slines = wrap_lines(spec["subtitle"], 14, width - 48)
        y += 24 + 22 * (len(slines) - 1)
        for i, line in enumerate(slines):
            parts.append(svg_text(width / 2, y - 6 - 22 * (len(slines) - 1 - i), line, 14, 400, INK_SOFT))
    return "".join(parts), (y + 14 if y else 16)


def fold(line, size, limit):
    """太长的一行在逗号、分号、空格处折开，每段不超过 limit 宽。"""
    out, cur = [], ""
    for piece in re.split(r"(?<=[，,；;：:])\s*|\s+(?=\S)", str(line)):
        if cur and text_width(cur + piece, size) > limit:
            out.append(cur)
            cur = piece
        else:
            cur = f"{cur}{piece}" if not cur or re.search(r"[，,；;：:]$", cur) else f"{cur} {piece}"
    return out + ([cur] if cur else [])


def hard_wrap(line, size, limit):
    """按字符宽度硬折行：标题这类没有标点/空格的文字也折得开。"""
    out, cur = [], ""
    for ch in str(line):
        if cur and text_width(cur + ch, size) > limit:
            out.append(cur)
            cur = ch
        else:
            cur += ch
    if cur:
        out.append(cur)
    return out or [""]


def wrap_lines(line, size, limit):
    """fold 折不开的段再用 hard_wrap 兜底，保证每段都不超过 limit 宽。"""
    out = []
    for piece in fold(line, size, limit):
        if text_width(piece, size) <= limit:
            out.append(piece)
        else:
            out.extend(hard_wrap(piece, size, limit))
    return out or [""]


def footer(spec, width, y):
    notes = spec.get("notes") or []
    if isinstance(notes, str):
        notes = [notes]
    if len(notes) > 5:
        raise SpecError("notes 最多 5 行，讲解放到正文里")
    parts, row = [], 0
    for i, line in enumerate(notes):
        for piece in wrap_lines(line, 15, width - 48):
            parts.append(svg_text(width / 2, y + 14 + row * 24, piece, 15, 700 if i == 0 else 400,
                                  INK if i == 0 else INK_SOFT))
            row += 1
    return "".join(parts), y + (row * 24 + 20 if notes else 8)


def legend(roles_used, width, y):
    items = [r for r in ("given", "key", "answer") if r in roles_used]
    if not items:
        return "", y
    widths = [18 + text_width(ROLE_LABEL[r], 13) + 22 for r in items]
    x = (width - sum(widths)) / 2
    parts = []
    for r, w in zip(items, widths):
        parts.append(f'<rect x="{x:.1f}" y="{y - 6:.1f}" width="12" height="12" rx="3" '
                     f'fill="{ROLE[r][0]}" stroke="{INK}" stroke-width="0.8"/>')
        parts.append(svg_text(x + 18, y, ROLE_LABEL[r], 13, 400, INK_SOFT, "start"))
        x += w
    return "".join(parts), y + 22


def wrap(width, height, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.0f} {height:.0f}" '
            f'width="{width:.0f}" height="{height:.0f}" font-family="{FONT}">'
            f'<rect width="100%" height="100%" rx="14" fill="{PAPER}"/>{body}</svg>')


# ---------------- 韦恩图（两集合 / 三集合共用的绘制） ----------------
def venn(spec, circles, label_pos, name_pos, keys, width, frame_box):
    """circles: {集合字母: (cx, cy, r)}；keys: 区域键 -> 所在集合字母串。"""
    regions = spec.get("regions") or {}
    unknown = set(regions) - set(keys) - {"none"}
    if unknown:
        raise SpecError(f"未知区域 {sorted(unknown)}，可用：{sorted(keys) + ['none']}")
    head, top = header(spec, width)
    dy = top
    defs, paint, labels, roles = [], [], [], set()
    letters = list(circles)
    for k in letters:
        cx, cy, r = circles[k]
        defs.append(f'<clipPath id="in{k}"><circle cx="{cx}" cy="{cy + dy}" r="{r}"/></clipPath>')
    for key, inside in keys.items():
        outside = [k for k in letters if k not in inside]
        mid = "x".join(outside) or "none"
        if outside and f'id="out{mid}"' not in "".join(defs):
            holes = "".join(f'<circle cx="{circles[k][0]}" cy="{circles[k][1] + dy}" r="{circles[k][2]}" '
                            f'fill="black"/>' for k in outside)
            defs.append(f'<mask id="out{mid}"><rect width="{width}" height="2000" fill="white"/>{holes}</mask>')
        v, text, role = region(regions, key)
        roles.add(role)
        fill, color = ROLE[role]
        shape = f'<rect width="{width}" height="2000" fill="{fill}"' + (
            f' mask="url(#out{mid})"/>' if outside else "/>")
        for k in reversed(inside):
            shape = f'<g clip-path="url(#in{k})">{shape}</g>'
        paint.append(shape)
        if text:
            x, y = label_pos[key]
            labels.append(svg_text(x, y + dy, text, 15, 700 if role != "base" else 500, color))
    rings = "".join(f'<circle cx="{cx}" cy="{cy + dy}" r="{r}" fill="none" stroke="{INK}" stroke-width="1.8"/>'
                    for cx, cy, r in circles.values())
    names = spec.get("names") or {}
    for k in letters:
        x, y, anchor = name_pos[k]
        labels.append(svg_text(x, y + dy, names.get(k, k), 15, 700, INK, anchor))
    fx, fy, fw, fh = frame_box
    frame = ""
    v_none, t_none, role_none = region(regions, "none")
    total = spec.get("total")
    if t_none or total is not None:
        frame = (f'<rect x="{fx}" y="{fy + dy}" width="{fw}" height="{fh}" rx="10" fill="{FRAME}" '
                 f'stroke="{LINE}" stroke-width="1.2"/>')
        if t_none:
            roles.add(role_none)
            labels.append(svg_text(fx + 14, fy + dy + fh - 18, f"都不 {t_none}" if num(regions.get("none")) is not None
                                   else t_none, 14, 500, INK_SOFT, "start"))
        if total is not None:
            labels.append(svg_text(fx + fw - 14, fy + dy + fh - 18, f"全集 {fmt(total)}", 14, 500, INK_SOFT, "end"))
    y = fy + dy + fh + 18
    leg, y = legend(roles, width, y)
    foot, y = footer(spec, width, y)
    body = f'<defs>{"".join(defs)}</defs>{head}{frame}{"".join(paint)}{rings}{"".join(labels)}{leg}{foot}'
    return wrap(width, y + 6, body)


def check_sets(spec, keys, letters):
    regions = spec.get("regions") or {}
    vals = {k: region(regions, k)[0] for k in keys}
    errors = []
    verify = spec.get("verify", True)
    sets = spec.get("sets") or {}
    for s, expect in sets.items():
        if s not in letters:
            errors.append(f"sets 里只能写 {letters}，收到 {s}")
            continue
        parts = [vals[k] for k, inside in keys.items() if s in inside]
        if verify and num(expect) is not None and all(p is not None for p in parts):
            got = sum(parts)
            if not math.isclose(got, expect):
                detail = " + ".join(f"{k}={fmt(vals[k])}" for k, inside in keys.items() if s in inside)
                errors.append(f"集合 {s}：{detail} = {fmt(got)}，但题目给的是 {fmt(expect)}")
    total = spec.get("total")
    v_none = region(regions, "none")[0]
    if verify and num(total) is not None and all(v is not None for v in vals.values()) and v_none is not None:
        got = sum(vals.values()) + v_none
        if not math.isclose(got, total):
            errors.append(f"七/四块区域加都不 = {fmt(got)}，但全集是 {fmt(total)}")
    for k, v in vals.items():
        if verify and v is not None and v < 0:
            errors.append(f"区域 {k} = {fmt(v)} 是负数")
    return errors


def draw_venn2(spec):
    keys = {"a": "A", "b": "B", "ab": "AB"}
    r = 110
    circles = {"A": (250, 160, r), "B": (390, 160, r)}
    label_pos = {"a": (195, 160), "b": (445, 160), "ab": (320, 160)}
    name_pos = {"A": (190, 30, "middle"), "B": (450, 30, "middle")}
    return draw_with_check(spec, keys, "AB", lambda: venn(
        spec, circles, label_pos, name_pos, keys, 640, (40, 4, 560, 316)))


def draw_venn3(spec):
    keys = {"a": "A", "b": "B", "c": "C", "ab": "AB", "ac": "AC", "bc": "BC", "abc": "ABC"}
    r, cx, ay = 110, 320, 130
    circles = {"A": (cx, ay, r), "B": (cx - 62, ay + 110, r), "C": (cx + 62, ay + 110, r)}
    label_pos = {
        "a": (cx, ay - 58), "b": (cx - 122, ay + 150), "c": (cx + 122, ay + 150),
        "ab": (cx - 52, ay + 30), "ac": (cx + 52, ay + 30), "bc": (cx, ay + 160), "abc": (cx, ay + 82),
    }
    name_pos = {"A": (cx + 108, ay - 98, "start"), "B": (cx - 175, ay + 222, "end"),
                "C": (cx + 175, ay + 222, "start")}
    return draw_with_check(spec, keys, "ABC", lambda: venn(
        spec, circles, label_pos, name_pos, keys, 640, (30, ay - 118, 580, 400)))


def draw_with_check(spec, keys, letters, render):
    errors = check_sets(spec, keys, letters)
    if errors:
        raise SpecError("；".join(errors))
    return render()


# ---------------- 分段条形图（反向极值、比例、工程分量） ----------------
def draw_bar(spec):
    segs = spec.get("segments") or []
    if not segs:
        raise SpecError("bar 需要 segments：[{label, value, role}]")
    total = spec.get("total")
    vals = [num(s.get("value")) for s in segs]
    if any(v is None or v < 0 for v in vals):
        raise SpecError("bar 的每段 value 必须是非负数字")
    used = sum(vals)
    if total is None:
        total = used
    verify = spec.get("verify", True)
    if used > total + 1e-9:
        if verify:
            raise SpecError(f"各段合计 {fmt(used)} 超过总量 {fmt(total)}")
        total = used
    rest = spec.get("rest")
    if rest and total - used > 1e-9:
        segs = segs + [{"label": rest.get("label", "剩余"), "value": total - used, "role": rest.get("role", "answer")}]
    width, x0, bar_w, bar_h = 760, 40, 680, 74
    head, top = header(spec, width)
    brackets = spec.get("brackets") or []
    y_bar = top + (40 if brackets else 8)
    scale = bar_w / total
    parts, roles, x = [head], set(), x0
    below = []
    offsets = []
    for s in segs:
        v = num(s["value"])
        role = s.get("role", "base")
        if role not in ROLE:
            raise SpecError(f"段 {s.get('label')} 的 role 只能是 {sorted(ROLE)}")
        roles.add(role)
        w = v * scale
        fill, color = ROLE[role]
        parts.append(f'<rect x="{x:.1f}" y="{y_bar}" width="{w:.1f}" height="{bar_h}" fill="{fill}" '
                     f'stroke="{INK}" stroke-width="1.2"/>')
        label = str(s.get("label", ""))
        value_text = s.get("text", "" if re.search(rf"(?<!\d){re.escape(fmt(v))}(?!\d)", label) else fmt(v))
        text = f"{label}\n{value_text}".strip()
        need = max(text_width(t, 14) for t in text.split("\n")) + 10
        if need <= w:
            parts.append(svg_text(x + w / 2, y_bar + bar_h / 2, text, 14, 700 if role != "base" else 500, color))
        else:
            below.append((x + w / 2, text.replace("\n", " ")))
        offsets.append(x)
        x += w
    offsets.append(x)
    y = y_bar + bar_h
    tick = [0.0]
    for v in vals:
        tick.append(tick[-1] + v)
    for i, b in enumerate(brackets):
        a = x0 + num(b.get("from", 0)) * scale
        e = x0 + num(b.get("to", total)) * scale
        by = y_bar - 14 - i * 26 if b.get("side", "top") == "top" else None
        if by is None:
            continue
        parts.append(f'<path d="M{a:.1f} {by + 6} V{by} H{e:.1f} V{by + 6}" fill="none" stroke="{INK_SOFT}" '
                     f'stroke-width="1.2"/>')
        parts.append(svg_text((a + e) / 2, by - 11, b.get("label", ""), 13, 500, INK_SOFT))
    for i, (cx, t) in enumerate(below):
        ly = y + 16 + i * 20
        half = text_width(t, 13) / 2
        parts.append(f'<path d="M{cx:.1f} {y} V{ly - 7}" stroke="{LINE}" stroke-width="1"/>')
        parts.append(svg_text(min(max(cx, half + 6), width - 6 - half), ly, t, 13, 500, INK_SOFT))
    y += (len(below) * 20 + 14) if below else 8
    if spec.get("total_label", True):
        label = spec["total_label"] if isinstance(spec.get("total_label"), str) else f"总量 {fmt(total)}"
        parts.append(f'<path d="M{x0} {y} V{y + 10} M{x0} {y + 5} H{x0 + bar_w} M{x0 + bar_w} {y} V{y + 10}" '
                     f'fill="none" stroke="{INK_SOFT}" stroke-width="1.2"/>')
        parts.append(svg_text(x0 + bar_w / 2, y + 24, label, 13, 500, INK_SOFT))
        y += 44
    leg, y = legend(roles, width, y + 4)
    foot, y = footer(spec, width, y)
    parts += [leg, foot]
    return wrap(width, y + 6, "".join(parts))


# ---------------- 线段图 / 数轴（行程、年龄、相对位置） ----------------
LANE_H = 38   # 点标签一层的高度，两行字也放得下
ROW_H = 34    # 箭头一行的高度
BREAK_W = 26  # 断轴处留的缝


def axis_of(spec, x0, track):
    """数轴的取值范围和坐标换算。range 写真实坐标（可以有负数）；breaks 把大段空白压成一道缝。"""
    rng = spec.get("range")
    if rng is not None:
        if not (isinstance(rng, list) and len(rng) == 2 and all(num(v) is not None for v in rng) and rng[0] < rng[1]):
            raise SpecError("range 写成 [最小值, 最大值]，例如 [-30, 120]")
        lo, hi = num(rng[0]), num(rng[1])
    else:
        length = num(spec.get("length"))
        if not length or length <= 0:
            raise SpecError("line 需要 range：[最小值, 最大值]（可以有负数），或正数 length（等同 [0, length]）")
        lo, hi = 0, length
    breaks = []
    for b in spec.get("breaks") or []:
        if not (isinstance(b, list) and len(b) == 2 and all(num(v) is not None for v in b) and lo < b[0] < b[1] < hi):
            raise SpecError(f"breaks 每项写成 [起, 止]，落在 {fmt(lo)}~{fmt(hi)} 之内，且起 < 止")
        breaks.append((num(b[0]), num(b[1])))
    breaks.sort()
    if any(a2 <= b1 for (_, b1), (a2, _) in zip(breaks, breaks[1:])):
        raise SpecError("breaks 的区间不能重叠")
    pieces, cur = [], lo
    for a, b in breaks:
        pieces.append((cur, a))
        cur = b
    pieces.append((cur, hi))
    unit = (track - BREAK_W * len(breaks)) / sum(b - a for a, b in pieces)

    def sx(v):
        x = x0
        for i, (a, b) in enumerate(pieces):
            if v <= b or i == len(pieces) - 1:
                return x + (v - a) * unit
            x += (b - a) * unit + BREAK_W
    return lo, hi, breaks, sx


def draw_line(spec):
    width, x0, track = 760, 60, 640
    lo, hi, breaks, sx = axis_of(spec, x0, track)

    def at_of(v, what):
        v = num(v)
        if v is None or not lo <= v <= hi or any(a < v < b for a, b in breaks):
            raise SpecError(f"{what} 必须是 {fmt(lo)}~{fmt(hi)} 之间的数字，且不能落在 breaks 压缩掉的区段里")
        return v

    # 箭头：同一行里箭头区间或说明文字会撞上的，自动挪到同侧的下一行
    rows_taken, arrows = {}, []
    for a in spec.get("arrows") or []:
        name = str(a.get("label", ""))
        f, t = at_of(a.get("from"), f"箭头 {name} 的 from"), at_of(a.get("to"), f"箭头 {name} 的 to")
        if f == t:
            raise SpecError(f"箭头 {name} 的 from 和 to 相同")
        if spec.get("verify", True) and num(a.get("check")) is not None and not math.isclose(abs(t - f), num(a["check"]), abs_tol=1e-9):
            raise SpecError(f"箭头 {name}：{fmt(f)} → {fmt(t)} 长 {fmt(abs(t - f))}，但 check 写的是 {fmt(a['check'])}")
        role = a.get("role", "base")
        if role not in ROLE:
            raise SpecError(f"箭头 {name} 的 role 只能是 {sorted(ROLE)}")
        row = a.get("row", 1)
        if not isinstance(row, int) or isinstance(row, bool) or row == 0:
            raise SpecError("arrow 的 row 写 1、2…（轴上方）或 -1、-2…（轴下方）")
        xa, xb = sorted((sx(f), sx(t)))
        w = text_width(name, 13)
        spot = None
        while abs(row) <= 4 and spot is None:
            taken = rows_taken.get(row, [])
            if not any(xa < pb - 2 and pa < xb - 2 for pa, pb, _ in taken):
                for frac in (0.5, 0.3, 0.7, 0.15, 0.85):
                    cx = xa + (xb - xa) * frac
                    lx = min(max(cx - w / 2, 6), width - 6 - w)
                    if not name or not any(lx < lb + 8 and la < lx + w + 8 for _, _, (la, lb) in taken):
                        spot = (cx, lx + w / 2 - cx)
                        break
            if spot is None:
                row += 1 if row > 0 else -1
        if spot is None:
            raise SpecError(f"箭头“{name}”在同一侧排到第 4 行还放不下：缩短说明文字，或把运动分到轴的上下两侧")
        rows_taken.setdefault(row, []).append((xa, xb, (spot[0] + spot[1] - w / 2, spot[0] + spot[1] + w / 2) if name else (0, 0)))
        arrows.append((a, f, t, role, row, spot))

    head, top = header(spec, width)
    up = max([r for *_, r, _ in arrows if r > 0] or [0])
    y_line = top + 20 + up * ROW_H
    parts, roles = [head, ARROW_DEF], set()
    cuts = [x0] + [x for a, _ in breaks for x in (sx(a), sx(a) + BREAK_W)] + [x0 + track]
    for xa, xb in zip(cuts[::2], cuts[1::2]):
        parts.append(f'<line x1="{xa:.1f}" y1="{y_line}" x2="{xb:.1f}" y2="{y_line}" stroke="{INK}" stroke-width="2.4"/>')
    for a, _ in breaks:
        gx = sx(a) + BREAK_W / 2
        for d in (-4, 4):
            parts.append(f'<line x1="{gx + d - 4:.1f}" y1="{y_line + 8}" x2="{gx + d + 4:.1f}" y2="{y_line - 8}" '
                         f'stroke="{INK}" stroke-width="1.6"/>')
    step = num(spec.get("ticks"))
    if spec.get("ticks") is not None:
        if not step or step <= 0 or (hi - lo) / step > 60:
            raise SpecError("ticks 是等距刻度的间隔（正数），整条轴最多 60 格")
        for k in range(math.ceil(lo / step - 1e-9), math.floor(hi / step + 1e-9) + 1):
            if not any(a < k * step < b for a, b in breaks):
                x = sx(k * step)
                parts.append(f'<line x1="{x:.1f}" y1="{y_line - 4}" x2="{x:.1f}" y2="{y_line + 4}" stroke="{INK_SOFT}" '
                             f'stroke-width="1"/>')

    pts = []
    for p in spec.get("points") or []:
        label = str(p.get("label", ""))
        role = p.get("role", "base")
        if role not in ROLE:
            raise SpecError(f"点 {label} 的 role 只能是 {sorted(ROLE)}")
        pts.append((sx(at_of(p.get("at"), f"点 {label} 的 at")), label, role))
    pts.sort(key=lambda q: q[0])
    for x, _, role in pts:
        parts.append(f'<line x1="{x:.1f}" y1="{y_line - 7}" x2="{x:.1f}" y2="{y_line + 7}" stroke="{INK}" '
                     f'stroke-width="2"/>')
        if role != "base":
            roles.add(role)
            parts.append(f'<circle cx="{x:.1f}" cy="{y_line}" r="5.5" fill="{ROLE[role][0]}" stroke="{INK}" '
                         f'stroke-width="1.2"/>')

    def layout(options, lanes):
        """从左到右依次放点标签，每个标签按 options 的顺序试每一层，放不下返回 None。"""
        boxes, out = [], []
        for (x, _, _), opts in zip(pts, options):
            hit = None
            for lane in range(lanes):
                for text in opts:
                    h = 14 * 1.15 + text.count("\n") * 14 * 1.3
                    y_top = y_line + 14 + lane * LANE_H
                    bx = text_box(x, y_top + h / 2, text, 14)
                    shift = max(6 - bx[0], 0) - max(bx[2] - (width - 6), 0)
                    bx = (bx[0] + shift, bx[1], bx[2] + shift, bx[3])
                    leader = (x - 1, y_line + 9, x + 1, y_top - 2)
                    if any(clash(bx, b, 6) for b in boxes) or (lane and any(clash(leader, b, 1) for b in boxes)):
                        continue
                    hit = (x, text, bx, shift, lane, y_top, h)
                    break
                if hit:
                    break
            if not hit:
                return None
            boxes.append(hit[2])
            out.append(hit)
        return out

    labels = [label for _, label, _ in pts]
    wrapped = [wrap_label(label) or label for label in labels]
    # 先试一行放下；放不下就统一折成两行（数值一行、说明一行）；还不行再错层并画引线
    placed_labels = (layout([[s] for s in labels], 1) or layout([[w] for w in wrapped], 1)
                     or layout([[w, s] if w != s else [s] for s, w in zip(labels, wrapped)], 3))
    if placed_labels is None:
        raise SpecError("点太密，标签错开三层也放不下：缩短点的 label，用 breaks 压缩没有点的空白区段，或拆成两张图")
    placed = []
    for x, text, bx, shift, lane, y_top, h in placed_labels:
        if text:
            if lane or abs(shift) > 0.5:
                parts.append(f'<line x1="{x:.1f}" y1="{y_line + 9}" x2="{x + shift:.1f}" y2="{y_top - 2:.1f}" '
                             f'stroke="{LINE}" stroke-width="1"/>')
            parts.append(svg_text(x + shift, y_top + h / 2, text, 14, 700, INK))
            placed.append(bx)
    labels_bottom = max([b[3] for b in placed] + [y_line + 10])

    def row_y(r):
        return y_line - r * ROW_H if r > 0 else labels_bottom + 18 + (-r - 1) * ROW_H

    for a, f, t, role, row, (cx, shift) in arrows:
        roles.add(role)
        y = row_y(row)
        color = ROLE[role][0] if role != "base" else INK_SOFT
        xa, xb = sorted((sx(f), sx(t)))
        parts.append(f'<rect x="{xa:.1f}" y="{y - 3}" width="{xb - xa:.1f}" height="6" rx="3" fill="{color}"/>')
        parts.append(f'<line x1="{sx(f):.1f}" y1="{y}" x2="{sx(t):.1f}" y2="{y}" stroke="{INK_SOFT}" '
                     f'stroke-width="1.2" marker-end="url(#ah)"/>')
        if a.get("label"):
            parts.append(svg_text(cx + shift, y - 14 if row > 0 else y + 15, a["label"], 13, 500, INK_SOFT))
    down = max([-r for *_, r, _ in arrows if r < 0] or [0])
    y = row_y(-down) + 38 if down else labels_bottom + 14
    return finish(spec, parts, roles, width, y)


# ---------------- 通用小件 ----------------
def item(raw, where):
    """元素可写成字符串/数字或 {text, role}。返回 (文字, 角色)。"""
    if isinstance(raw, dict):
        text, role = str(raw.get("text", "")), raw.get("role", "base")
    else:
        text, role = ("" if raw is None else fmt(raw)), "base"
    if role not in ROLE:
        raise SpecError(f"{where} 的 role 只能是 {sorted(ROLE)}，收到 {role!r}")
    return text, role


def box(x, y, w, h, role, rx=8, stroke=INK, sw=1.4):
    return (f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{rx}" '
            f'fill="{ROLE[role][0]}" stroke="{stroke}" stroke-width="{sw}"/>')


def finish(spec, parts, roles, width, y):
    leg, y = legend(roles if spec.get("legend", True) else set(), width, y)
    foot, y = footer(spec, width, y)
    return wrap(width, y + 6, "".join(parts) + leg + foot)


ARROW_DEF = ('<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
             f'orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="{INK_SOFT}"/></marker></defs>')


def to_fraction(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return Fraction(v).limit_denominator(1000)
    s = str(v).strip()
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?)\s*%", s)
    if m:
        return Fraction(m.group(1)) / 100
    m = re.fullmatch(r"(-?\d+)\s*/\s*(\d+)", s)
    if m and int(m.group(2)):
        return Fraction(int(m.group(1)), int(m.group(2)))
    try:
        return Fraction(s)
    except (ValueError, ZeroDivisionError):
        return None


# ---------------- slots 格子与位置（排列组合） ----------------
def draw_slots(spec):
    items = spec.get("items") or []
    n = len(items)
    if not 1 <= n <= 20:
        raise SpecError("slots 的 items 需要 1~20 个，超过 20 个就拆成两张图")
    gaps = spec.get("gaps") or []
    if gaps == "all":
        gaps = list(range(n + 1))
    elif gaps == "inner":
        gaps = list(range(1, n))
    if any(not isinstance(g, int) or not 0 <= g <= n for g in gaps):
        raise SpecError(f"gaps 是空位序号 0~{n}（0 为最左、{n} 为最右），或写 \"all\" / \"inner\"")
    gap_style = spec.get("gap_style", "insert")
    if gap_style not in ("insert", "divider"):
        raise SpecError("gap_style 只能是 insert（插空）或 divider（隔板）")
    links = spec.get("links") or []
    bundles = spec.get("bundles") or []
    if links and bundles:
        raise SpecError("links（配对弧）和 bundles（捆绑框）不要画在同一张图里，一张图只讲一种结构")
    width = 760
    head, top = header(spec, width)
    # 格子多了自动收窄间隙和格宽，保证放得下
    gap_w = min(30 if gaps else 10, max(4, (width - 80) / (n * 3)))
    size = min(72, (width - 80 - gap_w * (n + 1)) / n)
    if size < 20:
        raise SpecError("slots 的 items 太多，格子放不下：拆成两张图")
    total_w = n * size + (n + 1) * gap_w
    x0 = (width - total_w) / 2
    xs = [x0 + gap_w + i * (size + gap_w) for i in range(n)]
    # 捆绑框的说明：挨得太近就往上错一层
    bundle_lanes = []
    for b in bundles:
        f, t = b.get("from"), b.get("to")
        if not (isinstance(f, int) and isinstance(t, int) and 0 <= f <= t < n):
            raise SpecError(f"bundle 的 from/to 是元素序号 0~{n - 1}")
        mid, half = (xs[f] + xs[t] + size) / 2, text_width(b.get("label", ""), 13) / 2
        lane = 0
        while any(lane == ln and mid - half < bb + 8 and ba < mid + half + 8 for ln, ba, bb in bundle_lanes):
            lane += 1
        bundle_lanes.append((lane, mid - half, mid + half))
    # 配对弧：外层的弧更高，套在里面的弧更矮，说明字写在弧顶
    link_h = []
    for k in links:
        f, t = k.get("from"), k.get("to")
        if not (isinstance(f, int) and isinstance(t, int) and 0 <= f < t < n):
            raise SpecError(f"link 的 from/to 是两个不同的元素序号 0~{n - 1}，from 在左")
        inside = sum(1 for o in links if o is not k and f <= o["from"] and o["to"] <= t)
        link_h.append(26 + 28 * inside)
    lift = max(link_h, default=0)
    y_box = top + (34 + 18 * max([ln for ln, _, _ in bundle_lanes], default=0) if bundles else 6) + (lift * 0.75 + 22 if links else 0)
    parts, roles = [head], set()
    for b, (lane, _, _) in zip(bundles, bundle_lanes):
        f, t = b["from"], b["to"]
        role = b.get("role", "given")
        if role not in ROLE:
            raise SpecError(f"bundle role 只能是 {sorted(ROLE)}")
        roles.add(role)
        bx, bw = xs[f] - 8, xs[t] + size - xs[f] + 16
        parts.append(f'<rect x="{bx:.1f}" y="{y_box - 8}" width="{bw:.1f}" height="{size + 16:.1f}" rx="12" '
                     f'fill="{ROLE[role][0]}" fill-opacity="0.45" stroke="{INK_SOFT}" stroke-width="1.4" '
                     f'stroke-dasharray="5 4"/>')
        parts.append(svg_text(bx + bw / 2, y_box - 20 - lane * 18, b.get("label", ""), 13, 700, INK_SOFT))
    for k, h in zip(links, link_h):
        role = k.get("role", "base")
        if role not in ROLE:
            raise SpecError(f"link role 只能是 {sorted(ROLE)}")
        if role != "base":
            roles.add(role)
        x1, x2 = xs[k["from"]] + size / 2, xs[k["to"]] + size / 2
        color = ROLE[role][0] if role != "base" else INK_SOFT
        top_y = y_box - 4 - h
        parts.append(f'<path d="M{x1:.1f} {y_box - 4} C{x1:.1f} {top_y:.1f} {x2:.1f} {top_y:.1f} {x2:.1f} {y_box - 4}" '
                     f'fill="none" stroke="{color}" stroke-width="{2.2 if role != "base" else 1.4}"/>')
        if k.get("label"):
            lw = text_width(k["label"], 12) + 10
            ly = y_box - 4 - h * 0.75
            parts.append(f'<rect x="{(x1 + x2) / 2 - lw / 2:.1f}" y="{ly - 9:.1f}" width="{lw:.1f}" height="18" rx="4" '
                         f'fill="{PAPER}"/>')
            parts.append(svg_text((x1 + x2) / 2, ly, k["label"], 12, 600, INK_SOFT))
    for i, raw in enumerate(items):
        text, role = item(raw, f"items[{i}]")
        roles.add(role)
        parts.append(box(xs[i], y_box, size, size, role))
        parts.append(svg_text(xs[i] + size / 2, y_box + size / 2, text, 15 if size >= 48 else 13 if size >= 30 else 11,
                              700 if role != "base" else 500, ROLE[role][1]))
    for g in gaps:
        gx = x0 + g * (size + gap_w) + gap_w / 2
        if gap_style == "divider":
            parts.append(f'<line x1="{gx:.1f}" y1="{y_box - 4}" x2="{gx:.1f}" y2="{y_box + size + 4}" '
                         f'stroke="{ROLE["key"][0]}" stroke-width="4" stroke-linecap="round"/>')
        else:
            parts.append(f'<path d="M{gx - 7:.1f} {y_box + size + 22} L{gx:.1f} {y_box + size + 10} '
                         f'L{gx + 7:.1f} {y_box + size + 22} Z" fill="{ROLE["key"][0]}"/>')
    if gaps:
        roles.add("key")
    y = y_box + size + (30 if gaps and gap_style == "insert" else 14)
    caps = spec.get("captions") or []
    if caps:
        if len(caps) != n:
            raise SpecError("captions 个数要和 items 一样（不需要的写空字符串）")
        for i, c in enumerate(caps):
            parts.append(svg_text(xs[i] + size / 2, y + 10, c, 13, 500, INK_SOFT))
        y += 30
    if spec.get("gap_label") and gaps:
        parts.append(svg_text(width / 2, y + 8, spec["gap_label"], 13, 500, INK_SOFT))
        y += 26
    return finish(spec, parts, roles, width, y + 6)


# ---------------- tree 树状图（概率分步、分类计数） ----------------
def draw_tree(spec):
    root = spec.get("root")
    if not isinstance(root, dict):
        raise SpecError("tree 需要 root：{label, children:[{edge, label, role, result, children}]}")
    errors, leaves, depth = [], [], [0]

    def walk(node, d, path):
        depth[0] = max(depth[0], d)
        kids = node.get("children") or []
        if d > 4:
            raise SpecError("tree 最多 4 层")
        if spec.get("verify", True) and spec.get("check") and kids:
            fr = [to_fraction(k.get("edge")) for k in kids]
            if all(f is not None for f in fr) and sum(fr) != 1:
                errors.append(f"“{path or node.get('label', '根')}”下各分支概率之和 = {sum(fr)}，不等于 1")
        if not kids:
            leaves.append(node)
        for k in kids:
            walk(k, d + 1, f"{path}→{k.get('label', '')}" if path else str(k.get("label", "")))

    walk(root, 0, "")
    if errors:
        raise SpecError("；".join(errors))
    if len(leaves) > 24:
        raise SpecError("tree 叶子最多 24 个，分支太多就只画一支代表、其余写在正文")
    node_w = lambda n: max(text_width(str(n.get("label", "")), 14) + 22, 36)
    depth_w = [0.0] * (depth[0] + 1)
    gap_w = [56.0] * (depth[0] + 1)
    result_w = [0.0] * (depth[0] + 1)

    def measure(node, d):
        depth_w[d] = max(depth_w[d], node_w(node))
        if node.get("result") and not node.get("children"):
            result_w[d] = max(result_w[d], text_width(node["result"], 13) + 16)
        for k in node.get("children") or []:
            if k.get("edge") is not None:
                gap_w[d] = max(gap_w[d], text_width(fmt(k["edge"]), 12) + 32)
            measure(k, d + 1)

    measure(root, 0)
    col_x = [24.0]
    for d in range(depth[0]):
        col_x.append(col_x[d] + depth_w[d] + gap_w[d])
    content_w = max(col_x[d] + depth_w[d] + result_w[d] for d in range(depth[0] + 1)) + 24
    if content_w > 1000:
        raise SpecError("tree 太宽：缩短节点文字或 result（每个节点建议 ≤12 字），或拆成两张图")
    width = max(760, content_w)
    shift = (width - content_w) / 2
    col_x = [x + shift for x in col_x]
    head, top = header(spec, width)
    # 叶子多了自动压紧行距
    row_h = 46 if len(leaves) <= 16 else 38
    pos, parts, roles = {}, [head], set()
    levels = spec.get("levels") or []
    if levels:
        for d, label in enumerate(levels[:depth[0] + 1]):
            parts.append(svg_text(col_x[d] + 4, top + 4, label, 12, 700, MUTED, "start"))
        if spec.get("result_title"):
            last = max(range(depth[0] + 1), key=lambda d: result_w[d])
            parts.append(svg_text(col_x[last] + depth_w[last] + 14, top + 4, spec["result_title"], 12, 700, MUTED, "start"))
        top += 26
    counter = [0]

    def place(node, d):
        kids = node.get("children") or []
        if kids:
            ys = [place(k, d + 1) for k in kids]
            y = (ys[0] + ys[-1]) / 2
        else:
            y = top + 20 + counter[0] * row_h
            counter[0] += 1
        pos[id(node)] = (col_x[d] + node_w(node) / 2, y, d)
        return y

    place(root, 0)
    edges, nodes = [], []

    def emit(node):
        x, y, d = pos[id(node)]
        text, role = item({"text": node.get("label", ""), "role": node.get("role", "base")}, "节点")
        roles.add(role)
        w = node_w(node)
        for k in node.get("children") or []:
            kx, ky, _ = pos[id(k)]
            kw = node_w(k)
            x1, x2 = x + w / 2, kx - kw / 2
            edges.append(f'<path d="M{x1:.1f} {y:.1f} C{(x1 + x2) / 2:.1f} {y:.1f} {(x1 + x2) / 2:.1f} {ky:.1f} '
                         f'{x2:.1f} {ky:.1f}" fill="none" stroke="{INK_SOFT}" stroke-width="1.3"/>')
            if k.get("edge") is not None:
                lx = x1 + (x2 - x1) * 0.62
                ly = y + (ky - y) * 0.62
                label = fmt(k["edge"])
                lw = text_width(label, 12) + 8
                edges.append(f'<rect x="{lx - lw / 2:.1f}" y="{ly - 9:.1f}" width="{lw:.1f}" height="18" rx="4" '
                             f'fill="{PAPER}"/>')
                edges.append(svg_text(lx, ly, label, 12, 500, INK_SOFT))
            emit(k)
        nodes.append(box(x - w / 2, y - 14, w, 28, role, rx=14))
        nodes.append(svg_text(x, y, text, 14, 700 if role != "base" else 500, ROLE[role][1]))
        if not node.get("children") and node.get("result"):
            nodes.append(svg_text(col_x[d] + depth_w[d] + 14, y, node["result"], 13, 500, INK_SOFT, "start"))

    emit(root)
    parts += edges + nodes
    return finish(spec, parts, roles, width, top + 20 + counter[0] * row_h)


# ---------------- chain 推理链（翻译推理、逆否） ----------------
def draw_chain(spec):
    rows = spec.get("rows") or []
    if not 1 <= len(rows) <= 8:
        raise SpecError("chain 的 rows 需要 1~8 行：[{label, nodes:[...], edges:[...]}]")
    width = 760
    head, top = header(spec, width)
    parts, roles = [head, ARROW_DEF], set()
    label_w = max([text_width(r.get("label", ""), 13) for r in rows] + [0])
    label_w = label_w + 20 if label_w else 0
    y = top + 10
    for ri, r in enumerate(rows):
        nodes = r.get("nodes") or []
        if not 1 <= len(nodes) <= 8:
            raise SpecError(f"第 {ri + 1} 行 nodes 需要 1~8 个")
        texts = [item(nd, f"rows[{ri}].nodes") for nd in nodes]
        edges = r.get("edges") or [""] * (len(nodes) - 1)
        if len(edges) != len(nodes) - 1:
            raise SpecError(f"第 {ri + 1} 行 edges 个数应为 nodes 个数 − 1")
        avail = width - 60 - label_w
        # 一行放不下就自动缩字号、收窄节点和间隙；还不行才报错
        fit = None
        for fs, pad_n, pad_e in ((14, 24, 56), (12, 18, 46), (10, 14, 38)):
            ws = [max(text_width(t, fs) + pad_n, 48) for t, _ in texts]
            gaps = [max(text_width(e, fs - 2) + pad_e, 56 if e else 30) for e in edges]
            if sum(ws) + sum(gaps) <= avail:
                fit = (fs, ws, gaps)
                break
        if fit is None:
            raise SpecError(f"第 {ri + 1} 行太长：拆成两行、缩短文字，或换 canvas 自由画布")
        fs, ws, gaps = fit
        total = sum(ws) + sum(gaps)
        x = 30 + label_w + (avail - total) / 2
        if r.get("label"):
            parts.append(svg_text(30, y + 20, r["label"], 13, 700, INK_SOFT, "start"))
        for i, (t, role) in enumerate(texts):
            roles.add(role)
            parts.append(box(x, y, ws[i], 40, role, rx=10))
            parts.append(svg_text(x + ws[i] / 2, y + 20, t, fs, 700 if role != "base" else 500, ROLE[role][1]))
            x += ws[i]
            if i < len(edges):
                parts.append(f'<line x1="{x + 4:.1f}" y1="{y + 20}" x2="{x + gaps[i] - 6:.1f}" y2="{y + 20}" '
                             f'stroke="{INK_SOFT}" stroke-width="1.6" marker-end="url(#ah)"/>')
                if edges[i]:
                    parts.append(svg_text(x + gaps[i] / 2, y + 6, edges[i], fs - 2, 500, INK_SOFT))
                x += gaps[i]
        y += 62
    return finish(spec, parts, roles, width, y)


# ---------------- circle 环形跑道 ----------------
def draw_circle(spec):
    length = num(spec.get("length"))
    if not length or length <= 0:
        raise SpecError("circle 需要正数 length（一圈的长度）")
    width = 760
    head, top = header(spec, width)
    arcs = spec.get("arcs") or []
    rings = max([a.get("ring", 1) for a in arcs] + [1])
    r0 = 110
    # 刻度文字放在最外层弧标注之外，避免和圆心算式、弧上的字叠在一起。
    label_r = r0 + 18 * rings + 46
    cx = width / 2

    def paint(cy):
        parts, roles = [head, ARROW_DEF], set()
        parts.append(f'<circle cx="{cx}" cy="{cy}" r="{r0}" fill="{FRAME}" stroke="{INK}" stroke-width="2.4"/>')

        def ang_of(at):
            return 2 * math.pi * at / length

        def pt(at, r):
            ang = ang_of(at) - math.pi / 2
            return cx + r * math.cos(ang), cy + r * math.sin(ang)

        def gap(a, b):
            d = abs(a - b) % (2 * math.pi)
            return min(d, 2 * math.pi - d)

        arc_angs = []
        for a in arcs:
            f, t = num(a.get("from", 0)), num(a.get("to"))
            if f is None or t is None:
                raise SpecError("arcs 需要数字 from / to")
            if abs(t - f) >= length:
                raise SpecError("单段弧长不能达到一整圈；跑了几圈写在 label 里，弧只画最后不满一圈的部分")
            role = a.get("role", "given")
            if role not in ROLE:
                raise SpecError(f"arc role 只能是 {sorted(ROLE)}")
            roles.add(role)
            r = r0 + 18 * a.get("ring", 1)
            (x1, y1), (x2, y2) = pt(f, r), pt(t, r)
            large = 1 if abs(t - f) > length / 2 else 0
            sweep = 1 if t > f else 0
            color = ROLE[role][0] if role != "base" else INK_SOFT
            parts.append(f'<path d="M{x1:.1f} {y1:.1f} A{r} {r} 0 {large} {sweep} {x2:.1f} {y2:.1f}" fill="none" '
                         f'stroke="{color}" stroke-width="6" stroke-linecap="round"/>')
            parts.append(f'<path d="M{x1:.1f} {y1:.1f} A{r} {r} 0 {large} {sweep} {x2:.1f} {y2:.1f}" fill="none" '
                         f'stroke="{INK_SOFT}" stroke-width="1.2" marker-end="url(#ah)"/>')
            arc_angs.append((a.get("label", ""), (f + t) / 2, r + 22))
        points = []
        for p in spec.get("points") or []:
            at = num(p.get("at"))
            if at is None:
                raise SpecError("points[].at 必须是数字")
            x, y = pt(at, r0)
            parts.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="5" fill="{INK}"/>')
            points.append((ang_of(at), at, p.get("label", "")))
        points.sort()
        lanes = []
        for ang, _, _ in points:
            lane = 1 if any(gap(ang, ang_of(mid)) < 0.5 for _, mid, _ in arc_angs) else 0
            for prev, prev_lane in lanes:
                if gap(ang, prev) < 0.55 and prev_lane >= lane:
                    lane = prev_lane + 1
            lanes.append((ang, lane))
        def box_of(x, y, text, size, anchor):
            lines = str(text).split("\n") or [""]
            w = max(text_width(line, size) for line in lines)
            h = size * 1.3 * len(lines)
            x0 = x - (w / 2 if anchor == "middle" else w if anchor == "end" else 0)
            return x0, y - h / 2, x0 + w, y + h / 2

        def clashes(a, b):
            return a[0] < b[2] - 4 and b[0] < a[2] - 4 and a[1] < b[3] - 4 and b[1] < a[3] - 4

        point_boxes = []
        for (_, at, label), (_, lane) in zip(points, lanes):
            x, y = pt(at, label_r + lane * 22)
            dx, dy = x - cx, y - cy
            anchor = "start" if abs(dx) >= abs(dy) * 0.6 and dx > 0 else "end" if abs(dx) >= abs(dy) * 0.6 else "middle"
            point_boxes.append(box_of(x, y, label, 13, anchor))
            parts.append(svg_text(x, y, label, 13, 700, INK, anchor))
        for label, mid, rad in arc_angs:
            mx, my = pt(mid, rad)
            prefer = "start" if mx > cx + 10 else "end" if mx < cx - 10 else "middle"
            options = [prefer] + [a for a in ("start", "end", "middle") if a != prefer]
            anchor = prefer
            for cand in options:
                box = box_of(mx, my, label, 13, cand)
                if box[0] >= 8 and box[2] <= width - 8 and not any(clashes(box, other) for other in point_boxes):
                    anchor = cand
                    break
            parts.append(svg_text(mx, my, label, 13, 500, INK_SOFT, anchor))
        center = str(spec.get("center") or "")
        # 圆心放得下一行短字；长算式放到圆下方，不再横穿表盘。
        center_inside = bool(center) and text_width(center, 14) <= (r0 - 18) * 2
        if center_inside:
            parts.append(svg_text(cx, cy, center, 14, 700, INK_SOFT))
        arc_boxes = [box_of(*pt(mid, rad), label, 13, 'middle') for label, mid, rad in arc_angs]
        bottom = max([b[3] for b in point_boxes + arc_boxes] + [cy + r0 + 18 * rings + 4]) + 18
        if center and not center_inside:
            parts.append(svg_text(cx, bottom + 6, center, 15, 700, INK))
            bottom += 28
        tops = [box[1] for box in point_boxes] + [my - 9 for _, mid, rad in arc_angs for _, my in [pt(mid, rad)]]
        return parts, roles, bottom, min(tops, default=cy)

    # 先按默认位置画一遍；顶上的刻度字若顶到标题，就把整个圆往下挪到刚好放下
    cy = top + label_r + 14
    parts, roles, bottom, highest = paint(cy)
    if highest < top + 4:
        parts, roles, bottom, highest = paint(cy + top + 4 - highest)
    return finish(spec, parts, roles, width, bottom)


# ---------------- cross 十字交叉（浓度、混合平均） ----------------
def draw_cross(spec):
    a, b, m = spec.get("a") or {}, spec.get("b") or {}, spec.get("mix") or {}
    raw = [x.get("value") for x in (a, b, m)]
    if any(v is None or not str(v).strip() for v in raw):
        raise SpecError("cross 需要 a / b / mix 三个 {value, label}：value 写数字；讲通用公式时可以写字母，如 x1、x2、X")
    unit = spec.get("unit", "")
    na, nb = a.get("name", "甲"), b.get("name", "乙")
    vals = [to_fraction(v) for v in raw]
    if None in vals:
        # 讲公式：只摆出“交叉作差”的结构，不算数
        sa, sb, sm = (str(v).strip() for v in raw)
        cells = (f'{a.get("label", "")}\n{sa}{unit}', f'{b.get("label", "")}\n{sb}{unit}', f'{m.get("label", "混合")}\n{sm}{unit}',
                 f"|{sm} − {sb}|", f"|{sm} − {sa}|")
        last = spec.get("ratio_label") or f"{na} : {nb} = |{sm} − {sb}| : |{sm} − {sa}|"
    else:
        va, vb, vm = vals
        if spec.get("verify", True) and not min(va, vb) < vm < max(va, vb):
            raise SpecError(f"混合值 {fmt(float(vm))} 必须严格介于 {fmt(float(va))} 和 {fmt(float(vb))} 之间")
        da, db = abs(vb - vm), abs(vm - va)
        ratio = da / db
        show = lambda f: fmt(float(f)) if f.denominator != 1 else str(f.numerator)
        cells = (f'{a.get("label", "")}\n{show(va)}{unit}', f'{b.get("label", "")}\n{show(vb)}{unit}',
                 f'{m.get("label", "混合")}\n{show(vm)}{unit}',
                 f"|{show(vm)} − {show(vb)}|\n= {show(da)}", f"|{show(vm)} − {show(va)}|\n= {show(db)}")
        last = f"{na} : {nb} = {show(da)} : {show(db)} = {ratio.numerator} : {ratio.denominator}"
    width = 760
    head, top = header(spec, width)
    parts, roles = [head], {"given", "key", "answer"}
    y1, y2 = top + 40, top + 190
    xl, xm, xr = 170, 380, 590
    ym = (y1 + y2) / 2
    for (x, y, role), txt in zip(((xl, y1, "given"), (xl, y2, "given"), (xm, ym, "key"), (xr, y1, "answer"),
                                  (xr, y2, "answer")), cells):
        w = max(max(text_width(t, 14) for t in txt.split("\n")) + 26, 110)
        parts.append(box(x - w / 2, y - 26, w, 52, role, rx=10))
        parts.append(svg_text(x, y, txt, 14, 700, ROLE[role][1]))
    for (sx, sy), (ex, ey) in (((xl + 60, y1 + 10), (xr - 60, y2 - 10)), ((xl + 60, y2 - 10), (xr - 60, y1 + 10))):
        parts.insert(1, f'<line x1="{sx}" y1="{sy}" x2="{ex}" y2="{ey}" stroke="{LINE}" stroke-width="1.6" '
                        f'stroke-dasharray="6 5"/>')
    parts.append(svg_text(width / 2, y2 + 56, last, 16, 700, INK))
    return finish(spec, parts, roles, width, y2 + 82)


# ---------------- grid 表格网格（样本空间、匹配推理、日历周期） ----------------
def draw_grid(spec):
    rows, cols = spec.get("rows") or [], spec.get("cols") or []
    cells = spec.get("cells") or []
    if not (1 <= len(rows) <= 20 and 1 <= len(cols) <= 20):
        raise SpecError("grid 的 rows / cols 各需 1~20 个表头，超过就拆成两张图")
    if len(cells) != len(rows) or any(len(r) != len(cols) for r in cells):
        raise SpecError(f"cells 必须是 {len(rows)} 行 × {len(cols)} 列的二维数组（空格写 \"\"）")
    width = 760
    head, top = header(spec, width)
    hw = max([text_width(r, 13) for r in map(str, rows)] + [30]) + 20
    cw = min(64, (width - 80 - hw) / len(cols))
    ch = min(44, max(30, cw * 0.7))
    gx = (width - hw - cw * len(cols)) / 2
    y0 = top + (34 if spec.get("col_title") else 10)
    parts, roles, counts = [head], set(), {}
    if spec.get("col_title"):
        parts.append(svg_text(gx + hw + cw * len(cols) / 2, y0 - 18, spec["col_title"], 13, 700, INK_SOFT))
    if spec.get("row_title"):
        parts.append(svg_text(gx + hw / 2, y0 + ch / 2, spec["row_title"], 12, 700, INK_SOFT))
    for j, c in enumerate(cols):
        parts.append(svg_text(gx + hw + j * cw + cw / 2, y0 + ch / 2, c, 13, 700, INK))
    for i, r in enumerate(rows):
        yy = y0 + ch * (i + 1)
        parts.append(svg_text(gx + hw / 2, yy + ch / 2, r, 13, 700, INK))
        for j in range(len(cols)):
            text, role = item(cells[i][j], f"cells[{i}][{j}]")
            roles.add(role)
            counts[role] = counts.get(role, 0) + 1
            parts.append(f'<rect x="{gx + hw + j * cw:.1f}" y="{yy:.1f}" width="{cw:.1f}" height="{ch:.1f}" '
                         f'fill="{ROLE[role][0] if role != "base" else FRAME}" stroke="{LINE}" stroke-width="1"/>')
            if text:
                parts.append(svg_text(gx + hw + j * cw + cw / 2, yy + ch / 2, text, 13 if cw >= 40 else 11 if cw >= 30 else 10,
                                      700 if role != "base" else 400, ROLE[role][1]))
    y = y0 + ch * (len(rows) + 1)
    parts.append(f'<rect x="{gx + hw:.1f}" y="{y0 + ch:.1f}" width="{cw * len(cols):.1f}" '
                 f'height="{ch * len(rows):.1f}" fill="none" stroke="{INK}" stroke-width="1.6"/>')
    count_role = spec.get("count_role")
    if count_role:
        total = len(rows) * len(cols)
        parts.append(svg_text(width / 2, y + 22, f"{ROLE_LABEL.get(count_role, count_role)} {counts.get(count_role, 0)} 格"
                              f" / 共 {total} 格", 14, 700, INK))
        y += 34
    return finish(spec, parts, roles, width, y + 16)


# ---------------- gantt 时间条（工程交替、统筹、分段） ----------------
def draw_gantt(spec):
    length = num(spec.get("length"))
    rows = spec.get("rows") or []
    if not length or length <= 0 or not 1 <= len(rows) <= 12:
        raise SpecError("gantt 需要正数 length（总时长）和 1~12 行 rows：[{label, segments:[{from,to,label,role}]}]")
    width, unit = 760, spec.get("unit", "")
    head, top = header(spec, width)
    lw = max(text_width(r.get("label", ""), 13) for r in rows) + 20
    x0, track = 30 + lw, width - 60 - lw
    sx = lambda v: x0 + v / length * track
    row_h = 44 if len(rows) <= 8 else 36
    marks = spec.get("marks") or []
    mark_spots, lanes = [], []
    for m in marks:
        at = num(m.get("at"))
        if at is None or not 0 <= at <= length:
            raise SpecError("marks[].at 必须在 0~length")
        label = str(m.get("label", ""))
        span = (sx(at) - text_width(label, 12) / 2, sx(at) + text_width(label, 12) / 2)
        lane = 0
        while any(lane == ln and span[0] < b + 8 and a < span[1] + 8 for ln, (a, b) in lanes):
            lane += 1
        lanes.append((lane, span))
        mark_spots.append((sx(at), label, lane))
    depth = max([ln for ln, _ in lanes], default=0)
    y0 = top + (24 + depth * 16 if marks else 8)
    parts, roles, placed = [head], set(), []
    step = next(s for s in (1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 1e9) if length / s <= 12)
    for k in range(int(length // step) + 1):
        x = sx(k * step)
        parts.append(f'<line x1="{x:.1f}" y1="{y0}" x2="{x:.1f}" y2="{y0 + row_h * len(rows)}" stroke="{LINE}" '
                     f'stroke-width="0.8" stroke-dasharray="3 4"/>')
        parts.append(svg_text(x, y0 + row_h * len(rows) + 14, fmt(k * step), 12, 400, INK_SOFT))
    for i, r in enumerate(rows):
        y = y0 + i * row_h
        parts.append(svg_text(30, y + row_h / 2, r.get("label", ""), 13, 700, INK, "start"))
        for s in r.get("segments") or []:
            f, t = num(s.get("from")), num(s.get("to"))
            if f is None or t is None or not 0 <= f < t <= length:
                raise SpecError(f"{r.get('label')} 的段 from/to 必须满足 0 ≤ from < to ≤ {fmt(length)}")
            role = s.get("role", "given")
            if role not in ROLE:
                raise SpecError(f"segment role 只能是 {sorted(ROLE)}")
            roles.add(role)
            parts.append(box(sx(f), y + 8, sx(t) - sx(f), row_h - 16, role, rx=6, sw=1.1))
            label = s.get("label", "")
            if label and text_width(label, 12) + 8 <= sx(t) - sx(f):
                parts.append(svg_text((sx(f) + sx(t)) / 2, y + row_h / 2, label, 12, 600, ROLE[role][1]))
            elif label:
                # 段太窄写不下：先放条上方，挤了就放条下方
                for ly in (y + 3, y + row_h - 3):
                    bx = text_box((sx(f) + sx(t)) / 2, ly, label, 11)
                    if not any(clash(bx, b, 2) for b in placed):
                        break
                placed.append(bx)
                parts.append(svg_text((sx(f) + sx(t)) / 2, ly, label, 11, 500, INK_SOFT))
    for x, label, lane in mark_spots:
        parts.append(f'<line x1="{x:.1f}" y1="{y0 - 4}" x2="{x:.1f}" y2="{y0 + row_h * len(rows)}" stroke="{INK}" '
                     f'stroke-width="1.4"/>')
        parts.append(svg_text(x, y0 - 14 - lane * 16, label, 12, 700, INK))
    y = y0 + row_h * len(rows) + 30
    if unit:
        parts.append(svg_text(x0 + track, y - 2, f"单位：{unit}", 12, 400, INK_SOFT, "end"))
        y += 10
    return finish(spec, parts, roles, width, y)


# ---------------- geometry 平面/立体几何 ----------------
def draw_geometry(spec):
    raw_pts = spec.get("points") or {}
    if not raw_pts:
        raise SpecError("geometry 需要 points：{\"A\":[x,y]} 或立体 {\"A\":[x,y,z]}")
    pts = {}
    for k, v in raw_pts.items():
        if not (isinstance(v, list) and len(v) in (2, 3) and all(num(c) is not None for c in v)):
            raise SpecError(f"点 {k} 的坐标要写成 [x, y] 或 [x, y, z]")
        pts[k] = [float(c) for c in v] + ([0.0] if len(v) == 2 else [])
    solid = any(len(v) == 3 for v in raw_pts.values())

    def need(name):
        if name not in pts:
            raise SpecError(f"用到了未定义的点 {name}")
        return pts[name]

    def dist(p, q):
        return math.dist(p, q)

    def angle(at, a, b):
        o, p, q = need(at), need(a), need(b)
        u = [p[i] - o[i] for i in range(3)]
        v = [q[i] - o[i] for i in range(3)]
        nu, nv = math.hypot(*u), math.hypot(*v)
        if not nu or not nv:
            raise SpecError(f"角 {a}{at}{b} 有重合的点")
        c = sum(u[i] * v[i] for i in range(3)) / nu / nv
        return math.degrees(math.acos(max(-1, min(1, c))))

    def area(names):
        ps = [need(n) for n in names]
        cx = cy = cz = 0.0
        for i in range(len(ps)):
            p, q = ps[i], ps[(i + 1) % len(ps)]
            cx += p[1] * q[2] - p[2] * q[1]
            cy += p[2] * q[0] - p[0] * q[2]
            cz += p[0] * q[1] - p[1] * q[0]
        return math.hypot(cx, cy, cz) / 2

    errors = []
    close = lambda got, want, rel: abs(got - want) <= max(rel * abs(want), 1e-6)
    if spec.get("verify", True):
        for s in spec.get("segments") or []:
            if num(s.get("check")) is not None:
                got = dist(need(s["from"]), need(s["to"]))
                if not close(got, s["check"], 0.01):
                    errors.append(f"线段 {s['from']}{s['to']} 按坐标长 {got:.3g}，但应为 {fmt(s['check'])}")
        for g in spec.get("polygons") or []:
            if num(g.get("check_area")) is not None:
                got = area(g["points"])
                if not close(got, g["check_area"], 0.01):
                    errors.append(f"图形 {''.join(g['points'])} 按坐标面积 {got:.4g}，但应为 {fmt(g['check_area'])}")
        for a in spec.get("angles") or []:
            want = 90 if a.get("right") else num(a.get("check"))
            if want is not None:
                got = angle(a["at"], a["from"], a["to"])
                if abs(got - want) > 1:
                    errors.append(f"角 {a['from']}{a['at']}{a['to']} 按坐标是 {got:.1f}°，但应为 {fmt(want)}°")
    if errors:
        raise SpecError("；".join(errors))

    k3 = 0.42

    def proj(p):
        x, y, z = p
        return (x + k3 * z * math.cos(math.radians(35)), y + k3 * z * math.sin(math.radians(35))) if solid else (x, y)

    flat = {k: proj(v) for k, v in pts.items()}
    extents = list(flat.values())
    for s in spec.get("sectors") or []:
        need(s.get("center"))
        r = num(s.get("r"))
        if not r or r <= 0:
            raise SpecError("sectors 需要正数 r")
        x, y = flat[s["center"]]
        a0, a1 = num(s.get("start", 0)), num(s.get("end", 90))
        span = (a1 - a0) % 360 or 360
        extents += [(x + r * math.cos(math.radians(a0 + span * i / 36)), y + r * math.sin(math.radians(a0 + span * i / 36)))
                    for i in range(37)]
    for c in (spec.get("circles") or []) + (spec.get("ellipses") or []):
        need(c.get("center"))
        rx, ry = (num(c.get("r")),) * 2 if "r" in c else (num(c.get("rx")), num(c.get("ry")))
        if not rx or not ry or rx <= 0 or ry <= 0:
            raise SpecError("circles / sectors 需要正数 r，ellipses 需要正数 rx、ry")
        x, y = flat[c["center"]]
        extents += [(x - rx, y - ry), (x + rx, y + ry)]
    for g in spec.get("polygons") or []:
        for n in g.get("points") or []:
            need(n)
    for s in spec.get("segments") or []:
        need(s.get("from")), need(s.get("to"))
    for a in spec.get("angles") or []:
        need(a.get("at")), need(a.get("from")), need(a.get("to"))
    xs, ys = [p[0] for p in extents], [p[1] for p in extents]
    w_u, h_u = max(max(xs) - min(xs), 1e-9), max(max(ys) - min(ys), 1e-9)
    width = 760
    head, top = header(spec, width)
    box_w, box_h = 520, 340
    sc = min(box_w / w_u, box_h / h_u)
    ox = (width - w_u * sc) / 2 - min(xs) * sc
    oy = top + 36 + h_u * sc + min(ys) * sc
    P = lambda p: (ox + p[0] * sc, oy - p[1] * sc)
    S = {k: P(v) for k, v in flat.items()}
    cen = (sum(p[0] for p in S.values()) / len(S), sum(p[1] for p in S.values()) / len(S))
    parts, roles, fixed = [head], set(), []

    def role_of(d, default="base"):
        r = d.get("role", default)
        if r not in ROLE:
            raise SpecError(f"role 只能是 {sorted(ROLE)}，收到 {r!r}")
        roles.add(r) if r != "base" else None
        return r

    for s in spec.get("sectors") or []:
        r = role_of(s, "given")
        cx, cy = S[s["center"]]
        rr = num(s["r"]) * sc
        a0, a1 = math.radians(num(s.get("start", 0))), math.radians(num(s.get("end", 90)))
        x0, y0 = cx + rr * math.cos(a0), cy - rr * math.sin(a0)
        x1, y1 = cx + rr * math.cos(a1), cy - rr * math.sin(a1)
        large = 1 if (num(s.get("end", 90)) - num(s.get("start", 0))) % 360 > 180 else 0
        parts.append(f'<path d="M{cx:.1f} {cy:.1f} L{x0:.1f} {y0:.1f} A{rr:.1f} {rr:.1f} 0 {large} 0 {x1:.1f} {y1:.1f} Z" '
                     f'fill="{ROLE[r][0]}" fill-opacity="0.85" stroke="{INK}" stroke-width="1.2"/>')
    for g in spec.get("polygons") or []:
        r = role_of(g, "given")
        d = "M" + " L".join(f"{S[n][0]:.1f} {S[n][1]:.1f}" for n in g["points"]) + " Z"
        parts.append(f'<path d="{d}" fill="{ROLE[r][0]}" fill-opacity="{0.85 if r != "base" else 0.6}" '
                     f'stroke="none"/>')
    for c in spec.get("circles") or []:
        cx, cy = S[c["center"]]
        r = c.get("role")
        fill = f'fill="{ROLE[role_of(c)][0]}" fill-opacity="0.6"' if r else 'fill="none"'
        dash = ' stroke-dasharray="6 5"' if c.get("dashed") else ""
        parts.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{num(c["r"]) * sc:.1f}" {fill} stroke="{INK}" '
                     f'stroke-width="1.8"{dash}/>')
    for e in spec.get("ellipses") or []:
        cx, cy = S[e["center"]]
        rx, ry = num(e["rx"]) * sc, num(e["ry"]) * sc
        if e.get("back_dashed"):
            parts.append(f'<path d="M{cx - rx:.1f} {cy:.1f} A{rx:.1f} {ry:.1f} 0 0 1 {cx + rx:.1f} {cy:.1f}" fill="none" '
                         f'stroke="{INK}" stroke-width="1.4" stroke-dasharray="6 5"/>')
            parts.append(f'<path d="M{cx - rx:.1f} {cy:.1f} A{rx:.1f} {ry:.1f} 0 0 0 {cx + rx:.1f} {cy:.1f}" fill="none" '
                         f'stroke="{INK}" stroke-width="1.8"/>')
        else:
            parts.append(f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx:.1f}" ry="{ry:.1f}" fill="none" '
                         f'stroke="{INK}" stroke-width="1.8"/>')
    for g in spec.get("polygons") or []:
        d = "M" + " L".join(f"{S[n][0]:.1f} {S[n][1]:.1f}" for n in g["points"]) + " Z"
        parts.append(f'<path d="{d}" fill="none" stroke="{INK}" stroke-width="1.8" stroke-linejoin="round"/>')
    for s in spec.get("segments") or []:
        (x1, y1), (x2, y2) = S[s["from"]], S[s["to"]]
        dash = ' stroke-dasharray="6 5"' if s.get("dashed") else ""
        color = ROLE["key"][0] if s.get("role") == "key" else INK
        if s.get("role") == "key":
            roles.add("key")
        parts.append(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{color}" '
                     f'stroke-width="{2.6 if s.get("role") == "key" else 1.8}"{dash}/>')
        if s.get("label"):
            mx, my = (x1 + x2) / 2, (y1 + y2) / 2
            nx, ny = -(y2 - y1), x2 - x1
            nl = math.hypot(nx, ny) or 1
            nx, ny = nx / nl, ny / nl
            if (mx + nx - cen[0]) ** 2 + (my + ny - cen[1]) ** 2 < (mx - cen[0]) ** 2 + (my - cen[1]) ** 2:
                nx, ny = -nx, -ny
            off = 12 + text_width(s["label"], 13) / 2 * abs(nx)
            parts.append(svg_text(mx + nx * off, my + ny * 14, s["label"], 13, 700, INK_SOFT))
            fixed.append(text_box(mx + nx * off, my + ny * 14, s["label"], 13))
    for a in spec.get("angles") or []:
        (ox_, oy_), (ax, ay), (bx, by) = S[a["at"]], S[a["from"]], S[a["to"]]
        ua, ub = math.atan2(ay - oy_, ax - ox_), math.atan2(by - oy_, bx - ox_)
        if a.get("right"):
            q = 13
            p1 = (ox_ + q * math.cos(ua), oy_ + q * math.sin(ua))
            p2 = (ox_ + q * math.cos(ub), oy_ + q * math.sin(ub))
            p3 = (p1[0] + p2[0] - ox_, p1[1] + p2[1] - oy_)
            parts.append(f'<path d="M{p1[0]:.1f} {p1[1]:.1f} L{p3[0]:.1f} {p3[1]:.1f} L{p2[0]:.1f} {p2[1]:.1f}" '
                         f'fill="none" stroke="{INK}" stroke-width="1.3"/>')
            continue
        rr = 22
        d = (ub - ua + math.pi) % (2 * math.pi) - math.pi
        x0, y0 = ox_ + rr * math.cos(ua), oy_ + rr * math.sin(ua)
        x1, y1 = ox_ + rr * math.cos(ua + d), oy_ + rr * math.sin(ua + d)
        parts.append(f'<path d="M{x0:.1f} {y0:.1f} A{rr} {rr} 0 0 {1 if d > 0 else 0} {x1:.1f} {y1:.1f}" '
                     f'fill="none" stroke="{ROLE["key"][0]}" stroke-width="2"/>')
        if a.get("label"):
            mid = ua + d / 2
            parts.append(svg_text(ox_ + 40 * math.cos(mid), oy_ + 40 * math.sin(mid), a["label"], 13, 700, INK_SOFT))
            fixed.append(text_box(ox_ + 40 * math.cos(mid), oy_ + 40 * math.sin(mid), a["label"], 13))
    for g in spec.get("polygons") or []:
        if g.get("label"):
            gx = sum(S[n][0] for n in g["points"]) / len(g["points"])
            gy = sum(S[n][1] for n in g["points"]) / len(g["points"])
            r = g.get("role", "given")
            parts.append(svg_text(gx, gy, g["label"], 14, 700, ROLE[r][1]))
            fixed.append(text_box(gx, gy, g["label"], 14))
    for c in (spec.get("circles") or []) + (spec.get("sectors") or []):
        if c.get("label"):
            cx, cy = S[c["center"]]
            parts.append(svg_text(cx, cy + 18, c["label"], 13, 700, INK_SOFT))
            fixed.append(text_box(cx, cy + 18, c["label"], 13))
    for t in spec.get("texts") or []:
        at = t.get("at")
        if not (isinstance(at, list) and len(at) in (2, 3)):
            raise SpecError("texts[].at 要写成坐标 [x, y]（立体写 [x, y, z]）")
        x, y = P(proj([float(c) for c in at] + ([0.0] if len(at) == 2 else [])))
        label = t.get("text", "")
        w = text_width(label, 13) + 12
        parts.append(f'<rect x="{x - w / 2:.1f}" y="{y - 11:.1f}" width="{w:.1f}" height="22" rx="6" '
                     f'fill="{PAPER}" fill-opacity="0.9"/>')
        parts.append(svg_text(x, y, label, 13, 700, INK))
        fixed.append(text_box(x, y, label, 13))
    hidden = set(spec.get("hide_labels") or [])
    for name, (x, y) in S.items():
        parts.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.6" fill="{INK}"/>')
        if name in hidden:
            continue
        base = math.atan2(y - cen[1], x - cen[0]) if (x, y) != cen else -math.pi / 2
        spots = [(base + math.radians(t), d) for d in (16, 24) for t in (0, 30, -30, 60, -60, 90, -90, 135, -135, 180)]
        for ang, d in spots:
            px, py = x + d * math.cos(ang), y + d * math.sin(ang)
            bx = text_box(px, py, name, 15)
            if bx[0] >= 4 and bx[2] <= width - 4 and not any(clash(bx, b, 2) for b in fixed):
                break
        else:
            px, py = x + 16 * math.cos(base), y + 16 * math.sin(base)
            bx = text_box(px, py, name, 15)
        fixed.append(bx)
        parts.append(svg_text(px, py, name, 15, 700, INK))
    return finish(spec, parts, roles, width, oy - min(ys) * sc + 46)


# ---------------- pie 饼图（占比、比例构成） ----------------
PIE_COLORS = ["#c9794a", "#dfb86a", "#9a7346", "#8aa36f", "#6f8aa3", "#a36f8a", "#7a9a5c", "#b0894f",
              "#5c7a9a", "#a37f4f"]


def draw_pie(spec):
    segs = spec.get("segments") or []
    if not segs:
        raise SpecError("pie 需要 segments：[{label, value, role}]")
    vals = []
    for i, s in enumerate(segs):
        v = num(s.get("value"))
        if v is None or v < 0:
            raise SpecError(f"segments[{i}] 的 value 必须是非负数字")
        role = s.get("role", "base")
        if role not in ROLE:
            raise SpecError(f"segments[{i}] 的 role 只能是 {sorted(ROLE)}，收到 {role!r}")
        vals.append((str(s.get("label", f"第{i+1}项")), v, role))
    total = num(spec.get("total"))
    if total is None:
        total = sum(v for _, v, _ in vals)
    if total <= 0:
        raise SpecError("pie 的总量必须 > 0")
    if spec.get("verify", True) and not math.isclose(sum(v for _, v, _ in vals), total, abs_tol=1e-6):
        raise SpecError(f"各段合计 {fmt(sum(v for _, v, _ in vals))} ≠ 总量 {fmt(total)}")
    width = 760
    head, top = header(spec, width)
    cx, cy, r = width / 2, top + 150, 128
    parts, roles = [head], set()
    show_pct = spec.get("show_pct", True)
    show_value = spec.get("show_value", False)
    start = -90.0
    for i, (label, v, role) in enumerate(vals):
        frac = v / total
        a0, a1 = start, start + frac * 360
        if role != "base":
            roles.add(role)
            fill, tcol = ROLE[role]
        else:
            fill, tcol = PIE_COLORS[i % len(PIE_COLORS)], INK
        if frac > 0.999:
            parts.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="{fill}" '
                         f'fill-opacity="0.9" stroke="{INK}" stroke-width="1.2"/>')
        else:
            large = 1 if (a1 - a0) > 180 else 0
            rad0, rad1 = math.radians(a0), math.radians(a1)
            x0, y0 = cx + r * math.cos(rad0), cy + r * math.sin(rad0)
            x1, y1 = cx + r * math.cos(rad1), cy + r * math.sin(rad1)
            parts.append(f'<path d="M{cx:.1f} {cy:.1f} L{x0:.1f} {y0:.1f} A{r:.1f} {r:.1f} 0 {large} 1 '
                         f'{x1:.1f} {y1:.1f} Z" fill="{fill}" fill-opacity="0.9" stroke="{INK}" '
                         f'stroke-width="1.2"/>')
        mid = math.radians((a0 + a1) / 2)
        mx, my = cx + r * 0.62 * math.cos(mid), cy + r * 0.62 * math.sin(mid)
        txt = label
        if show_pct:
            pct = frac * 100
            txt += f" {pct:.0f}%" if pct >= 0.1 else f" {pct:.1f}%"
        if show_value:
            txt += f" ({fmt(v)})"
        if frac >= 0.07:
            parts.append(svg_text(mx, my, txt, 13, 700, tcol))
        else:
            lx, ly = cx + (r + 22) * math.cos(mid), cy + (r + 22) * math.sin(mid)
            parts.append(f'<line x1="{mx:.1f}" y1="{my:.1f}" x2="{lx:.1f}" y2="{ly:.1f}" '
                         f'stroke="{LINE}" stroke-width="1"/>')
            anchor = "middle" if abs(math.cos(mid)) < 0.3 else ("start" if math.cos(mid) > 0 else "end")
            parts.append(svg_text(lx, ly, txt, 12, 500, INK, anchor))
        start = a1
    if spec.get("center"):
        parts.append(svg_text(cx, cy, spec["center"], 15, 700, INK_SOFT))
    y = cy + r + 24
    leg, y = legend(roles if spec.get("legend", True) else set(), width, y)
    foot, y = footer(spec, width, y)
    return wrap(width, y + 6, "".join(parts) + leg + foot)


# ---------------- canvas 自由画布（任意结构，严师随手画） ----------------
CANVAS_KINDS = {"box", "text", "line", "ellipse", "polygon", "arc", "rows", "dim", "hatch", "symbol"}


def canvas_bbox(e):
    """画布元素的包围盒（虚拟坐标）。"""
    if e["kind"] == "box":
        return (e["x"], e["y"], e["x"] + e["w"], e["y"] + e["h"])
    if e["kind"] == "text":
        return text_box(e["at"][0], e["at"][1], e["text"], e["size"], e["anchor"])
    if e["kind"] == "line":
        f, t = e["from"], e["to"]
        b = (min(f[0], t[0]), min(f[1], t[1]), max(f[0], t[0]), max(f[1], t[1]))
        if e["label"]:
            lb = text_box((f[0] + t[0]) / 2, (f[1] + t[1]) / 2 - 10, e["label"], 12)
            b = (min(b[0], lb[0]), min(b[1], lb[1]), max(b[2], lb[2]), max(b[3], lb[3]))
        return b
    if e["kind"] == "ellipse":
        return (e["cx"] - e["rx"], e["cy"] - e["ry"], e["cx"] + e["rx"], e["cy"] + e["ry"])
    if e["kind"] == "polygon":
        xs = [p[0] for p in e["points"]]
        ys = [p[1] for p in e["points"]]
        return (min(xs), min(ys), max(xs), max(ys))
    if e["kind"] == "arc":
        pts = canvas_arc_pts(e)
        xs = [e["cx"]] + [p[0] for p in pts]
        ys = [e["cy"]] + [p[1] for p in pts]
        return (min(xs), min(ys), max(xs), max(ys))
    if e["kind"] == "rows":
        # 每一行 cell_w*个数 + 行内 gap，行高 cell_h + 行间 gap_v；取所有行的最大宽度
        x, y = e["x"], e["y"]
        max_w, cur_y = 0.0, y
        for r in e["rows"]:
            cw, ch, gap, gap_v, cells = r
            w = len(cells) * cw + max(len(cells) - 1, 0) * gap
            max_w = max(max_w, w)
            cur_y += ch + gap_v
        return (x, y, x + max_w, cur_y - e["rows"][-1][3] if e["rows"] else y)
    if e["kind"] == "dim":
        f, t = e["from"], e["to"]
        b = (min(f[0], t[0]), min(f[1], t[1]), max(f[0], t[0]), max(f[1], t[1]))
        if e["label"]:
            lb = text_box((f[0] + t[0]) / 2, (f[1] + t[1]) / 2 - 14, e["label"], 13)
            b = (min(b[0], lb[0]), min(b[1], lb[1]), max(b[2], lb[2]), max(b[3], lb[3]))
        return b
    if e["kind"] == "hatch":
        x, y, w, h = e["rect"]
        return (x, y, x + w, y + h)
    if e["kind"] == "symbol":
        x, y = e["at"]
        r = 26 * e["scale"]
        return (x - r, y - r, x + r, y + r)
    return (0, 0, 0, 0)


def canvas_arc_pts(e):
    a0, a1 = math.radians(e["start"]), math.radians(e["end"])
    n = 24
    return [(e["cx"] + e["r"] * math.cos(a0 + (a1 - a0) * i / n),
             e["cy"] + e["r"] * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def parse_canvas_elem(e, i):
    if not isinstance(e, dict):
        raise SpecError(f"elements[{i}] 要写成对象 {{kind, ...}}")
    kind = e.get("kind")
    if kind not in CANVAS_KINDS:
        raise SpecError(f"elements[{i}] 的 kind 只能是 {sorted(CANVAS_KINDS)}，收到 {kind!r}")
    role = e.get("role", "base")
    if role not in ROLE:
        raise SpecError(f"elements[{i}] 的 role 只能是 {sorted(ROLE)}，收到 {role!r}")
    xy = lambda v: (isinstance(v, list) and len(v) == 2 and all(num(c) is not None for c in v))
    if kind == "box":
        x, y, w, h = num(e.get("x")), num(e.get("y")), num(e.get("w")), num(e.get("h"))
        if None in (x, y, w, h) or w <= 0 or h <= 0:
            raise SpecError(f"elements[{i}] box 需要正数 x/y/w/h")
        el = {"kind": "box", "x": x, "y": y, "w": w, "h": h, "text": str(e.get("text", "")),
              "role": role, "size": num(e.get("size")) or 14, "rx": num(e.get("rx")) or 8}
    elif kind == "text":
        if not xy(e.get("at")):
            raise SpecError(f"elements[{i}] text 的 at 写成 [x, y]")
        color = e.get("color")
        if color is not None and not re.fullmatch(r"#[0-9a-fA-F]{6}", str(color)):
            raise SpecError(f"elements[{i}] text 的 color 写十六进制色值如 #6b5428")
        el = {"kind": "text", "at": [num(e["at"][0]), num(e["at"][1])], "text": str(e.get("text", "")),
              "size": num(e.get("size")) or 14, "weight": num(e.get("weight")) or 500,
              "role": role, "color": color, "anchor": e.get("anchor", "middle")}
        if el["anchor"] not in ("middle", "start", "end"):
            raise SpecError(f"elements[{i}] text 的 anchor 只能是 middle/start/end")
    elif kind == "line":
        if not xy(e.get("from")) or not xy(e.get("to")):
            raise SpecError(f"elements[{i}] line 的 from/to 写成 [x, y]")
        arrow = e.get("arrow", True)
        if arrow not in (True, False, "end", "both", "start"):
            raise SpecError(f"elements[{i}] line 的 arrow 写 true/false/\"end\"/\"both\"/\"start\"")
        el = {"kind": "line", "from": [num(e["from"][0]), num(e["from"][1])],
              "to": [num(e["to"][0]), num(e["to"][1])], "label": str(e.get("label", "")),
              "role": role, "dashed": bool(e.get("dashed")), "arrow": arrow,
              "width": num(e.get("width")) or 1.6}
    elif kind == "ellipse":
        cx, cy = num(e.get("cx")), num(e.get("cy"))
        rx, ry = num(e.get("rx")), num(e.get("ry"))
        if e.get("r") is not None:
            rx = ry = num(e["r"])
        if None in (cx, cy, rx, ry) or rx <= 0 or ry <= 0:
            raise SpecError(f"elements[{i}] ellipse 需要 cx/cy 和正数 rx/ry（或 r）")
        el = {"kind": "ellipse", "cx": cx, "cy": cy, "rx": rx, "ry": ry,
              "text": str(e.get("text", "")), "role": role, "size": num(e.get("size")) or 14}
    elif kind == "polygon":
        pts = e.get("points")
        if not (isinstance(pts, list) and len(pts) >= 3 and all(xy(p) for p in pts)):
            raise SpecError(f"elements[{i}] polygon 的 points 写 >= 3 个 [x, y]")
        el = {"kind": "polygon", "points": [[num(p[0]), num(p[1])] for p in pts],
              "label": str(e.get("label", "")), "role": role, "size": num(e.get("size")) or 14,
              "dashed": bool(e.get("dashed"))}
    elif kind == "arc":
        cx, cy, r = num(e.get("cx")), num(e.get("cy")), num(e.get("r"))
        start, end = num(e.get("start", 0)), num(e.get("end", 90))
        if None in (cx, cy, r) or r <= 0 or None in (start, end):
            raise SpecError(f"elements[{i}] arc 需要 cx/cy/正数 r 和数字 start/end（角度）")
        el = {"kind": "arc", "cx": cx, "cy": cy, "r": r, "start": start, "end": end,
              "label": str(e.get("label", "")), "role": role, "arrow": bool(e.get("arrow")),
              "dashed": bool(e.get("dashed"))}
    elif kind == "rows":
        # 声明式排布：区域左上角 + 每行{cell_w,cell_h,gap,gap_v,cells}，坐标自动算
        x, y = num(e.get("x")), num(e.get("y"))
        if None in (x, y):
            raise SpecError(f"elements[{i}] rows 需要数字 x/y（排布区域左上角）")
        raw_rows = e.get("rows")
        if not (isinstance(raw_rows, list) and 1 <= len(raw_rows) <= 20):
            raise SpecError(f"elements[{i}] rows 需要 1~20 行：[{{cell_w, cell_h, gap, gap_v, cells}}]")
        rows = []
        for ri, r in enumerate(raw_rows):
            cw, ch = num(r.get("cell_w")), num(r.get("cell_h"))
            if None in (cw, ch) or cw <= 0 or ch <= 0:
                raise SpecError(f"elements[{i}].rows[{ri}] 需要正数 cell_w / cell_h")
            gap = num(r.get("gap")) or 0
            gap_v = num(r.get("gap_v")) or 0
            if gap < 0 or gap_v < 0:
                raise SpecError(f"elements[{i}].rows[{ri}] gap / gap_v 不能为负")
            cells = r.get("cells")
            if not (isinstance(cells, list) and 1 <= len(cells) <= 60):
                raise SpecError(f"elements[{i}].rows[{ri}] cells 需要 1~60 个")
            rows.append((cw, ch, gap, gap_v, [item(c, f"elements[{i}].rows[{ri}].cells") for c in cells]))
        el = {"kind": "rows", "x": x, "y": y, "rows": rows, "role": role}
    elif kind == "dim":
        # 尺寸标注线：from/to 两点间画箭头+数值+单位，label 自动放中间
        f, t = e.get("from"), e.get("to")
        if not xy(f) or not xy(t):
            raise SpecError(f"elements[{i}] dim 的 from/to 写成 [x, y]")
        if f == t:
            raise SpecError(f"elements[{i}] dim 的 from 和 to 不能相同")
        label = str(e.get("label", ""))
        unit = str(e.get("unit", ""))
        if label and unit:
            label = f"{label} {unit}"
        elif not label and unit:
            label = unit
        el = {"kind": "dim", "from": [num(f[0]), num(f[1])], "to": [num(t[0]), num(t[1])],
              "label": label, "role": role, "width": num(e.get("width")) or 1.6}
    elif kind == "hatch":
        # 纹理填充：rect 区域内画斜线/点阵/波浪，用于区分钢板方向、余料、水面等
        r = e.get("rect")
        if not (isinstance(r, list) and len(r) == 4 and all(num(c) is not None for c in r)):
            raise SpecError(f"elements[{i}] hatch 的 rect 写成 [x, y, w, h]")
        if num(r[2]) <= 0 or num(r[3]) <= 0:
            raise SpecError(f"elements[{i}] hatch 的 w/h 必须 > 0")
        style = e.get("style", "lines")
        if style not in ("lines", "dots", "waves"):
            raise SpecError(f"elements[{i}] hatch 的 style 只能是 lines / dots / waves")
        spacing = num(e.get("spacing")) or 12
        if spacing <= 0:
            raise SpecError(f"elements[{i}] hatch 的 spacing 必须 > 0")
        el = {"kind": "hatch", "rect": [num(c) for c in r], "style": style, "spacing": spacing,
              "color": e.get("color"), "role": role}
    else:  # symbol
        # 场景符号：车/人/旗/波浪，让示意更接近真实物体
        if not xy(e.get("at")):
            raise SpecError(f"elements[{i}] symbol 的 at 写成 [x, y]")
        st = e.get("type")
        if st not in ("car", "person", "flag", "wave"):
            raise SpecError(f"elements[{i}] symbol 的 type 只能是 car / person / flag / wave")
        scale = num(e.get("scale")) or 1
        if scale <= 0:
            raise SpecError(f"elements[{i}] symbol 的 scale 必须 > 0")
        el = {"kind": "symbol", "at": [num(e["at"][0]), num(e["at"][1])], "type": st, "scale": scale,
              "role": role}
    return el, canvas_bbox(el)


def draw_canvas(spec):
    elems = spec.get("elements") or []
    if not elems:
        raise SpecError("canvas 需要 elements：[{kind, ...}]；kind 有 box/text/line/ellipse/polygon/arc")
    width = num(spec.get("width")) or 760
    if not width or not 400 <= width <= 1200:
        raise SpecError("canvas 的 width 写在 400~1200 之间（默认 760）")
    parsed = [parse_canvas_elem(e, i) for i, e in enumerate(elems)]
    minx = min(b[0] for _, b in parsed)
    miny = min(b[1] for _, b in parsed)
    bw = max(max(b[2] for _, b in parsed) - minx, 1e-9)
    bh = max(max(b[3] for _, b in parsed) - miny, 1e-9)
    scale = min(1.0, (width - 48) / bw)
    if bh * scale > 1400:
        scale = min(scale, 1400 / bh)
    head, top = header(spec, width)
    parts, roles = [head, ARROW_DEF], set()
    cy0 = top + 6
    T = lambda x, y: ((width - bw * scale) / 2 + (x - minx) * scale, cy0 + (y - miny) * scale)
    tsize = lambda s: max(9, s * scale)
    for idx, (el, _) in enumerate(parsed):
        k = el["kind"]
        if k == "box":
            x0, y0 = T(el["x"], el["y"])
            x1, y1 = T(el["x"] + el["w"], el["y"] + el["h"])
            roles.add(el["role"]) if el["role"] != "base" else None
            parts.append(box(x0, y0, x1 - x0, y1 - y0, el["role"], rx=el["rx"] * scale))
            if el["text"]:
                parts.append(svg_text((x0 + x1) / 2, (y0 + y1) / 2, el["text"], tsize(el["size"]),
                                      700 if el["role"] != "base" else 500, ROLE[el["role"]][1]))
        elif k == "text":
            x, y = T(*el["at"])
            color = ROLE[el["role"]][1] if el["role"] != "base" else (el["color"] or INK)
            roles.add(el["role"]) if el["role"] != "base" else None
            parts.append(svg_text(x, y, el["text"], tsize(el["size"]), el["weight"], color, el["anchor"]))
        elif k == "line":
            (x0, y0), (x1, y1) = T(*el["from"]), T(*el["to"])
            dash = ' stroke-dasharray="6 5"' if el["dashed"] else ""
            stroke = ROLE[el["role"]][0] if el["role"] != "base" else INK_SOFT
            sw = (el["width"] + 1) * scale if el["role"] != "base" else el["width"] * scale
            roles.add(el["role"]) if el["role"] != "base" else None
            mark = ""
            if el["arrow"] in (True, "end", "both"):
                mark += ' marker-end="url(#ah)"'
            if el["arrow"] in ("both", "start"):
                mark += ' marker-start="url(#ah)"'
            parts.append(f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" '
                         f'stroke="{stroke}" stroke-width="{sw:.1f}"{dash}{mark}/>')
            if el["label"]:
                parts.append(svg_text((x0 + x1) / 2, (y0 + y1) / 2 - 12, el["label"], tsize(12), 500, INK_SOFT))
        elif k == "ellipse":
            cx, cy = T(el["cx"], el["cy"])
            rx, ry = el["rx"] * scale, el["ry"] * scale
            roles.add(el["role"]) if el["role"] != "base" else None
            parts.append(f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{rx:.1f}" ry="{ry:.1f}" '
                         f'fill="{ROLE[el["role"]][0]}" fill-opacity="{0.85 if el["role"] != "base" else 0.45}" '
                         f'stroke="{INK}" stroke-width="1.4"/>')
            if el["text"]:
                parts.append(svg_text(cx, cy, el["text"], tsize(el["size"]),
                                      700 if el["role"] != "base" else 500, ROLE[el["role"]][1]))
        elif k == "polygon":
            pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in (T(*p) for p in el["points"]))
            roles.add(el["role"]) if el["role"] != "base" else None
            dash = ' stroke-dasharray="6 5"' if el["dashed"] else ""
            parts.append(f'<polygon points="{pts}" fill="{ROLE[el["role"]][0]}" '
                         f'fill-opacity="{0.85 if el["role"] != "base" else 0.45}" '
                         f'stroke="{INK}" stroke-width="1.4"{dash}/>')
            if el["label"]:
                cx = sum(p[0] for p in el["points"]) / len(el["points"])
                cy = sum(p[1] for p in el["points"]) / len(el["points"])
                x, y = T(cx, cy)
                parts.append(svg_text(x, y, el["label"], tsize(el["size"]), 700, ROLE[el["role"]][1]))
        elif k == "arc":
            cx, cy = T(el["cx"], el["cy"])
            r = el["r"] * scale
            a0, a1 = math.radians(el["start"]), math.radians(el["end"])
            x0, y0 = cx + r * math.cos(a0), cy + r * math.sin(a0)
            x1, y1 = cx + r * math.cos(a1), cy + r * math.sin(a1)
            span = (el["end"] - el["start"]) % 360 or 360
            large = 1 if span > 180 else 0
            sweep = 1 if el["end"] >= el["start"] else 0
            dash = ' stroke-dasharray="6 5"' if el["dashed"] else ""
            mark = ' marker-end="url(#ah)"' if el["arrow"] else ""
            roles.add(el["role"]) if el["role"] != "base" else None
            parts.append(f'<path d="M{x0:.1f} {y0:.1f} A{r:.1f} {r:.1f} 0 {large} {sweep} {x1:.1f} {y1:.1f}" '
                         f'fill="none" stroke="{ROLE[el["role"]][0] if el["role"] != "base" else INK_SOFT}" '
                         f'stroke-width="{2.4 if el["role"] != "base" else 1.6}"{dash}{mark}/>')
            if el["label"]:
                mid = math.radians((el["start"] + el["end"]) / 2)
                parts.append(svg_text(cx + (r + 14) * math.cos(mid), cy + (r + 14) * math.sin(mid),
                                      el["label"], tsize(12), 500, INK_SOFT))
        elif k == "rows":
            # 声明式排布：每行从左到右放 cell_w×cell_h 的格子，行内/行间间隔自动算坐标
            cur_y = el["y"]
            for cw, ch, gap, gap_v, cells in el["rows"]:
                cur_x = el["x"]
                for text, crole in cells:
                    x0, y0 = T(cur_x, cur_y)
                    x1, y1 = T(cur_x + cw, cur_y + ch)
                    roles.add(crole) if crole != "base" else None
                    parts.append(box(x0, y0, x1 - x0, y1 - y0, crole, rx=0))
                    if text:
                        parts.append(svg_text((x0 + x1) / 2, (y0 + y1) / 2, text, tsize(12),
                                              700 if crole != "base" else 500, ROLE[crole][1]))
                    cur_x += cw + gap
                cur_y += ch + gap_v
        elif k == "dim":
            # 尺寸标注线：两端短竖线 + 主线 + 中间数值，label 自动放线中上方
            (x0, y0), (x1, y1) = T(*el["from"]), T(*el["to"])
            dx, dy = x1 - x0, y1 - y0
            ln = math.hypot(dx, dy) or 1
            nx, ny = -dy / ln, dx / ln
            off = 6 + (tsize(12) if el["label"] else 0) / 2
            mx, my = (x0 + x1) / 2, (y0 + y1) / 2
            parts.append(f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" '
                         f'stroke="{INK_SOFT}" stroke-width="{el["width"] * scale:.1f}"/>')
            for px, py in ((x0, y0), (x1, y1)):
                parts.append(f'<line x1="{px - nx * 5:.1f}" y1="{py - ny * 5:.1f}" '
                             f'x2="{px + nx * 5:.1f}" y2="{py + ny * 5:.1f}" '
                             f'stroke="{INK_SOFT}" stroke-width="{el["width"] * scale:.1f}"/>')
            if el["label"]:
                lx = mx + nx * off
                ly = my + ny * off
                parts.append(svg_text(lx, ly, el["label"], tsize(12), 600, INK_SOFT))
        elif k == "hatch":
            # 纹理填充：clip 到矩形，画斜线/点阵/波浪
            x0, y0 = T(el["rect"][0], el["rect"][1])
            x1, y1 = T(el["rect"][0] + el["rect"][2], el["rect"][1] + el["rect"][3])
            w, h = x1 - x0, y1 - y0
            cid = f"h{idx}"
            color = el["color"] or INK_SOFT
            roles.add(el["role"]) if el["role"] != "base" else None
            parts.append(f'<defs><clipPath id="{cid}"><rect x="{x0:.1f}" y="{y0:.1f}" '
                         f'width="{w:.1f}" height="{h:.1f}"/></clipPath></defs>')
            inner = []
            sp = max(el["spacing"] * scale, 3)
            if el["style"] == "lines":
                n = int((w + h) / sp) + 2
                for kk in range(n):
                    xa = x0 - h + kk * sp
                    inner.append(f'<line x1="{xa:.1f}" y1="{y1:.1f}" x2="{xa + h:.1f}" y2="{y0:.1f}" '
                                 f'stroke="{color}" stroke-width="1.1"/>')
            elif el["style"] == "dots":
                for yy in range(int(y0 - sp / 2), int(y1), int(sp)):
                    for xx in range(int(x0 - sp / 2), int(x1), int(sp)):
                        inner.append(f'<circle cx="{xx:.1f}" cy="{yy:.1f}" r="{max(sp * 0.12, 1):.1f}" '
                                     f'fill="{color}"/>')
            else:  # waves
                n = int(h / sp) + 1
                amp = sp * 0.22
                for kk in range(n):
                    yy = y0 + kk * sp + sp / 2
                    seg = int(w / (sp * 2)) + 1
                    d = f"M{x0:.1f} {yy:.1f} " + " ".join(
                        f"q{sp / 2:.1f} {amp:.1f} {sp:.1f} 0 t{sp:.1f} 0" for _ in range(seg))
                    inner.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.1"/>')
            parts.append(f'<g clip-path="url(#{cid})">{"".join(inner)}</g>')
        else:  # symbol
            x, y = T(*el["at"])
            s = el["scale"]
            roles.add(el["role"]) if el["role"] != "base" else None
            stroke = ROLE[el["role"]][0] if el["role"] != "base" else INK_SOFT
            if el["type"] == "car":
                parts.append(f'<rect x="{x - 20 * s:.1f}" y="{y - 8 * s:.1f}" width="{40 * s:.1f}" '
                             f'height="{16 * s:.1f}" rx="{3 * s:.1f}" fill="{ROLE[el["role"]][0] if el["role"] != "base" else FRAME}" '
                             f'stroke="{stroke}" stroke-width="1.4"/>')
                parts.append(f'<circle cx="{x - 12 * s:.1f}" cy="{y + 9 * s:.1f}" r="{3.5 * s:.1f}" fill="{INK}"/>')
                parts.append(f'<circle cx="{x + 12 * s:.1f}" cy="{y + 9 * s:.1f}" r="{3.5 * s:.1f}" fill="{INK}"/>')
            elif el["type"] == "person":
                parts.append(f'<circle cx="{x:.1f}" cy="{y - 10 * s:.1f}" r="{5 * s:.1f}" fill="none" '
                             f'stroke="{stroke}" stroke-width="1.4"/>')
                parts.append(f'<line x1="{x:.1f}" y1="{y - 4 * s:.1f}" x2="{x:.1f}" y2="{y + 12 * s:.1f}" '
                             f'stroke="{stroke}" stroke-width="1.4"/>')
                parts.append(f'<line x1="{x:.1f}" y1="{y:.1f}" x2="{x - 7 * s:.1f}" y2="{y + 5 * s:.1f}" '
                             f'stroke="{stroke}" stroke-width="1.4"/>')
                parts.append(f'<line x1="{x:.1f}" y1="{y:.1f}" x2="{x + 7 * s:.1f}" y2="{y + 5 * s:.1f}" '
                             f'stroke="{stroke}" stroke-width="1.4"/>')
            elif el["type"] == "flag":
                parts.append(f'<line x1="{x:.1f}" y1="{y - 16 * s:.1f}" x2="{x:.1f}" y2="{y + 10 * s:.1f}" '
                             f'stroke="{stroke}" stroke-width="1.6"/>')
                parts.append(f'<path d="M{x:.1f} {y - 16 * s:.1f} L{x + 14 * s:.1f} {y - 12 * s:.1f} '
                             f'L{x:.1f} {y - 7 * s:.1f} Z" fill="{ROLE["key"][0]}" stroke="{stroke}" stroke-width="1"/>')
            else:  # wave
                for kk in range(3):
                    yy = y - 6 * s + kk * 6 * s
                    parts.append(f'<path d="M{x - 16 * s:.1f} {yy:.1f} q{8 * s:.1f} {4 * s:.1f} '
                                 f'{16 * s:.1f} 0 t{16 * s:.1f} 0" fill="none" stroke="{stroke}" stroke-width="1.3"/>')
    y = cy0 + bh * scale + 10
    leg, y = legend(roles if spec.get("legend", True) else set(), width, y)
    foot, y = footer(spec, width, y)
    return wrap(width, y + 6, "".join(parts) + leg + foot)


TEMPLATES = {"geometry": draw_geometry, "venn2": draw_venn2, "venn3": draw_venn3, "bar": draw_bar, "line": draw_line,
             "slots": draw_slots, "tree": draw_tree, "chain": draw_chain, "circle": draw_circle,
             "cross": draw_cross, "grid": draw_grid, "gantt": draw_gantt, "pie": draw_pie, "canvas": draw_canvas}




TEXT_RE = re.compile(r'<text x="(-?[\d.]+)" y="(-?[\d.]+)" font-size="([\d.]+)" font-weight="\d+" fill="[^"]*" '
                     r'text-anchor="(\w+)" dominant-baseline="central">(.*?)</text>')


def layout_problems(svg):
    """出图前最后一道检查：任意两段文字叠在一起，或文字伸出画布左右边缘。"""
    width = float(re.search(r'viewBox="0 0 ([\d.]+) ', svg).group(1))
    items = [(text_box(float(m[1]), float(m[2]), unescape(m[5]), float(m[3]), m[4]), unescape(m[5]))
             for m in TEXT_RE.finditer(svg) if unescape(m[5]).strip()]
    problems = []
    for i, (a, ta) in enumerate(items):
        if a[0] < 0 or a[2] > width:
            problems.append(f"“{ta}”伸出了画布边缘")
        problems += [f"“{ta}”和“{tb}”叠在一起" for b, tb in items[i + 1:] if clash(a, b, -2)]
    return problems


def strings(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, dict):
        for x in v.values():
            yield from strings(x)
    elif isinstance(v, list):
        for x in v:
            yield from strings(x)


def render(spec):
    """规格 -> SVG 文本。数字对不上、文字重叠或出界都抛 SpecError，不出图。"""
    tpl = spec.get("template")
    bad = [m for s in strings(spec) for m in re.findall(r"[\u2070\u2074-\u209c]|\$|\\[a-zA-Z]+", s)]
    if bad:
        raise SpecError(f"图里的文字不渲染公式，发现 {sorted(set(bad))}：排列组合写成 A(4,2)、C(9,2)，"
                        "幂写 2^3 或 ²³，分数写 3/5，不要用上下标字符和 LaTeX")
    if tpl not in TEMPLATES:
        raise SpecError(f"template 只能是 {sorted(TEMPLATES)}，收到 {tpl!r}")
    svg = TEMPLATES[tpl](spec)
    problems = layout_problems(svg)
    if problems:
        raise SpecError("文字重叠或出界：" + "；".join(dict.fromkeys(problems[:4]))
                        + "。缩短文字、用 \\n 换行，或调整 row / ring / 位置后重画")
    return svg


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--spec-file", help="JSON 规格文件；不给则读标准输入")
    ap.add_argument("--slug", help="文件名关键词（英文/拼音），默认取模板名")
    args = ap.parse_args()
    try:
        raw = Path(args.spec_file).read_text("utf-8") if args.spec_file else sys.stdin.read()
        spec = json.loads(raw)
        tpl = spec.get("template")
        svg = render(spec)
    except (SpecError, json.JSONDecodeError, KeyError, TypeError, AttributeError) as exc:
        print(json.dumps({"ok": False, "errors": [str(exc)]}, ensure_ascii=False))
        sys.exit(1)
    slug = re.sub(r"[^a-z0-9-]+", "-", (args.slug or tpl).lower()).strip("-") or tpl
    day = datetime.now().strftime("%Y%m%d")
    name = f"{slug}-{hashlib.sha1(svg.encode()).hexdigest()[:8]}.svg"
    path = OUT_DIR / day / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(svg, "utf-8")
    url = f"{URL_PREFIX}/{day}/{name}"
    alt = (spec.get("title") or tpl).replace("]", "")
    print(json.dumps({"ok": True, "markdown": f"![{alt}]({url})", "url": url, "path": str(path)},
                     ensure_ascii=False))


if __name__ == "__main__":
    main()
