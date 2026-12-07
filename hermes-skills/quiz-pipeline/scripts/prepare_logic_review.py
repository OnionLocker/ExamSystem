#!/usr/bin/env python3
"""Prepare and freeze fresh logic review prompts; this does not dispatch agents."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[3]
SPEC = Path(__file__).resolve().parents[1] / "references/dsh-logic.md"
sys.path.insert(0, str(ROOT / "scripts"))
from dsh_kit import KIT_RULES, LOGIC_REVIEW_MODE

MANIFEST = "dispatch-manifest.json"
CARD_KEYS = ("common", "blind", "examiner", "checker", "M", "N", "S", "R")


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def encoded(value) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def load_cards(path: Path) -> tuple[str, dict[str, str]]:
    text = path.read_text(encoding="utf-8")
    versions = re.findall(r"质量标识\s*\*\*`([^`]+)`\*\*", text)
    if len(versions) != 1:
        raise ValueError("规范必须有唯一质量标识")
    cards = {}
    for key in CARD_KEYS:
        start, end = f"<!-- logic-card:{key} -->", f"<!-- /logic-card:{key} -->"
        if text.count(start) != 1 or text.count(end) != 1:
            raise ValueError(f"规范卡片标记缺失或重复：{key}")
        body = text.split(start, 1)[1].split(end, 1)[0].strip()
        match = re.fullmatch(r"```(?:text)?\n(.*?)\n```", body, re.DOTALL)
        if body.count("```") != 2 or not match or not match[1].strip():
            raise ValueError(f"规范卡片须为单个非空代码围栏：{key}")
        cards[key] = match[1].strip()
    return versions[0], cards


def review_mode(path: Path) -> str | None:
    modes = re.findall(r"<!-- logic-review-mode: ([^ ]+) -->", path.read_text(encoding="utf-8"))
    if len(modes) > 1 or modes and modes[0] != LOGIC_REVIEW_MODE:
        raise ValueError("规范审核模式无效或重复")
    return modes[0] if modes else None


def inside(root: Path, value: str) -> Path:
    if not isinstance(value, str) or not value:
        raise ValueError("kit路径必须是非空字符串")
    path = Path(value).absolute()
    resolved = path.resolve()
    if not resolved.is_relative_to(root) or path != resolved:
        raise ValueError(f"路径须位于kit目录内，且不得经符号链接：{value}")
    return resolved


def number(qid: str, batch: str) -> int:
    match = re.fullmatch(re.escape(batch) + r"_([0-9]+)", str(qid))
    if not match or int(match[1]) < 1:
        raise ValueError(f"非法全局题号：{qid}")
    return int(match[1])


def rows_by_number(rows: list, batch: str) -> dict[int, dict]:
    if not isinstance(rows, list) or not rows:
        raise ValueError("任务题目列表不能为空")
    result = {}
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("题目记录必须是对象")
        n = number(row.get("id", ""), batch)
        if n in result:
            raise ValueError(f"重复题号：{n}")
        result[n] = row
    return result


def prepare(kit_dir: Path, risk_map: Path, spec: Path = SPEC, *, _coverage=None) -> dict:
    root = kit_dir.resolve()
    manifest_path = root / MANIFEST
    if manifest_path.exists() or (root / "review.json").exists():
        raise ValueError("已冻结或已组装的kit不可修改；请生成新目录")
    kit_path = inside(root, str(root / "kit.json"))
    kit_bytes = kit_path.read_bytes()
    kit = json.loads(kit_bytes)
    if kit.get("module") != "判断推理" or not kit.get("batch_id"):
        raise ValueError("仅支持具有batch_id的判断推理kit")
    tasks = kit.get("tasks")
    if not isinstance(tasks, list) or not tasks:
        raise ValueError("kit必须有标准tasks")
    risks = json.loads(risk_map.read_bytes())
    if not isinstance(risks, dict) or set(risks) != set("MNSR"):
        raise ValueError("risk-map必须且只能含M/N/S/R四键")
    for key, values in risks.items():
        if not isinstance(values, list) or any(type(n) is not int or n < 1 for n in values) or len(values) != len(set(values)):
            raise ValueError(f"风险卡题号须为不重复正整数：{key}")
    version, cards = load_cards(spec)
    mode = kit.get("review_mode")
    if mode != review_mode(spec) or mode not in (None, LOGIC_REVIEW_MODE):
        raise ValueError("kit与规范审核模式不一致；旧三审kit不得改为两审，请生成新目录")
    files, inode_paths, claimed_paths = {}, {}, set()

    def claim(value: str, required: bool = True) -> tuple[Path, bytes | None]:
        path = inside(root, value)
        if path in claimed_paths or path.name == MANIFEST or path == root / "review.json":
            raise ValueError(f"kit文件路径别名或重复：{value}")
        claimed_paths.add(path)
        if path.exists():
            stat = path.stat()
            inode = (stat.st_dev, stat.st_ino)
            if inode in inode_paths:
                raise ValueError(f"kit文件不得共享同一inode：{value}")
            inode_paths[inode] = path
            if not required:
                raise ValueError(f"已有角色输出，不得修改：{value}")
            data = path.read_bytes()
            files[str(path.relative_to(root))] = digest(data)
            return path, data
        if required:
            raise ValueError(f"kit文件缺失：{value}")
        return path, None

    claim(str(kit_path))
    if (root / "round-manifest.json").exists():
        claim(str(root / "round-manifest.json"))
    _, question_bytes = claim(kit["questions"])
    questions = json.loads(question_bytes)["questions"]
    source = {}
    for index, question in enumerate(questions, 1):
        n = number(question["external_id"], kit["batch_id"]) if question.get("external_id") else index
        if n in source:
            raise ValueError(f"整卷题号重复：{n}")
        source[n] = question
    if any(set(values) - set(source) for values in risks.values()):
        raise ValueError("risk-map含不属于本kit整卷题稿的题号")
    changes, outputs, seen = [], [], set()
    for task in tasks:
        role, ids = task.get("role"), task.get("questions")
        roles = ("blind", "examiner") if mode == LOGIC_REVIEW_MODE else ("blind", "examiner", "checker")
        if role not in roles or not isinstance(ids, list) or not ids:
            raise ValueError("任务role/questions无效")
        if any(type(n) is not int or n not in source for n in ids) or len(ids) != len(set(ids)):
            raise ValueError("任务题号须唯一且属于本kit")
        if any((role, n) in seen for n in ids):
            raise ValueError("同一角色不得重复审核同一题号")
        seen.update((role, n) for n in ids)
        paths, blobs = {}, {}
        for field in ("input", "template", "prompt", "output"):
            paths[field], blobs[field] = claim(task[field], field != "output")
        outputs.append(str(paths["output"].relative_to(root)))
        payload, template = json.loads(blobs["input"]), json.loads(blobs["template"])
        if role == "examiner":
            items = payload["items"]
            rows = rows_by_number([item["question"] for item in items], kit["batch_id"])
        else:
            rows = rows_by_number(payload["questions"], kit["batch_id"])
        if mode == LOGIC_REVIEW_MODE and role == "blind":
            if set(payload) != {"questions"} or any(set(row) != {"id", "stem", "options"} for row in rows.values()):
                raise ValueError("两审盲解输入只能含题号、题干和选项")
        if role == "checker":
            usage = template.get("usage", {})
            template_ids = {int(n) for n in usage if str(n).isdigit() and str(int(n)) == str(n)}
            if len(template_ids) != len(usage):
                raise ValueError("checker模板须保留原全局题号键")
        else:
            template_rows = rows_by_number(template["questions"], kit["batch_id"])
            template_ids = set(template_rows)
            if any(template_rows[n]["id"] != rows.get(n, {}).get("id") for n in template_ids):
                raise ValueError("input与template的全局ID不一致")
        if set(rows) != set(ids) or template_ids != set(ids):
            raise ValueError("task、input、template题号不一致")
        for n, row in rows.items():
            keys = ("stem", "options", "answer", "analysis") if role == "examiner" else ("stem", "options")
            expected = {**source[n], "options": [{"key": o.get("key"), "text": o.get("text")}
                                                  for o in source[n].get("options", [])]}
            if any(row.get(k) != expected.get(k) for k in keys):
                raise ValueError(f"第{n}题input与当前题稿内容不一致")
            if role != "examiner" and any(k in row for k in ("answer", "analysis", "formal")):
                raise ValueError("盲解/核查输入不得携带答案、解析或formal")
        if role == "examiner":
            for item in items:
                n = number(item["question"]["id"], kit["batch_id"])
                if item.get("formal") != source[n].get("formal"):
                    raise ValueError(f"第{n}题formal与题稿不一致")
                if mode == LOGIC_REVIEW_MODE and (not item.get("formal") or item["formal"].get("ask") == "same_structure"):
                    from generation_gate import lite_necessity_claims
                    claims = lite_necessity_claims({**source[n], "category": "判断推理"}, reasoning=True)
                    expected_claims = [{"claim_index": i, "claim": claim} for i, claim in enumerate(claims)]
                    expected_checks = [{"claim_index": i, "valid": None, "reason": ""} for i in range(len(claims))]
                    row = template_rows[n]
                    if (item.get("usage_claims") != expected_claims or row.get("usage_checks") != expected_checks
                            or row.get("question_check") != {"valid": None, "reason": ""}
                            or row.get("necessity_checks") != []):
                        raise ValueError(f"第{n}题两审模板须保留全部原句和未填写的题面核查")
        text = blobs["prompt"].decode()
        suffix = KIT_RULES.format(**{key: task[key] for key in ("input", "template", "output")}) + "\n"
        if text.count("执行要求：") != 1 or not text.endswith("\n\n" + suffix):
            raise ValueError("非新鲜prompt：动态尾段不匹配或存在尾随旧卡；请生成新kit")
        selected = [cards["common"], cards[role]]
        for key in "MNSR":
            relevant = [n for n in ids if n in risks[key]]
            if relevant:
                selected.append(f"适用题号：{'、'.join(map(str, relevant))}\n{cards[key]}")
        new_prompt = (version + "\n\n" + "\n\n".join(selected) + "\n\n" + suffix).encode()
        changes.append((paths["prompt"], blobs["prompt"], new_prompt))
        files[str(paths["prompt"].relative_to(root))] = digest(new_prompt)
    if mode == LOGIC_REVIEW_MODE:
        blind_ids = {n for role, n in seen if role == "blind"}
        examiner_ids = {n for role, n in seen if role == "examiner"}
        if _coverage is not None:
            actual = {"blind": sorted(blind_ids), "examiner": sorted(examiner_ids)}
            if actual != _coverage:
                raise ValueError("局部任务与已校验coverage不一致")
        elif not blind_ids or blind_ids != examiner_ids:
            raise ValueError("两审任务须覆盖相同题号的盲解与解析审查")
    manifest = {"version": version, "files": files, "outputs": outputs,
                **({"review_mode": mode} if mode else {}),
                "risk_map": risks, "risk_map_sha256": digest(encoded(risks)),
                "cards_sha256": digest(encoded(cards)),
                "boundary": "仅限新建未派发kit；本工具不能证明平台从未派发。prepare后才允许派发；任何变化须新建轮次。"}
    # Reserve once, after validating every task, so a second preparer cannot rewrite it.
    with manifest_path.open("x", encoding="utf-8") as stream:
        stream.write(encoded(manifest).decode())
    try:
        for path, _, content in changes:
            path.write_bytes(content)
    except OSError:
        for path, old, _ in changes:
            path.write_bytes(old)
        manifest_path.unlink()
        raise
    return {"status": "prepared", "version": version, "tasks": len(tasks), "manifest": str(manifest_path)}


def prepare_partial(kit_dir: Path, risk_map: Path, full_kit: Path, spec: Path = SPEC) -> dict:
    """Only a frozen round's exact pending subset may omit a review role."""
    verify(full_kit, spec)
    frozen = json.loads((full_kit / MANIFEST).read_bytes())
    if "round-manifest.json" not in frozen["files"]:
        raise ValueError("局部包必须关联已冻结round覆盖记录")
    state = json.loads((full_kit / "round-manifest.json").read_bytes())
    if kit_dir.resolve() != (full_kit.resolve() / "pending") or state["dispatch"] != "pending":
        raise ValueError("局部包位置与round记录不一致")
    original = json.loads((full_kit / "kit.json").read_bytes())
    partial = json.loads((kit_dir / "kit.json").read_bytes())
    for role in ("blind", "examiner"):
        whole = {n for task in original["tasks"] if task["role"] == role for n in task["questions"]}
        pending, reused = state["pending"][role], {int(n) for n in state["reuse"][role]}
        if (len(pending) != len(set(pending)) or set(pending) & reused or set(pending) | reused != whole):
            raise ValueError("局部coverage与复用证据必须无重叠完整覆盖原包")
    if partial.get("review_mode") != LOGIC_REVIEW_MODE or partial["batch_id"] != original["batch_id"]:
        raise ValueError("局部包身份不一致")
    if Path(partial["questions"]).read_bytes() != Path(original["questions"]).read_bytes():
        raise ValueError("局部包必须保留完整题稿")
    for task in partial["tasks"]:
        matches = [t for t in original["tasks"] if (t["role"], t["group"]) == (task["role"], task["group"])]
        if len(matches) != 1:
            raise ValueError("局部包分组来源不存在")
        source = matches[0]
        wanted = set(task["questions"])
        for key in ("input", "template"):
            expected = json.loads(Path(source[key]).read_bytes())
            field = "items" if key == "input" and task["role"] == "examiner" else "questions"
            expected[field] = [r for r in expected[field] if number(
                (r["question"] if field == "items" else r)["id"], original["batch_id"]) in wanted]
            if json.loads(Path(task[key]).read_bytes()) != expected:
                raise ValueError("局部包必须原样裁取完整kit的input/template")
    version, cards = load_cards(spec)
    if (version, digest(encoded(cards))) != (frozen["version"], frozen["cards_sha256"]):
        raise ValueError("完整包与局部包须使用同版规范卡")
    return prepare(kit_dir, risk_map, spec, _coverage=state["pending"])


def verify(kit_dir: Path, spec: Path = SPEC) -> dict:
    root = kit_dir.resolve()
    manifest = json.loads((root / MANIFEST).read_bytes())
    for name, expected in manifest["files"].items():
        path = inside(root, str(root / name))
        if not path.is_file() or digest(path.read_bytes()) != expected:
            raise ValueError(f"冻结文件已变更或缺失：{name}")
    if digest(encoded(manifest["risk_map"])) != manifest["risk_map_sha256"]:
        raise ValueError("冻结risk-map内容与哈希不一致")
    warnings = []
    try:
        version, cards = load_cards(spec)
        if (version != manifest["version"] or digest(encoded(cards)) != manifest["cards_sha256"]
                or review_mode(spec) != manifest.get("review_mode")):
            warnings.append("当前规范已更新；本轮保留原派卡，不默改。新轮次重新prepare。")
    except (OSError, ValueError):
        warnings.append("当前规范无法读取或格式已变；仅验证本轮冻结文件。")
    return {"status": "verified", "version": manifest["version"], "files": len(manifest["files"]), "warnings": warnings}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    prep = sub.add_parser("prepare")
    prep.add_argument("kit_dir", type=Path)
    prep.add_argument("--risk-map", type=Path, required=True)
    check = sub.add_parser("verify")
    check.add_argument("kit_dir", type=Path)
    args = parser.parse_args()
    try:
        result = prepare(args.kit_dir, args.risk_map) if args.command == "prepare" else verify(args.kit_dir)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        parser.exit(1, f"错误：{exc}\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
