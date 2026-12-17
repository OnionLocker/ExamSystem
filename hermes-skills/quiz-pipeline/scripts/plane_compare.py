"""从已审阅的逐题标签统计平面图推的重复情况。只读，无选题配额或模型调用。"""

import argparse
import json
from collections import Counter, defaultdict
from itertools import combinations, pairwise
from pathlib import Path


def overlap(items, field):
    """从不同的题中不放回地选两题，计算同标签的题对数。"""
    groups = defaultdict(list)
    for item in items:
        groups[item["batch"]].append(item)
    pairs = {"all": list(combinations(items, 2))}
    pairs["within"] = [(l, r) for l, r in pairs["all"] if l["batch"] == r["batch"]]
    pairs["across"] = [(l, r) for l, r in pairs["all"] if l["batch"] != r["batch"]]
    pairs["adjacent"] = [p for rows in groups.values() for p in pairwise(rows)]

    def count(pairs):
        repeated = sum(a[field] == b[field] for a, b in pairs)
        return {
            "same": repeated,
            "pairs": len(pairs),
            "rate": round(repeated / len(pairs), 5) if pairs else None,
        }

    labels = defaultdict(list)
    for row in items:
        labels[row[field]].append(row["id"])
    batches = {k: Counter(r[field] for r in v) for k, v in groups.items()}
    return {
        "distinct": len(labels),
        "repeated_items": sum(len(ids) for ids in labels.values() if len(ids) > 1),
        "beyond_first": len(items) - len(labels),
        "counts": {k: len(v) for k, v in labels.items()},
        "batches": batches,
        "same_mix": [
            [a, b] for a, b in combinations(groups, 2) if batches[a] == batches[b]
        ],
        "repeats": {k: v for k, v in labels.items() if len(v) > 1},
        **{k: count(v) for k, v in pairs.items()},
    }


def compare(items):
    if not items or len({row["id"] for row in items}) != len(items):
        raise ValueError("需要非空、题号唯一的审阅清单")
    use = defaultdict(list)
    batches = set()
    for row in items:
        for key in ("batch", "id", "family", "step", "layout"):
            if not isinstance(row[key], str) or not row[key].strip():
                raise ValueError(f"{key} 缺少有效标签")
        refs = row["sources"]
        if (
            not isinstance(refs, list)
            or not refs
            or not all(isinstance(x, str) and x.strip() for x in refs)
        ):
            raise ValueError("每题须列出原题来源编号")
        batches.add(row["batch"])
        for ref in dict.fromkeys(refs):
            use[ref].append(row)
    return {
        "n": len(items),
        "used": len(use),
        "sources": {k: [r["id"] for r in v] for k, v in sorted(use.items())},
        "common": [
            k for k, v in sorted(use.items()) if {r["batch"] for r in v} == batches
        ],
        **{k: overlap(items, k) for k in ("family", "step", "layout")},
    }


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "annotations", type=Path, help="按原批次和题序排列的人工审阅 JSON 数组"
    )
    rows = json.loads(cli.parse_args().annotations.read_text(encoding="utf-8"))
    print(json.dumps(compare(rows), ensure_ascii=False, indent=2))
