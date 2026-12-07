#!/usr/bin/env python3
"""资料分析审核证据闸门：派发前查字段、合并前查形态、入库前查整卷。

解决的问题（2026-11-13 十二套并行暴露）：
1. 考官 `analysis_check` 漏写五段标签、`actual_difficulty` 写成中文或空；
2. 盲解 `steps` 只写答案不写“定答/顺序复用/唯一性”；
3. 图面显示尺寸由审核员手算，`scale`、`min(320/宽, 480/高, 1)` 反复算错，
   到整卷 `check --require-review` 才暴露，被迫补审一轮。

本脚本只做机械判定，不判断题目对错、不代写任何结论。
判定不通过即不可派发/不可合并/不可 assemble（退出码 1）。

子命令：
  display  --dir W                     按最终 PNG 算出每张图的目标缩放与显示尺寸
  role     --role examiner|blind --file X --fragment W/papers/M01.json
  merge    --fragment W/papers/M01.json --blind X --examiner Y
  content  --dir W                     校验 assemble 前的 content.json 全部 review
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

DIFFICULTIES = {"easy", "mid", "hard"}
VERDICTS = {"PASS", "REJECT"}
# 核心段：缺任一即判不合格（说明审核员没按五段结构交付）
EXAMINER_CORE = (("单独定答", "定答"), ("四项",), ("解析依据",), ("考法实现",))
BLIND_CORE = (("定答",), ("唯一性",))
# 复用段：允许“无”，措辞也可能并入其他段，默认只告警；--strict 时升级为拦下
REUSE_LABEL = "顺序复用"
MIN_REASON = 20


def load(path: Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def fragment_ids(fragment: Path) -> list[str]:
    data = load(fragment)
    return [q["external_id"] for q in data["questions"]]


def check_examiner_item(item: dict) -> tuple[list[str], list[str]]:
    qid = str(item.get("id") or "<缺 id>")
    problems: list[str] = []
    warnings: list[str] = []
    verdict = item.get("verdict")
    if verdict not in VERDICTS:
        problems.append(f"{qid}: verdict 必须为 PASS/REJECT，实际 {verdict!r}")
    if item.get("actual_difficulty") not in DIFFICULTIES:
        problems.append(f"{qid}: actual_difficulty 必须为 easy/mid/hard，实际 {item.get('actual_difficulty')!r}")
    if len(str(item.get("difficulty_reason") or "").strip()) < MIN_REASON:
        problems.append(f"{qid}: difficulty_reason 过短或缺失")
    if verdict == "PASS":
        text = str(item.get("analysis_check") or "")
        missing = [group[0] for group in EXAMINER_CORE if not any(alias in text for alias in group)]
        if missing:
            problems.append(f"{qid}: analysis_check 缺核心段 {missing}")
        if REUSE_LABEL not in text:
            warnings.append(f"{qid}: analysis_check 未写“顺序复用”（无前题也应写“顺序复用：无”）")
    return problems, warnings


def check_blind_item(item: dict) -> tuple[list[str], list[str]]:
    qid = str(item.get("id") or "<缺 id>")
    problems: list[str] = []
    warnings: list[str] = []
    if str(item.get("answer") or "").strip().upper() not in {"A", "B", "C", "D"}:
        problems.append(f"{qid}: answer 必须为 A/B/C/D，实际 {item.get('answer')!r}")
    if item.get("actual_difficulty") not in DIFFICULTIES:
        problems.append(f"{qid}: actual_difficulty 必须为 easy/mid/hard，实际 {item.get('actual_difficulty')!r}")
    if len(str(item.get("difficulty_reason") or "").strip()) < MIN_REASON:
        problems.append(f"{qid}: difficulty_reason 过短或缺失")
    text = str(item.get("steps") or "")
    missing = [group[0] for group in BLIND_CORE if not any(alias in text for alias in group)]
    if missing:
        problems.append(f"{qid}: steps 缺核心段 {missing}")
    if REUSE_LABEL not in text:
        warnings.append(f"{qid}: steps 未写“顺序复用”（无前题也应写“顺序复用：无”）")
    return problems, warnings


def cmd_role(args) -> int:
    data = load(Path(args.file))
    key = "items" if args.role == "examiner" else "answers"
    items = data.get(key)
    issues: list[str] = []
    if not isinstance(items, list) or not items:
        issues.append(f"输出缺少非空 {key} 数组")
        items = []
    expected = fragment_ids(Path(args.fragment)) if args.fragment else None
    got = [str(item.get("id")) for item in items]
    if expected is not None and got != expected:
        issues.append(f"题号不匹配：期望 {len(expected)} 条 {expected[:2]}…，实际 {len(got)} 条 {got[:2]}…")
    checker = check_examiner_item if args.role == "examiner" else check_blind_item
    warnings: list[str] = []
    for item in items:
        problems, warns = checker(item)
        issues.extend(problems)
        warnings.extend(warns)
    if args.strict:
        issues.extend(warnings)
        warnings = []
    print(json.dumps({"role": args.role, "items": len(items), "issues": issues, "warnings": warnings},
                     ensure_ascii=False, indent=2))
    return 1 if issues else 0


def cmd_merge(args) -> int:
    fragment_path = Path(args.fragment)
    fragment = load(fragment_path)
    blind = {item["id"]: item for item in load(Path(args.blind)).get("answers", [])}
    examiner = {item["id"]: item for item in load(Path(args.examiner)).get("items", [])}
    ids = [q["external_id"] for q in fragment["questions"]]
    issues: list[str] = []
    for qid in ids:
        if qid not in blind:
            issues.append(f"{qid}: 缺盲解输出")
        if qid not in examiner:
            issues.append(f"{qid}: 缺考官输出")
    warnings: list[str] = []
    for item in blind.values():
        problems, warns = check_blind_item(item)
        issues.extend(problems); warnings.extend(warns)
    for item in examiner.values():
        problems, warns = check_examiner_item(item)
        issues.extend(problems); warnings.extend(warns)
    if args.strict:
        issues.extend(warnings)
        warnings = []
    if issues:
        print(json.dumps({"merged": 0, "issues": issues, "warnings": warnings}, ensure_ascii=False, indent=2))
        return 1
    review = fragment.setdefault("review", {})
    for qid in ids:
        review[qid] = {
            "blind": {
                "answer": blind[qid]["answer"],
                "steps": blind[qid].get("steps"),
                "actual_difficulty": blind[qid].get("actual_difficulty"),
                "difficulty_reason": blind[qid].get("difficulty_reason"),
            },
            "examiner": {
                "verdict": examiner[qid]["verdict"],
                "actual_difficulty": examiner[qid].get("actual_difficulty"),
                "difficulty_reason": examiner[qid].get("difficulty_reason"),
                "analysis_check": examiner[qid].get("analysis_check"),
            },
        }
    fragment_path.write_text(json.dumps(fragment, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"merged": len(ids), "fragment": str(fragment_path), "warnings": warnings,
                      "verdicts": {v: sum(1 for i in examiner.values() if i["verdict"] == v) for v in VERDICTS}},
                     ensure_ascii=False))
    return 0


def cmd_content(args) -> int:
    batch_dir = Path(args.dir).resolve()
    content = load(batch_dir / "content.json")
    questions = {q["external_id"]: q for q in content.get("questions", [])}
    review = content.get("review") or {}
    issues: list[str] = []
    warnings: list[str] = []
    if len(questions) != 20:
        issues.append(f"题数 {len(questions)}，期望 20")
    for qid, question in questions.items():
        entry = review.get(qid)
        if not entry:
            issues.append(f"{qid}: review 缺失")
            continue
        blind = entry.get("blind") or {}
        examiner = entry.get("examiner") or {}
        for checker, payload in ((check_blind_item, blind), (check_examiner_item, examiner)):
            problems, warns = checker({"id": qid, **payload})
            issues.extend(problems)
            warnings.extend(warns)
        answer = str(question.get("answer") or "").strip().upper()
        got = str(blind.get("answer") or "").strip().upper()
        if got and answer and got != answer:
            issues.append(f"{qid}: 盲解答案 {got} 与标答 {answer} 不一致")
    extra = [qid for qid in review if qid not in questions]
    if extra:
        issues.append(f"review 含未入库题号 {extra[:3]}")
    if args.strict:
        issues.extend(warnings)
        warnings = []
    print(json.dumps({"questions": len(questions), "review": len(review), "issues": issues,
                      "warnings": len(warnings), "warnings_sample": warnings[:5]},
                     ensure_ascii=False, indent=2))
    return 1 if issues else 0


def cmd_display(args) -> int:
    batch_dir = Path(args.dir).resolve()
    pngs = sorted((batch_dir / "images").glob("*.png"))
    if not pngs:
        print(json.dumps({"images": [], "note": "images/ 下没有 PNG：先跑 check --paper 渲染"}, ensure_ascii=False))
        return 0
    rows = []
    for path in pngs:
        try:
            from PIL import Image
        except ImportError:  # 无 Pillow 时退回 PNG 头解析
            Image = None
        if Image is not None:
            with Image.open(path) as image:
                width, height = image.size
        else:
            raw = path.read_bytes()
            width = int.from_bytes(raw[16:20], "big")
            height = int.from_bytes(raw[20:24], "big")
        is_option = bool(re.search(r"-Q\d+-[A-D](?:-|\.)", path.name)) or "option" in path.name.lower()
        limit_h = 320 if is_option else 480
        scale = min(320 / width, limit_h / height, 1)
        rows.append({
            "png": str(path),
            "原尺寸": f"{width}x{height}",
            "缩放": round(scale, 4),
            "显示尺寸": f"{round(width * scale)}x{round(height * scale)}",
            "高度上限": limit_h,
        })
    print(json.dumps({"images": rows,
                      "说明": "显示尺寸按 min(320/宽, 上限/高, 1)；字号须实读 PNG 确认缩放后 ≥12px，"
                              "本脚本不猜测渲染基线字号"},
                     ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="资料分析审核证据机械闸门")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_disp = sub.add_parser("display", help="计算每张图的目标缩放与显示尺寸")
    p_disp.add_argument("--dir", required=True)

    p_role = sub.add_parser("role", help="校验单个角色的输出 json")
    p_role.add_argument("--role", choices=["examiner", "blind"], required=True)
    p_role.add_argument("--file", required=True)
    p_role.add_argument("--fragment", help="本篇 fragment，用于核对题号")
    p_role.add_argument("--strict", action="store_true", help="把“顺序复用”等告警也判为不合格")

    p_merge = sub.add_parser("merge", help="校验后把双审结果写入 fragment.review")
    p_merge.add_argument("--fragment", required=True)
    p_merge.add_argument("--blind", required=True)
    p_merge.add_argument("--examiner", required=True)
    p_merge.add_argument("--strict", action="store_true")

    p_content = sub.add_parser("content", help="校验 assemble 前的 content.json")
    p_content.add_argument("--dir", required=True)
    p_content.add_argument("--strict", action="store_true")

    args = ap.parse_args()
    return {"display": cmd_display, "role": cmd_role, "merge": cmd_merge, "content": cmd_content}[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
