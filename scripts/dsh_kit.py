#!/usr/bin/env python3
"""DSH 审核包：按角色分组生成子 agent 的材料、输出模板与任务说明，并把各组输出组装成 review.json。

- `quiz_lite.py ... --dsh-claims <题目> --dsh-kit <目录>`：写出审核包（随 claims 一起生成）。
- `python3 scripts/dsh_kit.py assemble <目录>`：读取各组 *.out.json，组装 <目录>/review.json。
盲解官、考官沿用服务器审核同一 system 提示词；新版判断题由考官同时填写 claims 与题面核查。
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLAIMS_CACHE = ROOT / "data" / ".dsh-claims-cache" / "changes"
# 分组只受单次输出长度限制：盲解只看题干、输出短，一组放满；考官每题要写解析核查与证据，一组 8 题。
# 组越小任务越多，墙钟取决于最慢那组，所以不要为了“稳”把组拆细。
BLIND_GROUP, REVIEW_GROUP, CHECKER_GROUP = 15, 8, 15
LOGIC_REVIEW_MODE = "two-role-v1"

CHECKER = """你是现代汉语用法/逻辑条件独立核查官，不做选择题、不知道标答。对每题 claims 清单里的每一句逐条判定：
成立且有依据 → valid=true；存在自然反例、逻辑漏洞或与选项内容不符 → valid=false，reason 给具体反例。不得跳句，不得自己另挑句子。
判断推理另给 question_check：核对题面条件完整、答案唯一（reason 以 PASS 开头；不通过写 REJECT 及原因，valid=false）。言语题不给 question_check。"""
LOGIC_EXAMINER = """你是独立解析审查官，已看到标答与解析，不是无答案核查官。除原有考官职责外：
- 模板含 usage_checks 时逐句检查 usage_claims，真实填写 usage_checks，覆盖每个 claim_index；成立给依据，反例或漏洞给 valid=false 和具体原因。
- 模板含 question_check 时检查题面条件是否完整、四项比较后答案是否唯一，填写 question_check；通过写 valid=true、reason以PASS开头，否则valid=false、reason以REJECT开头并指出缺口。
- usage_checks 已覆盖的同一组原句不重复写 necessity_checks；导入会引用真实的逐句结果，不能漏句或代写通过。"""
KIT_RULES = """执行要求：
- 只读本任务文件 {input}（优先用读文件工具直接读该绝对路径；仅当它报路径错误时改用 cat，不要反复试）；不读规则文档、真题、源码或其他批次文件，不运行任何脚本。
- 按模板 {template} 的结构一次性写出结果到 {output}（优先用写文件工具；报错时改用 shell 重定向），只填模板字段，不增减题号。
- 模板含 variant_match.quote 时，从当前题干或选项原样摘出体现该考法变式的一段（≥6字）；含 formal_ok 时逐条核对 formal 与题面并写 formal_reason。"""


def _bigrams(text: str) -> set[str]:
    chars = re.sub(r"[^\u4e00-\u9fff0-9A-Za-z]", "", str(text))
    return {chars[i:i + 2] for i in range(len(chars) - 1)}


def option_mention_warnings(question: dict) -> list[str]:
    """解析中“X项……”一句与另一选项明显更像时提示疑似字母错位（启发式，只提示不拦截）。"""
    options = {str(o.get("key")): str(o.get("text") or "") for o in question.get("options") or [] if isinstance(o, dict)}
    if set(options) != set("ABCD"):
        return []
    grams = {key: _bigrams(text) for key, text in options.items()}
    warnings = []
    for key, clause in re.findall(r"([A-D])项([^。；;，,]{4,60})", str(question.get("analysis") or "")):
        words = _bigrams(clause)
        overlap = {k: len(words & g) for k, g in grams.items()}
        best = max(overlap, key=overlap.get)
        if best != key and overlap[best] >= 2 and overlap[best] >= 2 * overlap[key]:
            warnings.append(f"解析“{key}项{clause[:24]}”与{best}项内容更吻合，疑似选项字母错位；改选项后须逐项核对解析")
    return warnings


def _fingerprint(question: dict) -> str:
    keep = {k: question.get(k) for k in ("stem", "options", "answer", "analysis", "formal")}
    return hashlib.sha256(json.dumps(keep, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def changed_since_last(batch_id: str, questions: list[dict], cache_dir: Path = CLAIMS_CACHE) -> list[int] | None:
    """记录本次 claims 的每题指纹，返回与上次相比改动过的题号（首次运行返回 None）。"""
    path = cache_dir / f"{batch_id}.json"
    try:
        before = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        before = None
    now = {str(i + 1): _fingerprint(q) for i, q in enumerate(questions)}
    cache_dir.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(now), encoding="utf-8")
    if before is None:
        return None
    return [int(k) for k, v in now.items() if before.get(k) != v]


def _public(question: dict, with_answer: bool) -> dict:
    out = {"id": question["external_id"], "stem": question.get("stem"),
           "options": [{"key": o.get("key"), "text": o.get("text")} for o in question.get("options") or []]}
    if with_answer:
        out.update(answer=question.get("answer"), analysis=question.get("analysis"))
    return out


def _systems(module: str, tags: list[str], anchored: bool):
    if module == "言语理解与表达":
        import quiz_verbal as qv
        families = {qv.family_of(t) for t in tags}
        examiner = qv.examiner_system(families, has_fill=any("逻辑填空" in t for t in tags))
        blind = qv.blind_system(families)
    elif module == "判断推理":
        import quiz_reasoning as qr
        from logic_model import family_of
        families = {family_of(t) for t in tags}
        examiner, blind = qr.examiner_system(families), qr.blind_system(families)
    elif module == "数量关系":
        import quiz_quantity as qq
        examiner, blind = qq.EXAMINER + "\n" + qq.REVIEW_CHECK, qq.BLIND
    else:
        raise ValueError(f"{module} 暂无审核包，按 agent-mode.md 手工派审")
    if anchored:
        from quiz_verbal import ANCHOR_RULE
        examiner += "\n" + ANCHOR_RULE
    return blind, examiner


def _groups(rows: list, size: int) -> list[list]:
    if not rows:
        return []
    count = max(1, -(-len(rows) // size))
    step = -(-len(rows) // count)
    return [rows[i:i + step] for i in range(0, len(rows), step)]


def build_kit(out_dir: Path, run: dict, per_item: list[dict], questions: list[dict], items: list[dict],
              raw_questions: list[dict], cards: dict[str, str], anchored: bool) -> dict:
    module = run["module"]
    two_role = module == "判断推理"
    if two_role and out_dir.exists() and any(out_dir.iterdir()):
        raise ValueError("判断审核包须用空白新目录；已有批次不得覆盖或改换审核模式")
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "questions.json").write_text(json.dumps({"questions": raw_questions}, ensure_ascii=False, indent=1),
                                            encoding="utf-8")
    needs_checker, needs_usage = {}, {}
    for index, item in enumerate(items):
        formal = item.get("formal") or {}
        deduction = formal.get("verdict") == "PASS" and (questions[index].get("formal") or {}).get("ask") != "same_structure"
        # 演绎仍由程序验算；非演绎判断的断言与题面核查由同一考官完成。
        needs_usage[index] = module in {"言语理解与表达", "判断推理"} and not deduction
        needs_checker[index] = module == "言语理解与表达" and needs_usage[index] and bool(item.get("claims"))
    tasks = []

    def write(role, n, payload, template, system, ids):
        stem = f"{role}_g{n}"
        files = {key: out_dir / f"{stem}{suffix}" for key, suffix in
                 (("input", ".json"), ("template", ".template.json"), ("output", ".out.json"), ("prompt", ".prompt.md"))}
        files["input"].write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
        files["template"].write_text(json.dumps(template, ensure_ascii=False, indent=1), encoding="utf-8")
        rules = KIT_RULES.format(**{k: str(v) for k, v in files.items()})
        files["prompt"].write_text(system.strip() + "\n\n" + rules + "\n", encoding="utf-8")
        tasks.append({"role": role, "group": n, "questions": ids, **{k: str(v) for k, v in files.items()}})

    indices = list(range(len(questions)))
    for n, group in enumerate(_groups(indices, BLIND_GROUP), 1):
        tags = [per_item[i]["tag"] for i in group]
        blind_sys, _ = _systems(module, tags, anchored)
        payload = {"questions": [_public(questions[i], False) for i in group]}
        template = {"questions": [{"id": questions[i]["external_id"], "answer": "", "steps": "", "also_valid": [],
                                   "unsolvable": False, "reason": "", "actual_difficulty": "", "difficulty_reason": ""}
                                  for i in group]}
        write("blind", n, payload, template, blind_sys, [i + 1 for i in group])
    batch_slots = [{k: s[k] for k in ("tag", "count", "kaofa_variant_name", "brief") if s.get(k)} for s in run.get("slots", [])]
    batch_questions = [{"id": q["external_id"], "tags": q.get("tags") or [], "stem": q.get("stem")} for q in questions]
    for n, group in enumerate(_groups(indices, REVIEW_GROUP), 1):
        tags = [per_item[i]["tag"] for i in group]
        _, exam_sys = _systems(module, tags, anchored)
        if two_role:
            exam_sys += "\n" + LOGIC_EXAMINER
        exam_items = []
        for i in group:
            claims = [] if needs_checker[i] or (two_role and needs_usage[i]) else items[i]["claims"]
            entry = {"question": _public(questions[i], True), "declared_kaofa": per_item[i]["tag"],
                     "declared_difficulty": per_item[i].get("difficulty") or "mid",
                     "declared_brief": per_item[i].get("brief", ""), "necessity_claims": claims}
            if two_role and needs_usage[i]:
                entry["usage_claims"] = items[i]["claims"]
            for key in ("gd_reference", "gd_anchor"):
                if items[i].get(key):
                    entry[key] = items[i][key]
            if (items[i].get("formal") or {}).get("verdict") == "PASS":
                entry["formal"] = questions[i].get("formal")
                entry["formal_result"] = {k: items[i]["formal"].get(k) for k in ("correct", "options", "models")}
            exam_items.append(entry)
        payload = {"items": exam_items, "kaofa_canon": {per_item[i]["tag"]: cards.get(per_item[i]["tag"], "") for i in group},
                   "batch_slots": batch_slots, "batch_questions": batch_questions}
        template = {"questions": [{"id": questions[i]["external_id"], "verdict": "", "actual_difficulty": "",
                                   "difficulty_reason": "", "analysis_check": "",
                                   "necessity_checks": [{"claim_index": c["claim_index"], "valid": None, "reason": ""}
                                                        for c in ([] if needs_checker[i] or (two_role and needs_usage[i]) else items[i]["claims"])],
                                   **({"usage_checks": [{"claim_index": c["claim_index"], "valid": None, "reason": ""}
                                                        for c in items[i]["claims"]],
                                       "question_check": {"valid": None, "reason": ""}}
                                      if two_role and needs_usage[i] else {}),
                                   "difficulty_ok": None, "kaodian_ok": None, "style_ok": None, "analysis_ok": None,
                                   "brief_ok": None, "variant_match": {"ok": None, "reason": "", "quote": ""},
                                   **({"formal_ok": None, "formal_reason": ""}
                                      if (items[i].get("formal") or {}).get("verdict") == "PASS" else {}),
                                   **({"option_group_check": {}} if "逻辑填空" in per_item[i]["tag"] and run.get("fill_option_policy") else {}),
                                   **({"order_checks": []} if "语句排序" in per_item[i]["tag"] and run.get("verbal_quality_policy") else {}),
                                   **({"quantity_check": {"reference_id": "", "shortest_solution": "",
                                                          "difficulty_comparison": "", "removable_text": [],
                                                          "structure_ok": None, "structure_reason": "",
                                                          "training_value": "", "added_burden": "", "burden_ok": None,
                                                          **({"insight": "", "steps": None, "classes": None,
                                                              "extra_unknowns": None}
                                                             if per_item[i].get("difficulty") == "hard" else {})}}
                                      if module == "数量关系" else {}),
                                   "issues": []} for i in group]}
        write("examiner", n, payload, template, exam_sys, [i + 1 for i in group])
    # 核查官独立分组，不与考官组绑定：没有断言的题不派，避免空跑。
    checked = [i for i in indices if needs_checker[i]]
    for n, group in enumerate(_groups(checked, CHECKER_GROUP), 1):
        payload = {"questions": [{**_public(questions[i], False), "claims": items[i]["claims"]} for i in group]}
        template = {"usage": {str(i + 1): {"usage_checks": [{"claim_index": c["claim_index"], "valid": None, "reason": ""}
                                                            for c in items[i]["claims"]],
                                           **({"question_check": {"valid": None, "reason": ""}} if module == "判断推理" else {})}
                              for i in group}}
        write("checker", n, payload, template, CHECKER, [i + 1 for i in group])
    kit = {"module": module, "batch_id": run["batch_id"], "questions": str(out_dir / "questions.json"), "tasks": tasks,
           **({"review_mode": LOGIC_REVIEW_MODE} if two_role else {})}
    (out_dir / "kit.json").write_text(json.dumps(kit, ensure_ascii=False, indent=1), encoding="utf-8")
    return kit


def _index(qid: str) -> str:
    return str(int(str(qid).rsplit("_", 1)[1]))


def assemble(kit_dir: Path) -> Path:
    kit = json.loads((kit_dir / "kit.json").read_text(encoding="utf-8"))
    questions = json.loads(Path(kit["questions"]).read_text(encoding="utf-8"))["questions"]
    blind, examiner, missing = {}, {}, []
    usage = {}
    for task in kit["tasks"]:
        path = Path(task["output"])
        if not path.exists():
            missing.append(path.name)
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        if kit.get("review_mode") == LOGIC_REVIEW_MODE:
            if task["role"] not in ("blind", "examiner"):
                raise ValueError("两审kit只能含盲解与解析审查任务")
            expected = [row["id"] for row in json.loads(Path(task["template"]).read_text(encoding="utf-8"))["questions"]]
            actual = [row.get("id") for row in data.get("questions", [])]
            if len(actual) != len(expected) or set(actual) != set(expected):
                raise ValueError(f"子agent输出须完整覆盖本组题号且不得重复：{path.name}")
        if task["role"] == "checker":
            usage.update({str(k): v for k, v in (data.get("usage") or {}).items()})
            continue
        target = blind if task["role"] == "blind" else examiner
        for row in data.get("questions") or []:
            target[_index(row["id"])] = {k: v for k, v in row.items() if k != "id"}
    if missing:
        raise SystemExit("缺少子 agent 输出：" + "、".join(missing))
    for key, row in usage.items():
        examiner.setdefault(key, {}).update({k: v for k, v in row.items() if k in ("usage_checks", "question_check")})
    review = {"module": kit["module"], "auditor": "dsh-subagent", "questions": questions,
              **({"review_mode": kit["review_mode"]} if kit.get("review_mode") else {}),
              "review": {"blind": blind, "examiner": examiner}}
    out = kit_dir / "review.json"
    out.write_text(json.dumps(review, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "assemble":
        raise SystemExit("用法：python3 scripts/dsh_kit.py assemble <审核包目录>")
    print(json.dumps({"status": "assembled", "review": str(assemble(Path(sys.argv[2])))}, ensure_ascii=False))
