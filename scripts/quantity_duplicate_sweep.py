#!/usr/bin/env python3
"""跨批次同母题扫描：不按 4 套窗口，直接把最近 N 套数量题两两比一遍。

为什么需要它：`quantity_repeat_issues` 只看最近 4 套，且并发跑批时两个批次可能
互相看不见（2026-11-12 十二套实测：b05 第 13 题与 b06 第 11 题都是 5 人排列计数，
检查时 b05 尚未落库，两边都放行了）。批量出完卷后用这个脚本兜一遍。

用法：
    python3 scripts/quantity_duplicate_sweep.py                 # 扫最近 12 套
    python3 scripts/quantity_duplicate_sweep.py --batches 20
    python3 scripts/quantity_duplicate_sweep.py --batch-prefix 20261112_dsh_数量_b
"""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from kaofa_variants import repeat_key  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / 'data' / 'exam.db'


def scan(db: Path, batches: int, prefix: str | None) -> dict:
    conn = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
    try:
        if prefix:
            batch_ids = [r[0] for r in conn.execute(
                "SELECT batch_id FROM questions WHERE category='数量关系' AND batch_id LIKE ? "
                "GROUP BY batch_id ORDER BY MAX(id) DESC LIMIT ?", (prefix + '%', batches))]
        else:
            batch_ids = [r[0] for r in conn.execute(
                "SELECT batch_id FROM questions WHERE category='数量关系' AND batch_id IS NOT NULL "
                "GROUP BY batch_id ORDER BY MAX(id) DESC LIMIT ?", (batches,))]
        groups: dict[tuple, list[dict]] = defaultdict(list)
        total = 0
        for batch in batch_ids:
            for index, (content, tags) in enumerate(conn.execute(
                    "SELECT content, tags FROM questions WHERE batch_id=? ORDER BY id", (batch,)), 1):
                total += 1
                tag = (json.loads(tags or '[]') or [''])[0]
                key = repeat_key(content, tag)
                if not key[1]:
                    continue
                groups[key].append({'batch': batch, 'index': index, 'stem': content[:40]})
    finally:
        conn.close()
    dups = {k: v for k, v in groups.items() if len(v) > 1}
    return {'batches': batch_ids, 'questions': total, 'groups': dups}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', type=Path, default=DB)
    parser.add_argument('--batches', type=int, default=12)
    parser.add_argument('--batch-prefix', default=None)
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    report = scan(args.db, args.batches, args.batch_prefix)
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=1))
        return 0 if not report['groups'] else 1
    print(f"扫了 {len(report['batches'])} 套 / {report['questions']} 题；同母题组 {len(report['groups'])} 个")
    for key, rows in report['groups'].items():
        leaf, params, ask = key
        print(f"  [{leaf}] 参数 {params} 设问 {ask}")
        for row in rows:
            print(f"    {row['batch']} 第{row['index']}题：{row['stem']}…")
    if report['groups']:
        print('\n这些是同参数画像的近似重复：要么换结构重出其中一道，要么确认两条动作不同、记录放行理由。')
        return 1
    print('没有同母题碰撞')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
