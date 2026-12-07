#!/usr/bin/env python3
"""把 ziliao_dsh_paper.py kit 生成的 r6 静态前缀替换为当前版本短卡（r10）。

背景：`scripts/ziliao_dsh_paper.py kit` 仍输出 r6 静态角色前缀；资料核心流程要求
派发前把 `blind.prompt.md` / `examiner.prompt.md` 的静态前缀整块替换为本版短卡，
边界是动态后缀开头 `只读本任务输入 `。过去各套长在批次目录里各写一份替换脚本，
写法不一致、problems 判定不一致，本脚本是唯一入口。

用法：
  python3 hermes-skills/quiz-pipeline/scripts/ziliao_cards.py --kit W/review-r1/kit_M01
  python3 hermes-skills/quiz-pipeline/scripts/ziliao_cards.py --dir W --paper M01   # 自动找 kit

产物：改写两个 prompt，并写 `card-replace.json`（含卡片/后缀/成品 SHA256 与 problems）。
problems 非空即不可派发（退出码 1）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DOC = ROOT / "hermes-skills" / "quiz-pipeline" / "references" / "dsh-ziliao.md"
SUFFIX_MARK = "只读本任务输入 "


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def read_doc_blocks(doc: Path) -> tuple[str, dict[str, str]]:
    text = doc.read_text(encoding="utf-8")
    version_match = re.search(r"流程标识 \*\*`(gd-ziliao-core-[\w-]+)`\*\*", text)
    if not version_match:
        raise SystemExit(f"无法从 {doc} 解析流程标识")
    version = version_match.group(1)
    blocks: dict[str, str] = {}
    for role in ("blind", "examiner"):
        pattern = re.compile(
            r"<!--\s*(?:r\d+-|ziliao-)?" + role + r"-start\s*-->\s*```text\n(.*?)```\s*<!--\s*(?:r\d+-|ziliao-)?" + role + r"-end\s*-->",
            re.S,
        )
        match = pattern.search(text)
        if not match:
            raise SystemExit(f"{doc} 缺少 {role} 标记块")
        blocks[role] = match.group(1).strip() + "\n"
    return version, blocks


def split_prompt(prompt: str) -> tuple[str, str]:
    idx = prompt.find(SUFFIX_MARK)
    if idx < 0:
        raise SystemExit(f"prompt 缺少动态后缀标记：{SUFFIX_MARK!r}")
    if prompt.find(SUFFIX_MARK, idx + 1) >= 0:
        raise SystemExit(f"prompt 中动态后缀标记出现多次：{SUFFIX_MARK!r}")
    return prompt[:idx], prompt[idx:]


def replace_role(kit: Path, role: str, card: str) -> dict:
    prompt_path = kit / f"{role}.prompt.md"
    if not prompt_path.is_file():
        raise SystemExit(f"缺少 {prompt_path}")
    original = prompt_path.read_text(encoding="utf-8")
    prefix, suffix = split_prompt(original)
    new_prompt = card + suffix
    prompt_path.write_text(new_prompt, encoding="utf-8")
    return {
        "prompt": str(prompt_path),
        "prompt_sha256": sha(new_prompt),
        "card_sha256": sha(card),
        "suffix_sha256": sha(suffix),
        "card_bytes": len(card.encode("utf-8")),
        "suffix_bytes": len(suffix.encode("utf-8")),
        "replaced_prefix_bytes": len(prefix.encode("utf-8")),
        "problems": [],
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="资料分析审核卡替换（r10 唯一入口）")
    ap.add_argument("--kit", nargs="+", required=True, help="一个或多个 kit 目录")
    ap.add_argument("--doc", default=str(DOC))
    args = ap.parse_args()
    version, blocks = read_doc_blocks(Path(args.doc))
    for kit_arg in args.kit:
        kit = Path(kit_arg).resolve()
        report = {"kit": str(kit), "version": version, "roles": {}}
        for role in ("blind", "examiner"):
            report["roles"][role] = replace_role(kit, role, blocks[role])
            info = report["roles"][role]
            print(f"{kit.name} {role}: card {info['card_bytes']}B, suffix {info['suffix_bytes']}B, sha {info['prompt_sha256'][:12]}")
        problems = [p for info in report["roles"].values() for p in info["problems"]]
        report["problems"] = problems
        (kit / "card-replace.json").write_text(
            json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        if problems:
            print(json.dumps({"kit": str(kit), "problems": problems}, ensure_ascii=False))
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
