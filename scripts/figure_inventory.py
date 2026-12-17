"""审定图推查题与试稿查重。只读 JSON，不执行投稿代码，也不读学情。"""

import argparse
import json
from pathlib import Path

from figure_families.reviewed import load_catalog
from figure_families.reviewed.select import BROAD_ONLY

FIELDS = (
    "id",
    "scope",
    "family",
    "principle",
    "method",
    "step",
    "carrier",
    "layout",
    "sources",
    "difficulty",
)
CHECKS = ("method", "carrier", "layout", "sources")


def describe(row):
    response = {k: row[k] for k in (*FIELDS, "evidence_id") if k in row}
    if row["id"] in BROAD_ONLY:
        response["practice_note"] = BROAD_ONLY[row["id"]]
    return response


def compare(rows, proposals):
    """同操作必须用同一 method。由审查者检查改名和实际上层考点，程序不替代理解。"""
    history = list(rows)
    ids = {r["id"] for r in history}
    results = []
    if not isinstance(proposals, list) or not proposals:
        raise ValueError("投稿应为非空 JSON 数组")
    for r in proposals:
        if not isinstance(r, dict) or any(
            not isinstance(r.get(k), str) or not r[k].strip()
            for k in ("id", "method", "carrier", "layout")
        ):
            raise ValueError("投稿必须给出编号、解法、载体、版式")
        if (
            not isinstance(r.get("sources"), list)
            or not r["sources"]
            or not all(isinstance(s, str) and s.strip() for s in r["sources"])
        ):
            raise ValueError("请列明借鉴题号 sources")
        if r["id"] in ids:
            raise ValueError("题号重复：" + r["id"])
        matches = {}
        for attr in CHECKS:
            matches[attr] = [
                old["id"]
                for old in history
                if (
                    set(r[attr]).intersection(old[attr])
                    if attr == "sources"
                    else r[attr] == old[attr]
                )
            ]
        results.append({"id": r["id"], "matches": matches})
        history.append(r)
        ids.add(r["id"])
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scope", choices=("plane", "space", "all"), default="all")
    parser.add_argument(
        "--query", default="", help="精确点名之前，按上层考点、解法、题号或取材查找"
    )
    parser.add_argument(
        "--compare", type=Path, help="检查草案与全部审定题及同稿前题的重复"
    )
    args = parser.parse_args()
    rows = load_catalog().values()
    if args.compare:
        if args.query or args.scope != "all":
            parser.error("查重须与完整题册比对")
        result = compare(rows, json.loads(args.compare.read_text(encoding="utf-8")))
    else:
        result = [
            describe(r)
            for r in rows
            if (args.scope == "all" or args.scope == r["scope"])
            and args.query in " ".join(map(str, describe(r).values()))
        ]
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
