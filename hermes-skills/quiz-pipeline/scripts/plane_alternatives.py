"""对六图分类检查容易遗漏的三三分法。命中是复查线索，不自动等同于歧义。"""

from itertools import product


def grid_features(cells, side):
    """方格按左上角零基坐标取点，连通性以共边为准。"""
    all_cells = set(product(range(side), repeat=2))
    black = set(map(tuple, cells))
    if not black <= all_cells:
        raise ValueError("黑格越界")
    last = side - 1
    boundary = {(x, y) for x, y in all_cells if x in (0, last) or y in (0, last)}

    def neighbors(p):
        x, y = p
        return {(x - 1, y), (x, y - 1), (x + 1, y), (x, y + 1)}

    stats = {}
    for label, color in (("黑", black), ("白", all_cells - black)):
        sizes = []
        todo = set(color)
        holes = 0
        while todo:
            stack = [todo.pop()]
            seen = set()
            while stack:
                p = stack.pop()
                seen.add(p)
                other = neighbors(p) & todo
                todo -= other
                stack.extend(other)
            sizes.append(len(seen))
            holes += int(not (seen & boundary))
        shared = sum(len(color & neighbors(p)) for p in color) // 2
        values = {
            "分量有等大": int(len(set(sizes)) < len(sizes)),
            "分量等大": int(len(set(sizes)) == 1),
            "格数": len(color),
            "孤立格": sizes.count(1),
            "分量": len(sizes),
            "最大分量": max(sizes, default=0),
            "封闭分量": holes,
            "共边对数": shared,
            "周长": 4 * len(color) - 2 * shared,
            "边框格": len(color & boundary),
            "占角数": sum(x in (0, last) and y in (0, last) for x, y in color),
            "实心方阵": sum(
                {(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)} <= color
                for x, y in color
            ),
        }
        for axis, name in enumerate("列行"):
            counts = [sum(p[axis] == i for p in color) for i in range(side)]
            values[name + "首个"] = counts[0]
            values[name + "末个"] = counts[-1]
            values[name + "最多"] = max(counts)
            values[name + "最少"] = min(counts)
            values[name + "全满"] = counts.count(side)
            values[name + "奇数"] = sum(v % 2 for v in counts)
            values[name + "不同长度"] = len(set(counts))
        lengths = []
        for dx, dy in ((0, 1), (1, 0)):
            high = 0
            for x, y in color:
                distance = 1
                while (x + distance * dx, y + distance * dy) in color:
                    distance += 1
                high = max(distance, high)
            lengths.append(high)
        values.update(
            {"纵连": lengths[0], "横连": lengths[1], "最长直连": max(lengths)}
        )
        stats.update({label + k: v for k, v in values.items()})
    diagonal = sum(x == y for x, y in black)
    other = sum(x + y == last for x, y in black)
    stats.update(
        {
            "主对角线": diagonal,
            "副对角线": other,
            "对角线总数": diagonal + other,
            "对角线同数": int(diagonal == other),
            "行列逐项同数": int(
                all(
                    sum(x == i for x, y in black) == sum(y == i for x, y in black)
                    for i in range(side)
                )
            ),
            "转90度": int({(last - y, x) for x, y in black} == black),
            "转180度": int({(last - x, last - y) for x, y in black} == black),
            "轴对称": int(
                any(
                    {
                        coords[i]
                        for coords in [
                            ((last - x, y), (x, last - y), (y, x), (last - y, last - x))
                            for x, y in black
                        ]
                    }
                    == black
                    for i in range(4)
                )
            ),
        }
    )
    for name, count in list(stats.items()):
        if name.startswith(("黑", "白")):
            stats[name + "奇偶"] = count % 2
    return stats


def partitions(features):
    """同一数字恰好出现三次、简单二值对立、数值可直接一分为二时报告。"""
    if len(features) != 6 or any(row.keys() != features[0].keys() for row in features):
        raise ValueError("须提供六幅图，且指标一致")
    table = {}
    for key in features[0]:
        values = [r[key] for r in features]
        for n in sorted(set(values)):
            for op, choice in [
                ("=", lambda v, limit=n: v == limit),
                ("<=", lambda v, limit=n: v <= limit),
            ]:
                group = {i + 1 for i, v in enumerate(values) if choice(v)}
                if len(group) != 3:
                    continue
                if 1 not in group:
                    group = set(range(1, 7)) - group
                code = "".join(map(str, sorted(group)))
                table.setdefault(code, {})
                table[code].setdefault(key, {"test": f"{op}{n}", "observed": values})
    return table


def check_grid(panels, side):
    return partitions([grid_features(image, side) for image in panels])
