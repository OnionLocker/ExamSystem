"""平面试题的有限规则复算。只收图形条件，遍历选项，不收作者答案或解析。"""

from fractions import Fraction
from itertools import pairwise, permutations, product

from kaofa_probes import joins


def require(condition, message):
    if not condition:
        raise ValueError(message)


def crossed(line):
    """一条线段在横、纵开区间对应的 t 有正长度交集才穿格。多段取并集。"""
    cells = set()
    for (x, y), (u, v) in pairwise(line):
        require(x != u and y != v, "折线不能沿网格走")
        for i in range(min(x, u), max(x, u)):
            a, b = sorted(Fraction(k - x, u - x) for k in (i, i + 1))
            for j in range(min(y, v), max(y, v)):
                c, d = sorted(Fraction(k - y, v - y) for k in (j, j + 1))
                if max(a, c) < min(b, d):
                    cells.add((i, j))
    return len(cells)


def line_rules(rows):
    counts = [[crossed(tile) for tile in row] for row in rows]
    if len(counts) == 1:
        values = counts[0]
        if len({y - x for x, y in pairwise(values)}) == 1:
            return ["定值" if values[0] == values[1] else "等差"]
        if values[2:] == values[:-2]:
            return ["交替"]
        return []
    return [
        name
        for name, op in (
            ("求和", lambda a, b: a + b),
            ("作差", lambda a, b: abs(a - b)),
        )
        if all(op(a, b) == c for a, b, c in counts)
    ]


def track(tile):
    n = len(tile)
    rings = []
    for start in (0, 1):
        end = n - start - 1
        edge = range(start, end)
        path = (
            [(x, start) for x in edge]
            + [(end, y) for y in edge]
            + [(end + start - x, end) for x in edge]
            + [(start, end + start - y) for y in edge]
        )
        rings.append({i for i, (x, y) in enumerate(path) if tile[y][x] == "G"})
    require(sum(map(len, rings)) == sum(r.count("G") for r in tile), "中心不能放块")
    return rings


def motion_rules(rows):
    """每圈独立配对首两帧，允许同色交换，步长按圈长取模，含静止。"""
    n = len(rows[0][0])
    paths = []
    for depth, frames in enumerate(zip(*(track(tile) for tile in rows[0]))):
        period = 4 * (n - 1 - 2 * depth)
        initial = sorted(frames[0])
        require(1 <= len(initial) <= 4, "每圈限 1–4 块")
        if any(len(f) != len(initial) for f in frames):
            return []
        choices = []
        for next_frame in permutations(frames[1]):
            speed = [
                (b - a + period // 2) % period - period // 2
                for a, b in zip(initial, next_frame)
            ]
            if all(
                {(x + i * v) % period for x, v in zip(initial, speed)} == f
                for i, f in enumerate(frames)
            ):
                choices.append(list(zip(initial, speed)))
        if not choices:
            return []
        paths.append(choices)
    return paths


def overlay(a, b, x, y):
    out = []
    for i in range(8):
        left, right = a[(i - 2 * x) % 8], b[(i - 2 * y) % 8]
        if left != right and "." not in (left, right):
            return None
        out.append(right if left == "." else left)
    return "".join(out)


def rules(kind, rows):
    if kind == "lines":
        return line_rules(rows)
    if kind == "motion":
        return motion_rules(rows)
    if kind == "join":
        return ["保向保色无重叠"] if all(joins(*row) for row in rows) else []
    if kind == "turn":
        return [
            (x * 90, y * 90)
            for x, y in product(range(4), repeat=2)
            if all(overlay(a, b, x, y) == c for a, b, c in rows)
        ]
    raise ValueError("未知考法")


def solve(kind, rows, options):
    require(
        len(options) == 4 and all(opt is not None for opt in options), "须有四个选项"
    )
    require(sum(row.count(None) for row in rows) == 1, "问号数错误")
    matches = {}
    for letter, opt in zip("ABCD", options):
        filled = [[opt if x is None else x for x in row] for row in rows]
        evidence = rules(kind, filled)
        if evidence:
            matches[letter] = evidence
    verdict = {"matches": matches}
    if kind == "lines":
        verdict["counts"] = [
            [crossed(t) if t else None for t in row] for row in rows + [options]
        ]
    if kind == "motion":
        verdict["tracks"] = [
            [list(map(sorted, track(t))) if t else None for t in row]
            for row in rows + [options]
        ]
    return verdict


def unique(verdict):
    matches = verdict["matches"]
    require(len(matches) == 1, f"规则范围内非唯一解 {list(matches)}")
    return next(iter(matches))
