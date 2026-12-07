#!/usr/bin/env python3
"""DSH 自写资料分析整套（4 篇 20 题）：材料、题目、解析由 DSH 写，全程不调用外部模型。

和 ziliao_agent_paper.py 的区别：
  - ziliao_agent_paper 由脚本内部请求模型写材料、出题、审核；
  - 这里蓝图仍由 ziliao_blueprint 生成（纯本地、不调模型），材料与题目由 DSH 自己写进
    content.json，盲解/考官证据也由 DSH 子 agent 写进同一文件，脚本只做机械校验、
    图表渲染和入库。

用法：
  python3 scripts/ziliao_dsh_paper.py plan   --batch-id <id> [--out DIR] [--difficulty mid]
  python3 scripts/ziliao_dsh_paper.py check  --dir <批次目录>
  python3 scripts/ziliao_dsh_paper.py import --dir <批次目录> --db data/exam.db

content.json 结构：
{
  "materials": [{"external_id": "<batch>-M01", "content": "...", "figure": {...}, "groups": []}],
  "questions": [{"external_id": "<batch>-M01-Q1", "material_id": "<batch>-M01", "stem": "...",
                 "options": [{"key": "A", "text": "..."}], "answer": "B",
                 "explanation": "...", "tags": ["资料分析-..."], "family": "detail",
                 "data_source": "text"}],
  "calculations": {"<batch>-M01-Q1": {"correct": "...", "options": {"A": "...", ...}}},
  "review": {"<batch>-M01-Q1": {"blind": {"answer": "B", "steps": "..."},
                                "examiner": {"verdict": "PASS", "analysis_check": "..."}}}
}
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from kaodian_taxonomy import validate_ai_primary_tag  # noqa: E402
from service_node import service_node  # noqa: E402
import ziliao_checklist as checklist  # noqa: E402
import ziliao_parallel_runner as runner  # noqa: E402
import ziliao_tracks as tracks  # noqa: E402

CONTENT = "content.json"
DSH_ZILIAO_VERSION = 12
MATERIALS = 4
PER_PAPER = 5


def read_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def write_json(path: Path, data) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def digest(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def paper_plans(batch_dir: Path) -> list[dict]:
    plans = []
    for index in range(1, MATERIALS + 1):
        path = batch_dir / f"M0{index}-plan.json"
        if not path.is_file():
            raise SystemExit(f"缺少蓝图 {path.name}；先跑 plan 子命令")
        plans.append(read_json(path))
    return plans


def command_plan(args) -> int:
    from kaofa_variants import planned_variant_counts
    from ziliao_agent_paper import THEME_POOL, REGIONS
    from ziliao_blueprint import build_blueprint, format_blueprint, pick_themes, plan_slot

    output_dir = Path(args.out or ROOT / "data" / "manual-ziliao-dsh").resolve()
    batch_id = args.batch_id
    out = output_dir / batch_id
    db = Path(args.db).resolve()
    blueprint_path = out / "paper-blueprint.json"
    frozen = blueprint_path.is_file()
    if frozen:
        blueprint = read_json(blueprint_path)
        if blueprint["seed"] != batch_id or blueprint["tier"] != args.difficulty:
            raise SystemExit(f"{blueprint_path} 与当前批次号或难度不一致，请沿用冻结参数")
    else:
        prior_plans = tuple(getattr(args, "prior_plan", ()))
        planned = planned_variant_counts(prior_plans, "资料分析", batch_id)
        blueprint = build_blueprint(seed=batch_id, tier=args.difficulty, output_dir=output_dir, db=db,
                                    planned_counts=planned, prior_plans=prior_plans)
        temporary = blueprint_path.with_suffix(".tmp")
        write_json(temporary, blueprint)
        temporary.replace(blueprint_path)
    rng = random.Random(batch_id)
    themes = pick_themes(THEME_POOL, set(blueprint["recent_themes"]), rng)
    regions = ["广东省"] + rng.sample(REGIONS[1:], 3)
    slots = [plan_slot(s) for s in blueprint["slots"]]
    out.mkdir(parents=True, exist_ok=True)
    (out / "images").mkdir(exist_ok=True)
    for index, mtype in enumerate(blueprint["material_types"]):
        path = out / f"M0{index + 1}-plan.json"
        if frozen and path.is_file():
            continue
        plan = {
            "id": f"M0{index + 1}", "track": "gd", "difficulty": args.difficulty,
            "format": tracks.MATERIAL_TYPES[mtype]["format"],
            "figure_kind": tracks.MATERIAL_TYPES[mtype]["figure_kind"],
            "material_type": mtype,
            "reading_profile": tracks.MATERIAL_TYPES[mtype]["reading_profile"],
            "theme": f"{regions[index]}{themes[index]}", "theme_key": themes[index],
            "region": regions[index], "count": PER_PAPER,
            "slots": slots[index * PER_PAPER:(index + 1) * PER_PAPER],
            "focus": "DSH 自写：真实统计公报式行文，地名用广东真实地市，数据前后一致。",
            "question_plan": tracks.material_question_plan(mtype, slots[index * PER_PAPER:(index + 1) * PER_PAPER]),
            "figure_shape": tracks.MATERIAL_TYPES[mtype]["figure_shape"],
            "chart_tasks": [],
        }
        temporary = path.with_suffix(".tmp")
        write_json(temporary, plan)
        temporary.replace(path)
    print(format_blueprint(blueprint, themes))
    print(f"batch_dir={out}")
    return 0


def _expected_ids(batch_id: str) -> list[str]:
    return [f"{batch_id}-M{m:02d}-Q{q}" for m in range(1, MATERIALS + 1) for q in range(1, PER_PAPER + 1)]


def _parse_qid(qid: str) -> tuple[int, int] | None:
    import re as _re
    match = _re.search(r"-M(\d{2})-Q(\d+)$", str(qid))
    return (int(match.group(1)), int(match.group(2))) if match else None


def validate_content(batch_dir: Path, *, render: bool = True, need_review: bool = False,
                     paper: str | None = None, content: dict | None = None):
    """机械校验 DSH 写好的 content.json；paper=M01 时只校验该篇（分篇并行写题用）。"""
    batch_id = batch_dir.name
    plans = paper_plans(batch_dir)
    wanted = [int(paper[1:])] if paper else list(range(1, MATERIALS + 1))
    content = content if content is not None else read_json(batch_dir / CONTENT)
    issues: dict[str, list[str]] = {}
    materials_by_id: dict[str, dict] = {}
    questions_by_id: dict[str, dict] = {}

    raw_materials = content.get("materials") or []
    for material in raw_materials:
        mid = str(material.get("external_id") or "")
        materials_by_id[mid] = material
    expected_materials = [f"{batch_id}-M{m:02d}" for m in wanted]
    for mid in expected_materials:
        if mid not in materials_by_id:
            issues.setdefault(mid, []).append("缺少这篇材料")

    for index in wanted:
        plan = plans[index - 1]
        mid = f"{batch_id}-M{index:02d}"
        material = materials_by_id.get(mid)
        if material is None:
            continue
        material.setdefault("region", "广东-模拟")
        material["reading_profile"] = plan["reading_profile"]
        material["material_type"] = plan["material_type"]
        if not str(material.get("content") or "").strip():
            issues.setdefault(mid, []).append("材料正文为空")
        if render:
            figure = material.get("figure") or {}
            mtype = plan["material_type"]
            if mtype != "text" and not figure:
                issues.setdefault(mid, []).append("本篇材料形态需要图表，缺 figure")
            try:
                runner.render_material(material, batch_dir / "images")
            except Exception as exc:  # noqa: BLE001
                issues.setdefault(mid, []).append(f"图表渲染失败：{exc}")
            if not runner.valid_material({"material": material}):
                issues.setdefault(mid, []).append("图表结构不符合该形态要求（行数/列数/系列长度）")
        long_text = plan["format"] == "text"
        try:
            for problem in tracks.material_realism_errors(material, track="gd", long_text=long_text):
                issues.setdefault(mid, []).append(problem)
        except Exception as exc:  # noqa: BLE001
            issues.setdefault(mid, []).append(f"材料校验异常：{exc}")
        for problem in checklist.material_text_issues(material):
            issues.setdefault(mid, []).append(problem)

    calculations = content.get("calculations") or {}
    review = content.get("review") or {}
    raw_questions = content.get("questions") or []
    for question in raw_questions:
        qid = str(question.get("external_id") or "")
        questions_by_id[qid] = question

    all_expected = _expected_ids(batch_id)
    expected = [f"{batch_id}-M{m:02d}-Q{q}" for m in wanted for q in range(1, PER_PAPER + 1)]
    for qid in expected:
        if qid not in questions_by_id:
            issues.setdefault(qid, []).append("缺题")
    for qid in questions_by_id:
        if qid not in all_expected:
            issues.setdefault(qid, []).append("题号不在 M01-Q1—M04-Q5 范围")

    ordered = [questions_by_id[qid] for qid in expected if qid in questions_by_id]
    for question in ordered:
        qid = question["external_id"]
        paper_no, question_no = _parse_qid(qid)
        plan = plans[paper_no - 1]
        slot = plan["slots"][question_no - 1]
        material = materials_by_id.get(f"{batch_id}-M{paper_no:02d}")
        question.setdefault("category", "资料分析")
        question["question_type"] = "single"
        question.setdefault("data_source", "text")
        if str(question.get("material_id") or "") != (material or {}).get("external_id"):
            issues.setdefault(qid, []).append("material_id 与所属篇不符")
        if slot.get("kind") == "chart_match" or question.get("family") == "chart_match":
            options = question.get("options") or []
            missing = [str(o.get("key")) for o in options
                       if not any((batch_dir / str(p)).exists() for p in (o.get("images") or []))]
            if len(options) != 4 or missing:
                issues.setdefault(qid, []).append(
                    f"图表匹配题的选项图缺失{'、'.join(missing) or '全部'}；四个选项都要渲染成图并写进 images，"
                    "不能只留“图A/图B”文字占位")
        tags = question.get("tags") or []
        try:
            validate_ai_primary_tag(str(tags[0]) if tags else "", "资料分析")
        except ValueError as exc:
            issues.setdefault(qid, []).append(f"tags[0] 不是有效的资料分析主标签：{exc}")
        if str(question.get("family") or "") != str(slot.get("family") or ""):
            issues.setdefault(qid, []).append(
                f"family={question.get('family')} 与槽位 {slot.get('family')}（{slot.get('kind_label') or slot.get('kind')}）不符")
        calc = calculations.get(qid)
        if not isinstance(calc, dict) or not calc:
            issues.setdefault(qid, []).append("缺 calculations 验算")
            calc = {"correct": "0"}
        if material is not None:
            siblings = [q for q in ordered if q["external_id"] != qid]
            try:
                for problem in runner.question_errors(question, calc, material, plan, qid, slot, siblings):
                    issues.setdefault(qid, []).append(problem)
            except Exception as exc:  # noqa: BLE001
                issues.setdefault(qid, []).append(f"题目校验异常：{exc}")
        try:
            for problem in checklist.question_style_issues(question, calc, slot):
                issues.setdefault(qid, []).append(problem)
        except Exception as exc:  # noqa: BLE001
            issues.setdefault(qid, []).append(f"题面校验异常：{exc}")
        if need_review:
            entry = review.get(qid) or {}
            blind = entry.get("blind") or {}
            examiner = entry.get("examiner") or {}
            if str(blind.get("answer") or "").strip().upper() != str(question.get("answer") or "").strip().upper():
                issues.setdefault(qid, []).append("盲解答案与题面键定不一致或缺少盲解证据")
            if str(examiner.get("verdict") or "").strip().upper() != "PASS":
                issues.setdefault(qid, []).append("考官证据缺失或未 PASS")

    from normalize_ai_batch import answer_distribution_ok
    manifest_stub = {"generation": {"batch_constraints": {"answer_min_letters": 4}}}
    # 分篇校验时答案分布是整卷指标，留到 assemble 之后的整卷 check 再查。
    if paper is None and ordered and not answer_distribution_ok(manifest_stub, ordered):
        issues.setdefault("整卷", []).append("答案字母分布不均衡（最多与最少相差须小于 5）")

    kept_materials = {mid: materials_by_id[mid] for mid in expected_materials if mid in materials_by_id}
    kept_questions = {qid: questions_by_id[qid] for qid in expected if qid in questions_by_id}
    return kept_materials, kept_questions, issues


def command_check(args) -> int:
    batch_dir = Path(args.dir).resolve()
    payload = None
    if args.paper:
        # 分篇并行时读 papers/M0x.json，不去碰共享的 content.json，避免多篇互相覆写。
        fragment = batch_dir / "papers" / f"{args.paper}.json"
        if not fragment.is_file():
            raise SystemExit(f"缺少分篇产物 {fragment}")
        data = read_json(fragment)
        payload = {"materials": [data["material"]], "questions": data["questions"],
                   "calculations": data.get("calculations") or {},
                   "review": data.get("review") or {}}
    materials, questions, issues = validate_content(batch_dir, need_review=args.require_review,
                                                    paper=args.paper, content=payload)
    if issues:
        print(json.dumps({"passed": False, "issues": issues}, ensure_ascii=False, indent=2))
        return 1
    print(json.dumps({"passed": True, "materials": len(materials), "questions": len(questions),
                      "batch_dir": str(batch_dir)}, ensure_ascii=False))
    return 0


def build_manifest(batch_dir: Path, plans: list[dict], tier: str) -> dict:
    today = dt.date.today()
    slot_plan = []
    for plan in plans:
        for slot in plan["slots"]:
            slot_plan.append({
                "tag": slot.get("tag"), "count": 1, "family": slot.get("family"),
                "brief": slot.get("brief"), "difficulty": plan.get("difficulty") or tier,
                "kind": slot.get("kind"), "option_format": slot.get("option_format"),
            })
    return {
        "batch_id": batch_dir.name,
        "source": f"广东省考行测-资料分析-{today:%Y%m%d}",
        "region": "广东-模拟",
        "year": today.year,
        "created_at": str(today),
        "license": "仅用于学习与题库内部评测",
        "kind": "ai-generated",
        "difficulty_tier": tier,
        "generation": {
            "style_marker": "GONGKAO-STYLE-v2-split",
            "model": "dsh",
            "pipeline": "dsh-ziliao",
            "batch_constraints": {
                "all_original": True,
                "question_count": len(slot_plan),
                "difficulty_tier": tier,
                "slot_plan": slot_plan,
                "answer_min_letters": 4,
            },
        },
    }


def command_import(args) -> int:
    batch_dir = Path(args.dir).resolve()
    materials, questions, issues = validate_content(batch_dir, need_review=not args.no_review)
    if issues:
        print(json.dumps({"passed": False, "imported": 0, "issues": issues}, ensure_ascii=False, indent=2))
        return 1
    plans = paper_plans(batch_dir)
    content = read_json(batch_dir / CONTENT)
    ordered = [questions[qid] for qid in _expected_ids(batch_dir.name)]
    materials_out = []
    for index in range(MATERIALS):
        mid = f"{batch_dir.name}-M0{index + 1}"
        material = materials[mid]
        material.pop("figure", None)
        materials_out.append(material)
    write_json(batch_dir / "materials.json", materials_out)
    write_json(batch_dir / "questions.json", ordered)
    manifest = build_manifest(batch_dir, plans, plans[0]["difficulty"])
    write_json(batch_dir / "manifest.json", manifest)
    receipt = {
        "version": DSH_ZILIAO_VERSION,
        "batch_id": batch_dir.name,
        "author": "dsh",
        "pipeline": "dsh-ziliao",
        "issued_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "question_ids": [q["external_id"] for q in ordered],
        "manifest_sha256": digest(batch_dir / "manifest.json"),
        "questions_sha256": digest(batch_dir / "questions.json"),
        "materials_sha256": digest(batch_dir / "materials.json"),
        "review_sha256": digest(batch_dir / CONTENT),
    }
    write_json(batch_dir / ".gate.json", receipt)
    db = Path(args.db).resolve()
    proc = subprocess.run([service_node(), str(ROOT / "scripts" / "import-batch.mjs"), str(batch_dir)],
                          cwd=ROOT, env={"EXAM_DB": str(db), "PATH": "/usr/local/bin:/usr/bin:/bin"},
                          capture_output=True, text=True, timeout=300)
    (batch_dir / "import-output.txt").write_text(proc.stdout + proc.stderr, encoding="utf-8")
    if proc.returncode:
        print(json.dumps({"passed": False, "imported": 0,
                          "error": (proc.stdout + proc.stderr)[-1500:]}, ensure_ascii=False))
        return 1
    print(json.dumps({"passed": True, "imported": len(ordered), "batch_dir": str(batch_dir)}, ensure_ascii=False))
    return 0


def verify_signed(batch_dir: Path, receipt: dict) -> dict:
    """generation_gate 调用：核对回执指纹并重跑机械校验。"""
    if receipt.get("batch_id") != batch_dir.name:
        raise ValueError("DSH 资料回执 batch_id 不一致")
    for name, key in (("manifest.json", "manifest_sha256"), ("questions.json", "questions_sha256"),
                      ("materials.json", "materials_sha256"), (CONTENT, "review_sha256")):
        path = batch_dir / name
        if not path.is_file() or digest(path) != receipt.get(key):
            raise ValueError(f"{name} 在签发后被改动或缺失")
    _, _, issues = validate_content(batch_dir, render=False, need_review=True)
    if issues:
        raise ValueError("DSH 资料批次机械校验未通过：" + json.dumps(issues, ensure_ascii=False)[:800])
    return {"batch_id": batch_dir.name, "question_ids": receipt.get("question_ids") or [],
            "version": receipt.get("version")}


BLIND_SYSTEM = """gd-ziliao-core-20261113-r6
你是资料分析盲解官，只看材料、题目与实际图片独立作答，不看标答、验算、作者设计、预期难度或旧审核。
每题给答案字母；steps 简短分写“定答路径：”与“唯一性验算：”。前者写最短可靠解、必要取数位置及时期/对象/单位、关键关系与足够精度，注明何时已能定答；直接题直接定位。主动尝试上下界、共同大小、消项、替代来源及少数图形差异，不把作者长解当必经步骤。
后者核验全部四项与设问是否唯一对应；“正确的是”恰一项为真，“错误的是”恰一项为假，计数/组合题按实际陈述核验。多个选项符合设问写MULTI；确实不足以定答写UNSOLVABLE。上下界足以定答时正常作答，不把缺确数当无解。
核验整数与舍入比例相容、同对象同指标的期间和分母；残差须分清确数、上下界及未知归属，不能假定类别穷尽互斥。指出前题结果复用，不能算新增加工。
有图必须读取PNG，核对图文数据、单位与图例，按min(320/原宽,高度上限/原高,1)缩放，材料高度上限480、选项320，实际字体缩放后至少12px；记录原尺寸及缩放图可辨性，可在本轮审核目录生成缩放图实测；不能用后台精确数值代替读图，未读取/不可辨须明确报告。
actual_difficulty如实评easy/mid/hard，difficulty_reason只按定答所需的定位、范围辨认、关系、比较和精度说明；不以步骤数、条件数、全项验算量拔高难度。正常直接题与可靠短解可以合格。"""

EXAMINER_SYSTEM = """gd-ziliao-core-20261113-r6
你是资料分析独立考官，先从材料、题面和实际图片复算，再核对标答、解析及本篇plan；不以作者calc为准，不读盲解步骤或旧结论。
每题analysis_check简短分写“定答路径／唯一性验算／解析依据／考法实现”。重建最短充分解，尝试上下界、消项、替代来源、少数图形差异和前题复用；复用结果不算新增加工。difficulty_reason只按必要定位、范围、关系、比较和精度评easy/mid/hard，不把四项核验量、条件数或人为拆步当难度。
逐项核验有且仅有一个选项符合设问：“正确的是”恰一项为真，“错误的是”恰一项为假，计数/组合题逐条核查。核对单位、期别、对象、分母、整数与舍入比例相容。数值选项须有序，键/解析/算式同步；区间正确值须落在正确区间，与各非零有限端点的相对差abs(值−端点)/abs(端点)≥2%（非2个百分点），每个错法数值也须落在对应区间。
正式解析的每个等式、范围断言和错项归因须有材料依据；错项给本题可复算的错误路径或具体原文依据，不用“计算失误”搪塞。类别未穷尽互斥时不能把残差当确数；上下界足以定答可通过，但解析把界写成确数仍须REJECT。自己另找到正确短解不能替错误解析放行。
核对plan中的冻结考法、question_plan和reading_profile。正常基础题和自然短解可以合格；材料不自洽、缺条件、多解、错误解析或考法退化等实质问题必须REJECT并列具体题号/原句，禁止建议修后仍给PASS。
有图须实际读取PNG，核对结构化数值及单位/图例，记录路径、原尺寸及缩放图可辨性；缩放为min(320/原宽,高度上限/原高,1)，材料高度上限480、选项320，实际字体缩放后至少12px，可在本轮审核目录生成缩放图实测；缺图、不可辨或未验证不能PASS，不用后台数据代替视觉区分。
本轮首个审核题的analysis_check另附简短篇级结论：本轮可见题是否重复关系、真实图文依赖与训练价值、前题复用及计划满足/缺口；仅见子集时明确范围，不替未见题签整篇覆盖。"""


def command_kit(args) -> int:
    fragment = Path(args.fragment).resolve()
    out = Path(args.out).resolve()
    data = read_json(fragment)
    material = data["material"]
    questions = data["questions"]
    calcs = data.get("calculations") or {}
    mid = str(material.get("external_id") or "")
    paper_id = mid.rsplit("-", 1)[-1]
    if paper_id not in {"M01", "M02", "M03", "M04"}:
        raise SystemExit(f"材料external_id无法识别所属篇：{mid}")
    plan_path = next((parent / f"{paper_id}-plan.json" for parent in fragment.parents
                      if (parent / f"{paper_id}-plan.json").is_file()), None)
    if plan_path is None:
        raise SystemExit(f"缺少本篇冻结计划 {paper_id}-plan.json；须位于审核fragment的所属批次父目录")
    plan = read_json(plan_path)
    if plan.get("id") != paper_id:
        raise SystemExit(f"冻结计划id与材料所属篇不符：{plan_path}")
    batch_dir = plan_path.parent
    slots = plan.get("slots") or []
    requirements = []
    for question in questions:
        qid = question["external_id"]
        parsed = _parse_qid(qid)
        if (not parsed or qid.rsplit("-", 1)[0] != mid
                or not 1 <= parsed[1] <= len(slots)):
            raise SystemExit(f"题号无法映射到本篇冻结槽位：{qid}")
        slot = slots[parsed[1] - 1]
        requirements.append({"id": qid, **{k: slot[k] for k in ("kaofa_variant_name", "brief") if k in slot}})

    public = {"material": {k: material[k] for k in ("external_id", "content", "figure") if k in material},
              "questions": [{"id": q["external_id"], "stem": q["stem"],
                             "options": [{k: v for k, v in o.items() if k in ("key", "text", "figure")}
                                         for o in q["options"]]}
                            for q in questions]}
    image_paths = []

    def attach_images(target: dict, source: dict, filename: str) -> None:
        paths = source.get("images") or []
        if not isinstance(paths, list):
            raise SystemExit(f"images须为路径列表：{filename}")
        if not paths and (source.get("figure") or {}).get("kind") not in (None, "none"):
            paths = [f"images/{filename}"]
        for relative in paths:
            path = (batch_dir / relative).resolve()
            if not path.is_relative_to(batch_dir) or path.suffix.lower() != ".png" or not path.is_file():
                raise SystemExit(f"缺少本任务已渲染PNG或路径不在批次内：{path}；请先渲染并核对images")
            if str(path) not in image_paths:
                image_paths.append(str(path))
        if paths:
            target["images"] = paths

    kind = (material.get("figure") or {}).get("kind")
    attach_images(public["material"], material, f"{paper_id.lower()}-{kind}.png")
    for row, question in zip(public["questions"], questions):
        for option, original in zip(row["options"], question["options"]):
            kind = (original.get("figure") or {}).get("kind")
            attach_images(option, original, f"{question['external_id']}-{original['key']}-{kind}.png")

    exam = {"material": public["material"],
            "questions": [{**row, "answer": q["answer"], "explanation": q["explanation"],
                           "calc": calcs.get(q["external_id"])}
                          for row, q in zip(public["questions"], questions)],
            "plan": {**{k: plan[k] for k in ("id", "question_plan", "reading_profile") if k in plan},
                     "slots": requirements}}
    blind_template = {"answers": [{"id": q["external_id"], "answer": "", "steps": "",
                                   "actual_difficulty": "", "difficulty_reason": ""} for q in questions]}
    exam_template = {"items": [{"id": q["external_id"], "verdict": "", "actual_difficulty": "",
                                "difficulty_reason": "", "analysis_check": ""} for q in questions]}
    image_note = ("本任务PNG绝对路径（须实际读取）：\n" + "\n".join(f"- {p}" for p in image_paths)
                  if image_paths else "本任务无PNG，按纯文字材料审核。")
    out.mkdir(parents=True, exist_ok=True)
    for role, payload, template, system in (
            ("blind", public, blind_template, BLIND_SYSTEM),
            ("examiner", exam, exam_template, EXAMINER_SYSTEM)):
        write_json(out / f"{role}_input.json", payload)
        write_json(out / f"{role}.template.json", template)
        (out / f"{role}.prompt.md").write_text(
            system.strip() + "\n\n"
            f"只读本任务输入 {out / (role + '_input.json')}、模板及下列PNG；不读源码、真题或其他批次。\n"
            f"{image_note}\n"
            f"按模板 {out / (role + '.template.json')} 的结构一次性写入 {out / (role + '.out.json')}，"
            f"只填模板字段，题号不得增减。\n", encoding="utf-8")
    print(json.dumps({"kit": str(out), "paper": material.get("external_id"),
                      "blind": str(out / "blind.prompt.md"),
                      "examiner": str(out / "examiner.prompt.md")}, ensure_ascii=False))
    return 0


def command_assemble(args) -> int:
    batch_dir = Path(args.dir).resolve()
    batch_id = batch_dir.name
    folder = batch_dir / "papers"
    files = sorted(folder.glob("M*.json")) if folder.is_dir() else []
    if len(files) != MATERIALS:
        raise SystemExit(f"缺少分篇产物：需要 {MATERIALS} 份 papers/M0x.json，实际 {len(files)} 份")
    materials, questions, calculations, review = {}, {}, {}, {}
    for path in files:
        data = read_json(path)
        material = data["material"]
        mid = material["external_id"]
        materials[mid] = material
        questions.update({q["external_id"]: q for q in data["questions"]})
        calculations.update(data.get("calculations") or {})
        review.update(data.get("review") or {})
    expected = _expected_ids(batch_id)
    missing = [qid for qid in expected if qid not in questions]
    if missing:
        raise SystemExit(f"分篇产物缺题：{missing}")
    content = {"materials": [materials[qid.rsplit("-", 1)[0]] for qid in expected[::PER_PAPER]],
               "questions": [questions[qid] for qid in expected],
               "calculations": {qid: calculations[qid] for qid in expected if qid in calculations},
               "review": {qid: review[qid] for qid in expected if qid in review}}
    write_json(batch_dir / CONTENT, content)
    print(json.dumps({"assembled": str(batch_dir / CONTENT), "materials": len(content["materials"]),
                      "questions": len(content["questions"]), "review": len(content["review"])},
                     ensure_ascii=False))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="cmd", required=True)
    plan = sub.add_parser("plan", help="生成 4 篇蓝图（不调模型）")
    plan.add_argument("--batch-id", required=True)
    plan.add_argument("--out", help="输出根目录")
    plan.add_argument("--db", default=str(ROOT / "data" / "exam.db"))
    plan.add_argument("--difficulty", default="mid", choices=tracks.TIERS)
    plan.add_argument("--prior-plan", action="append", type=Path, default=[],
                      help="同批已冻结的前序 paper-blueprint.json，可重复传参")
    plan.set_defaults(func=command_plan)
    check = sub.add_parser("check", help="机械校验 content.json")
    check.add_argument("--dir", required=True)
    check.add_argument("--paper", help="只校验某一篇（M01—M04），供分篇并行写题")
    check.add_argument("--require-review", action="store_true", help="同时要求盲解/考官证据")
    check.set_defaults(func=command_check)
    imp = sub.add_parser("import", help="校验通过后入库")
    imp.add_argument("--dir", required=True)
    imp.add_argument("--db", default=str(ROOT / "data" / "exam.db"))
    imp.add_argument("--no-review", action="store_true", help="不要求盲解/考官证据（不建议）")
    imp.set_defaults(func=command_import)
    kit = sub.add_parser("kit", help="为单篇生成盲解/考官审核卡（分篇并行用）")
    kit.add_argument("--fragment", required=True, help="papers/M0x.json")
    kit.add_argument("--out", required=True, help="审核卡输出目录")
    kit.set_defaults(func=command_kit)
    asm = sub.add_parser("assemble", help="把 papers/M0x.json 拼成 content.json")
    asm.add_argument("--dir", required=True)
    asm.set_defaults(func=command_assemble)
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
