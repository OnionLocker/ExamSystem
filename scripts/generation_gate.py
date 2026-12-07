#!/usr/bin/env python3
"""签发并校验 AI 题组正确性/质量闸门回执。"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
from logic_model import STRUCTURE_POLICY
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from kaodian_taxonomy import (
    question_primary_tag,
    validate_ai_primary_tag,
    validate_shuliang_paper,
    validate_ziliao_paper_answers,
    validate_ziliao_variety,
)
from normalize_ai_batch import (ANSWER_SPREAD_LIMIT, generated_questions, normalize_batch,
                                 validate_daily_paper_order)
from panduan_pack import _blob as _kepui_blob
from panduan_pack import is_kepui_paper, is_panduan_paper, kepui_bucket, validate_kepui_paper, validate_panduan_paper
from reference_style import has_images, match_level
from yanyu_variety import validate_yanyu_fills
from quiz_verbal import FILL_OPTION_POLICY, fill_option_issues, VERBAL_QUALITY_POLICY, verbal_quality_issues
from quiz_quantity import CALIBRATION_POLICY, TRAINING_POLICY, STEM_POLICY, REFERENCE_POLICIES, quantity_review_issues
from ziliao_tracks import (
    TRACK_GD,
    material_realism_errors,
    validate_comparison_explanations,
    validate_difficulty_gradient,
    validate_gd_question_mix,
)


def is_zhenti_question(question: dict) -> bool:
    return str(question.get("origin") or "") == "zhenti" or str(
        question.get("external_id") or ""
    ).startswith("zhenti-")


VERSION = 3
LEGACY_VERSIONS = {1, 2}
# 轻量专项（quiz_lite.py）：盲解官 + 考官双审替代四路线与真题 holdout。
# 只收纯文字专项批次，证据链仍然是 questions.json 的 sha256 + 逐题复核记录。
LITE_VERSION = 10
# 程序出图题（figure_quiz.py）：答案由题型族判题器只看图核对，见 scripts/figure_families/
FIGURE_VERSION = 11
# DSH 自写资料分析（ziliao_dsh_paper.py）：材料与题目由 DSH 写，盲解/考官由 DSH 子 agent 出证据，
# 闸门只做指纹核对与机械校验，不请求外部模型。
DSH_ZILIAO_VERSION = 12
RECEIPT = ".gate.json"
QUANTITY_HARD_POLICY = "mid-or-hard-v1"
HARD_POLICY = "mid-or-hard-v2"
HARD_POLICY_MODULES = {"言语理解与表达"}
VERBAL_PRACTICE_POLICY = "knowledge-first-v1"
POLICY_PRACTICE_POLICY = "source-knowledge-first-v1"
REASONING_PRACTICE_POLICY = "logic-knowledge-first-v1"
GD_EXAM_POLICY = "gd-exam-standard-v1"
# 2026-11-05 用同一套审核给粤2024—2026真题判档：言语仅9%、逻辑仅24%两位都评mid，模型自评easy不代表比真卷简单。
# v2（言语、文字判断）放行 easy/mid，拦 hard；考官改为对照同题型真题判断是否明显更直接。
GD_EXAM_POLICY_V2 = "gd-exam-standard-v2"
GD_EXAM_POLICIES = {GD_EXAM_POLICY, GD_EXAM_POLICY_V2}


def current_hard_policy(module: str) -> str | None:
    if module == "判断推理":
        return REASONING_PRACTICE_POLICY
    return QUANTITY_HARD_POLICY if module == "数量关系" else VERBAL_PRACTICE_POLICY if module == "言语理解与表达" else None


def adjudication_ok(item: dict, answer: str) -> bool:
    """盲解与标答不一致时，裁决官须判 key 并具体反驳盲解所选项；闸门与审核共用。"""
    ruling = item.get("adjudication") if isinstance(item, dict) else None
    blind = (item or {}).get("blind") or {}
    return (isinstance(ruling, dict) and ruling.get("verdict") == "key"
            and ruling.get("blind_answer") == blind.get("answer") and blind.get("answer") != answer
            and all(isinstance(ruling.get(k), str) and len(ruling[k].strip()) >= 10 for k in ("refute_blind", "key_reason")))


def lite_allowed_tiers(tier: str, category: str = "", policy: str | None = None) -> tuple[str, ...]:
    if category == '数量关系' and policy == TRAINING_POLICY:
        # 2026-11-10：恢复 hard 压轴通道。三年 45 题里 hard 5 道（11%），此前通道关闭导致
        # 每套 15 题恒为 easy/mid，压轴结构性缺席。easy/mid 槽仍只收低档防凑难度，
        # hard 槽收 mid+hard（不低于锚题即可入库），落库档位由 quiz_lite.record_level 记录。
        if tier == 'hard':
            return ('mid', 'hard')
        return ('easy',) if tier == 'easy' else ('easy', 'mid') if tier in {'mid', 'auto'} else ()
    if category == '数量关系' and policy == CALIBRATION_POLICY:
        return ('easy', 'mid', 'hard')
    if policy == GD_EXAM_POLICY_V2:
        # 2026-11-10：判断推理设两道 hard 压轴。校准显示真题与模拟题几乎不会被评 hard
        # （三套真题两位都评 mid 的仅 24%，无一评 hard），所以 hard 槽收 mid+hard：
        # 只要不低于锚题即可入库，评 easy 仍退回；实际档位按两位较低评级记录。
        if tier in {"mid", "auto"}:
            return ("easy", "mid")
        if tier == "hard":
            return ("mid", "hard")
        return (tier,)
    if policy == GD_EXAM_POLICY:
        # 2026-11-06 用户确认（全模块，不只是政治/常识）：按盲解官与考官的实际评级入库，
        # 声明 mid 收 easy+mid，声明 hard 收 mid+hard；不因“评得比声明容易”反复退题。
        if tier in {"mid", "auto"}:
            return ("easy", "mid")
        if tier == "hard":
            return ("mid", "hard")
        return (tier,)
    if category == '判断推理' and policy == REASONING_PRACTICE_POLICY:
        return ("easy", "mid", "hard")
    if category in {'政治理论', '常识判断'} and policy == POLICY_PRACTICE_POLICY:
        return ("easy", "mid", "hard")
    if category == "言语理解与表达" and policy == VERBAL_PRACTICE_POLICY:
        return ("easy", "mid", "hard")
    if tier == "auto":
        return ("easy", "mid", "hard")
    if category == "数量关系" and tier == "hard" and policy == QUANTITY_HARD_POLICY:
        return ("mid", "hard")
    if category in HARD_POLICY_MODULES and tier == "hard" and policy == HARD_POLICY:
        return ("mid", "hard")
    return (tier,)


def read_json(path: Path) -> dict | list:
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def all_image_paths(batch_dir: Path) -> list[Path]:
    questions = read_json(batch_dir / "questions.json")
    materials_path = batch_dir / "materials.json"
    materials = read_json(materials_path) if materials_path.is_file() else []
    relatives: set[str] = set()
    for material in materials if isinstance(materials, list) else []:
        relatives.update(str(value) for value in material.get("images") or [])
    for question in questions if isinstance(questions, list) else []:
        relatives.update(str(value) for value in question.get("stem_images") or [])
        relatives.update(str(value) for value in question.get("explanation_images") or [])
        for option in question.get("options") or []:
            relatives.update(str(value) for value in option.get("images") or [])
    paths = []
    root = batch_dir.resolve()
    for relative in sorted(relatives):
        path = (batch_dir / relative).resolve()
        if root not in path.parents or not relative.startswith("images/") or not path.is_file():
            raise ValueError(f"图片缺失或路径非法：{relative}")
        paths.append(path)
    return paths


def ziliao_image_paths(batch_dir: Path) -> list[Path]:
    questions = read_json(batch_dir / "questions.json")
    if not isinstance(questions, list) or not any(
        str(question.get("category") or "") == "资料分析" for question in questions
    ):
        return []
    return all_image_paths(batch_dir)


def artifact_digests(batch_dir: Path) -> dict[str, str]:
    paths = all_image_paths(batch_dir)
    for name in (
        "materials.json",
        "read-spot-packs.json",
        "calculations.json",
        "image-specs.json",
    ):
        path = batch_dir / name
        if path.is_file():
            paths.append(path.resolve())
    return {str(path.relative_to(batch_dir.resolve())): digest(path) for path in sorted(set(paths))}


def validate_ziliao_visual_evidence(batch_dir: Path, evidence: dict, image_paths: list[Path]) -> None:
    if str(evidence.get("verdict") or "").upper() != "PASS":
        raise ValueError("资料分析多模态视觉质检未通过")
    if evidence.get("batch_id") != read_json(batch_dir / "manifest.json").get("batch_id"):
        raise ValueError("视觉质检 batch_id 不一致")
    if int(evidence.get("mobile_width") or 0) != 768 or "flash" not in str(evidence.get("model") or "").lower():
        raise ValueError("视觉质检必须由 Gemini Flash 同时检查原图和 768px iPad 考生视图")
    expected = {str(path.relative_to(batch_dir.resolve())): digest(path) for path in image_paths}
    results = evidence.get("images") or []
    actual = {str(item.get("path") or ""): item for item in results if isinstance(item, dict)}
    if set(actual) != set(expected):
        raise ValueError("视觉质检未覆盖批次全部资料分析图片")
    required = ("complete", "no_overlap", "units_mapped", "mobile_readable", "context_consistent")
    for relative, sha in expected.items():
        item = actual[relative]
        checks = item.get("checks") or {}
        if item.get("sha256") != sha or str(item.get("verdict") or "").upper() != "PASS":
            raise ValueError(f"视觉质检图片未通过或已变化：{relative}")
        if int(item.get("mobile_width") or 0) != 768 or not all(checks.get(key) is True for key in required):
            raise ValueError(f"视觉质检项不完整：{relative}")


def run_ziliao_visual_gate(batch_dir: Path, image_paths: list[Path]) -> Path | None:
    if not image_paths:
        return None
    output = batch_dir / "evidence" / "ziliao-visual-quality.json"
    command = [
        sys.executable, str(Path(__file__).with_name("ziliao_visual_gate.py")),
        str(batch_dir), "--output", str(output),
    ]
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    if result.returncode != 0:
        detail = (result.stdout or result.stderr).strip()
        raise ValueError(f"Gemini Flash 多模态视觉质检失败：{detail[-1200:]}")
    evidence = read_json(output)
    if not isinstance(evidence, dict):
        raise ValueError("视觉质检证据必须是 JSON 对象")
    validate_ziliao_visual_evidence(batch_dir, evidence, image_paths)
    return output


def reference_context_digests(batch_dir: Path, manifest: dict) -> dict[str, str]:
    generation = manifest.get("generation") or {}
    marker = str(generation.get("style_marker") or "")
    questions = read_json(batch_dir / "questions.json")
    by_question = {str(question.get("external_id") or ""): question for question in questions}
    db_path = Path(os.environ.get("EXAM_DB", Path(__file__).resolve().parents[1] / "data" / "exam.db"))
    connection = sqlite3.connect(db_path)
    connection.row_factory = sqlite3.Row
    output: dict[str, str] = {}
    try:
        for field, role in (("generation_contexts", "generate"), ("evaluation_contexts", "evaluate")):
            for item in generation.get(field) or []:
                context_id = str(item.get("context_id") or "")
                row = connection.execute(
                    "SELECT context_id, role, digest_version, target, reference_ids, batch_id "
                    "FROM reference_context_runs WHERE context_id = ?",
                    (context_id,),
                ).fetchone()
                if row is None:
                    raise ValueError(f"参考上下文不存在或并非系统生成：{context_id}")
                if row["role"] != role or row["digest_version"] != marker:
                    raise ValueError(f"参考上下文角色或版本不一致：{context_id}")
                target = json.loads(row["target"] or "{}")
                for qid in item.get("question_ids") or []:
                    question = by_question.get(str(qid))
                    if question is None:
                        raise ValueError(f"参考上下文覆盖不存在的题：{qid}")
                    if target.get("category") != question.get("category"):
                        raise ValueError(f"参考上下文顶层模块与题目不一致：{context_id}/{qid}")
                    if question.get("sub_category") and target.get("sub_category") != question.get("sub_category"):
                        raise ValueError(f"参考上下文细分类与题目不一致：{context_id}/{qid}")
                    if target.get("tag") != question_primary_tag(question):
                        raise ValueError(f"参考上下文主标签与题目不一致：{context_id}/{qid}")
                    if question_images := (question.get("stem_images") or any(
                        option.get("images") for option in question.get("options") or []
                    )):
                        if target.get("image_mode") != "yes":
                            raise ValueError(f"带图题必须使用 images=yes 参考上下文：{context_id}/{qid}")
                recorded_ids = json.loads(row["reference_ids"] or "[]")
                if recorded_ids != (item.get("reference_ids") or []):
                    raise ValueError(f"参考上下文题目列表不一致：{context_id}")
                if row["batch_id"] and row["batch_id"] != manifest.get("batch_id"):
                    raise ValueError(f"参考上下文已绑定其他批次：{context_id}")
                references = []
                for ref_id in recorded_ids:
                    ref = connection.execute(
                        "SELECT external_id, category, sub_category, question_type, content, "
                        "stem_images, options, correct_answer, explanation_images, difficulty, "
                        "tags, source, year, region FROM reference_questions WHERE external_id = ?",
                        (ref_id,),
                    ).fetchone()
                    if ref is None:
                        raise ValueError(f"参考题不存在：{ref_id}")
                    if match_level(
                        ref,
                        str(target.get("category") or ""),
                        str(target.get("sub_category") or ""),
                        str(target.get("tag") or ""),
                    ) < 2:
                        raise ValueError(f"参考题模块或考点与上下文不匹配：{context_id}/{ref_id}")
                    if target.get("image_mode") == "yes" and not has_images(ref):
                        raise ValueError(f"带图上下文引用了无图真题：{context_id}/{ref_id}")
                    references.append(dict(ref))
                payload = {
                    "context": {
                        "context_id": row["context_id"],
                        "role": row["role"],
                        "digest_version": row["digest_version"],
                        "target": row["target"],
                        "reference_ids": recorded_ids,
                    },
                    "references": references,
                }
                canonical = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
                output[context_id] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    finally:
        connection.close()
    return dict(sorted(output.items()))


def validate_batch_constraints(manifest: dict, questions: list[dict]) -> None:
    if (manifest.get("generation") or {}).get("experimental_images"):
        raise ValueError("实验图题不得签发或入库，须先完成独立验收")
    constraints = (manifest.get("generation") or {}).get("batch_constraints")
    if not isinstance(constraints, dict) or not constraints:
        raise ValueError("v3 批次必须有 generation.batch_constraints 固化用户要求")
    generated = [question for question in questions if not is_zhenti_question(question)]
    if constraints.get("all_original") is True and len(generated) != len(questions):
        raise ValueError("全原创批次不得混入真题")
    expected_count = int(constraints.get("question_count") or 0)
    if expected_count and len(generated) != expected_count:
        raise ValueError(f"原创题数量不符合 batch_constraints：{len(generated)}/{expected_count}")
    expected_tags = constraints.get("tag_counts") or {}
    if expected_tags:
        actual_tags: dict[str, int] = {}
        for question in generated:
            tag = question_primary_tag(question)
            actual_tags[tag] = actual_tags.get(tag, 0) + 1
        if actual_tags != {str(key): int(value) for key, value in expected_tags.items()}:
            raise ValueError(f"主标签配比不符合 batch_constraints：{actual_tags}")
    slots = constraints.get("slot_plan") or []
    if slots and manifest.get("generation", {}).get("pipeline") == "quiz_lite":
        per_item = []
        for slot in slots:
            count = slot.get("count")
            if not isinstance(count, int) or isinstance(count, bool) or count < 1:
                raise ValueError("slot_plan 的 count 须为正整数")
            per_item.extend([slot] * count)
        if len(per_item) != len(generated):
            raise ValueError("slot_plan 题量与题目不一致")
        for index, (slot, question) in enumerate(zip(per_item, generated), start=1):
            if question_primary_tag(question) != slot.get("tag"):
                raise ValueError(f"第{index}题主标签与 slot_plan 不一致")
            tier = slot.get("difficulty") or manifest.get("difficulty_tier") or "mid"
            generation = manifest.get("generation", {})
            if tier == "auto" and generation.get('exam_difficulty_policy') not in {*GD_EXAM_POLICIES, TRAINING_POLICY}:
                if question.get("category") != "数量关系" and not (question.get("category") == "言语理解与表达"
                        and generation.get("verbal_difficulty_policy") == VERBAL_PRACTICE_POLICY) and not (
                        question.get('category') in {'政治理论', '常识判断'} and
                        generation.get('policy_difficulty_policy') == POLICY_PRACTICE_POLICY) and not (
                        question.get('category') == '判断推理' and
                        generation.get('reasoning_difficulty_policy') == REASONING_PRACTICE_POLICY):
                    raise ValueError("auto 难度仅适用于数量关系或新版言语、文字判断、政治常识练习")
                if type(question.get("difficulty")) is not int or question["difficulty"] not in {2, 3, 4}:
                    raise ValueError(f"第{index}题缺少有效实际难度")
                continue
            level = question.get("difficulty")
            actual = {2: "easy", 3: "mid", 4: "hard"}.get(level) if type(level) is int else None
            policy = generation.get('exam_difficulty_policy') or generation.get('reasoning_difficulty_policy') or generation.get('policy_difficulty_policy') or generation.get("verbal_difficulty_policy", generation.get("hard_difficulty_policy", generation.get("quantity_hard_policy")))
            if actual is None or actual not in lite_allowed_tiers(tier, question.get("category"), policy):
                raise ValueError(f"第{index}题难度与 slot_plan 不一致")
    image_count = sum(bool(all_image_paths_for_question(question)) for question in generated)
    image_rule = constraints.get("image_dependent_count") or {}
    if image_rule:
        if image_count < int(image_rule.get("min", 0)) or image_count > int(image_rule.get("max", len(generated))):
            raise ValueError(f"带图题数量不符合 batch_constraints：{image_count}")
    if constraints.get("no_images") is True and image_count:
        raise ValueError("batch_constraints 要求纯文字，但批次含题图")
    answers: dict[str, int] = {}
    for question in generated:
        answer = str(question.get("answer") or "").upper()
        answers[answer] = answers.get(answer, 0) + 1
    min_letters = int(constraints.get("answer_min_letters") or min(4, len(generated)))
    spread = max(answers.values()) - min(answers.values()) if answers else 0
    if answers and (spread >= ANSWER_SPREAD_LIMIT or len(answers) < min_letters):
        raise ValueError(f"答案位置分布不符合 batch_constraints：{answers}（最多与最少相差 {spread}，须小于 {ANSWER_SPREAD_LIMIT}）")

    validate_daily_paper_order(str(manifest.get("batch_id") or ""), questions)


def all_image_paths_for_question(question: dict) -> list[str]:
    relatives = [str(value) for value in question.get("stem_images") or []]
    relatives.extend(str(value) for value in question.get("explanation_images") or [])
    for option in question.get("options") or []:
        relatives.extend(str(value) for value in option.get("images") or [])
    return relatives


def question_needs_evaluate_holdout(question: dict) -> bool:
    from kaodian_taxonomy import question_primary_tag
    from normalize_ai_batch import has_question_images
    from reference_style import has_evaluate_holdout

    db_path = Path(os.environ.get("EXAM_DB", Path(__file__).resolve().parents[1] / "data" / "exam.db"))
    if not db_path.is_file():
        return False
    connection = sqlite3.connect(db_path)
    connection.row_factory = sqlite3.Row
    try:
        return has_evaluate_holdout(
            connection,
            category=str(question.get("category") or ""),
            sub_category=str(question.get("sub_category") or ""),
            target_tag=question_primary_tag(question),
            image_mode="yes" if has_question_images(question) else "any",
        )
    finally:
        connection.close()


def validate_context_coverage(manifest: dict, ids: list[str], questions: list[dict] | None = None) -> None:
    generation = manifest.get("generation") or {}
    expected = set(ids)
    eval_contexts = [
        item for item in (generation.get("evaluation_contexts") or [])
        if str(item.get("context_id") or "").strip()
    ]
    eval_covered = [str(qid) for item in eval_contexts for qid in item.get("question_ids") or []]
    extra = set(eval_covered) - expected
    if extra:
        raise ValueError("evaluation_contexts 绑定了不存在的生成题")
    if len(eval_covered) != len(set(eval_covered)):
        raise ValueError("evaluation_contexts 不得重复绑定同一生成题")
    # Holdout is an optional style/quality reference.  A syllabus-only slot is
    # still a valid AI-generated question and must not be blocked because the
    # reference bank has no matching item or the optional review was omitted.
    gen_contexts = generation.get("generation_contexts") or []
    gen_covered = [str(qid) for item in gen_contexts for qid in item.get("question_ids") or []]
    extra = set(gen_covered) - expected
    if extra:
        raise ValueError("generation_contexts 绑定了不存在的生成题")
    if len(gen_covered) != len(set(gen_covered)):
        raise ValueError("generation_contexts 不得重复绑定同一生成题")
    gen_ctx = {str(item.get("context_id") or "") for item in gen_contexts}
    eval_ctx = {str(item.get("context_id") or "") for item in eval_contexts}
    gen_ctx.discard("")
    if "" in eval_ctx:
        raise ValueError("evaluation_contexts 缺少 context_id")
    if gen_ctx & eval_ctx:
        raise ValueError("generate/evaluate context 不得复用")
    gen_refs = {str(ref) for item in gen_contexts for ref in item.get("reference_ids") or []}
    eval_refs = {str(ref) for item in eval_contexts for ref in item.get("reference_ids") or []}
    if gen_refs & eval_refs:
        raise ValueError("generate/evaluate 真题样本不得复用")


def validate_system_quality(batch_dir: Path, evidence: dict, ids: list[str]) -> None:
    if evidence.get("kind") != "examsystem-system-quality":
        raise ValueError("系统质检证据 kind 错误")
    if str(evidence.get("verdict") or "").upper() != "PASS":
        rejected = [
            item.get("question_id") for item in evidence.get("results") or []
            if item.get("verdict") != "PASS"
        ]
        raise ValueError(f"ExamSystem 系统质检未通过：{rejected}")
    manifest = read_json(batch_dir / "manifest.json")
    if evidence.get("batch_id") != manifest.get("batch_id"):
        raise ValueError("系统质检 batch_id 不一致")
    if "flash" not in str(evidence.get("model") or "").lower():
        raise ValueError("系统质检必须由 Gemini Flash 执行")
    if evidence.get("questions_sha256") != digest(batch_dir / "questions.json"):
        raise ValueError("系统质检后的 questions.json 已变更")
    if evidence.get("manifest_sha256") != digest(batch_dir / "manifest.json"):
        raise ValueError("系统质检后的 manifest.json 已变更")
    results = evidence.get("results") or []
    actual = {str(item.get("question_id") or ""): item for item in results if isinstance(item, dict)}
    if set(actual) != set(ids):
        raise ValueError("系统质检未覆盖全部生成题")
    for qid, item in actual.items():
        if item.get("route") not in tuple("ABCD") or item.get("verdict") != "PASS":
            raise ValueError(f"系统质检子路线未通过：{qid}")
        if (item.get("correctness") or {}).get("verdict") != "PASS":
            raise ValueError(f"系统正确性检查未通过：{qid}")
        if (item.get("quality") or {}).get("verdict") != "PASS":
            raise ValueError(f"系统风格质量检查未通过：{qid}")


def lite_necessity_claims(question: dict, *, verbal=False, usage_v2=False, verbal_all=False, reasoning=False,
                          verbal_order=False) -> list[str]:
    pattern = r"只能|必须|必然"
    if verbal and question.get('category') == '言语理解与表达':
        pattern += r"|不能|不(?:能|可)(?:用|与|搭配)|搭配不当|语法(?:错误|不合)|专指|仅(?:用于|指)"
        if usage_v2:
            pattern += r"|多用于|通常(?:用于|用来|指)|适用(?:对象|范围)|为(?:中性|褒义|贬义)词"
    return list(dict.fromkeys(
        sentence.strip() for sentence in re.split(r"[。！？；;\n]" if reasoning else r"[。！？\n]", str(question.get("analysis") or ""))
        if sentence.strip() and (verbal_order and any('语句排序' in tag for tag in question.get('tags') or [])
                                or reasoning and question.get('category') == '判断推理'
                                or verbal_all and question.get('category') == '言语理解与表达' or re.search(pattern, sentence))
    ))


def lite_reasoning_issues(blind: dict, examiner: dict, tier: str, claims: list[str],
                          category: str = "", policy: str | None = None) -> list[str]:
    """Review and import must enforce the same recorded reasoning requirements."""
    issues = []
    for row, role, reason_label in ((blind, "盲解官", "独立难度依据"),
                                     (examiner, "考官", "难度删条件核查依据")):
        actual = row.get("actual_difficulty")
        allowed = lite_allowed_tiers(tier, category, policy)
        # 2026-11-10：数量 easy 槽的档位以考官为准。考官手里有同考法真题参照和难度下限，
        # 盲解既不知道声明档位、也看不到参照；实测同一批题两轮盲解的 easy 数从 9 掉到 4，
        # 让它对 easy 槽有一票否决会把评级噪声变成返修。盲解只保留“判 hard 即退回”的否决权。
        if category == '数量关系' and policy == TRAINING_POLICY and tier == 'easy' and role == '盲解官':
            allowed = ('easy', 'mid')
        # 2026-11-11（B-16）：mid 槽同样解除盲解的一票否决。落库档位对 easy/mid 取两位较低，
        # 盲解判 hard 也抬不高记录档位，只会把整批卡成“14/15”。实测 t02 Q4 题面一字未改，
        # 考官连判 5 次 mid、盲解连判 4 次 mid，第 6 次偶发 hard 即阻断入库；重派同组立刻回 mid。
        if category == '数量关系' and policy == TRAINING_POLICY and tier == 'mid' and role == '盲解官':
            allowed = ('easy', 'mid', 'hard')
        if not isinstance(actual, str) or actual not in {"easy", "mid", "hard"}:
            issues.append(f"{role}缺少有效实际难度档位")
        elif actual not in allowed:
            issues.append(f"{role}实际评定为 {actual}，不匹配声明档位 {tier}："
                          + str(row.get('difficulty_reason') or '')[:500])
        if not isinstance(row.get("difficulty_reason"), str) or not row["difficulty_reason"].strip():
            issues.append(f"{role}缺少{reason_label}")
    if not isinstance(examiner.get("analysis_check"), str) or not examiner["analysis_check"].strip():
        issues.append("考官缺少解析推导核查依据")
    checks = examiner.get("necessity_checks")
    if not isinstance(checks, list) or any(not isinstance(check, dict) for check in checks):
        issues.append("考官缺少必要性断言逐条核验")
    elif any(type(check.get("claim_index")) is not int for check in checks) or sorted(check["claim_index"] for check in checks) != list(range(len(claims))):
        issues.append("必要性断言核验未覆盖全部原句")
    else:
        for check in checks:
            if not isinstance(check.get("valid"), bool) or not isinstance(check.get("reason"), str) or not check["reason"].strip():
                issues.append("必要性断言缺少有效判定或依据")
            elif not check["valid"]:
                issues.append(f"必要性断言不成立：{claims[check['claim_index']]}；{check['reason']}")
    return issues


def formal_issues(question: dict, examiner: dict) -> list[str]:
    """演绎题和结构题均由闸门重判，不采信记录里的结论。"""
    from logic_model import check_question
    result = check_question(question)
    if result is None:
        return ['只有演绎或结构类单选题可用形式化判定代替逐句核查']
    if examiner.get('formal') != question.get('formal'):
        return ['复核记录的形式化与题目自带的不一致']
    if examiner.get('formal_ok') is not True or not str(examiner.get('formal_reason') or '').strip():
        return ['考官未确认形式化忠实于题面']
    return [] if result['verdict'] == 'PASS' else ['形式化重判未通过：' + '；'.join(result['issues'])]


def validate_lite_review(batch_dir: Path, evidence: dict, ids: list[str]) -> None:
    if evidence.get("kind") != "examsystem-lite-review":
        raise ValueError("轻量复核证据 kind 错误")
    version = evidence.get("version", 1)
    if type(version) is not int or version not in {1, 2, 3, 4, 5, 6, 7, 8, 9, 10}:
        raise ValueError("轻量复核证据版本不支持")
    manifest = read_json(batch_dir / "manifest.json")
    generation = manifest.get("generation", {})
    exam_policy = generation.get('exam_difficulty_policy')
    if (exam_policy is not None and exam_policy not in {*GD_EXAM_POLICIES, *REFERENCE_POLICIES}
            or evidence.get('exam_difficulty_policy') != exam_policy):
        raise ValueError('广东省考难度策略与复核记录不一致')
    if exam_policy in REFERENCE_POLICIES and any(q.get('category') != '数量关系' for q in read_json(batch_dir / 'questions.json')):
        raise ValueError('数量真题校准策略仅适用于数量关系')
    reasoning_policy = generation.get('reasoning_difficulty_policy')
    if (reasoning_policy is not None and (reasoning_policy != REASONING_PRACTICE_POLICY or version not in {9, 10})
            or evidence.get('reasoning_difficulty_policy') != reasoning_policy
            or version in {9, 10} and (reasoning_policy != REASONING_PRACTICE_POLICY or any(
                generation.get(k) is not None for k in ('policy_difficulty_policy', 'verbal_difficulty_policy', 'hard_difficulty_policy', 'quantity_hard_policy')))):
        raise ValueError('文字判断训练策略与复核版本不一致')
    structure_policy = generation.get('logic_structure_policy')
    if (structure_policy is not None and (structure_policy != STRUCTURE_POLICY or version != 10)
            or evidence.get('logic_structure_policy') != structure_policy
            or version == 10 and structure_policy != STRUCTURE_POLICY):
        raise ValueError('逻辑结构策略与复核版本不一致')
    policy_training = generation.get('policy_difficulty_policy')
    if (policy_training is not None and (policy_training != POLICY_PRACTICE_POLICY or version != 8)
            or evidence.get('policy_difficulty_policy') != policy_training
            or version == 8 and (policy_training != POLICY_PRACTICE_POLICY or any(
                generation.get(k) is not None for k in ('verbal_difficulty_policy', 'hard_difficulty_policy', 'quantity_hard_policy')))):
        raise ValueError('政治常识训练策略与复核版本不一致')
    for key, expected in (("quantity_hard_policy", QUANTITY_HARD_POLICY), ("hard_difficulty_policy", HARD_POLICY)):
        if generation.get(key) is not None and (generation[key] != expected or version < 3):
            raise ValueError("困难档策略或复核版本不支持")
        if evidence.get(key) != generation.get(key):
            raise ValueError("困难档策略与复核记录不一致")
    verbal_policy = generation.get("verbal_difficulty_policy")
    if verbal_policy is not None and (verbal_policy != VERBAL_PRACTICE_POLICY or version != 7):
        raise ValueError("言语训练策略或复核版本不支持")
    if evidence.get("verbal_difficulty_policy") != verbal_policy:
        raise ValueError("言语训练策略与复核记录不一致")
    if version == 7 and (verbal_policy != VERBAL_PRACTICE_POLICY or generation.get("hard_difficulty_policy") is not None):
        raise ValueError("新版言语复核须使用知识点训练策略")
    fill_policy = generation.get('fill_option_policy')
    if (fill_policy is not None and (fill_policy != FILL_OPTION_POLICY or version != 7)
            or evidence.get('fill_option_policy') != fill_policy):
        raise ValueError('逻辑填空选项审核策略与复核记录不一致')
    verbal_quality = generation.get('verbal_quality_policy')
    if (verbal_quality is not None and (verbal_quality != VERBAL_QUALITY_POLICY or version != 7)
            or evidence.get('verbal_quality_policy') != verbal_quality):
        raise ValueError('言语选项与排序核查策略不一致')
    policy = exam_policy or reasoning_policy or verbal_policy or generation.get("hard_difficulty_policy", generation.get("quantity_hard_policy"))
    if evidence.get("batch_id") != manifest.get("batch_id"):
        raise ValueError("轻量复核 batch_id 不一致")
    _review_model = str(evidence.get("model") or "").lower()
    if "flash" not in _review_model and not _review_model.startswith("dsh-"):
        raise ValueError("轻量复核必须由 Gemini Flash 或 DSH 子 agent 审核方执行")
    if evidence.get("questions_sha256") != digest(batch_dir / "questions.json"):
        raise ValueError("轻量复核后的 questions.json 已变更")
    if str(evidence.get("verdict") or "").upper() != "PASS":
        raise ValueError("轻量复核未通过")
    results = {
        str(item.get("question_id") or ""): item
        for item in evidence.get("results") or []
        if isinstance(item, dict)
    }
    if set(results) != set(ids):
        raise ValueError("轻量复核未覆盖全部生成题")
    questions = read_json(batch_dir / "questions.json")
    if version in {9, 10} and any(q.get('category') != '判断推理' or q.get('sub_category') != '逻辑判断' for q in questions):
        raise ValueError('文字判断训练策略仅适用于逻辑判断')
    if version == 8 and any(q.get('category') not in {'政治理论', '常识判断'} for q in questions):
        raise ValueError('原文训练策略仅适用于政治常识')
    if version == 7 and any(q.get("category") != "言语理解与表达" for q in questions):
        raise ValueError("知识点训练策略仅适用于言语")
    answers = {str(q["external_id"]): q["answer"] for q in questions}
    slots = (manifest.get("generation") or {}).get("batch_constraints", {}).get("slot_plan")
    if version < 3 and (manifest.get("difficulty_tier") == "auto" or any(
        isinstance(slot, dict) and slot.get("difficulty") == "auto" for slot in (slots or [])
    )):
        raise ValueError("auto 难度须使用新版轻量复核证据")
    if version >= 2:
        if not isinstance(slots, list) or not slots:
            raise ValueError("新版轻量复核缺少 slot_plan")
        tiers = []
        per_item = []
        for slot in slots:
            if not isinstance(slot, dict) or type(slot.get("count")) is not int or slot["count"] < 1:
                raise ValueError("slot_plan 的 count 须为正整数")
            tier = slot.get("difficulty") or manifest.get("difficulty_tier") or "mid"
            if not isinstance(tier, str) or tier not in {"easy", "mid", "hard", "auto"}:
                raise ValueError("slot_plan 缺少有效难度档位")
            tiers.extend([tier] * slot["count"])
            per_item.extend([slot] * slot['count'])
        if len(tiers) != len(questions):
            raise ValueError("难度槽位与题量不一致")
        for question, tier, slot in zip(questions, tiers, per_item):
            if tier == "auto" and question.get("category") != "数量关系" and version not in {7, 8, 9, 10}:
                raise ValueError("auto 难度仅适用于数量关系或新版言语、文字判断、政治常识练习")
            if question.get("category") in {"政治理论", "常识判断"}:
                continue  # Grounded questions have their own per-option source checks below.
            qid = str(question["external_id"])
            item = results[qid]
            blind, examiner = item.get("blind"), item.get("examiner")
            if not isinstance(blind, dict) or not isinstance(examiner, dict):
                raise ValueError(f"轻量复核角色记录缺失：{qid}")
            if exam_policy in REFERENCE_POLICIES:
                style_errors = quantity_review_issues(question, examiner, slot, exam_policy,
                    short_stem=manifest['generation'].get('quantity_stem_policy') == STEM_POLICY)
                if style_errors:
                    raise ValueError(f'数量校准未通过：{qid}：' + '；'.join(style_errors))
            if tier == "auto" and exam_policy not in REFERENCE_POLICIES and version not in {7, 9, 10} and question.get("difficulty") != {
                "easy": 2, "mid": 3, "hard": 4,
            }.get(examiner.get("actual_difficulty")):
                raise ValueError(f"实际难度与考官评级不一致：{qid}")
            claims = lite_necessity_claims(question, verbal=version >= 4, usage_v2=version >= 5,
                                           verbal_all=version == 6, reasoning=version in {9, 10},
                                           verbal_order=bool(verbal_quality))
            if examiner.get("necessity_claims") != claims:
                raise ValueError(f"必要性断言原句与解析不一致：{qid}")
            errors = lite_reasoning_issues(blind, examiner, tier, claims, question.get("category"), policy)
            if fill_policy:
                errors.extend(fill_option_issues(question, examiner.get('option_group_check'), tier))
            if verbal_quality:
                errors.extend(verbal_quality_issues(question, examiner))
            formal_judged = version in {9, 10} and examiner.get('formal_check') is not None
            if version == 10:
                from logic_model import check_question, family_of
                if family_of((question.get('tags') or [''])[0]) == 'structure':
                    judged = check_question(question, require_structure=True)
                    errors.extend(judged['issues'])
                    if not formal_judged:
                        errors.append('结构题缺少程序核验记录')
            if formal_judged:
                errors += formal_issues(question, examiner)
            formal_deduction = (formal_judged and isinstance(question.get('formal'), dict)
                                and question['formal'].get('ask') != 'same_structure')
            if not formal_deduction and (version in {9, 10} or version >= 4 and question.get('category') == '言语理解与表达'):
                errors += lite_reasoning_issues(blind, {**examiner, 'necessity_checks': examiner.get('usage_checks')},
                                                tier, claims, question['category'], policy)
            if version in {9, 10} and not formal_deduction:
                check = examiner.get('question_check')
                if not isinstance(check, dict) or check.get('valid') is not True or not str(check.get('reason') or '').startswith('PASS'):
                    errors.append('独立题面核查缺失或未通过')
            if errors:
                raise ValueError(f"轻量推导核验失败：{qid}：" + "；".join(errors))
            if exam_policy in REFERENCE_POLICIES or version in {7, 9, 10} or lite_allowed_tiers(tier, question.get("category"), policy) == ("mid", "hard"):
                levels = [{"easy": 2, "mid": 3, "hard": 4}[role["actual_difficulty"]]
                          for role in (blind, examiner)]
                # 与 quiz_lite.record_level 同一口径：数量压轴槽取两位较高（防压轴被降级），
                # 其余取较低（防凑难度）。两处不一致会让入库和预检各判一次难度。
                quantity_hard = (question.get("category") == '数量关系'
                                 and exam_policy == TRAINING_POLICY and tier == 'hard')
                actual_level = max(levels) if quantity_hard else min(levels)
                if question.get("difficulty") != actual_level:
                    raise ValueError(f"实际难度须按两位审核较低评级记录：{qid}")
    for qid, item in results.items():
        if str(item.get("verdict") or "").upper() != "PASS":
            raise ValueError(f"轻量复核未通过：{qid}")
        blind = item.get("blind") or {}
        if item.get("answer") != answers.get(qid) or (blind.get("answer") != answers.get(qid)
                                                    and not adjudication_ok(item, answers.get(qid))):
            raise ValueError(f"盲解官答案与题面不一致：{qid}")
        if blind.get("unsolvable") is not False or not isinstance(blind.get("also_valid"), list):
            raise ValueError(f"盲解官缺少有效无解或唯一性判定：{qid}")
        if not isinstance(blind.get("steps"), str) or not blind["steps"].strip():
            raise ValueError(f"盲解官缺少独立解题步骤：{qid}")
        if blind.get("also_valid"):
            raise ValueError(f"盲解官发现第二个可成立选项：{qid}")
        if str((item.get("examiner") or {}).get("verdict") or "").upper() != "PASS":
            raise ValueError(f"考官未通过：{qid}")
        if any((item.get("examiner") or {}).get(key) is not True
               for key in ("difficulty_ok", "kaodian_ok", "style_ok", "analysis_ok", "brief_ok")):
            raise ValueError(f"考官检查字段缺失或未通过：{qid}")
    if any(q.get('category') in {'政治理论', '常识判断'} for q in questions):
        from policy_quiz import validate_receipt
        if manifest.get('generation', {}).get('source_grounded') is not True:
            raise ValueError('政治/常识必须经过权威原文审核')
        source_path = batch_dir / 'sources.json'
        if not source_path.is_file() or digest(source_path) != manifest['generation'].get('sources_sha256'):
            raise ValueError('权威原文快照缺失或被修改')
        validate_receipt(batch_dir, manifest, questions, results, review_version=version)


def run_system_quality_gate(batch_dir: Path, ids: list[str]) -> Path:
    output = batch_dir / "evidence" / "system-quality.json"
    command = [
        sys.executable, str(Path(__file__).with_name("quality_orchestrator.py")),
        str(batch_dir), "--output", str(output),
    ]
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    if result.returncode != 0:
        detail = (result.stdout or result.stderr).strip()
        raise ValueError(f"ExamSystem 系统质检失败：{detail[-2000:]}")
    evidence = read_json(output)
    if not isinstance(evidence, dict):
        raise ValueError("系统质检证据必须是 JSON 对象")
    validate_system_quality(batch_dir, evidence, ids)
    return output


def atomic_json(path: Path, value: dict) -> None:
    fd, temp = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(value, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
    finally:
        try:
            os.unlink(temp)
        except FileNotFoundError:
            pass


def question_ids(batch_dir: Path) -> list[str]:
    questions = read_json(batch_dir / "questions.json")
    if not isinstance(questions, list):
        raise ValueError("questions.json 必须是数组")
    ids = [str(question.get("external_id") or "") for question in questions]
    if not ids or any(not value for value in ids) or len(set(ids)) != len(ids):
        raise ValueError("questions.json external_id 缺失或重复")
    for index, question in enumerate(questions):
        if not isinstance(question, dict):
            raise ValueError(f"questions[{index}] 必须是对象")
        if is_zhenti_question(question):
            continue
        try:
            validate_ai_primary_tag(
                question_primary_tag(question),
                str(question.get("category") or ""),
            )
        except ValueError as exc:
            ident = question.get("external_id") or index
            raise ValueError(f"questions[{ident}] {exc}") from exc
    _validate_ziliao_answer_layout(questions)
    _validate_panduan_layout(questions)
    return [str(question.get("external_id") or "") for question in questions if not is_zhenti_question(question)]


def _validate_panduan_layout(questions: list) -> None:
    generated = generated_questions(questions)
    if is_panduan_paper(generated):
        validate_panduan_paper(generated)
    if is_kepui_paper(generated):
        validate_kepui_paper(generated)


def _validate_ziliao_answer_layout(questions: list) -> None:
    groups: dict[str, list[str]] = {}
    for question in questions:
        if is_zhenti_question(question):
            continue
        if str(question.get("category") or "") != "资料分析":
            continue
        material_id = str(question.get("material_id") or "")
        if not material_id:
            continue
        answer = str(question.get("answer") or question.get("correct_answer") or "").strip().upper()
        groups.setdefault(material_id, []).append(answer)
    # Independent workers keep Gemini's original option order; answer-letter
    # distribution is not a content constraint and must not trigger rewrites.
    valid = {"A", "B", "C", "D"}
    for material_id, answers in groups.items():
        if any(answer not in valid for answer in answers):
            raise ValueError(f"资料分析答案字母非法：{material_id} -> {answers}")


def validate_evidence(
    evidence: dict,
    expected_ids: list[str],
    kind: str,
    expected_context_ids: set[str] | None = None,
) -> None:
    if str(evidence.get("verdict") or "").upper() != "PASS":
        raise ValueError(f"{kind} evidence verdict 必须为 PASS")
    ids = [str(value) for value in evidence.get("question_ids") or []]
    if set(ids) != set(expected_ids) or len(ids) != len(expected_ids):
        raise ValueError(f"{kind} evidence 未覆盖本批全部题")
    if kind == "quality":
        contexts = {str(value) for value in evidence.get("evaluation_context_ids") or []}
        if contexts != (expected_context_ids or set()):
            raise ValueError("quality evidence 的 evaluation_context_ids 与 manifest 不一致")
    checks = evidence.get("checks")
    if not isinstance(checks, list) or not checks:
        raise ValueError(f"{kind} evidence 必须列出实际检查项")


_KEGANG_WORDS = ("本题考察", "本题考查", "秒杀模型", "秒杀技巧")
_JUDGE_MARKERS = ("可以判断属实", "不能从", "无法从", "能够从", "正确的有", "推出的是")
# 科学推理应为广东/初中难度：以下高中/大学内容禁入
_SCIENCE_OVERLEVEL = ("理想气体", "状态方程", "动量守恒", "动量定理", "洛伦兹力", "麦克斯韦", "波尔", "薛定谔")


def _judge_form(stem: str) -> str:
    """资料综合判断题干形式分类（属实 / 无法推出 / 计数 / 能推出 / 正确 / 有误）。"""
    if "正确的有" in stem:
        return "计数"
    if ("不能" in stem or "无法" in stem) and "推" in stem:
        return "无法推出"
    if "属实" in stem:
        return "属实"
    if "能够" in stem and "推" in stem:
        return "能推出"
    if "有误" in stem or "不正确" in stem or "错误的是" in stem or "不准确" in stem:
        return "有误"
    if "正确的是" in stem or "准确的是" in stem:
        return "正确"
    return ""


def _material_contents(batch_dir: Path | None) -> list[str]:
    if not batch_dir:
        return []
    path = batch_dir / "materials.json"
    if not path.is_file():
        return []
    data = read_json(path)
    return [str(m.get("content") or "") for m in data if isinstance(m, dict)] if isinstance(data, list) else []


def _dirty_ratio(texts: list[str]) -> float:
    year = re.compile(r"^(19|20)\d{2}$")
    dirty = total = 0
    for text in texts:
        for token in re.findall(r"\d+(?:\.\d+)?", text):
            if "." not in token and year.match(token):
                continue
            total += 1
            intpart = token.split(".")[0]
            if "." in token or (len(intpart) >= 3 and intpart[-2:] != "00"):
                dirty += 1
    return (dirty / total) if total else 1.0


def _validate_ziliao_track_rules(manifest: dict, questions: list[dict],
                                 batch_dir: Path | None, contents: list[str]) -> None:
    constraints = ((manifest or {}).get("generation") or {}).get("batch_constraints") or {}
    track = str(constraints.get("track") or "")
    if track != TRACK_GD or _is_targeted_drill(manifest):
        if track and batch_dir:
            _validate_ziliao_material_realism(batch_dir, track)
        return
    validate_gd_question_mix(questions)
    validate_difficulty_gradient(questions, track=track)
    validate_comparison_explanations(questions)
    if batch_dir:
        _validate_ziliao_material_realism(batch_dir, track)


def _validate_ziliao_material_realism(batch_dir: Path, track: str) -> None:
    path = batch_dir / "materials.json"
    if not path.is_file():
        return
    data = read_json(path)
    if not isinstance(data, list):
        return
    for index, material in enumerate(data):
        if not isinstance(material, dict):
            continue
        long_text = track == TRACK_GD and index == 0 and str((material.get("figure") or {}).get("kind") or "none") == "none"
        errors = material_realism_errors(material, track=track, long_text=long_text)
        if errors:
            raise ValueError(f"{material.get('external_id') or index} 材料去教材化失败：{'；'.join(errors)}")


def _is_targeted_drill(manifest: dict) -> bool:
    source = str((manifest or {}).get("source") or "")
    batch_id = str((manifest or {}).get("batch_id") or "")
    constraints = ((manifest or {}).get("generation") or {}).get("batch_constraints") or {}
    track = str(constraints.get("track") or "")
    # 双轨卷只认显式 targeted_drill，避免 Hermes 批次号里的 _hermes_ 把轨A整套豁免掉。
    if track in {"gd", "classic"}:
        return constraints.get("targeted_drill") is True
    return (
        "专项" in source
        or "_hermes_" in batch_id
        or constraints.get("targeted_drill") is True
    )


def validate_paper_hard_rules(manifest: dict, questions: list[dict], batch_dir: Path | None = None) -> None:
    """广东通用卷机械硬规则（出题闸门，不依赖大模型）。已用样卷验收，命中即拦下本次生成。"""
    if (manifest.get("generation") or {}).get("ziliao_checklist"):
        from ziliao_checklist import (VERSION as CHECKLIST_VERSION, rounding_issues, question_style_issues,
                                      material_text_issues, paper_issues)
        if manifest["generation"]["ziliao_checklist"] != CHECKLIST_VERSION or batch_dir is None:
            raise ValueError("资料清单版本或批次目录无效")
        errors = []
        materials = read_json(batch_dir / "materials.json")
        slots = [slot for slot in (manifest["generation"].get("batch_constraints") or {}).get("slot_plan") or []
                 for _ in range(int(slot.get("count", 1)))]
        for material in materials:
            errors.extend(f"{material['external_id']}: {e}" for e in rounding_issues(material) + material_text_issues(material))
        for index, question in enumerate(questions):
            slot = slots[index] if len(slots) == len(questions) else {}
            errors.extend(f"{question['external_id']}: {e}" for e in question_style_issues(question, slot=slot))
        errors.extend(paper_issues(materials, questions, slots if len(slots) == len(questions) else []))
        if errors:
            raise ValueError("资料清单不通过：" + "；".join(errors))
    generated = generated_questions(questions)
    from quiz_quantity import sequence_stem_issues
    from seq_rules import sequence_style_issues
    for question in generated:
        issues = sequence_stem_issues(question) + sequence_style_issues(question)
        if issues:
            raise ValueError(f"{question.get('external_id')}: {'；'.join(issues)}")
    # 1) 单选完整性（双答案兜底）：答案唯一字母、至少 4 个互不相同的选项
    for question in generated:
        if str(question.get("question_type") or "single") != "single":
            continue
        options = question.get("options") or []
        keys = [str(opt.get("key") or "") for opt in options if isinstance(opt, dict)]
        answer = str(question.get("answer") or "")
        qid = question.get("external_id")
        if len(keys) < 4:
            raise ValueError(f"单选题选项不足 4 个：{qid}")
        if answer not in keys or len(answer.strip()) != 1:
            raise ValueError(f"单选题答案必须是唯一选项字母：{qid} → {answer!r}")
        signatures = [str(opt.get("text") or "").strip() or tuple(opt.get("images") or []) for opt in options]
        if len(set(signatures)) != len(signatures):
            raise ValueError(f"单选题存在重复选项（内容或图片相同）：{qid}")
    # 2) 判断推理禁类比 / 定义
    for question in questions:
        blob = f"{question.get('sub_category') or ''} {question_primary_tag(question)} {' '.join(question.get('tags') or [])}"
        if "类比推理" in blob or "定义判断" in blob:
            raise ValueError(f"判断推理不得出类比推理 / 定义判断：{question.get('external_id')}")
    # 3) 禁课纲词
    for question in questions:
        stem = str(question.get("stem") or question.get("content") or "")
        if any(word in stem for word in _KEGANG_WORDS):
            raise ValueError(f"题面禁止课纲词（本题考察 / 秒杀模型等）：{question.get('external_id')}")
    # 4) 数量成套卷：不得 0 数字推理；15 题须数推 5 + 运算 10。专项小卷豁免。
    if not _is_targeted_drill(manifest):
        validate_shuliang_paper(generated)
    # 5) 资料卷：四篇考点骨架不得同构
    validate_ziliao_variety(generated)
    # 6) 资料卷专项：禁“某省”、脏数字≥40%、综合判断形式跨篇轮换
    ziliao = [q for q in generated if str(q.get("category") or "") == "资料分析"]
    materials = {str(q.get("material_id") or "") for q in ziliao if q.get("material_id")}
    if len(materials) >= 4:
        contents = _material_contents(batch_dir)
        for content in contents:
            if "某省" in content:
                raise ValueError("资料分析材料禁止用“某省”占位，请用广东省或其地市真实名称")
        if contents and _dirty_ratio(contents) < 0.40:
            raise ValueError("资料分析数字过于圆整：脏数字（含小数或末两位非 00）比例须 ≥40%")
        _validate_ziliao_track_rules(manifest, ziliao, batch_dir, contents)
    # 7) 判断推理 20 题 = 图形 5 + 逻辑 15；日练不得再走「后 5 科学」压缩模型
    panduan = [q for q in generated if str(q.get("category") or "") == "判断推理"]
    if len(panduan) == 20:
        if any("科学推理" in (str(q.get("sub_category") or "") + str(q.get("category") or ""))
               or "科学推理" in " ".join(str(t) for t in (q.get("tags") or []))
               for q in panduan):
            raise ValueError("日练判断 20 题不得含科学推理；科学推理是独立 5 题模块，压缩模型已废止")
        g = sum(1 for q in panduan if "图形推理" in str(q.get("sub_category") or ""))
        lg = sum(1 for q in panduan if "逻辑判断" in str(q.get("sub_category") or ""))
        if g != 5 or lg != 15:
            raise ValueError(f"广东判断 20 题须图形 5 + 逻辑 15，当前 {g}/{lg}")
        validate_panduan_paper(panduan)
    # 8) 科学推理整卷须 5 学科；专项练习只保留逐题硬约束，允许同一知识点重复练习。
    science = [q for q in generated
               if "科学推理" in (str(q.get("category") or "") + str(q.get("sub_category") or ""))]
    if science:
        buckets = [kepui_bucket(_kepui_blob(q)) for q in science]
        if any(not b for b in buckets):
            raise ValueError("科学推理每题须落到具体学科（力学/压强浮力/电学/生物/地理等）")
        if not _is_targeted_drill(manifest):
            if len(science) != 5:
                raise ValueError(f"科学推理须为 5 题（独立模块），当前 {len(science)} 题")
            if len(set(buckets)) != 5:
                raise ValueError("科学推理 5 题学科须互不相同")
        for q in science:
            if not (q.get("stem_images") or any(o.get("images") for o in q.get("options") or [])):
                raise ValueError(f"科学推理每题必带图：{q.get('external_id')}")
            stem = str(q.get("stem") or "")
            hit = next((w for w in _SCIENCE_OVERLEVEL if w in stem), None)
            if hit:
                raise ValueError(
                    f"科学推理应为广东/初中难度，禁高中大学内容（{hit}）：{q.get('external_id')}。"
                    "改用杠杆/浮力/串并联/海陆风/等高线/食物链光合等，公式限 F=ma、G=mg、p=ρgh、I=U/R 一档")
        if not _is_targeted_drill(manifest):
            validate_kepui_paper(science, require_images=True)
    # 9) 言语题面重复硬检查；措辞、句式和选项竞争度由语境审核判断。
    validate_yanyu_fills(generated)
    # 10) 答案字母均衡（非资料卷；资料另用 3篇ABCD各一+1、1篇打散）：单卷任一字母 ≤ 约 40%
    nonziliao = [q for q in generated
                 if str(q.get("category") or "") != "资料分析"
                 and str(q.get("question_type") or "single") == "single"]
    if len(nonziliao) >= 15:
        counts: dict[str, int] = {}
        for q in nonziliao:
            ans = str(q.get("answer") or "")
            counts[ans] = counts.get(ans, 0) + 1
        cap = int(len(nonziliao) * 0.40)   # 15→6、20→8、25→10
        top = max(counts, key=counts.get)
        if counts[top] > cap:
            raise ValueError(
                f"答案字母扎堆：'{top}' 出现 {counts[top]}/{len(nonziliao)} 次，超过约 40% 上限({cap})；"
                "请按 answer_plan 均衡放置正确项")


def record_ziliao_difficulty(batch_dir: Path, system_path: Path) -> None:
    evidence = read_json(system_path)
    ratings = {
        item["question_id"]: (item.get("quality", {}).get("review") or {}).get("actual_difficulty")
        for item in evidence.get("results") or []
    }
    path = batch_dir / "questions.json"
    questions = read_json(path)
    changed = False
    for q in questions:
        if q.get("category") != "资料分析":
            continue
        score = ratings.get(q["external_id"])
        if type(score) is not int or not 1 <= score <= 5:
            raise ValueError(f"资料题缺少有效考官评级：{q['external_id']}")
        if q.get("difficulty") != score:
            q["difficulty"] = score
            changed = True
    if changed:
        atomic_json(path, questions)
        evidence["questions_sha256"] = digest(path)
        atomic_json(system_path, evidence)


def issue(
    batch_dir: Path,
    correctness_path: Path | None = None,
    quality_path: Path | None = None,
) -> dict:
    manifest_path = batch_dir / "manifest.json"
    questions_path = batch_dir / "questions.json"
    manifest = read_json(manifest_path)
    if not isinstance(manifest, dict) or manifest.get("kind") != "ai-generated":
        raise ValueError("只有 kind=ai-generated 的批次需要签发")
    if (manifest.get("generation") or {}).get("experimental_images"):
        raise ValueError("实验图题不得签发或入库")
    normalize_batch(batch_dir)
    manifest = read_json(manifest_path)
    ids = question_ids(batch_dir)
    if (manifest.get("generation") or {}).get("experimental_images"):
        raise ValueError("实验图题不得签发或入库")
    questions = read_json(questions_path)
    validate_batch_constraints(manifest, questions)
    validate_paper_hard_rules(manifest, questions, batch_dir)
    validate_context_coverage(manifest, ids, questions)
    context_digests = reference_context_digests(batch_dir, manifest)
    image_paths = ziliao_image_paths(batch_dir)
    # 视觉质检只看图与题面，和模型审核互不依赖，同时跑；任一失败都等两边结束，留下完整证据供回修。
    with ThreadPoolExecutor(max_workers=1) as pool:
        visual_job = pool.submit(run_ziliao_visual_gate, batch_dir, image_paths)
        try:
            system_path = run_system_quality_gate(batch_dir, ids)
            record_ziliao_difficulty(batch_dir, system_path)
            validate_paper_hard_rules(manifest, read_json(questions_path), batch_dir)
        finally:
            visual_error = visual_job.exception()
        if visual_error:
            raise visual_error
        visual_path = visual_job.result()

    receipt = {
        "version": VERSION,
        "batch_id": manifest.get("batch_id"),
        "issued_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "manifest_sha256": digest(manifest_path),
        "questions_sha256": digest(questions_path),
        "artifacts": artifact_digests(batch_dir),
        "reference_contexts": context_digests,
        "question_ids": ids,
        "system_quality": {
            "path": str(system_path.relative_to(batch_dir)),
            "sha256": digest(system_path),
            "model": read_json(system_path).get("model"),
        },
    }
    if visual_path is not None:
        visual = read_json(visual_path)
        receipt["visual_quality"] = {
            "path": str(visual_path.relative_to(batch_dir)),
            "sha256": digest(visual_path),
            "model": visual.get("model"),
            "mobile_width": visual.get("mobile_width"),
        }
    atomic_json(batch_dir / RECEIPT, receipt)
    return receipt


def safe_child(batch_dir: Path, relative: str) -> Path:
    path = (batch_dir / relative).resolve()
    root = batch_dir.resolve()
    if root not in path.parents:
        raise ValueError("闸门证据路径越界")
    return path


def verify(batch_dir: Path) -> dict:
    receipt_path = batch_dir / RECEIPT
    if not receipt_path.is_file():
        raise ValueError(f"缺少 {RECEIPT}；AI 生成批次未完成可审计双闸门")
    receipt = read_json(receipt_path)
    manifest_path = batch_dir / "manifest.json"
    questions_path = batch_dir / "questions.json"
    from ziliao_assembly import ASSEMBLY_VERSION, verify_assembly
    if isinstance(receipt, dict) and receipt.get("version") == ASSEMBLY_VERSION:
        return verify_assembly(batch_dir, receipt)
    if isinstance(receipt, dict) and receipt.get("version") == DSH_ZILIAO_VERSION:
        from ziliao_dsh_paper import verify_signed as verify_dsh_ziliao
        return verify_dsh_ziliao(batch_dir, receipt)
    if not isinstance(receipt, dict) or receipt.get("version") not in LEGACY_VERSIONS | {VERSION, LITE_VERSION, FIGURE_VERSION}:
        raise ValueError("闸门回执版本不支持")
    manifest = read_json(manifest_path)
    if receipt.get("version") == FIGURE_VERSION:
        return verify_figure(batch_dir, receipt, manifest, read_json(questions_path))
    if manifest.get('generation', {}).get('experimental_images'):
        raise ValueError('实验图题不得签发或入库')
    questions = read_json(questions_path)
    if any(q.get('category') in {'政治理论', '常识判断'} for q in questions):
        if receipt.get('version') != LITE_VERSION:
            raise ValueError('政治/常识须使用原文核验的轻量出题流程')
    if receipt.get('version') == LITE_VERSION:
        if manifest.get('generation', {}).get('pipeline') != 'quiz_lite':
            raise ValueError('轻量收据须对应 quiz_lite 流程')
        if not manifest.get('generation', {}).get('batch_constraints', {}).get('slot_plan'):
            raise ValueError('轻量出题缺少 slot_plan 考点配额')
        validate_batch_constraints(manifest, questions)
        from quiz_lite import local_issues
        for question in questions:
            errors = local_issues(question)
            if errors:
                raise ValueError('轻量题面结构不合格：' + '；'.join(errors))
    ids = question_ids(batch_dir)
    if receipt.get("batch_id") != manifest.get("batch_id"):
        raise ValueError("闸门回执 batch_id 不一致")
    if receipt.get("question_ids") != ids:
        raise ValueError("闸门回执题目列表不一致")
    if receipt.get("manifest_sha256") != digest(manifest_path):
        raise ValueError("manifest 在闸门签发后被修改")
    if receipt.get("questions_sha256") != digest(questions_path):
        raise ValueError("questions 在闸门签发后被修改")
    version = receipt.get("version")
    if version == VERSION and receipt.get("reference_contexts") != reference_context_digests(batch_dir, manifest):
        raise ValueError("参考上下文或其真题内容在闸门签发后被修改")
    if version in LEGACY_VERSIONS:
        for kind in ("correctness", "quality"):
            meta = receipt.get(kind) or {}
            path = safe_child(batch_dir, str(meta.get("path") or ""))
            if not path.is_file() or digest(path) != meta.get("sha256"):
                raise ValueError(f"{kind} 证据缺失或被修改")
    if version in {2, VERSION}:
        if receipt.get("artifacts") != artifact_digests(batch_dir):
            raise ValueError("材料、计算清单、图片或找数侧车在闸门签发后被修改")
        image_paths = ziliao_image_paths(batch_dir)
        if image_paths:
            meta = receipt.get("visual_quality") or {}
            path = safe_child(batch_dir, str(meta.get("path") or ""))
            if not path.is_file() or digest(path) != meta.get("sha256"):
                raise ValueError("资料分析视觉质检证据缺失或被修改")
            evidence = read_json(path)
            if not isinstance(evidence, dict):
                raise ValueError("资料分析视觉质检证据格式错误")
            validate_ziliao_visual_evidence(batch_dir, evidence, image_paths)
    if version == VERSION:
        meta = receipt.get("system_quality") or {}
        path = safe_child(batch_dir, str(meta.get("path") or ""))
        if not path.is_file() or digest(path) != meta.get("sha256"):
            raise ValueError("ExamSystem 系统质检证据缺失或被修改")
        evidence = read_json(path)
        if not isinstance(evidence, dict):
            raise ValueError("ExamSystem 系统质检证据格式错误")
        validate_system_quality(batch_dir, evidence, ids)
    if version == LITE_VERSION:
        meta = receipt.get("lite_review") or {}
        path = safe_child(batch_dir, str(meta.get("path") or ""))
        if not path.is_file() or digest(path) != meta.get("sha256"):
            raise ValueError("轻量复核证据缺失或被修改")
        evidence = read_json(path)
        if not isinstance(evidence, dict):
            raise ValueError("轻量复核证据格式错误")
        validate_lite_review(batch_dir, evidence, ids)
    generation = manifest.get("generation") or {}
    if generation.get("theme_policy") is not None:
        from theme_diversity import THEME_POLICY, validate_audit
        if generation.get("theme_policy") != THEME_POLICY:
            raise ValueError("主题多样性策略版本不支持")
        if not generation.get("theme_plan"):
            raise ValueError("主题多样性批次缺少整批 theme_plan")
        meta = receipt.get("theme_audit") or {}
        relative = str(meta.get("path") or "")
        if not relative:
            raise ValueError("主题审计证据缺失")
        path = safe_child(batch_dir, relative)
        if not path.is_file() or digest(path) != meta.get("sha256"):
            raise ValueError("主题审计证据缺失或被修改")
        audit = read_json(path)
        if not isinstance(audit, dict):
            raise ValueError("主题审计证据格式错误")
        if audit.get("questions_sha256") != digest(questions_path):
            raise ValueError("主题审计后的 questions.json 已变更")
        validate_audit(audit, questions, manifest)
    return {
        "ok": True,
        "batch_id": receipt["batch_id"],
        "question_count": len(ids),
        "issued_at": receipt["issued_at"],
        **({"review_schema_version": evidence.get("version", 1),
            "legacy_review": evidence.get("version", 1) < 3} if version == LITE_VERSION else {}),
    }


def verify_figure(batch_dir: Path, receipt: dict, manifest: dict, questions: list[dict]) -> dict:
    """程序出图题：核对收据与文件指纹，再让判题器只看批次里的图把每道题重判一遍。"""
    from figure_families.audit import audit_batch, figure_digests

    if (manifest.get("generation") or {}).get("pipeline") != "figure_quiz":
        raise ValueError("程序出图收据须对应 figure_quiz 流程")
    if manifest.get("generation", {}).get("experimental_images"):
        raise ValueError("实验图题不得签发或入库")
    ids = question_ids(batch_dir)
    if receipt.get("batch_id") != manifest.get("batch_id"):
        raise ValueError("闸门回执 batch_id 不一致")
    if receipt.get("question_ids") != ids:
        raise ValueError("闸门回执题目列表不一致")
    if receipt.get("manifest_sha256") != digest(batch_dir / "manifest.json"):
        raise ValueError("manifest 在闸门签发后被修改")
    if receipt.get("questions_sha256") != digest(batch_dir / "questions.json"):
        raise ValueError("questions 在闸门签发后被修改")
    if receipt.get("artifacts") != {**artifact_digests(batch_dir), **figure_digests(batch_dir, questions)}:
        raise ValueError("题图或矢量稿在闸门签发后被修改")
    meta = receipt.get("figure_audit") or {}
    path = safe_child(batch_dir, str(meta.get("path") or ""))
    if not path.is_file() or digest(path) != meta.get("sha256"):
        raise ValueError("程序出图审计证据缺失或被修改")
    validate_batch_constraints(manifest, questions)
    if any(not q.get("figure") for q in questions):
        raise ValueError("程序出图批次里混进了不带题型族记录的题")
    issues = audit_batch(batch_dir, questions)
    if issues:
        raise ValueError("判题器复核不过：" + "；".join(issues[:6]))
    return {"ok": True, "batch_id": receipt["batch_id"], "question_count": len(ids),
            "issued_at": receipt["issued_at"], "pipeline": "figure_quiz"}


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    issue_parser = sub.add_parser("issue")
    issue_parser.add_argument("batch_dir", type=Path)
    issue_parser.add_argument("--correctness", type=Path)
    issue_parser.add_argument("--quality", type=Path)
    verify_parser = sub.add_parser("verify")
    verify_parser.add_argument("batch_dir", type=Path)
    verify_parser.add_argument('--for-import', action='store_true', help='新入库另核对资料时效，不改变历史回执验证')
    args = parser.parse_args()
    try:
        if args.command == "issue":
            result = issue(args.batch_dir.resolve(), args.correctness.resolve() if args.correctness else None, args.quality.resolve() if args.quality else None)
        else:
            result = verify(args.batch_dir.resolve())
            if args.for_import and (args.batch_dir / 'sources.json').exists():
                from policy_sources import require_current_sources
                require_current_sources(read_json(args.batch_dir / 'sources.json'))
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"generation gate failed: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
