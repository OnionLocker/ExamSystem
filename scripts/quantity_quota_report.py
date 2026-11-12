#!/usr/bin/env python3
"""出题前先出表：本批各考法计划次数 vs 近三年广东真题跨套次数。

用户口径（2026-11-12）：按近三年考频安排时，必须分别统计大类、末级考法和具体母题的
跨套出现次数；先列计划次数并与三年真题对照；配额与考频冲突时先报告，不得靠重复母题
或增加容斥、分类负担解决。

用法：
    python3 scripts/quantity_quota_report.py --plan data/manual-dsh/<batch>/plan.json
    python3 scripts/quantity_quota_report.py --plan plan.json --json
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

from quantity_exam import REFERENCE, parent

YEARS = ("2024", "2025", "2026")


def reference_counts():
    """近三年真题：大类、末级各出现几次（跨套计数，一套内同末级出现两次也算两次）。"""
    leaf, major = Counter(), Counter()
    for row in REFERENCE["references"]:
        if str(row["id"])[:4] in YEARS:
            leaf[row["tag"]] += 1
            major[parent(row["tag"])] += 1
    return leaf, major


def planned_counts(plan: dict):
    leaf, major = Counter(), Counter()
    for slot in plan.get("slots") or []:
        count = int(slot.get("count") or 1)
        leaf[slot["tag"]] += count
        major[parent(slot["tag"])] += count
    return leaf, major


def build_report(plan: dict) -> dict:
    ref_leaf, ref_major = reference_counts()
    plan_leaf, plan_major = planned_counts(plan)
    leaf_rows = []
    for tag, planned in plan_leaf.most_common():
        leaf_rows.append({"tag": tag, "planned": planned, "reference": ref_leaf.get(tag, 0),
                          "over": planned > ref_leaf.get(tag, 0)})
    major_rows = []
    for key, planned in plan_major.most_common():
        major_rows.append({"major": key, "planned": planned, "reference": ref_major.get(key, 0)})
    return {
        "module": plan.get("module"),
        "count": plan.get("count") or sum(plan_leaf.values()),
        "years": list(YEARS),
        "leaf": leaf_rows,
        "major": major_rows,
        "over_quota": [row["tag"] for row in leaf_rows if row["over"]],
        "uncovered": [tag for tag in plan_leaf if ref_leaf.get(tag, 0) == 0],
    }


def render(report: dict) -> str:
    lines = [f"本批 {report['count']} 题；对照近三年（{'/'.join(report['years'])}）广东真题跨套次数", ""]
    lines.append(f"{'末级考法':<58}{'计划':>4}{'真题':>5}  判定")
    for row in report["leaf"]:
        tag = row["tag"].split("-@")[-1] if "-@" in row["tag"] else row["tag"]
        verdict = "超三年出现次数" if row["over"] else ("近三年未考" if not row["reference"] else "ok")
        lines.append(f"{tag:<58}{row['planned']:>4}{row['reference']:>5}  {verdict}")
    lines.append("")
    lines.append(f"{'大类':<58}{'计划':>4}{'真题':>5}")
    for row in report["major"]:
        lines.append(f"{row['major'].split('-')[-1]:<58}{row['planned']:>4}{row['reference']:>5}")
    if report["over_quota"]:
        lines.append("")
        lines.append("配额高于近三年跨套次数，先报告再决定：不得靠重复母题、加容斥或加分类补足。")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding="utf-8"))
    report = build_report(plan)
    print(json.dumps(report, ensure_ascii=False, indent=1) if args.json else render(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
