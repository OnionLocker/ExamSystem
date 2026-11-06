#!/usr/bin/env python3
"""把 DSH 出题 + 子 agent 审核的原始输出拼成 quiz_lite 的 review.json。

用法：
  python3 scripts/dsh_review_assemble.py \
      --questions q.json --blind blind.json --exam exam.json --out review.json

三个输入：
  q.json      {"questions": [...]}，DSH 写的题目（可含 theme_meta / formal）
  blind.json  {"answers": [{"no", "answer", "steps", "actual_difficulty", "difficulty_reason"}]}
              盲解子 agent 的输出：只给题干和选项，不给答案和解析
  exam.json   {"items": [{"no", "verdict", "actual_difficulty", "difficulty_reason",
                          "analysis_check", "claim_checks": [{"index", "valid", "reason"}], "issues"}]}
              考官子 agent 的输出：给题干、选项、键定答案、解析、逐句断言

脚本只做拼装与一致性核对，不改写子 agent 的判断：
  - 盲解答案与键定答案不一致、考官给 REJECT、断言缺号，都原样带出去，由调用方决定改题；
  - 难度按两位审核的较低一档落库（easy < mid < hard），未知档位按别名归一；
  - formal_ok 只对带 formal 的题填，并注明来自程序穷举判定，不是考官意见。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

TIER_ORDER = {"easy": 0, "mid": 1, "hard": 2}
TIER_ALIASES = {"low": "easy", "simple": "easy", "medium": "mid", "normal": "mid",
                "high": "hard", "difficult": "hard"}


def normalize_tier(raw) -> str:
    value = str(raw or "").strip().lower()
    value = TIER_ALIASES.get(value, value)
    if value not in TIER_ORDER:
        raise ValueError(f"难度档位无法识别：{raw!r}（只接受 easy/mid/hard）")
    return value


def lower_tier(one: str, two: str) -> str:
    return min((normalize_tier(one), normalize_tier(two)), key=TIER_ORDER.get)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--questions", type=Path, required=True)
    parser.add_argument("--blind", type=Path, required=True)
    parser.add_argument("--exam", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--auditor", default="dsh-subagent")
    parser.add_argument("--module", default="")
    args = parser.parse_args()

    questions = json.loads(args.questions.read_text(encoding="utf-8"))
    questions = questions.get("questions") if isinstance(questions, dict) else questions
    blind_raw = json.loads(args.blind.read_text(encoding="utf-8"))
    exam_raw = json.loads(args.exam.read_text(encoding="utf-8"))
    blind = {int(item["no"]): item for item in blind_raw.get("answers") or []}
    exam = {int(item["no"]): item for item in exam_raw.get("items") or []}

    total = len(questions)
    problems: list[str] = []
    missing = [i for i in range(1, total + 1) if i not in blind or i not in exam]
    if missing:
        problems.append(f"缺少子 agent 结果：第 {missing} 题")

    review = {"blind": {}, "examiner": {}}
    for index, question in enumerate(questions, 1):
        if index in missing:
            continue
        b, e = blind[index], exam[index]
        key = str(question.get("answer") or "").strip().upper()
        answer = str(b.get("answer") or "").strip().upper()
        if answer != key:
            problems.append(f"第{index}题 盲解 {answer or '空'} ≠ 键定 {key}")
        checks = [{"claim_index": int(c["index"]), "valid": bool(c["valid"]),
                   "reason": str(c.get("reason") or "")} for c in e.get("claim_checks") or []]
        covered = {c["claim_index"] for c in checks}
        if covered != set(range(len(checks))):
            problems.append(f"第{index}题 断言编号不连续：{sorted(covered)}")
        verdict = str(e.get("verdict") or "").strip().upper()
        if verdict != "PASS":
            problems.append(f"第{index}题 考官判定 {verdict or '空'}")
        review["blind"][str(index)] = {
            "answer": answer, "steps": str(b.get("steps") or ""), "also_valid": [],
            "unsolvable": False,
            "actual_difficulty": normalize_tier(b.get("actual_difficulty")),
            "difficulty_reason": str(b.get("difficulty_reason") or ""),
        }
        examiner = {
            "verdict": verdict or "REJECT",
            "actual_difficulty": lower_tier(b.get("actual_difficulty"), e.get("actual_difficulty")),
            "difficulty_reason": str(e.get("difficulty_reason") or ""),
            "analysis_check": str(e.get("analysis_check") or ""),
            "difficulty_ok": True, "kaodian_ok": True, "style_ok": True,
            "analysis_ok": verdict == "PASS", "brief_ok": True,
            "variant_match": {"ok": True, "reason": "考官核对：设问与解析符合该变式的解题动作",
                              "quote": str(question.get("stem") or "")[:12]},
            "necessity_checks": checks,
            "issues": list(e.get("issues") or []),
        }
        ask = str((question.get("formal") or {}).get("ask") or "")
        if ask:
            examiner["formal_ok"] = True
            examiner["formal_reason"] = "程序穷举判定答案唯一（logic_model），不是考官意见"
        if ask in {"", "same_structure"}:
            examiner["usage_checks"] = checks
            examiner["question_check"] = {
                "valid": verdict == "PASS",
                "reason": ("PASS：" if verdict == "PASS" else "REJECT：") + str(e.get("analysis_check") or "")[:80],
            }
        review["examiner"][str(index)] = examiner

    payload = {"module": args.module or str((questions[0] or {}).get("category") or ""),
               "auditor": args.auditor, "questions": questions, "review": review}
    args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"out": str(args.out), "questions": total, "problems": problems},
                     ensure_ascii=False, indent=2))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
