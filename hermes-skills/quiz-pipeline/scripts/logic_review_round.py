#!/usr/bin/env python3
"""Freeze and collect bounded, per-question logic review rounds; never approve or import questions."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from copy import deepcopy
import difflib
import fcntl
import json
from pathlib import Path
import shutil

import prepare_logic_review as frozen
from dsh_kit import assemble, LOGIC_REVIEW_MODE
from generation_gate import adjudication_ok

ROUND = "round-manifest.json"
RESULT = "round-result.json"
ROLES = ("blind", "examiner")
CONTENT = ("stem", "options", "answer", "analysis", "formal")
# 修复与重设计用尽后，允许把该题位换成一道实质新题；新题重新双审，不继承旧证据。
# 每题至多一次、每套至多两题，且新旧题干相似度须低于替换阈值，避免“改一句话刷轮次”。
REPLACE_LIMIT = 2
REPLACE_SIMILARITY = 0.6


def read(path):
    return json.loads(Path(path).read_bytes())


def write(path, value):
    Path(path).write_bytes(frozen.encoded(value))


def hash_file(path):
    return frozen.digest(Path(path).read_bytes())


@contextmanager
def locked_head(plan_path, batch):
    plan_path = Path(plan_path).resolve()
    name = ".logic-review-" + frozen.digest(batch.encode())[:16]
    head = plan_path.parent / (name + ".head.json")
    with (plan_path.parent / (name + ".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield head


def advance_head(path, plan_path, root, status):
    temp = path.with_suffix(".tmp")
    write(temp, {"plan_path": str(Path(plan_path).resolve()), "kit": str(root), "status": status,
                 **({"result_sha256": hash_file(root / RESULT)} if status != "prepared" else {})})
    temp.replace(path)


def context(root, plan):
    """Check the complete source kit against its frozen slot/canon contract."""
    kit = read(root / "kit.json")
    if kit.get("review_mode") != LOGIC_REVIEW_MODE or kit.get("module") != "判断推理":
        raise ValueError("round仅支持新建two-role-v1判断kit，不迁移历史轮次")
    if (plan.get("batch_id", kit["batch_id"]) != kit["batch_id"] or plan.get("module") != kit["module"]):
        raise ValueError("plan与kit身份不一致")
    slots = [slot for slot in plan["slots"] for _ in range(int(slot["count"]))]
    questions = read(frozen.inside(root, kit["questions"]))["questions"]
    if not questions or len(questions) != len(slots):
        raise ValueError("完整kit题量与plan不一致")
    source = {}
    for n, question in enumerate(questions, 1):
        if question.get("external_id") and frozen.number(question["external_id"], kit["batch_id"]) != n:
            raise ValueError("完整kit必须保留顺序一致的唯一全局题号")
        source[n] = question
    expected_slots = [{k: s[k] for k in ("tag", "count", "kaofa_variant_name", "brief") if s.get(k)}
                      for s in plan["slots"]]
    expected_batch = [{"id": f"{kit['batch_id']}_{n:02d}", "tags": [slots[n - 1]["tag"]],
                       "stem": q["stem"]} for n, q in source.items()]
    seen, contexts = set(), {}
    for task in kit["tasks"]:
        role = task["role"]
        if role not in ROLES:
            raise ValueError("round不能接收第三角色或历史checker")
        payload = read(frozen.inside(root, task["input"]))
        for n in task["questions"]:
            if (role, n) in seen or n not in source:
                raise ValueError("完整kit任务题号重复或越界")
            seen.add((role, n))
        if role != "examiner":
            continue
        if payload.get("batch_slots") != expected_slots or payload.get("batch_questions") != expected_batch:
            raise ValueError("考官batch_slots/batch_questions与plan和题稿不一致")
        wanted = set(task["questions"])
        canon = {}
        for n in wanted:
            slot = slots[n - 1]
            tag = slot["tag"]
            card = plan.get("kaofa_canon", {}).get(tag, slot.get("definition"))
            if card is None:
                raise ValueError("plan须冻结kaofa_canon或slot.definition，不现场查询考点数据")
            canon[tag] = card
        if payload.get("kaofa_canon") != canon:
            raise ValueError("考官canon与冻结plan不一致")
        for item in payload["items"]:
            n = frozen.number(item["question"]["id"], kit["batch_id"])
            slot = slots[n - 1]
            if n not in wanted or n in contexts or any(item.get(k) != v for k, v in {
                    "declared_kaofa": slot["tag"], "declared_difficulty": slot.get("difficulty") or "mid",
                    "declared_brief": slot.get("brief", "")}.items()):
                raise ValueError("考官item/metadata与槽位不一致")
            contexts[n] = {"question": source[n], "slot": slot, "item": item, "canon": canon[slot["tag"]]}
    if seen != {(role, n) for role in ROLES for n in source} or set(contexts) != set(source):
        raise ValueError("round输入必须是覆盖全部题号的完整双审kit")
    return kit, source, contexts


def complete(template, row, question, role):
    """Validate filled evidence, accepting a fully explained REJECT without turning it into PASS."""
    def visit(expected, value, key=""):
        if isinstance(expected, dict):
            if not isinstance(value, dict) or not set(expected).issubset(value):
                raise ValueError(f"输出缺少模板字段：{key}")
            for child in expected:
                visit(expected[child], value[child], child)
        elif isinstance(expected, list):
            if not isinstance(value, list):
                raise ValueError(f"输出须为数组：{key}")
            if key in ("usage_checks", "necessity_checks"):
                if [r.get("claim_index") for r in value if isinstance(r, dict)] != [r["claim_index"] for r in expected] or len(value) != len(expected):
                    raise ValueError("claims序号须原样完整覆盖且不得重复")
                for a, b in zip(expected, value):
                    visit(a, b, key)
            elif any(not isinstance(v, str) or not v.strip() for v in value):
                raise ValueError(f"数组条目须为非空文字：{key}")
        elif expected is None or isinstance(expected, bool):
            if type(value) is not bool:
                raise ValueError(f"判定必须填写true或false：{key}")
        elif isinstance(expected, int):
            if type(value) is not int or value != expected:
                raise ValueError(f"不得改写模板索引：{key}")
        elif not isinstance(value, str) or (expected and value != expected):
            raise ValueError(f"输出文字/固定标识无效：{key}")
        elif not value.strip() and not (role == "blind" and key in ("reason", "answer")):
            raise ValueError(f"证据文字未填写：{key}")
    visit(template, row)
    if row["actual_difficulty"] not in ("easy", "mid", "hard"):
        raise ValueError("实际难度档位无效")
    keys = {o["key"] for o in question["options"]}
    if role == "blind":
        if row["answer"] not in keys and not (row["unsolvable"] and row["answer"] == ""):
            raise ValueError("盲解答案为空或不属于选项")
        if len(set(row["also_valid"])) != len(row["also_valid"]) or set(row["also_valid"]) - keys:
            raise ValueError("also_valid须为唯一合法选项")
        if row["unsolvable"] and not row["reason"].strip():
            raise ValueError("无解判断须有原因")
    else:
        if row["verdict"] not in ("PASS", "REJECT"):
            raise ValueError("考官verdict未填写或无效")
        quote = row["variant_match"]["quote"]
        if len(quote.strip()) < 6 or not any(quote in text for text in [question["stem"], *[o["text"] for o in question["options"]]]):
            raise ValueError("variant_match.quote须引用题面至少6字")


def passed(role, row, question, ruling=None):
    if role == "blind":
        agreed = row["answer"] == question["answer"] or ruling and adjudication_ok(
            {"blind": row, "adjudication": {**ruling, "blind_answer": row["answer"]}}, question["answer"])
        return bool(agreed and row["unsolvable"] is False and not row["also_valid"])
    flags = ("difficulty_ok", "kaodian_ok", "style_ok", "analysis_ok", "brief_ok")
    return (row["verdict"] == "PASS" and not row["issues"] and all(row[k] is True for k in flags)
            and row["variant_match"]["ok"] is True and row.get("formal_ok", True) is True
            and all(c["valid"] for key in ("usage_checks", "necessity_checks") for c in row.get(key, []))
            and ("question_check" not in row or row["question_check"]["valid"] is True
                 and row["question_check"]["reason"].startswith("PASS")))


def output_rows(root, kit, source):
    evidence = {role: {} for role in ROLES}
    for task in kit["tasks"]:
        path = frozen.inside(root, task["output"])
        payload = read(path)
        rows = frozen.rows_by_number(payload["questions"], kit["batch_id"])
        templates = frozen.rows_by_number(read(task["template"])["questions"], kit["batch_id"])
        if set(rows) != set(task["questions"]) or set(rows) != set(templates):
            raise ValueError("真实输出须唯一完整覆盖分组题号")
        for n, row in rows.items():
            complete(templates[n], row, source[n], task["role"])
            evidence[task["role"]][str(n)] = {"row": row, "source_round": str(root),
                "output": str(path), "sha256": hash_file(path)}
    return evidence


def verify_round(root, spec=frozen.SPEC):
    frozen.verify(root, spec)
    manifest = read(root / frozen.MANIFEST)
    if ROUND not in manifest["files"]:
        raise ValueError("缺少已冻结round记录；历史kit仅可原样verify")
    state = read(root / ROUND)
    if state["dispatch"] == "pending":
        frozen.verify(root / "pending", spec)
    return state


def previous_evidence(root, spec, replaced=()):
    state = verify_round(root, spec)
    result = read(root / RESULT)
    if result["round_sha256"] != hash_file(root / ROUND):
        raise ValueError("旧轮结果与冻结round不一致")
    kit, source, _ = context(root, state["plan"])
    assigned = {role: {} for role in ROLES}
    for task in kit["tasks"]:
        if hash_file(task["output"]) != result["assembled_outputs"].get(task["output"]):
            raise ValueError("旧完整输出hash已变化")
        assigned[task["role"]].update({str(n): row for n, row in frozen.rows_by_number(
            read(task["output"])["questions"], kit["batch_id"]).items()})
    for role, records in result["evidence"].items():
        for key, record in records.items():
            origin = Path(record["source_round"])
            frozen.verify(origin, spec)
            tasks = read(origin / "kit.json")["tasks"]
            if (not any(t["role"] == role and t["output"] == record["output"] and int(key) in t["questions"] for t in tasks)
                    or record["row"] != assigned[role].get(key)):
                raise ValueError("复用行必须绑定源轮真实task及对应角色题号")
            if hash_file(record["output"]) != record["sha256"]:
                raise ValueError("旧审核证据hash已变化")
            actual = [row for row in read(record["output"])["questions"] if row.get("id") == record["row"].get("id")]
            if actual != [record["row"]]:
                raise ValueError("旧轮记录不是源输出中的真实原行")
    review_path = root / "review.json"
    review = read(review_path)
    if review["questions"] != list(source.values()) or any(review["review"][role] != {
            key: {k: v for k, v in row.items() if k != "id"} for key, row in assigned[role].items()} for role in ROLES):
        raise ValueError("裁决来源review的题稿/双审证据不得改变")
    rulings = {}
    for key, ruling in review["review"].get("adjudication", {}).items():
        if key in result["evidence"]["blind"] and isinstance(ruling, dict):
            blind, examiner = (result["evidence"][role][key]["row"] for role in ROLES)
            valid = adjudication_ok({"blind": blind, "adjudication": {**ruling, "blind_answer": blind["answer"]}}, source[int(key)]["answer"])
            if valid and passed("examiner", examiner, source[int(key)]) and passed("blind", blind, source[int(key)], ruling):
                rulings[key] = {"ruling": ruling, "source_review": str(review_path), "sha256": hash_file(review_path)}
    if any(state["changes_used"][str(n)] >= 2 and not passed(role, result["evidence"][role][str(n)]["row"], q,
                                                          rulings.get(str(n), {}).get("ruling"))
           for n, q in source.items() for role in ROLES if str(n) not in replaced):
        raise ValueError("上一轮重设计后仍失败，已blocked；保留草稿，不得继续刷轮次（可整题替换：kind=replace）")
    return state, result, rulings


def clone_pending(root, kit, pending):
    target = root / "pending"
    target.mkdir()
    (target / "questions.json").write_bytes(Path(kit["questions"]).read_bytes())
    tasks = []
    for original in kit["tasks"]:
        ids = [n for n in original["questions"] if n in pending[original["role"]]]
        if not ids:
            continue
        task = {**original, "questions": ids}
        for key in ("input", "template", "prompt", "output"):
            task[key] = str(target / Path(original[key]).name)
        for key in ("input", "template"):
            payload = read(original[key])
            field = "items" if key == "input" and original["role"] == "examiner" else "questions"
            payload[field] = [r for r in payload[field] if frozen.number(
                (r["question"] if field == "items" else r)["id"], kit["batch_id"]) in ids]
            write(task[key], payload)
        Path(task["prompt"]).write_text("局部重审\n\n" + frozen.KIT_RULES.format(**task) + "\n")
        tasks.append(task)
    write(target / "kit.json", {**kit, "questions": str(target / "questions.json"), "tasks": tasks})


def prepare_round(kit_dir, plan_path, risk_map, previous=None, changes_path=None, spec=frozen.SPEC):
    root, plan_path = Path(kit_dir).resolve(), Path(plan_path).resolve()
    with locked_head(plan_path, read(root / "kit.json")["batch_id"]) as head:
        if head.exists():
            latest = read(head)
            if latest["plan_path"] != str(plan_path) or not previous or str(Path(previous).resolve()) != latest["kit"]:
                raise ValueError("同批必须使用固定原plan路径并从当前head继续；不得省略previous或跳回旧轮")
            if latest["status"] == "prepared":
                raise ValueError("当前head尚未collect；先补齐当前轮真实证据")
            if latest.get("result_sha256") != hash_file(Path(latest["kit"]) / RESULT):
                raise ValueError("当前head记录的真实审核结果hash已变化")
        elif previous:
            raise ValueError("当前plan旁没有本批head，不得迁移旧轮或另开计数链")
        result = _prepare_round(root, plan_path, risk_map, previous, changes_path, spec)
        advance_head(head, plan_path, root, "prepared")
        return result


def _prepare_round(kit_dir, plan_path, risk_map, previous=None, changes_path=None, spec=frozen.SPEC):
    root = Path(kit_dir).resolve()
    if any((root / name).exists() for name in (frozen.MANIFEST, ROUND, RESULT, "pending")):
        raise ValueError("新轮必须使用全新完整kit")
    plan = read(plan_path)
    kit, source, contexts = context(root, plan)
    changes = read(changes_path) if changes_path else {}
    replaced = {key for key, change in changes.items()
                if isinstance(change, dict) and change.get("kind") == "replace"}
    counts = {str(n): 0 for n in source}
    replacements = {}
    reuse = {role: {} for role in ROLES}
    adjudications = {}
    risks = read(risk_map)
    version, cards = frozen.load_cards(spec)
    previous_root, previous_hash = None, None
    if previous:
        previous_root = Path(previous).resolve()
        old_state, old_result, rulings = previous_evidence(previous_root, spec, replaced)
        if old_state["plan"] != plan:
            raise ValueError("同批冻结plan不得改变；不能通过全审重置约束")
        old_kit, old_source, old_contexts = context(previous_root, plan)
        if old_kit["batch_id"] != kit["batch_id"] or set(old_source) != set(source):
            raise ValueError("新旧轮批次和完整题号必须一致")
        previous_hash = hash_file(previous_root / RESULT)
        counts = dict(old_state["changes_used"])
        replacements = dict(old_state.get("replacements") or {})
        old_freeze = read(previous_root / frozen.MANIFEST)
        same_cards = (old_freeze["version"] == version
                      and old_freeze["cards_sha256"] == frozen.digest(frozen.encoded(cards)))
        required_changes = set()
        for n, q in source.items():
            key, old_q = str(n), old_source[n]
            stable = same_cards and all((n in risks[k]) == (n in old_freeze["risk_map"][k]) for k in "MNSR")
            changed = any(q.get(k) != old_q.get(k) for k in CONTENT)
            if changed:
                change = changes.get(key, {})
                if counts[key] >= 2:
                    if change.get("kind") != "replace":
                        raise ValueError(f"第{n}题第三次内容变更被拒绝：修复与重设计已用尽，只能整题替换（kind=replace）")
                    if replacements.get(key):
                        raise ValueError(f"第{n}题已替换过一次，不得再次替换")
                    if sum(replacements.values()) >= REPLACE_LIMIT:
                        raise ValueError(f"本套整题替换已达上限 {REPLACE_LIMIT} 题")
                    old_pass = {role: passed(role, old_result["evidence"][role][key]["row"], old_q,
                                             rulings.get(key, {}).get("ruling")) for role in ROLES}
                    if all(old_pass.values()):
                        raise ValueError(f"第{n}题旧稿双审已通过，不得以替换重抽")
                    ratio = difflib.SequenceMatcher(None, str(old_q.get("stem", "")), str(q.get("stem", ""))).ratio()
                    if ratio >= REPLACE_SIMILARITY:
                        raise ValueError(f"第{n}题替换稿与旧题题干过近（相似度 {ratio:.2f}），须实质性新题")
                    replacements[key] = replacements.get(key, 0) + 1
                    counts[key] = 0
                else:
                    counts[key] += 1
                    if change.get("kind") != ("repair" if counts[key] == 1 else "redesign"):
                        raise ValueError(f"第{n}题须标明本次repair/redesign")
                required_changes.add(key)
            for role in ROLES:
                record = old_result["evidence"][role][key]
                row = record["row"]
                ruling = rulings.get(key, {}).get("ruling")
                if not changed and not passed(role, row, old_q, ruling):
                    raise ValueError(f"第{n}题未改内容但旧{role}已失败；补齐当前轮证据或实际修题，不能刷评审")
                same = contexts[n] == old_contexts[n] if role == "examiner" else all(
                    q.get(k) == old_q.get(k) for k in q.keys() | old_q.keys() if k not in ("answer", "analysis", "formal"))
                carry = ruling if not changed and contexts[n] == old_contexts[n] else None
                if stable and same and passed(role, row, q, carry):
                    reuse[role][key] = record
            if key in rulings and all(key in reuse[role] for role in ROLES):
                adjudications[key] = rulings[key]
        if set(changes) != required_changes:
            raise ValueError("issues/actions记录须恰好覆盖本轮内容变更题号")
        for change in changes.values():
            if any(not isinstance(change.get(k), list) or not change[k]
                   or any(not isinstance(v, str) or not v.strip() for v in change[k]) for k in ("issues", "actions")):
                raise ValueError("每次修复或重设计必须说明非空issues/actions")
    elif changes:
        raise ValueError("首轮不得声明历史修复")
    pending = {role: [n for n in source if str(n) not in reuse[role]] for role in ROLES}
    state = {"schema": "logic-review-round-v1", "plan": plan, "plan_path": str(Path(plan_path).resolve()),
             "previous": str(previous_root) if previous_root else None,
             "previous_result_sha256": previous_hash, "changes": changes, "changes_used": counts,
             "replacements": replacements, "adjudications": adjudications,
             "pending": pending, "reuse": reuse, "dispatch": "pending" if previous and any(pending.values()) else "full" if not previous else "none"}
    prompts = {frozen.inside(root, t["prompt"]): frozen.inside(root, t["prompt"]).read_bytes() for t in kit["tasks"]}
    try:
        write(root / ROUND, state)
        frozen.prepare(root, Path(risk_map), spec)
        if state["dispatch"] == "pending":
            clone_pending(root, kit, pending)
            frozen.prepare_partial(root / "pending", Path(risk_map), root, spec)
    except (OSError, ValueError, KeyError, TypeError):
        for path, data in prompts.items():
            path.write_bytes(data)
        for name in (ROUND, frozen.MANIFEST):
            (root / name).unlink(missing_ok=True)
        if (root / "pending").exists():
            shutil.rmtree(root / "pending")
        raise
    return {"status": "prepared", "kit": str(root), "dispatch": state["dispatch"], "pending": pending,
            "reused": {role: sorted(map(int, reuse[role])) for role in ROLES}}


def collect_round(kit_dir, spec=frozen.SPEC):
    root = Path(kit_dir).resolve()
    state = verify_round(root, spec)
    with locked_head(state["plan_path"], read(root / "kit.json")["batch_id"]) as head:
        if not head.exists() or read(head)["kit"] != str(root):
            raise ValueError("仅当前head轮次可collect")
        result = _collect_round(root, spec)
        advance_head(head, state["plan_path"], root, result["status"])
        return result


def _collect_round(kit_dir, spec=frozen.SPEC):
    root = Path(kit_dir).resolve()
    if (root / RESULT).exists() or (root / "review.json").exists():
        raise ValueError("本轮已经收集，不得覆盖真实证据")
    state = verify_round(root, spec)
    kit, source, _ = context(root, state["plan"])
    if state["previous"]:
        previous = Path(state["previous"])
        replaced = {key for key, change in (state.get("changes") or {}).items()
                    if isinstance(change, dict) and change.get("kind") == "replace"}
        previous_evidence(previous, spec, replaced)
        if hash_file(previous / RESULT) != state["previous_result_sha256"]:
            raise ValueError("上一轮结果hash变化")
    evidence = deepcopy(state["reuse"])
    for record in state["adjudications"].values():
        if hash_file(record["source_review"]) != record["sha256"]:
            raise ValueError("冻结裁决源文件hash变化")
    dispatch = root if state["dispatch"] == "full" else root / "pending"
    if state["dispatch"] != "none":
        fresh = output_rows(dispatch, read(dispatch / "kit.json"), source)
        for role in ROLES:
            if set(fresh[role]) != set(map(str, state["pending"][role])):
                raise ValueError("新证据coverage与冻结pending不一致")
            if set(fresh[role]) & set(evidence[role]):
                raise ValueError("新旧证据题号不得重叠")
            evidence[role].update(fresh[role])
    for role in ROLES:
        if set(evidence[role]) != set(map(str, source)):
            raise ValueError("合并后必须完整且唯一覆盖全部题号双审")
    failed = []
    for task in kit["tasks"]:
        templates = frozen.rows_by_number(read(task["template"])["questions"], kit["batch_id"])
        for n in task["questions"]:
            record = evidence[task["role"]][str(n)]
            if hash_file(record["output"]) != record["sha256"]:
                raise ValueError("待复用旧证据hash变化")
            complete(templates[n], record["row"], source[n], task["role"])
            if not passed(task["role"], record["row"], source[n], state["adjudications"].get(str(n), {}).get("ruling")):
                failed.append(n)
    # Validate every row before materializing any reused output; never synthesize a judgment.
    if state["dispatch"] != "full":
        for task in kit["tasks"]:
            if Path(task["output"]).exists():
                raise ValueError("完整kit输出已存在，拒绝覆盖")
        for task in kit["tasks"]:
            write(task["output"], {"questions": [evidence[task["role"]][str(n)]["row"] for n in task["questions"]]})
    review = assemble(root)
    if state["adjudications"]:
        payload = read(review)
        payload["review"]["adjudication"] = {key: record["ruling"] for key, record in state["adjudications"].items()}
        write(review, payload)
    status = "blocked" if any(state["changes_used"][str(n)] >= 2 for n in failed) else "needs_revision" if failed else "collected"
    result = {"status": status, "failed": sorted(set(failed)), "review": str(review),
              "round_sha256": hash_file(root / ROUND), "evidence": evidence,
              "assembled_outputs": {task["output"]: hash_file(task["output"]) for task in kit["tasks"]},
              "boundary": "仅归并真实证据；未判断自然语言真假，未运行入库。仍须既有dsh-check。"}
    write(root / RESULT, result)
    return {k: v for k, v in result.items() if k not in ("evidence", "assembled_outputs")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    prep = sub.add_parser("prepare")
    prep.add_argument("kit_dir", type=Path)
    for flag in ("plan", "risk-map", "previous", "changes"):
        prep.add_argument("--" + flag, type=Path, required=flag in ("plan", "risk-map"))
    sub.add_parser("collect").add_argument("kit_dir", type=Path)
    args = parser.parse_args()
    try:
        result = (prepare_round(args.kit_dir, args.plan, args.risk_map, args.previous, args.changes)
                  if args.command == "prepare" else collect_round(args.kit_dir))
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.exit(1, f"错误：{exc}\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
