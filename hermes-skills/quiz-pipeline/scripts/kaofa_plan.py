#!/usr/bin/env python3
"""Agent 考法选题助手。只输出建议、真题位置和下游蓝图，不查库、不写画像、不出题。"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from collections import Counter
from pathlib import Path

from kaofa_sources import FIGURE, SCIENCE, SOURCES, draft_paper, load_catalog, require
from fenbi_taxonomy import kaodian_family, static_alias
from kaofa_variants import LEVEL_POOLS

SCOPES = {"图形推理": FIGURE, "空间推理": FIGURE + "-空间类", "逻辑判断": "判断推理-逻辑判断",
          "言语理解": "言语理解与表达"}
AGE = (1, .90, .75, .55, .35, .20)


def match_scope(m, scope):
    if scope == "平面推理":
        return m.tag.startswith(FIGURE + "-") and not m.tag.startswith(FIGURE + "-空间类")
    if scope == SCIENCE:
        return m.module == SCIENCE
    if scope.startswith(SCIENCE + "-") and m.tag.startswith("判断推理-科学推理-"):
        return m.tag.removeprefix("判断推理-科学推理-") == scope
    if scope == "判断推理" and m.module == SCIENCE:
        return False
    tag = SCOPES.get(scope, scope)
    return m.tag == tag or m.tag.startswith(tag + "-")


def select(methods, scope, method=None):
    matches = [m for m in methods.values() if match_scope(m, scope)]
    require(matches, f"没有匹配的考点范围：{scope}。请用完整 tag 或模块名")
    if method:
        chosen = [m for m in matches if method in (m.key, m.name, m.key.split("#")[-1])]
        require(len(chosen) == 1, f"在 {scope} 中无法唯一定位考法 {method}。请先 list，不能退回大类")
        return chosen
    return matches


def read_snapshot(text):
    """只认 learner_snapshot.py --compact 明示的信号，缺项保持未知。"""
    lines = text.splitlines()
    require(lines and lines[0].startswith("学员快照 "), "仅支持 learner_snapshot.py --compact 原文")
    stamp = dt.datetime.fromisoformat(lines[0][5:])
    signals, blocked = {}, set()
    for line in lines:
        if line.startswith("已稳定："):
            for tag in line[4:].split("；"):
                signals.setdefault(tag, (.7, "已稳定"))
        if line.startswith("  - ") and "｜累计错" in line:
            tag = line[4:].split("｜")[0]
            signals[tag] = (1.6, "未清知识债")
        if not line.startswith("- ") or "｜掌握：" not in line:
            continue
        reason, tag, detail = line[2:].split("｜", 2)
        gap = re.search(r"同族(\d+)天", detail)
        if "不宜主攻" in reason or (gap and int(gap[1]) <= 1):
            blocked.add(kaodian_family(tag))
        elif "暂缓" in reason:
            blocked.add(kaodian_family(tag))
        elif "有失分依据" in reason:
            signals.setdefault(tag, (1.5, "有失分依据"))
        elif "巩固或提速" in reason:
            signals.setdefault(tag, (1.2, "巩固或提速"))
        elif "短测保温" in reason:
            signals.setdefault(tag, (.8, "短测保温"))
    return stamp, signals, blocked


def learning_signal(m, snapshot):
    if not snapshot:
        return 1, "未提供快照"
    _, signals, blocked = snapshot
    if kaodian_family(m.tag) in blocked:
        return 0, "近期同族或需暂缓"
    # 父级信号只能反映宽泛范围，不能声称发现了具体变式的个人错误。
    for tag in dict.fromkeys([m.tag, static_alias(m.tag), kaodian_family(m.tag)]):
        if tag and tag in signals:
            factor, label = signals[tag]
            return factor, tag + " · " + label
    return 1, "快照未列出"


def source_score(m, year):
    """同一来源同一年最多一票，少量回忆版证据只作温和加权。"""
    votes = {(e["source"], e["year"]) for e in m.evidence if e["year"] <= year and not m.candidate}
    total = sum(SOURCES[s] * AGE[min(year - y, len(AGE) - 1)] for s, y in sorted(votes))
    return round(1 + min(total, 3) / 3, 4)


def eligible(rows, *, year, route, snapshot, pinned, difficulty, prior_refs):
    pool, exclusions = [], Counter()
    for m in rows:
        mode = "reference" if route == "reference" else m.route
        refs = sorted((e for e in m.evidence if e["available"] and e["year"] <= year
                       and (e["paper"], e["q"]) not in prior_refs),
                      key=lambda e: (-e["year"], -SOURCES[e["source"]], e["paper"], e["q"]))
        factor, reason = learning_signal(m, snapshot)
        if m.candidate:
            exclusions["考法待核"] += 1
        elif route == "generate" and mode == "reference":
            exclusions["仅限真题"] += 1
        elif mode == "reference" and not refs:
            exclusions["没有可用原卷"] += 1
        elif mode == "reference" and difficulty:
            exclusions["真题未标定难度"] += 1
        elif mode == "figure" and difficulty == "hard":
            exclusions["图推 hard 已停用"] += 1
        elif mode in ("text", "material") and difficulty and m.level and m.level not in LEVEL_POOLS[difficulty]:
            exclusions["变式层级不匹配"] += 1
        elif not factor and not pinned:
            exclusions[reason] += 1
        else:
            if not factor:
                factor, reason = 1, "用户点名，" + reason
            source = source_score(m, year)
            score = round((1 + (m.weight - 3) / 10) * source * factor, 4)
            pool.append((m, mode, refs, score, source, reason))
    return pool, exclusions


def plan(rows, *, count, year, route="auto", snapshot=None, pinned=False, difficulty=None, prior=()):
    require(1 <= count <= 15, "单次选题数量须为 1–15")
    # 前序计划只用于避重复，不能当作答和个人错题。
    prior_refs = {(r["source"]["paper"], r["source"]["q"]) for r in prior if r["route"] == "reference"}
    previous = Counter(r["method"] for r in prior)
    pool, exclusions = eligible(rows, year=year, route=route, snapshot=snapshot,
                                pinned=pinned, difficulty=difficulty, prior_refs=prior_refs)
    choices, used, by_tag = [], Counter(), Counter()
    for _ in range(count):
        available = [r for r in pool if r[1] != "reference" or used[r[0].key] < len(r[2])]
        if not available:
            break
        # 同批优先铺开考点，再轮转变式；精确点名只在其范围内分配。
        m, mode, refs, score, source, reason = min(available, key=lambda r: (
            by_tag[r[0].tag], used[r[0].key], previous[r[0].key], -r[3], r[0].key))
        row = {"method": m.key, "name": m.name, "tag": m.tag, "route": mode,
               "score": score, "evidence_factor": source, "learning": reason}
        if mode == "reference":
            e = refs[used[m.key]]
            row["source"] = {k: e[k] for k in ("paper", "pdf", "pages", "q", "year")}
        else:
            slot = {"tag": m.tag, "count": 1}
            if mode == "figure":
                slot["difficulty"] = difficulty or "mid"
            else:
                slot["kaofa_variant"] = m.key.split("#")[-1]
                if difficulty:
                    slot["difficulty"] = difficulty
            row["slot"] = slot
        choices.append(row)
        used[m.key] += 1
        by_tag[m.tag] += 1
    return {"status": "planned" if len(choices) == count else "shortfall",
            "requested": count, "missing": count - len(choices), "as_of_exam_year": year,
            "snapshot_at": snapshot[0].isoformat() if snapshot else None,
            "excluded": dict(exclusions), "choices": choices}


def blueprint(result):
    require(result["status"] == "planned", "有题量缺口，不能导出正式蓝图")
    choices = result["choices"]
    routes = {r["route"] for r in choices}
    require(routes in ({"figure"}, {"text"}), "真题、资料或混合来源不能作为单批 quiz_lite 蓝图")
    modules = {r["tag"].split("-", 1)[0] for r in choices}
    require(len(modules) == 1, "跨模块请求须分批")
    return {"slots": [r["slot"] for r in choices]}


def cli(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    draft = sub.add_parser("draft", help="从本地真题定位题号，形成待 Agent 核对的空白证据包")
    draft.add_argument("--pdf", required=True, help="相对于 data/uploads/真题 的路径")
    draft.add_argument("--paper-id", required=True)
    draft.add_argument("--source", choices=SOURCES, required=True)
    draft.add_argument("--year", required=True, type=int)
    draft.add_argument("--questions", type=int, nargs="+", required=True)
    check = sub.add_parser("check", help="校验已收录证据和待收录增量包")
    check.add_argument("--extra", type=Path, help="仅试合并，不落盘")
    check.add_argument("--files", action="store_true", help="核实所有本地 PDF 摘要和页码范围，需要 PyMuPDF")
    search, p = sub.add_parser("list"), sub.add_parser("plan")
    search.add_argument("--query", help="在考法名、编号和解题动作里筛选")
    for target in (search, p):
        target.add_argument("--scope", required=True, help="模块、完整 tag 或其父级")
        target.add_argument("--method", help="唯一考法名、编号或变式 ID")
        target.add_argument("--year", type=int, help="截至卷面年份，默认最新收录卷")
    p.add_argument("--count", type=int, required=True)
    p.add_argument("--route", choices=["generate", "reference", "auto"], default="auto")
    p.add_argument("--snapshot", help="指定本轮 compact 快照路径或用 - 读标准输入")
    p.add_argument("--prior", type=Path, action="append", default=[], help="避开前一份选题结果，支持多次传入")
    p.add_argument("--pinned", action="store_true", help="用户明确点名考点时允许近期同族")
    p.add_argument("--difficulty", choices=["easy", "mid", "hard"])
    p.add_argument("--blueprint", action="store_true", help="只导出可交给 quiz_lite 的同模块同路径 JSON")
    args = parser.parse_args(argv)
    if args.cmd == "draft":
        return draft_paper(args.pdf, args.paper_id, args.source, args.year, args.questions)
    methods, report = load_catalog(getattr(args, "extra", None), verify=getattr(args, "files", False))
    if args.cmd == "check":
        if args.extra:
            base, _ = load_catalog()
            report["new_methods"] = sorted(methods.keys() - base.keys())
            report["updated_evidence"] = sorted(k for k, m in base.items()
                                                if len(methods[k].evidence) > len(m.evidence))
        return report
    rows = select(methods, args.scope, args.method)
    year = args.year if args.year is not None else max(
        (e["year"] for m in methods.values() if not m.candidate for e in m.evidence), default=dt.date.today().year)
    require(1990 <= year <= 2100, "卷面年份无效")
    if args.cmd == "list":
        if args.query:
            rows = [m for m in rows if any(args.query in field for field in (m.name, m.key, m.ask))]
        return [{"method": m.key, "name": m.name, "tag": m.tag, "route": m.route,
                 "ask": m.ask, "candidate": m.candidate, "level": m.level, "evidence_factor": source_score(m, year),
                 "evidence": [e for e in m.evidence if e["year"] <= year]} for m in rows]
    snapshot = None
    if args.snapshot:
        raw = sys.stdin.read() if args.snapshot == "-" else Path(args.snapshot).read_text(encoding="utf-8")
        snapshot = read_snapshot(raw)
    prior = []
    for path in args.prior:
        doc = json.loads(path.read_text(encoding="utf-8"))
        require(isinstance(doc, dict) and isinstance(doc.get("choices"), list), "请传入原选题结果，不能使用蓝图代替")
        prior.extend(doc["choices"])
    result = plan(rows, count=args.count, year=year, snapshot=snapshot, pinned=args.pinned or bool(args.method),
                  route=args.route, difficulty=args.difficulty, prior=prior)
    return blueprint(result) if args.blueprint else result


if __name__ == "__main__":
    try:
        output = cli()
        print(json.dumps(output, ensure_ascii=False, indent=2))
        if isinstance(output, dict) and output.get("status") == "shortfall":
            sys.exit(2)
    except (ValueError, TypeError, KeyError, ImportError, OSError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
