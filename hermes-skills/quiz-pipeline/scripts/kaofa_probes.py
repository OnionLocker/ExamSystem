"""带图考法实验。只验证人工从原图提取的条件，不生成、签收或发布练习。"""
from __future__ import annotations

from fractions import Fraction
from itertools import combinations, product


def _grid(rows):
    if not rows or not rows[0] or any(len(row) != len(rows[0]) or set(row) - set(".WG") for row in rows):
        raise ValueError("矩形网格只用 . 表示空位、W 表示白色、G 表示灰色")
    cells = {(x, y): c for y, row in enumerate(rows) for x, c in enumerate(row) if c != "."}
    if not cells:
        raise ValueError("不能是空图")
    return cells


def _connected(cells):
    """只有共享整条边或整面的格子相连，不计对角接触。"""
    todo, seen = [next(iter(cells))], set()
    while todo:
        cell = todo.pop()
        if cell in seen:
            continue
        seen.add(cell)
        for i, val in enumerate(cell):
            for step in (-1, 1):
                other = (*cell[:i], val + step, *cell[i+1:])
                if other in cells and other not in seen:
                    todo.append(other)
    return len(seen) == len(cells)


def _normalize(cells):
    x0 = min(x for x, _ in cells)
    y0 = min(y for _, y in cells)
    return {(x-x0, y-y0): c for (x, y), c in cells.items()}


def joins(first, second, target):
    """ref:white-join。枚举第一块的平移，剩余区域必须与第二块逐格同色全等。"""
    a, b, out = map(_grid, (first, second, target))
    if len(a) + len(b) != len(out) or not all(map(_connected, (a, b, out))):
        return False
    x0, y0 = next(iter(a))
    for x1, y1 in out:
        placed = {(x+x1-x0, y+y1-y0): c for (x, y), c in a.items()}
        if placed.items() <= out.items():
            rest = {pos: c for pos, c in out.items() if pos not in placed}
            if _normalize(rest) == _normalize(b):
                return True
    return False


def _layers(front, left, z):
    # x 从左到右，y 从前到后。人在左侧观察，画面左边对应物体后方。
    xs = [x for x, c in enumerate(front) if c != "."]
    ys = [y for y, c in enumerate(left[::-1]) if c != "."]
    sites = list(product(xs, ys))
    if not sites:
        return
    for size in range(max(len(xs), len(ys)), len(sites)+1):
        for subset in combinations(sites, size):
            if len({x for x, _ in subset}) != len(xs) or len({y for _, y in subset}) != len(ys):
                continue
            # 每条视线只约束最近的一格。若同一块可从两面看到，颜色必须一致。
            visible = {(x, min(j for i, j in subset if x == i)): front[x] for x in xs}
            side = {(min(i for i, j in subset if j == y), y): left[-1-y] for y in ys}
            if any(pos in visible and visible[pos] != c for pos, c in side.items()):
                continue
            visible.update(side)
            yield {(x, y, z): visible.get((x, y), "W") for x, y in subset}


def minimum_blocks(front, left):
    """ref:colored-min。上到下输入两幅视图，在至多 3×3×3 的有限空间内给出最小连通构造。"""
    if len(front) != len(left) or len(front) > 3 or any(len(row) > 3 for row in (*front, *left)):
        raise ValueError("实验限同高且每轴不超过 3 格")
    _grid(front)
    _grid(left)
    layers = [list(_layers(f, l, z)) for z, (f, l) in enumerate(zip(reversed(front), reversed(left)))]
    if not all(layers):
        raise ValueError("视图颜色或空位矛盾")
    best = None
    for stack in product(*layers):
        if best and sum(map(len, stack)) >= len(best):
            continue
        if any(not any((x, y, z+1) in upper for x, y, z in lower) for lower, upper in zip(stack, stack[1:])):
            continue
        cells = {p: c for layer in stack for p, c in layer.items()}
        if _connected(cells):
            best = cells
    if not best:
        raise ValueError("两幅视图没有整面连通的构造")
    return best


def relative_density(initial, cup, loaded, sunk):
    """ref:displacement。空杯和载物杯漂浮，取出杯后金属块直接沉没，水量不变。"""
    initial, cup, loaded, sunk = (Fraction(str(x)) for x in (initial, cup, loaded, sunk))
    if not (0 < initial < cup < loaded and initial < sunk and loaded - cup > sunk - initial):
        raise ValueError("读数不符合漂浮增载和金属块沉底条件")
    return (loaded - cup) / (sunk - initial)
