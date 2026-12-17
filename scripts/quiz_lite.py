#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Hermes 轻量专项出题：一次出稿 + 独立盲解/对照审核 → 只重出不合格的题 → 入库。

重的那条路仍在 quiz_generator.py（四条 correctness 路线、真题 holdout、
资料分析视觉质检、一题不合格整批重出），留给日练成套卷与带图卷。

这里只解一件事：Hermes 点名一个考法，快速拿到一批答案唯一、难度对档的纯文字题。
答案正确性不靠硬编码验算，靠盲解官——不给它答案与解析，让它自己把题做一遍。
给了答案的模型会去论证那个答案，不给答案的模型才会真的算。
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextvars import ContextVar, copy_context
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from generation_gate import (LITE_VERSION, RECEIPT, GD_EXAM_POLICY, GD_EXAM_POLICY_V2, adjudication_ok, QUANTITY_HARD_POLICY, VERBAL_PRACTICE_POLICY, POLICY_PRACTICE_POLICY, REASONING_PRACTICE_POLICY, STRUCTURE_POLICY, current_hard_policy, digest,
                             lite_allowed_tiers, lite_necessity_claims, lite_reasoning_issues)
from normalize_ai_batch import scratchpad_leak
from quiz_scope import source_name, source_topic
from quiz_verbal import FILL_OPTION_POLICY, fill_option_issues, VERBAL_QUALITY_POLICY, verbal_quality_issues
from yanyu_variety import duplicate_fill_ids, recent_yanyu_avoid, validate_yanyu_fills
import theme_diversity as themes
from quiz_quantity import CALIBRATION_POLICY, TRAINING_POLICY, STEM_POLICY, REFERENCE_POLICIES, training_slots, reference_for, quantity_review_issues, REVIEW_CHECK
from quiz_generator import (
    BASE_URL,
    api_key,
    run_canon_card,
    infer_subcategory,
    parse_json,
    reject_unsupported,
    resolve_slots,
    yanyu_contract_issues,
)
from scheduler_common import DB, ROOT, local_today, FileLock, AlreadyLocked
from service_node import service_node
from policy_sources import SOURCE_MODULES, source_pack
import model_router

MODEL = model_router.resolve_model("quiz_lite")
# CLIProxy 本身不限并发，按凭据轮询。启用中的反重力账号有 3 个，AI Studio key 也在池里。
# 三路同时打满时，多路会停在 503 换凭据上直到客户端超时；两路可以完成。全流程共用这一个上限。
MODEL_PARALLEL = 2
_MODEL_SLOTS = threading.BoundedSemaphore(MODEL_PARALLEL)
MAX_COUNT = 15
# 凌晨的每日复习卷（batch_id 以 daily- 开头）整卷 20 题；Hermes 点名的专项仍是 15。
DAILY_MAX_COUNT = 20
DUP_RATIO = 0.82
MODEL_AUDIT_DIR = ContextVar('quiz_model_audit_dir', default=None)
# 选项开头的数值：整数、小数，或 5/16 这样的分数。带单位的「23个」也认。
# 题库的 difficulty 是 1–5 的整数，主体落在 2–4。声明档位按槽位换算，
# 不收模型自己写的 difficulty——它会直接把 "easy" 这种字符串塞进来。
TIER_TO_LEVEL = {"easy": 2, "mid": 3, "hard": 4}


def record_level(slot_tier: str, blind_tier: str | None, examiner_tier: str | None) -> int | None:
    """数量落库档位：easy/mid 取两位较低，hard 取两位较高。

    2026-11-05 两档验收批次计划 8 easy : 7 mid，实际落库 13 easy : 2 mid——一律取 min 时，
    只要一位审核判 easy 就吞掉整个 mid 槽，hard 槽更会永远降级成 mid。低档取低防凑难度，
    高档取高防压轴被降级，两侧都按真题分布校准（三年 45 题 easy20/mid20/hard5）。
    """
    levels = [TIER_TO_LEVEL[t] for t in (blind_tier, examiner_tier) if t in TIER_TO_LEVEL]
    if not levels:
        return None
    return max(levels) if slot_tier == 'hard' else min(levels)

DIFFICULTY_RULES = """统一难度与解析标准（出题与独立审核使用同一口径）：
- easy：直接识别目标模型，完成该模型的常规步骤即可求解。
- mid：在基础模型之外，至少有一个会改变可行范围的额外独立条件，或一次非例行的表示转化。
- hard：至少两个相互制约的有效条件，或必须分段讨论（含分别求界后合并两种失败分支）、完成两次非例行转化；不能仍是纯套公式。
- 言语/逻辑难度看必要辨析动作和近似干扰的竞争度，不机械套数学条件数：mid 至少有两个需要结合文段
  或逻辑条件辨析的竞争错项；仅凭“唯一/完全/反向词”即可排除不计。显式尾句的直接同义替换属于 easy。
- 模型自带的常规前置步骤不算额外难度：例如通过人数转未通过人数、常规组合数确定抽屉数，
  再代入反向构造或抽屉公式，仍是直接模型。不能仅因题干长、数字多、计算步数多或换了场景提高档位。
- 难度须做删条件对照：逐条去掉所声称增加难度的条件，说明它实际改变了哪个界、最优值或必要解法。
  仅出现在题面、在常规最优构造中顺手满足的条件不计额外难度；两条这样的条件也不能凑成 hard。
  若常规总量/人次公式已给出实际最优值，附加条件只在可达性构造时验证，最多算 mid；
  不能把配对分配写得长或给常规可达验证冠以高级数学名称后升为 hard。
- 难度增加仍须锁定本子考点；无法达到槽位难度时返回 unsuitable:true，不能跨考法凑难度。
- 解析先明确优化的是哪个量、求它的最大还是最小；口头原则、取极端的方向、算式和具体构造必须一致。
  名次最末不代表求该人的最小值；即使选项正确，原则说反或中间论证错误也不合格。
- 必要结论和可行构造必须分开：“可取一种分配”不能写成“只能如此”。对“必须/只能/必然”尝试反例；
  人次除法的余数也可能交给另一目标组的人，不能默认所有人次必须由非目标组承担。
  例如每个非目标者至少占 k 人次，S=q*k+r、0<r<k 时，q 人各占 k 项、另一个目标者占 r 项
  也可能可行；不能声称为了得到 q 个非目标者只能把余数塞进这 q 人中的某人。须核对原题约束。
- 不等式须逐步保证蕴含关系：x>=a 与 x>=b 只能合成 x>=max(a,b)，不能推出 a>=b 或 a<=b。
- 最值结论必须同时说明界限与可达性：给出满足所有原条件的具体分配/分组构造，或可核查的存在性论证。
  只用总和、人次除法得到上下界，未验证每项数量、整数和交集等限制能同时满足，不得声称已求到最值。
- 一个分配可行不代表最优。整数最值须证明更优整数不可能；尤其要检验紧邻的更优整数，
  即使它没有出现在选项里也不能跳过。不得把“选项中最小的可行值”冒充真正最小值。
"""

WRITER_SYSTEM = (
    "你是广东省考行测命题人。只输出一个 JSON 对象，不要 markdown 围栏，不要任何解释文字。"
)

BLIND_SYSTEM = (
    "你是独立做题人。你看不到出题人的答案与解析，必须自己把题解出来。\n"
    + DIFFICULTY_RULES +
    "你也不知道声明难度；按实际必需解法独立填写 actual_difficulty（easy/mid/hard），"
    "difficulty_reason 必须说明附加条件删除前后的界或必需解法，不能按条件条数或构造篇幅定级。\n"
    "解完之后，再逐个选项回头检查：除了你选的那个，还有没有别的选项也站得住。\n"
    '只输出 JSON：{"questions":[{"id":"...","answer":"A","steps":"...",'
    '"actual_difficulty":"mid","difficulty_reason":"实际必需解法及删条件对照...",'
    '"also_valid":[],"unsolvable":false,"reason":"..."}]}\n'
    "answer 必须是你自己算出来的那一项，不要猜、不要凑。\n"
    "steps 要写出每一步的算式和数值结果，含取整方向（向上/向下），禁止跳步心算。\n"
    "最值题先独立求真实最值，再匹配选项；可行构造不等于最优，须排除更优值。"
    "整数最值必须检验紧邻的更优整数，即使该整数不在选项里；不能用选项间隔跳过检验。\n"
    "also_valid 列出除 answer 之外同样成立的选项字母，没有就给空数组。\n"
    "若题干条件不足、自相矛盾，或四个选项里没有正确答案，unsolvable 置 true 并在 reason 说明。"
)

EXAMINER_SYSTEM = (
    "你是广东省考行测命题审核官，能看到答案与解析。\n"
    + DIFFICULTY_RULES +
    "逐题检查五项：\n"
    "difficulty_ok：按统一标准检查真正有效的额外条件/转化；基础模型常规步骤不重复计难度。\n"
    "先独立填写 actual_difficulty（easy/mid/hard），再与 declared_difficulty 比较；"
    "difficulty_reason 写出具体解法及删条件对照，不能只复述题干有几个条件。\n"
    "kaodian_ok：是否100%严格落在指定考法的固定识别与考场步骤上！"
    "严禁任何考法发散或串台（例如考古典定位法却出现了赛制或独立关卡，直接判 false 毙掉）。\n"
    "style_ok：题干情境、设问方式、选项设置、篇幅是否像广东省考真题，"
    "不是奥数题、不是教材例题、不是脑筋急转弯。\n"
    "analysis_ok：每一步可复算、结论等于键定选项；解析原则、优化方向和计算须一致；"
    "最值须证明界可达；不能只因最终答案正确而放过论证错误。\n"
    "analysis_check 写出核查过的关键推导、界限和构造；对必要性断言尝试其他合法分配，"
    "对整数最值检验紧邻的更优整数，不得仅填“正确/可复算”。\n"
    "对照 blind_work 的独立推导逐项核验原解析，两者都可能错。独立解法若给出原解析声称不可能的合法构造，"
    "必须据原题验证，不能因答案相同忽略矛盾；原解析把可行分配写成唯一必要分配须 analysis_ok=false。\n"
    "analysis_check 必须逐字引用原解析中最强的“只能/必须/必然”断言并检验其必要性；"
    "若存在另一合法分配，该必要性断言即为错误，即使两种分配最终答案相同，也须拒绝。"
    "不得把原文的“只能”默默改读成“可以”。没有必要性断言则核查最关键的不等式蕴含。\n"
    "necessity_claims 是从原解析抽取的必要性断言。对每条原句返回 necessity_checks："
    "claim_index 对应原句编号，valid 表示整句是否必然成立，reason 给出推导或合法反例。"
    "只以题干为已知条件：不能把待证明解析自加的“余下人次全部交给非目标组”等分配假设当题干条件。"
    "先尝试否定断言并构造满足原题的反例，再给判定；证明一种分配可行不等于排除了其他分配。"
    "不得遗漏；一条不成立即 analysis_ok=false。没有此类原句时返回空数组。\n"
    "brief_ok：逐题满足 declared_brief 的额外命题要求；跨题配额按 batch_slots 和整批题核对。无额外要求则为 true。\n"
    "variant_match：declared_brief 里注明了“本题考法变式：xxx”时，必须核对本题实际设问结构与解题动作是否属于该变式，"
    "返回 {\"ok\": true, \"reason\": \"依据\"}；退回该考点最常见默认考法、或只换场景不换解题动作 → ok=false 并在 reason 写明差在哪。"
    "没有注明考法变式就给 {\"ok\": true, \"reason\": \"无细分考法\"}。\n"
    '只输出 JSON：{"questions":[{"id":"...","actual_difficulty":"mid",'
    '"difficulty_reason":"具体解法与删条件对照...","analysis_check":"关键推导与反例检查...",'
    '"necessity_checks":[{"claim_index":0,"valid":true,"reason":"具体推导或反例"}],'
    '"verdict":"PASS","difficulty_ok":true,'
    '"kaodian_ok":true,"style_ok":true,"analysis_ok":true,"brief_ok":true,"variant_match":{"ok":true,"reason":"依据"},"issues":[]}]}\n'
    "五项全 true 才给 PASS；任一为 false 必须 REJECT，并在 issues 里写明具体哪一步错、怎么错的。"
)


def parallel_map(fns: list):
    """按提交顺序取回结果。同时打到模型的请求数由 call 里的信号量卡住。"""
    if not fns:
        return []
    if len(fns) == 1:
        return [fns[0]()]
    with ThreadPoolExecutor(max_workers=min(MODEL_PARALLEL, len(fns))) as pool:
        futures = [pool.submit(copy_context().run, fn) for fn in fns]
        return [future.result() for future in futures]


def call(system: str, prompt: str, temperature: float, timeout: int, *,
         schema: dict | None = None) -> dict:
    with _MODEL_SLOTS:
        return _call(system, prompt, temperature, timeout, schema=schema)


def _call(system: str, prompt: str, temperature: float, timeout: int, *,
          schema: dict | None = None) -> dict:
    """调用模型；命题类请求返回非法 JSON 时原样重试一次，审核类请求保持不重试。"""
    draft = schema is None or 'questions' in (schema.get('properties') or {})
    try:
        return _call_once(system, prompt, temperature, timeout, schema=schema)
    except RuntimeError as exc:
        if not draft or '无法解析' not in str(exc):
            raise
        return _call_once(
            system + '\n上一次输出不是合法 JSON。只输出一个合法 JSON 对象，不要代码块、不要解释。',
            prompt, temperature, timeout, schema=schema, retried=True)


def _call_once(system: str, prompt: str, temperature: float, timeout: int, *,
               schema: dict | None = None, retried: bool = False) -> dict:
    structured_questions = schema is not None and 'questions' in schema.get('properties', {})
    if structured_questions:
        system = '你是广东省考行测命题人。必须调用一次submit_questions提交所有题目，不在正文输出JSON或总结。'
    body = {
            "model": MODEL,
            "temperature": temperature,
            "max_tokens": 16384,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system + '\nJSON 字符串中的反斜线必须写成双反斜线；优先用普通数学记号，不要产生非法转义。正文引用词语使用中文引号“”，不要产生未转义的英文双引号。'},
                {"role": "user", "content": prompt},
            ],
    }
    if schema is not None:
        body.pop('response_format')
        function_name = 'submit_questions' if structured_questions else 'submit_review'
        body['tools'] = [{'type': 'function', 'function': {
            'name': function_name, 'description': '提交题目' if structured_questions else '提交逐句审核结果', 'parameters': schema,
        }}]
        body['tool_choice'] = {'type': 'function', 'function': {'name': function_name}}
    request = urllib.request.Request(
        f"{BASE_URL}/chat/completions",
        data=json.dumps(body).encode('utf-8'),
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key()}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw_response = response.read().decode("utf-8")
        audit_dir = MODEL_AUDIT_DIR.get()
        if audit_dir is not None:
            audit_dir.mkdir(parents=True, exist_ok=True)
            (audit_dir / f'{time.time_ns()}-{threading.get_ident()}.json').write_text(
                json.dumps({'role': system.splitlines()[0], 'requested_model': MODEL,
                            'response': raw_response}, ensure_ascii=False, indent=2),
                encoding='utf-8')
        payload = json.loads(raw_response)
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(f"出题上游调用失败，未自动重试：{type(exc).__name__}: {exc}") from exc
    choice = payload["choices"][0]
    if choice.get("finish_reason") == "length":
        raise RuntimeError("模型回答被截断（finish_reason=length），本次出题未完成，已停止且未自动重试；请用户要求继续后再执行。")
    try:
        message = choice['message']
        if schema is not None:
            calls = message.get('tool_calls') or []
            if structured_questions and not calls:
                # Some providers return the requested object in content despite tool_choice.
                # Only drafts allow this envelope; review evidence still requires the native tool.
                records = json.loads(message.get('content') or '')
            else:
                if len(calls) != 1 or calls[0].get('function', {}).get('name') != function_name:
                    raise ValueError(f'缺少唯一的 {function_name} 结构化结果')
                records = json.loads(calls[0]['function'].get('arguments') or '')
            if not isinstance(records, dict) or set(records) != set(schema['required']):
                raise ValueError('逐句审核未覆盖全部编号或含未知编号')
            if structured_questions:
                if not isinstance(records['questions'], list) or not all(isinstance(q, dict) for q in records['questions']):
                    raise ValueError('结构化题目须为对象数组')
                return records
            if any(not isinstance(v, str) or not re.match(r'^(?:PASS|REJECT)\b\W*\S+', v) for v in records.values()):
                raise ValueError('逐句审核缺少有效结论及依据')
            return records
        return parse_json((message.get("content") or "").strip())
    except (ValueError, TypeError) as exc:
        tail = "已原样重试一次仍失败" if retried else "本次未完成且未自动重试"
        raise RuntimeError(f"模型返回的数据无法解析，{tail}：{exc}") from exc


def indexed(payload: dict) -> dict[str, dict]:
    out, repeated = {}, set()
    for item in payload.get("questions") or []:
        if isinstance(item, dict) and item.get("id"):
            ident = str(item["id"])
            if ident in out:
                repeated.add(ident)
            out[ident] = item
    return {ident: item for ident, item in out.items() if ident not in repeated}


def item_index(item: dict) -> int:
    """模型偶尔把 index 写成字符串或漏掉，认不出就返回 0，交给按位次兜底。"""
    try:
        return int(item.get("index") or 0)
    except (TypeError, ValueError):
        return 0


def expand_slots(slots: list[dict]) -> list[dict]:
    """槽位摊平成「每题一份口径」，下标即题号 - 1。"""
    per_item: list[dict] = []
    for slot in slots:
        per_item.extend([slot] * int(slot["count"]))
    return per_item


def public(question: dict, with_answer: bool) -> dict:
    options = question.get("options")
    if isinstance(options, str):
        options = packed_options(options)
    else:
        options = [
            {"key": option.get("key"), "text": option.get("text")}
            if isinstance(option, dict)
            else {"key": "", "text": str(option)}
            for option in options or []
        ]
    out = {
        "id": question.get("external_id"),
        "category": question.get("category"),
        "sub_category": question.get("sub_category"),
        "tags": question.get("tags") or [],
        "stem": question.get("stem"),
        "question_type": question.get("question_type", "single"),
        "options": options,
    }
    if with_answer:
        out["kaodian_signal"] = question.get("kaodian_signal")
        out["answer"] = question.get("answer")
        out["analysis"] = question.get("analysis")
    return out


THEME_SEMANTIC_CACHE: dict[str, dict] = {}
THEME_CACHE_DIR = Path(os.environ.get("QUIZ_THEME_CACHE_DIR") or ROOT / "data" / ".theme-semantic-cache")
PERSIST_THEME_CACHE: set[str] = set()


def _theme_cache(batch_id: str) -> dict:
    """DSH 批次按题材元数据与题干指纹把结论落盘：--dsh-check 与 --dsh-import 是不同进程，内容未变就沿用。"""
    if batch_id not in THEME_SEMANTIC_CACHE and batch_id in PERSIST_THEME_CACHE:
        path = THEME_CACHE_DIR / f"{batch_id}.json"
        try:
            THEME_SEMANTIC_CACHE[batch_id] = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            THEME_SEMANTIC_CACHE[batch_id] = {}
    return THEME_SEMANTIC_CACHE.setdefault(batch_id, {})


def theme_semantic_audit(items: list[dict], pairs: list[dict], run: dict) -> dict:
    """对逐题题材元数据和全部独立题对做模型语义审核；失败直接报错，不静默放行。
    同一批次内已审且内容未变的题与题对沿用结论，返工时只审改动的题及其相关题对。"""
    batch_id = str(run.get("batch_id"))
    cache = _theme_cache(batch_id)
    result = themes.semantic_audit(
        items,
        pairs,
        call,
        rules=run.get("theme_rules") or themes.load_rules(),
        model_label=MODEL,
        cache=cache,
    )
    if batch_id in PERSIST_THEME_CACHE:
        try:
            THEME_CACHE_DIR.mkdir(parents=True, exist_ok=True)
            (THEME_CACHE_DIR / f"{batch_id}.json").write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass
    return result


def writer_prompt(run: dict, asks: list[dict], kept: list[str]) -> str:
    cards: dict[str, str] = {}
    for ask in asks:
        tag = str(ask["tag"])
        if tag not in cards:
            cards[tag] = run_canon_card(run, tag)
    if run['module'] == '数量关系':
        from quiz_quantity import writer_prompt as quantity_prompt
        return quantity_prompt(run, asks, kept, cards)
    if run['module'] == '言语理解与表达':
        from quiz_verbal import writer_prompt as verbal_prompt
        return verbal_prompt(run, asks, kept, cards)
    if run['module'] == '判断推理':
        from quiz_reasoning import writer_prompt as reasoning_prompt
        return reasoning_prompt(run, asks, kept, cards)
    if run['module'] in SOURCE_MODULES:
        from policy_quiz import writer_prompt as grounded_prompt
        return grounded_prompt(run, asks, kept)
    lines = [
        "严格按下面每一条 item 出题，一条一道，数量不多不少。",
        json.dumps(
            {"module": run["module"], "batch_id": run["batch_id"], "items": asks},
            ensure_ascii=False,
        ),
        "",
        "考法口径（按 item 的 tag 各自对照，不要让别的考法渗进来）：",
    ]
    for tag, card in cards.items():
        lines.append(f"[{tag}]\n{card}" if card else f"[{tag}]（此考法无卡片，按标签字面出题）")
    lines += [
        "",
        "硬要求：",
        DIFFICULTY_RULES,
        "- 【考法严格闭环（严禁发散）】：每道题必须100%严格落在对应 item 的 tag 及【考场步骤】指定的唯一解题动作上！",
        "  严禁发散到同卡片下的其他考法或外部模型；无法满足指定考法时输出 unsuitable:true。",
        "- 每题四个选项 A/B/C/D，有且只有一个正确；另外三项必须各有一个致命缺陷，",
        "不能是同样成立的另一种合理答案。",
        "- 每道题的正确项放哪个字母由你自己定，不要为了凑某个字母去改数据；"
        f"但本次这 {len(asks)} 道题的正确项字母要分散，同一个字母不要超过 "
        f"{max(1, round(len(asks) * 0.4))} 道。",
        "- analysis 写出完整可复算的步骤：每一步的算式、数值结果、取整方向，"
        "最后一行给出结论并指明等于哪个选项。",
        "- 先按题干原样的数据算出真答案，再据此设选项。一旦发现选项与真答案对不上，"
        "改的是选项，不是题干数据，更不是解析里的数据。",
        "- analysis 是给考生看的解题步骤，不是你的草稿纸。里面不得出现"
        "「修改题干」「调整数据」「为了让答案等于…」这类自言自语；"
        "解析解的必须是题干原样的那道题。",
        "- 数值题的四个选项必须围绕取整之后的最终答案设置，正确答案必须真的在选项里；"
        "四个选项按大小排好，A→D 升序（或统一降序），不许乱序。",
        "- 纯文字题，不带图、不引用图；禁止照搬真题；主体用某单位/某企业/某科室这类中性称谓。",
        "- 题干与设问要像广东省考真题：情境简洁、设问明确、篇幅不超过真题常见长度。",
        "- 可适量用科技创新、AI应用、广东产业等场景，但用户指定考点/难度优先，不强塞热点。"
        "数量和资料模拟数据要在题面明确给足，不冒充真实统计；言语答案只凭给定文段；"
        "逻辑题不能要求题干以外的专业知识。涉及真实政策原话或具体时事数据时，"
        "必须有已核验原文，否则用不声称真实事件的中性场景。",
        *([themes.theme_prompt_block(run, [a['index'] for a in asks])] if run.get("theme_plan") else []),
    ]

    if kept:
        lines += [
            "",
            "本批次已通过的题（新题不得与它们同模型同数据，情境也要换）：",
            *[f"- {stem[:120]}" for stem in kept],
        ]
    lines += [
        "",
        "输出字段必须严格使用 stem（不要写 question/content）、options（必须是四个对象，不要合并成字符串）：",
        '{"questions":[{"index":1,"kaodian_signal":"...","stem":"...","options":[{"key":"A","text":"..."},{"key":"B","text":"..."},{"key":"C","text":"..."},{"key":"D","text":"..."}],"answer":"A","analysis":"..."}]}',
        "每题可带 unsuitable 字段；不要输出 schema 之外的包装对象。",
    ]
    return "\n".join(lines)


MATH_SPAN = re.compile(r"\$\$[\s\S]+?\$\$|\$[^$\n]+?\$")
TEX_COMMANDS = ("dfrac|tfrac|frac|sqrt|times|div|cdot|pi|leq|le|geq|ge|neq|approx|pm|circ|angle|triangle|"
                "alpha|beta|theta|infty|cdots|ldots|overline|left|right")
BARE_TEX = re.compile(r"\d*(?:\\(?:" + TEX_COMMANDS + r")(?![A-Za-z])(?:\{[^{}]*\})*\d*)+")
BARE_TEX_LEFT = re.compile(r"\\[A-Za-z]{2,}")


def outside_math(text: str) -> list[str]:
    return MATH_SPAN.split(text or "")


def wrap_bare_tex(text: str) -> str:
    """前端只渲染 $…$ 内的公式，漏写定界符的 \\frac 等命令连同紧邻数字补成 $…$。"""
    if "\\" not in (text or ""):
        return text
    plain, spans = outside_math(text), MATH_SPAN.findall(text)
    out = []
    for i, part in enumerate(plain):
        out.append(BARE_TEX.sub(lambda m: f"${m.group(0)}$", part))
        if i < len(spans):
            out.append(spans[i])
    return "".join(out)


def bare_tex_issues(question: dict) -> list[str]:
    fields = [question.get("stem"), question.get("analysis")] + [
        option.get("text") for option in question.get("options") or [] if isinstance(option, dict)]
    leftover = sorted({m for text in fields for part in outside_math(str(text or ""))
                       for m in BARE_TEX_LEFT.findall(part)})
    return [f"公式命令未包在 $…$ 中（{'、'.join(leftover[:3])}），网页会显示成源码"] if leftover else []


PROBABILITY_DECIMAL = re.compile(r"%|％|\d\.\d")


def probability_format_issues(question: dict) -> list[str]:
    if not any("概率问题" in str(tag) for tag in question.get("tags") or []):
        return []
    texts = [str(option.get("text") or "") for option in question.get("options") or [] if isinstance(option, dict)]
    if any(PROBABILITY_DECIMAL.search(text) for text in texts):
        return ["概率题选项须用最简分数（如 $\\frac{3}{8}$），不用百分数或小数；题干给出的单次概率也改用分数"]
    return []


def local_issues(question: dict) -> list[str]:
    """不花模型调用就能查的结构问题，送审前先筛掉。"""
    issues = []
    from quiz_quantity import analysis_math_issues, sequence_stem_issues, quantity_stem_issues
    from seq_rules import sequence_style_issues
    issues.extend(sequence_stem_issues(question))
    issues.extend(sequence_style_issues(question))
    issues.extend(quantity_stem_issues(question))
    issues.extend(analysis_math_issues(question))
    options = question.get("options") or []
    keys = [str(option.get("key") or "") if isinstance(option, dict) else "" for option in options]
    kind = question.get('question_type', 'single')
    expected = ['A', 'B'] if kind == 'judge' else ['A', 'B', 'C', 'D']
    if keys != expected:
        issues.append("判断题必须 A/B 两项" if kind == 'judge' else "选项必须是 A/B/C/D 四项")
    if kind not in {'single', 'multi', 'judge'}:
        issues.append('题型非法')
    texts = [str(option.get("text") or "").strip() if isinstance(option, dict) else str(option).strip() for option in options]
    if any(not text for text in texts):
        issues.append("存在空选项")
    elif len(set(texts)) != len(texts):
        issues.append("选项文本重复")
    answer = str(question.get('answer') or '')
    valid_answer = (2 <= len(answer) <= 4 and answer == ''.join(sorted(set(answer))) and set(answer) <= set(keys)) if kind == 'multi' else answer in set(keys)
    if not valid_answer:
        issues.append("answer 不在选项内")
    if kind == 'judge' and texts != ['正确', '错误']:
        issues.append('判断题 A=正确、B=错误')
    if question.get('unsuitable'):
        issues.append('模型无法满足此槽位')
    if not themes.is_number_sequence(question) and len(str(question.get("stem") or "").strip()) < 15:
        issues.append("题干过短")
    if any('星期日期问题' in str(tag) for tag in question.get('tags') or []):
        stem = str(question.get('stem') or '')
        if not re.search(r'\d{4}\s*年', stem) or '某年' in stem or '某一年' in stem:
            issues.append('星期日期题须用具体公历年份，不用某年替代；让考生自行判断日历条件')
        if re.search(r'(?:\d+月份?|[该本当]月)(?:共|共有|有|一共|总共|总计)?\s*\d+天', stem):
            issues.append('题干不得直接给出月天数，须保留日期判断步骤')
    analysis = str(question.get("analysis") or "").strip()
    if len(analysis) < 30:
        issues.append("解析过短，无法复算")
    if leaked := scratchpad_leak(question):
        issues.append(
            f"解析里留着倒推答案的草稿（{'、'.join(leaked)}），题干与解析已脱节，重写这道题"
        )
    issues.extend(bare_tex_issues(question))
    issues.extend(probability_format_issues(question))
    if str(question.get("category") or "") == "言语理解与表达":
        issues.extend(yanyu_contract_issues(question))
    if question.get("category") in SOURCE_MODULES:
        from policy_quiz import analysis_format_issues
        issues.extend(analysis_format_issues(question))
    return issues


def duplicate_stem(stem: str, others: list[str]) -> bool:
    return any(
        difflib.SequenceMatcher(None, stem, other).ratio() >= DUP_RATIO for other in others
    )


def duplicate_question(question: dict, others: list[dict]) -> bool:
    if question.get('category') not in SOURCE_MODULES:
        return duplicate_stem(question.get('stem', ''), [q.get('stem', '') for q in others])
    # Policy stems often share a long document title; compare the tested options too.
    def content(q):
        stem = re.sub(r'《[^》]+》', '', q.get('stem', ''))
        return stem + '\n' + '\n'.join(sorted(o.get('text', '') for o in q.get('options', [])))
    return duplicate_stem(content(question), [content(q) for q in others
                           if q.get('question_type') == question.get('question_type')])


def history_scope(tag: str) -> str:
    """同一父考点下的子考点互相查重：换子考点出同一道题也算撞题。"""
    return str(tag).split("-@")[0]


def load_history(db_path: Path, module: str, slots: list[dict], batch_id: str) -> dict[str, list[dict]]:
    if module in SOURCE_MODULES:
        return {}
    out: dict[str, list[dict]] = {}
    try:
        conn = sqlite3.connect(db_path, timeout=30)
        try:
            for scope in {history_scope(slot["tag"]) for slot in slots}:
                rows = conn.execute(
                    "SELECT external_id, content, options, question_type FROM questions "
                    "WHERE category = ? AND batch_id != ? AND tags LIKE ?",
                    (module, batch_id, f'%"{scope}%'),
                ).fetchall()
                out[scope] = []
                for external_id, content, options, question_type in rows:
                    try:
                        parsed = json.loads(options or "[]")
                    except json.JSONDecodeError:
                        parsed = []
                    out[scope].append({"external_id": external_id, "stem": content or "",
                                       "options": parsed if isinstance(parsed, list) else [],
                                       "question_type": question_type, "category": module})
        finally:
            conn.close()
    except sqlite3.Error:
        return {}
    return out


def exact_question_key(question: dict) -> tuple[str, tuple[str, ...]]:
    return (
        re.sub(r'\s+', '', question.get('stem', '')),
        tuple(sorted(re.sub(r'\s+', '', option.get('text', ''))
                     for option in question.get('options', []))),
    )


def history_duplicate(run: dict, question: dict, tag: str) -> str | None:
    # 政治/常识允许高频押题；其他模块只防原题冒充新题，不限制考点复习。
    if run['module'] in SOURCE_MODULES:
        return None
    key = exact_question_key(question)
    for old in (run.get("history") or {}).get(history_scope(tag), []):
        if key == exact_question_key(old):
            return str(old["external_id"])
    return None


def tier_of(run: dict, slot: dict) -> str:
    value = slot.get("difficulty") or run.get("difficulty")
    if value in TIER_TO_LEVEL:
        return value
    if value == 'auto' and not run.get('exam_difficulty_policy'):
        return 'auto'
    return 'mid'


def source_difficulty_label(batch_id: str, cli_diff, slots: list) -> str | None:
    """Manifest 保留机器难度值；中文显示标题由 source_name 生成。"""
    inferred = next((token for token in ("easy", "mid", "hard")
                     if f"_{token}_" in batch_id or batch_id.endswith(f"_{token}")), "mid")
    slot_diffs = [str(slot.get("difficulty") or cli_diff or inferred) for slot in slots]
    uniq = list(dict.fromkeys(slot_diffs))
    if len(uniq) > 1:
        return "ladder"
    if uniq:
        return uniq[0]
    return str(cli_diff or inferred)


def packed_options(text: str) -> list[dict]:
    matches = list(re.finditer(r"(?:^|\s)([ABCD])[\.、:：]\s*(.*?)(?=\s+[ABCD][\.、:：]|$)", text or ""))
    return [{"key": match.group(1), "text": match.group(2).strip()} for match in matches]


def normalize_writer_shape(raw: dict) -> dict:
    """Accept harmless field/option formatting drift; leave semantic defects for local_issues."""
    row = dict(raw)
    if not str(row.get("stem") or "").strip() and row.get("question"):
        row["stem"] = row.get("question")
    # \n before a non-letter is a prose break; \neq / \nu stay TeX.
    # \\\\frac is a doubled JSON escape. KaTeX reads \\ as a line break, so collapse to \frac.
    for field in ("stem", "analysis", "explanation"):
        if isinstance(row.get(field), str):
            # 字面 \n 后接大写字母或汉字是换行（“\nA项”）；TeX 命令（\neq、\nabla）都是小写。
            row[field] = re.sub(r"\\r\\n|\\n(?![a-z])", "\n", row[field])
            row[field] = wrap_bare_tex(re.sub(r"\\{2,}(?=[A-Za-z])", r"\\", row[field]))
    options = row.get("options")
    if isinstance(options, str):
        parsed = packed_options(options)
        if parsed:
            row["options"] = parsed
    elif isinstance(options, dict):
        row["options"] = [{"key": str(key), "text": str(value).strip()} for key, value in options.items()]
    elif isinstance(options, list) and options and not all(isinstance(item, dict) for item in options):
        parsed = packed_options(" ".join(str(item).strip() for item in options if str(item).strip()))
        if parsed:
            row["options"] = parsed
    options = row.get("options")
    if isinstance(options, list):
        row["options"] = [
            {**item, "text": wrap_bare_tex(re.sub(r"\\{2,}(?=[A-Za-z])", r"\\", item["text"]))}
            if isinstance(item, dict) and isinstance(item.get("text"), str) else item
            for item in options
        ]
    elif isinstance(options, str):
        row["options"] = re.sub(r"\\{2,}(?=[A-Za-z])", r"\\", options)
    return row


def stamp(run: dict, raw: dict, index: int, slot: dict, source: str) -> dict:
    """给单题打上批次身份；只动簿记字段，不改题面内容。"""
    tag = str(slot["tag"])
    row = normalize_writer_shape(raw)
    for field in ("index", "origin", "calculations", "stem_images", "explanation_images"):
        row.pop(field, None)
    row["difficulty"] = TIER_TO_LEVEL.get(tier_of(run, slot), 3)
    row["external_id"] = f"{run['batch_id']}_{index + 1:02d}"
    row["category"] = run["module"]
    # 言语与资料分析标签自身已包含分类，数据库校验要求该模块 sub_category 为空。
    row["sub_category"] = None if run["module"] in {"言语理解与表达", "资料分析", *SOURCE_MODULES} else infer_subcategory(tag, run["module"])
    row["tags"] = [tag]
    if run.get('exam_difficulty_policy') == TRAINING_POLICY:
        # 延伸考法（reference_scope=none）没有同考点真题参照，这里留空串，不阻断签收。
        reference = reference_for(slot)
        row['source_evidence'] = {'gd_quantity_reference_id': (reference or {}).get('id') or ''}
    if isinstance(raw.get("theme_meta"), dict):
        row["theme_meta"] = themes.normalize_meta(raw["theme_meta"])
    if slot.get("source_id"):
        # 审核据此要求"引用必须来自本题绑定的原文"；入库时该字段不落库，只留在证据里。
        row["bound_source"] = str(slot["source_id"])
    row["question_type"] = slot.get('question_type', 'single')
    if raw.get('question_type') and raw['question_type'] != row['question_type']:
        row['unsuitable'] = True
    if row['question_type'] == 'judge':
        row['options'] = [{'key': 'A', 'text': '正确'}, {'key': 'B', 'text': '错误'}]
        row['answer'] = {'T': 'A', 'F': 'B', '对': 'A', '错': 'B'}.get(str(row.get('answer')), row.get('answer'))
    elif row['question_type'] == 'multi':
        value = row.get('answer') or ''
        if isinstance(value, (str, list)):
            row['answer'] = ''.join(sorted(value))
    row["source"] = source
    row["year"] = 2026
    row["region"] = "广东-省直"
    row["options"] = [
        {"key": str(option.get("key") or ""), "text": str(option.get("text") or "").strip()}
        if isinstance(option, dict)
        else {"key": "", "text": str(option).strip()}
        for option in row.get("options") or []
    ]
    analysis = str(row.get("analysis") or row.get("explanation") or "").strip()
    row["analysis"] = analysis
    row["explanation"] = analysis
    return row


def formal_check(run: dict, question: dict) -> dict | None:
    """共用演绎判定与结构比较；不适用的旧题仍走逐句审核。"""
    if run['module'] != '判断推理':
        return None
    from logic_model import check_question
    return check_question(question, require_structure=bool(run.get('logic_structure_policy')))


def precheck_issues(run: dict, question: dict, index: int, per_item: list[dict], others: list[dict]) -> list[str]:
    """不花模型调用的送审前检查：结构、题材字段、形式化、题面约束、撞题。服务器出题与 --dsh-claims 共用。"""
    reasons = local_issues(question)
    if run.get("theme_plan") and not themes.is_number_sequence(question):
        reasons.extend(themes.theme_issues(
            run["module"], question.get("theme_meta"),
            themes.plan_entry(run.get("theme_plan"), index + 1), run.get("theme_rules"),
        ))
    judged = formal_check(run, question)
    if judged and judged['verdict'] != 'PASS':
        reasons.extend('形式化判定：' + issue for issue in judged['issues'])
    if run['module'] == '判断推理':
        from quiz_reasoning import research_voice_issues, stem_issues
        reasons.extend(stem_issues(question))
        reasons.extend(research_voice_issues(question, themes.plan_entry(run.get("theme_plan"), index + 1)))
    if duplicate_question(question, [q for q in others if q.get("external_id") != question.get("external_id")]):
        reasons.append("与本批次已有题目撞题，换情境与数据重出")
    old = history_duplicate(run, question, str(per_item[index]["tag"]))
    if old:
        reasons.append(f"与历史题 {old} 整题重复（题干和选项相同），请生成新题")
    return reasons


def model_failure_review(chunk: list[dict], exc: BaseException) -> dict[str, dict]:
    """一组审核调用失败时，只退回这一组，不让同批其他题重审。"""
    message = f"本组审核未完成，只重审这几题：{exc}"[:500]
    out = {}
    for question in chunk:
        qid = str(question.get("external_id") or "")
        out[qid] = {
            "question_id": qid,
            "answer": str(question.get("answer") or ""),
            "verdict": "REJECT",
            "blind": {"answer": "", "also_valid": [], "unsolvable": True, "steps": "",
                      "actual_difficulty": "", "difficulty_reason": ""},
            "examiner": {"actual_difficulty": "", "difficulty_reason": "", "kaodian_ok": False,
                         "style_ok": False, "analysis_ok": False, "brief_ok": False,
                         "verdict": "REJECT", "issues": [message]},
            "issues": [message],
        }
    return out


def review(run: dict, questions: list[dict], per_item: list[dict], batch_questions=None,
           *, _chunked: bool = False, _retry: bool = False) -> dict[str, dict]:
    """独立作答与命题审核；言语对高风险用法断言另作核对。"""
    if not questions:
        return {}
    quantity = run['module'] == '数量关系'
    if run['module'] == '判断推理':
        from logic_model import family_of
        from quiz_reasoning import FAMILY_ORDER
        questions = sorted(questions, key=lambda q: FAMILY_ORDER.index(family_of((q.get('tags') or [''])[0])))
    if run['module'] == '言语理解与表达':
        from quiz_verbal import FAMILY_ORDER as VERBAL_ORDER, family_of as verbal_family
        questions = sorted(questions, key=lambda q: VERBAL_ORDER.index(verbal_family((q.get('tags') or [''])[0])))
    if run['module'] in {'数量关系', '言语理解与表达', '判断推理'} and not _chunked:
        chunks = [questions[start:start + 3] for start in range(0, len(questions), 3)]
        batch = batch_questions or questions

        def review_single(question):
            try:
                return review(run, [question], per_item, batch, _chunked=True)
            except RuntimeError as exc:
                return model_failure_review([question], exc)

        def review_chunk(chunk):
            try:
                return review(run, chunk, per_item, batch, _chunked=True)
            except RuntimeError as exc:
                if len(chunk) == 1:
                    return model_failure_review(chunk, exc)
                # 多题合审的输出常因漏编号整组解析失败；当轮逐题补审，不把整组拖到下一轮。
                merged = {}
                for part in parallel_map([lambda q=q: review_single(q) for q in chunk]):
                    merged.update(part)
                return merged

        parts = parallel_map([
            (lambda chunk=chunk: review_chunk(chunk))
            for chunk in chunks
        ])
        out = {}
        for part in parts:
            out.update(part)
        return out
    if run['module'] in SOURCE_MODULES:
        from policy_quiz import review as grounded_review
        return grounded_review(run, questions, per_item, batch_questions or questions,
                               call, public, local_issues, tier_of)
    if quantity:
        from quiz_quantity import BLIND, EXAMINER
        if run.get('exam_difficulty_policy') in REFERENCE_POLICIES:
            EXAMINER += '\n' + REVIEW_CHECK
    elif run['module'] == '言语理解与表达':
        from quiz_verbal import blind_system, examiner_system, family_of as verbal_family
        tags = [(q.get('tags') or [''])[0] for q in questions]
        families = {verbal_family(tag) for tag in tags}
        BLIND, EXAMINER = blind_system(families), examiner_system(
            families, has_fill=any('逻辑填空' in tag for tag in tags))
    elif run['module'] == '判断推理':
        from logic_model import family_of
        from quiz_reasoning import blind_system, examiner_system
        families = {family_of((q.get('tags') or [''])[0]) for q in questions}
        BLIND, EXAMINER = blind_system(families), examiner_system(families)
    else:
        BLIND, EXAMINER = BLIND_SYSTEM, EXAMINER_SYSTEM
    anchored = run.get('exam_difficulty_policy') == GD_EXAM_POLICY_V2
    if anchored:
        from quiz_verbal import ANCHOR_RULE
        EXAMINER += '\n' + ANCHOR_RULE
    formal_checks = {str(q["external_id"]): formal_check(run, q) for q in questions}
    formal = {qid: result for qid, result in formal_checks.items() if result and result['verdict'] == 'PASS'}
    formal_deductions = {qid for qid, result in formal.items() if result['ask'] != 'same_structure'}
    calibrated = run.get('exam_difficulty_policy') in REFERENCE_POLICIES
    blind_payload = json.dumps(
        {"questions": [{**public(q, with_answer=False), **({'gd_reference': reference_for(
            per_item[int(q['external_id'].rsplit('_', 1)[1]) - 1])} if calibrated else {})} for q in questions],
         'exam_difficulty_policy': run.get('exam_difficulty_policy')}, ensure_ascii=False
    )
    # 数量、言语、判断的考官不看盲解结论，盲解、考官、用法审核一起提交，由上面的两路上限排队。
    # 其余模块的考官要读盲解结论，所以等盲解返回再审。
    independent = run['module'] in {'数量关系', '言语理解与表达', '判断推理'}
    cards: dict[str, str] = {}
    examiner_items = []
    claims_by_id = {}
    for question in questions:
        index = int(str(question["external_id"]).rsplit("_", 1)[1]) - 1
        slot = per_item[index]
        tag = str(slot["tag"])
        if tag not in cards:
            cards[tag] = run_canon_card(run, tag)
        claims_by_id[str(question["external_id"])] = lite_necessity_claims(
            question, verbal=True, usage_v2=True, reasoning=run['module'] == '判断推理',
            verbal_order=bool(run.get('verbal_quality_policy')))
        item = {
            "question": public(question, with_answer=True),
            "declared_kaofa": tag,
            "declared_difficulty": tier_of(run, slot),
            "declared_brief": slot.get("brief", ""),
            "necessity_claims": [{"claim_index": i, "claim": claim}
                                 for i, claim in enumerate(claims_by_id[str(question["external_id"])])],
        }
        if run['module'] in {'言语理解与表达', '判断推理'}:
            from quiz_verbal import gd_anchor, gd_reference
            item['gd_reference'] = gd_reference([slot])
            if anchored:
                item['gd_anchor'] = gd_anchor(tag, str(question["external_id"]))
        if quantity:
            item['sibling_topics'] = slot.get('sibling_topics', [])
            if calibrated:
                item['gd_reference'] = reference_for(slot)
                item['exam_difficulty_policy'] = run['exam_difficulty_policy']
        if str(question["external_id"]) in formal:
            result = formal[str(question["external_id"])]
            item['formal'] = question['formal']
            item['formal_result'] = {key: result[key] for key in ('ask', 'models', 'options', 'correct')}
        examiner_items.append(item)

    def examiner_call(items):
        # 跨题核对只需整卷各槽位的考点、变式、额外要求和各题题干；本组讲解卡已在 kaofa_canon，
        # 其余槽位讲解卡及他题选项、答案、解析不进考官上下文（原约占考官输入的七成）。
        payload = json.dumps(
            {
                "items": items,
                "kaofa_canon": {tag: card for tag, card in cards.items() if card},
                "batch_slots": [{key: slot[key] for key in ("tag", "count", "kaofa_variant_name", "brief") if slot.get(key)}
                                for slot in run.get("slots", [])],
                "batch_questions": [{"id": q.get("external_id"), "tags": q.get("tags") or [], "stem": q.get("stem")}
                                    for q in ((batch_questions or questions)
                                              if not quantity or any(s.get('brief') for s in per_item) else questions)],
            },
            ensure_ascii=False,
        )
        return indexed(call(EXAMINER, "逐题审核：\n" + payload, 0.0, 300))

    usage_spec = None
    if run['module'] in {'言语理解与表达', '判断推理'}:
        if run['module'] == '判断推理':
            from quiz_reasoning import CLAIMS as USAGE
        else:
            from quiz_verbal import USAGE
        # 程序已判定唯一的演绎题不再逐句核查断言与题面，由考官核对 formal 是否忠实于题面。
        unchecked = [q for q in questions if str(q['external_id']) not in formal_deductions]
        claims = [{'id': f'{q["external_id"]}:{i}', 'claim': claim, 'context': q['stem'], 'options': q['options']}
                  for q in unchecked for i, claim in enumerate(claims_by_id[q['external_id']])]
        if claims or run['module'] == '判断推理' and unchecked:
            fields = {f'c{i}': claim for i, claim in enumerate(claims)}
            if run['module'] == '判断推理':
                fields.update({f'q{i}': {'id': q['external_id'], 'task': 'question_check',
                                       'context': q['stem'], 'options': q['options']}
                               for i, q in enumerate(unchecked)})
            schema = {'type': 'object', 'properties': {key: {
                'type': 'string', 'description': 'PASS或REJECT，后接该句具体依据或反例',
            } for key in fields}, 'required': list(fields), 'additionalProperties': False}
            usage_spec = (USAGE, fields, schema)

    jobs = [lambda: indexed(call(BLIND, "逐题独立作答：\n" + blind_payload, 0.0, 300))]
    if independent:
        jobs.append(lambda: examiner_call(examiner_items))
    if usage_spec is not None:
        usage_system, usage_fields, usage_schema = usage_spec
        jobs.append(lambda: call(usage_system, json.dumps(usage_fields, ensure_ascii=False), 0.0, 300, schema=usage_schema))
    results = parallel_map(jobs)
    blind = results[0]
    cursor = 1
    if independent:
        examiner = results[cursor]
        cursor += 1
    else:
        for item, question in zip(examiner_items, questions):
            item["blind_work"] = blind.get(str(question["external_id"]))
        examiner = examiner_call(examiner_items)
    usage = {}
    if usage_spec is not None:
        checked = results[cursor]
        usage = {claim['id']: {'id': claim['id'], 'valid': checked[key].startswith('PASS'),
                              'reason': checked[key]} for key, claim in usage_spec[1].items()}
        # 断言核查漏了编号时只补发缺的那几条，不整题重出（考官漏字段曾占判断推理退货的 11 次）。
        pending = [claim for claim in usage_spec[1].values() if claim['id'] not in usage]
        if pending:
            retry_fields = {f'c{i}': claim for i, claim in enumerate(pending)}
            retry_schema = {'type': 'object', 'properties': {key: {
                'type': 'string', 'description': 'PASS或REJECT，后接该句具体依据或反例',
            } for key in retry_fields}, 'required': list(retry_fields), 'additionalProperties': False}
            try:
                again = call(usage_spec[0], json.dumps(retry_fields, ensure_ascii=False), 0.0, 300, schema=retry_schema)
            except RuntimeError:
                again = {}
            for key, claim in retry_fields.items():
                verdict = str(again.get(key) or '')
                if verdict:
                    usage[claim['id']] = {'id': claim['id'], 'valid': verdict.startswith('PASS'), 'reason': verdict}

    out = {}
    for question in questions:
        qid = str(question["external_id"])
        answer = str(question.get("answer") or "")
        issues = local_issues(question)
        if formal_checks.get(qid) and formal_checks[qid]['verdict'] != 'PASS':
            issues.extend('形式化判定：' + issue for issue in formal_checks[qid]['issues'])
        blind_item = blind.get(qid)
        examiner_item = examiner.get(qid)
        index = int(qid.rsplit("_", 1)[1]) - 1
        if calibrated:
            issues.extend(quantity_review_issues(question, examiner_item or {}, per_item[index], run['exam_difficulty_policy'],
                                                short_stem=run.get('quantity_stem_policy') == STEM_POLICY))
        issues.extend(lite_reasoning_issues(blind_item or {}, examiner_item or {},
                                          tier_of(run, per_item[index]), claims_by_id[qid],
                                          run['module'], run.get('exam_difficulty_policy') or current_hard_policy(run['module'])))
        if run.get('fill_option_policy') == FILL_OPTION_POLICY:
            issues.extend(fill_option_issues(question, (examiner_item or {}).get('option_group_check'),
                                             tier_of(run, per_item[index])))
        if run.get('verbal_quality_policy') == VERBAL_QUALITY_POLICY:
            issues.extend(verbal_quality_issues(question, examiner_item or {}))
        usage_checks = []
        formal_result = formal.get(qid)
        question_check = usage.get(qid) if run['module'] == '判断推理' and qid not in formal_deductions else None
        if formal_result:
            if (examiner_item or {}).get('formal_ok') is not True:
                issues.append('考官认为形式化与题面不一致：' + str((examiner_item or {}).get('formal_reason') or '缺少核对')[:300])
        if run['module'] == '判断推理' and qid not in formal_deductions and (not question_check or question_check['valid'] is not True):
            issues.append('独立题面核查未通过：' + str((question_check or {}).get('reason') or '缺少核查'))
        if run['module'] in {'言语理解与表达', '判断推理'} and qid not in formal_deductions:
            usage_checks = [{**usage[f'{qid}:{i}'], 'claim_index': i}
                            for i in range(len(claims_by_id[qid])) if f'{qid}:{i}' in usage]
            errors = lite_reasoning_issues(blind_item or {}, {**(examiner_item or {}), 'necessity_checks': usage_checks},
                                           tier_of(run, per_item[index]), claims_by_id[qid],
                                           run['module'], run.get('exam_difficulty_policy') or current_hard_policy(run['module']))
            issues.extend(('独立断言核查：' if run['module'] == '判断推理' else '独立用法核查：') + error for error in errors if error not in issues)
        if not blind_item:
            issues.append("盲解官无结论")
        else:
            if not isinstance(blind_item.get("unsolvable"), bool):
                issues.append("盲解官缺少有效 unsolvable 判定")
            alternatives = blind_item.get("also_valid")
            if not isinstance(alternatives, list) or any(key not in ("A", "B", "C", "D") for key in alternatives):
                issues.append("盲解官缺少有效 also_valid 唯一性检查")
            if not isinstance(blind_item.get("steps"), str) or not blind_item["steps"].strip():
                issues.append("盲解官缺少独立解题步骤")
            if blind_item.get("unsolvable") is True:
                issues.append(f"盲解官认为此题无解：{str(blind_item.get('reason') or '')[:300]}")
            blind_answer = str(blind_item.get("answer") or "").strip().upper()
            if blind_answer != answer:
                issues.append(
                    f"盲解官独立解出 {blind_answer or '空'}，题面键定 {answer}："
                    f"{str(blind_item.get('steps') or '')[:400]}"
                )
            extra = [str(key).strip().upper() for key in alternatives] if isinstance(alternatives, list) else []
            extra = [key for key in extra if key and key != answer]
            if extra:
                issues.append(f"盲解官认为 {'/'.join(extra)} 同样成立，答案不唯一")
        if not examiner_item:
            issues.append("考官无结论")
        else:
            flags = {
                "难度不匹配声明档位": examiner_item.get("difficulty_ok"),
                "没落在指定考法上": examiner_item.get("kaodian_ok"),
                "不像广东省考真题": examiner_item.get("style_ok"),
                "解析无法复算或与答案不自洽": examiner_item.get("analysis_ok"),
                "未满足额外命题要求": examiner_item.get("brief_ok"),
            }
            for label, ok in flags.items():
                if ok is not True:
                    issues.append(label)
            # 考法变式程序化核对（服务器链路，与 DSH 链路一致）：槽位分配了细分考法时，
            # 考官必须证明本题确按该变式的设问结构与解题动作命题，退回默认考法/只换场景会被打回。
            variant_name = str(per_item[index].get("kaofa_variant_name") or "").strip()
            if variant_name:
                match = examiner_item.get("variant_match")
                if not isinstance(match, dict) or match.get("ok") is not True \
                        or not str(match.get("reason") or "").strip():
                    issues.append(f"未按细分考法「{variant_name}」命题，须对照该变式的解题动作重出")
            if str(examiner_item.get("verdict") or "").upper() != "PASS":
                issues.append("考官未明确通过")
                if isinstance(examiner_item.get("issues"), list):
                    issues.extend(str(item)[:300] for item in examiner_item["issues"])
        out[qid] = {
            "question_id": qid,
            "answer": answer,
            "verdict": "PASS" if not issues else "REJECT",
            "blind": {
                "actual_difficulty": (blind_item or {}).get("actual_difficulty"),
                "difficulty_reason": (blind_item or {}).get("difficulty_reason"),
                "answer": str((blind_item or {}).get("answer") or "").strip().upper(),
                "also_valid": [
                    key
                    for key in (
                        str(k).strip().upper() for k in ((blind_item or {}).get("also_valid") if isinstance((blind_item or {}).get("also_valid"), list) else [])
                    )
                    if key and key != answer
                ],
                "unsolvable": (blind_item or {}).get("unsolvable"),
                "steps": str((blind_item or {}).get("steps") or "")[:1500],
            },
            "examiner": {
                **({'quantity_check': (examiner_item or {}).get('quantity_check')} if calibrated else {}),
                "actual_difficulty": (examiner_item or {}).get("actual_difficulty"),
                "difficulty_reason": (examiner_item or {}).get("difficulty_reason"),
                "analysis_check": (examiner_item or {}).get("analysis_check"),
                "necessity_checks": (examiner_item or {}).get("necessity_checks"),
                "necessity_claims": claims_by_id[qid],
                "usage_checks": usage_checks,
                **({'option_group_check': (examiner_item or {}).get('option_group_check')}
                   if run.get('fill_option_policy') else {}),
                **({'order_checks': (examiner_item or {}).get('order_checks')}
                   if run.get('verbal_quality_policy') else {}),
                **({'question_check': question_check} if run['module'] == '判断推理' and qid not in formal_deductions else {}),
                **({'formal': question['formal'], 'formal_check': formal_result,
                    'formal_ok': (examiner_item or {}).get('formal_ok'),
                    'formal_reason': (examiner_item or {}).get('formal_reason')} if formal_result else {}),
                "verdict": str((examiner_item or {}).get("verdict") or "REJECT").upper(),
                "difficulty_ok": (examiner_item or {}).get("difficulty_ok"),
                "kaodian_ok": (examiner_item or {}).get("kaodian_ok"),
                "style_ok": (examiner_item or {}).get("style_ok"),
                "analysis_ok": (examiner_item or {}).get("analysis_ok"),
                "brief_ok": (examiner_item or {}).get("brief_ok"),
                "variant_match": (examiner_item or {}).get("variant_match"),
                "issues": [str(item)[:300] for item in (examiner_item or {}).get("issues") or []],
            },
            "issues": issues,
        }
    if run['module'] in {'言语理解与表达', '判断推理'} and not _retry:
        second_look(run, questions, per_item, batch_questions or questions, out)
    return out


BLIND_MISMATCH = re.compile(r'^盲解官独立解出 [A-D]，题面键定 [A-D]：')
ORDER_EVIDENCE = re.compile(r'^语句排序(?:.项也满足|关系、排除选项或解析原句无效|排除依据未覆盖|所用关系)')
ADJUDICATOR = """你是广东省考行测裁决官。盲解官（看不到答案）选了与标答不同的选项，考官和程序检查均已通过。
你能看到题干、选项、标答、解析和盲解官的完整推理。真题常设陷阱，盲解官可能落入陷阱，标答也可能确实有错。
逐项独立核对，不因为是标答就替它辩护：
- verdict=key：只有当你能具体指出盲解官推理中错在哪一步（引用题干原文或选项字面说明），且标答唯一成立；
- verdict=blind：盲解官的选项更好，标答有误；
- verdict=both：两项都站得住，答案不唯一；
- verdict=neither：两项都不成立或题目有缺陷。
refute_blind 写盲解官错在哪一步（verdict=key 时必须具体）；key_reason 写标答成立且唯一的依据。
只输出 JSON：{"questions":[{"verdict":"key","refute_blind":"...","key_reason":"..."}]}"""
ADJUDICATION_VERDICTS = ("key", "blind", "both", "neither")
ADJUDICATION_SCHEMA = {"type": "object", "required": ["questions"], "properties": {"questions": {
    "type": "array", "items": {"type": "object", "required": ["verdict", "refute_blind", "key_reason"], "properties": {
        "verdict": {"type": "string", "enum": list(ADJUDICATION_VERDICTS)},
        "refute_blind": {"type": "string"}, "key_reason": {"type": "string"}}}}}}


def second_look(run, questions, per_item, batch, out):
    """单一来源的否决先复核再退：排序排除依据推错只让考官重审；盲解与标答不一致交裁决官。题目本身不改。"""
    by_id = {str(q["external_id"]): q for q in questions}
    redo = [qid for qid, row in out.items() if row["verdict"] != "PASS" and row["issues"]
            and all(ORDER_EVIDENCE.match(issue) for issue in row["issues"])]
    for qid, part in zip(redo, parallel_map([
            lambda qid=qid: review(run, [by_id[qid]], per_item, batch, _chunked=True, _retry=True) for qid in redo])):
        out[qid] = {**part[qid], "rereviewed": "order_checks"}
    disputed = [qid for qid, row in out.items() if row["verdict"] != "PASS" and row["issues"]
                and all(BLIND_MISMATCH.match(issue) for issue in row["issues"])]

    def adjudicate(qid):
        question, row = by_id[qid], out[qid]
        payload = {"question": public(question, with_answer=True),
                   "blind": {"answer": row["blind"].get("answer"), "steps": row["blind"].get("steps")}}
        # call 的结构化通道只接受逐句 PASS/REJECT 或 questions 数组，裁决结论放在 questions[0]。
        try:
            rows = call(ADJUDICATOR, json.dumps(payload, ensure_ascii=False), 0.0, 600,
                        schema=ADJUDICATION_SCHEMA).get("questions") or []
        except RuntimeError as exc:
            return {"verdict": "neither", "refute_blind": "", "key_reason": f"裁决未完成：{exc}"[:300]}
        ruling = rows[0] if rows and isinstance(rows[0], dict) else {}
        if ruling.get("verdict") not in ADJUDICATION_VERDICTS:
            return {"verdict": "neither", "refute_blind": "", "key_reason": "裁决输出缺少有效 verdict"}
        return ruling

    for qid, ruling in zip(disputed, parallel_map([lambda qid=qid: adjudicate(qid) for qid in disputed])):
        row = out[qid]
        row["adjudication"] = {**{k: str(ruling.get(k) or "") for k in ("verdict", "refute_blind", "key_reason")},
                               "blind_answer": row["blind"].get("answer")}
        if adjudication_ok(row, row["answer"]):
            row["verdict"], row["issues"] = "PASS", []
        else:
            row["issues"] = row["issues"] + [f"裁决官判定 {row['adjudication']['verdict']}："
                                             + row["adjudication"]["key_reason"][:200]]


QUOTE_MIN = 6


def quote_in_question(quote, question: dict) -> bool:
    """变式核对须引用本题原文，防止沿用改稿前的旧理由。"""
    squash = lambda text: re.sub(r"\s+", "", str(text or ""))
    quote = squash(quote)
    body = squash(question.get("stem")) + "".join(squash(o.get("text")) for o in question.get("options") or [])
    return len(quote) >= QUOTE_MIN and quote in body


def dsh_claims(run: dict, question: dict) -> list[str]:
    """与 sign() 写出的证据版本、generation_gate 的复核口径保持同一套原句切分。"""
    return lite_necessity_claims(question, verbal=run['module'] == '言语理解与表达',
                                 usage_v2=True, reasoning=run['module'] == '判断推理',
                                 verbal_order=bool(run.get('verbal_quality_policy')))


def align_claim_checks(checks, claims: list[str]) -> tuple[list[dict], list[str]]:
    """把审查方逐句判定对齐到程序原句编号；可写 claim_index，也可直接抄原句。

    缺句、对不上原句、缺判定或依据都逐条列出，不替审查方补成通过。
    """
    problems: list[str] = []
    if checks is None:
        checks = []
    if not isinstance(checks, list):
        return [], ["须为数组"]
    picked: dict[int, dict] = {}
    for check in checks:
        if not isinstance(check, dict):
            problems.append("存在非对象条目")
            continue
        index = check.get("claim_index")
        if type(index) is not int or not 0 <= index < len(claims):
            text = str(check.get("claim") or "").strip()
            index = None
            if text:
                ratios = [difflib.SequenceMatcher(None, text, claim).ratio() for claim in claims]
                best = max(range(len(claims)), key=ratios.__getitem__, default=None)
                if best is not None and (text == claims[best] or ratios[best] >= 0.8):
                    index = best
            if index is None:
                problems.append(f"对不上解析原句：{text[:60] or check.get('claim_index')}")
                continue
        valid, reason = check.get("valid"), str(check.get("reason") or "").strip()
        if not isinstance(valid, bool) or not reason:
            problems.append(f"第{index}句缺少 valid 判定或依据：{claims[index][:60]}")
            continue
        if index in picked and picked[index]["valid"] is False:
            continue
        picked[index] = {"claim_index": index, "valid": valid, "reason": reason}
    missing = [i for i in range(len(claims))
               if i not in picked and not any(f"第{i}句" in p for p in problems)]
    if missing:
        problems.append(f"未核查第{'、'.join(map(str, missing))}句（共{len(claims)}句，"
                        f"原句见 --dsh-claims；如第{missing[0]}句：{claims[missing[0]][:40]}）")
    for index, item in sorted(picked.items()):
        if item["valid"] is False:
            problems.append(f"第{index}句不成立：{claims[index][:60]}；{item['reason'][:200]}")
    return [picked[i] for i in sorted(picked)], problems


def recent_quantity_stems(db, batches: int = 4) -> list[dict]:
    """最近 N 套已入库数量题的题干，供同母题限频使用。只读题库，不碰作答数据。"""
    path = Path(db).resolve()
    if not path.is_file():
        return []
    rows: list[dict] = []
    conn = sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)
    try:
        batch_ids = [r[0] for r in conn.execute(
            "SELECT batch_id FROM questions WHERE category='数量关系' AND batch_id IS NOT NULL "
            "GROUP BY batch_id ORDER BY MAX(id) DESC LIMIT ?", (batches,))]
        for batch in batch_ids:
            cursor = conn.execute(
                "SELECT content, tags FROM questions WHERE batch_id=? AND category='数量关系' ORDER BY id",
                (batch,))
            for index, (content, tags) in enumerate(cursor, 1):
                try:
                    parsed = json.loads(tags or '[]')
                except ValueError:
                    parsed = []
                rows.append({'batch_id': batch, 'index': index, 'stem': content,
                             'tag': (parsed or [''])[0]})
    finally:
        conn.close()
    return rows


def quantity_repeat_issues(run: dict, questions: list[dict], db) -> list[str]:
    """同母题限频：同一末级+同一参数画像+同一设问，最近 4 套内只允许一次。"""
    if run.get('module') != '数量关系':
        return []
    from kaofa_variants import repeat_issues
    tagged = []
    for question in questions:
        tags = question.get('tags') or []
        tagged.append({'stem': question.get('stem') or question.get('content'),
                       'tag': tags[0] if tags else ''})
    return repeat_issues(tagged, recent_quantity_stems(db))


def build_dsh_review(run: dict, review_path: Path, source: str, progress=None) -> tuple[list[dict], dict, list[dict]]:
    """DSH 出题模式：读入 DSH 生成的题目与子 agent 审核证据，不经服务器模型。

    review.json 结构：
    {
      "module": "数量关系",                      # 须与 --module 一致
      "auditor": "dsh-subagent",                # 审核方标识（evidence.model 用）
      "questions": [                            # 原始题目，须含 stem/options/answer/analysis
        {"stem": "...", "options": [{"key": "A", "text": "..."}, ...],
         "answer": "A", "analysis": "...", "question_type": "single"}
      ],
      "review": {
        "blind": {                              # 盲解官：DSH 子 agent 不给答案独立做题
          "1": {"answer": "A", "steps": "...", "also_valid": [], "unsolvable": false,
                "actual_difficulty": "mid", "difficulty_reason": "..."}
        },
        "examiner": {                           # 考官：看答案核对五维
          "1": {"verdict": "PASS", "actual_difficulty": "mid", "difficulty_reason": "...",
                "analysis_check": "...", "difficulty_ok": true, "kaodian_ok": true,
                "style_ok": true, "analysis_ok": true, "brief_ok": true,
                "necessity_checks": [{"claim_index": 0, "valid": true, "reason": "..."}],
                "usage_checks": [...],            # 言语由核查官；新判断kit由考官逐句判定，格式同上
                "question_check": {...},          # 判断推理
                "issues": []}
        }
      }
    }

    结构校验（local_issues）与闸门逐项校验照常执行。原句清单由 --dsh-claims 给出；
    necessity_checks / usage_checks 每条写 claim_index 或原句 claim，须覆盖全部原句且成立。
    """
    import difflib

    if not review_path.is_file():
        raise ValueError(f"DSH 审核证据不存在：{review_path}")
    try:
        payload = json.loads(review_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"DSH 审核证据 JSON 无法解析：{exc}") from exc
    if not isinstance(payload, dict):
        raise ValueError("DSH 审核证据须为 JSON 对象")
    run['dsh_auditor'] = str(payload.get("auditor") or "dsh-subagent").strip() or "dsh-subagent"
    if str(payload.get("module") or "") != run["module"]:
        raise ValueError(f"DSH 审核证据 module 不一致：{payload.get('module')}，期望 {run['module']}")
    total = int(run["planned_count"])
    per_item = expand_slots(run["slots"])
    raw_questions = payload.get("questions") or []
    if not isinstance(raw_questions, list) or len(raw_questions) != total:
        raise ValueError(f"DSH 题目数量须为 {total}，实际 {len(raw_questions)}")
    from quiz_verbal import validate_answer_spread
    validate_answer_spread([{**q, 'category': run['module'],
                             'question_type': per_item[i].get('question_type', 'single')}
                            for i, q in enumerate(raw_questions) if isinstance(q, dict)])
    PERSIST_THEME_CACHE.add(str(run.get("batch_id")))
    review = payload.get("review") or {}
    blind_all = review.get("blind") or {}
    examiner_all = review.get("examiner") or {}
    adjudication_all = review.get("adjudication") or {}
    if not isinstance(blind_all, dict) or not isinstance(examiner_all, dict) or not isinstance(adjudication_all, dict):
        raise ValueError("DSH 审核证据缺少 blind/examiner 角色记录")

    questions: list[dict] = []
    results: dict[str, dict] = {}
    feedback: dict[int, list[str]] = {}
    rejected = []
    started = time.monotonic()

    def note(**kwargs):
        if progress is None:
            return
        try:
            progress(**kwargs)
        except Exception:
            return

    note(stage="DSH 导入", detail=f"校验 {total} 题结构与审核证据", progress=10, status="running")
    for index, raw in enumerate(raw_questions):
        if not isinstance(raw, dict):
            raise ValueError(f"第 {index + 1} 题不是对象")
        slot = per_item[index]
        tag = str(slot["tag"])
        qid = f"{run['batch_id']}_{index + 1:02d}"
        question = stamp(run, raw, index, slot, source)
        issues = local_issues(question)
        if run.get("theme_plan") and not themes.is_number_sequence(question):
            issues.extend(themes.theme_issues(
                run["module"], question.get("theme_meta"),
                themes.plan_entry(run.get("theme_plan"), index + 1), run.get("theme_rules"),
            ))
        judged = formal_check(run, question)
        if judged and judged['verdict'] != 'PASS':
            issues.extend('形式化判定：' + issue for issue in judged['issues'])
        if run['module'] == '判断推理':
            from quiz_reasoning import stem_issues
            issues.extend(stem_issues(question))
        if duplicate_question(question, questions):
            issues.append("与本批次已有题目撞题，换情境与数据重出")
        old = history_duplicate(run, question, tag)
        if old:
            issues.append(f"与历史题 {old} 整题重复（题干和选项相同），请生成新题")
        if issues:
            feedback[index] = issues
            rejected.append({"question_id": qid, "issues": issues})
            continue
        blind_item = blind_all.get(str(index + 1)) or {}
        examiner_item = examiner_all.get(str(index + 1)) or {}
        if run['module'] in SOURCE_MODULES:
            from policy_quiz import validate_review
            if not isinstance(blind_item, dict) or not isinstance(examiner_item, dict):
                raise ValueError('政治/常识缺少独立审核角色记录')
            checked = validate_review(run, question, slot, blind_item, examiner_item, local_issues, tier_of)
            if checked['verdict'] != 'PASS':
                feedback[index] = checked['issues']
                rejected.append({'question_id': qid, 'issues': checked['issues']})
                continue
            results[qid] = checked
            questions.append(question)
            continue
        ruling = None
        if not isinstance(blind_item, dict) or not isinstance(examiner_item, dict):
            issues.append("缺少盲解官或考官证据")
        else:
            # 盲解官独立解出的答案须等于题面键定答案，或经裁决官具体反驳盲解所选项
            blind_answer = str(blind_item.get("answer") or "").strip().upper()
            ruling = adjudication_all.get(str(index + 1))
            if isinstance(ruling, dict):
                ruling = {**{k: str(ruling.get(k) or "") for k in ("verdict", "refute_blind", "key_reason")},
                          "blind_answer": blind_answer}
            if blind_answer != str(question.get("answer") or "").strip().upper() and not adjudication_ok(
                    {"adjudication": ruling, "blind": {"answer": blind_answer}}, str(question.get("answer") or "").strip().upper()):
                issues.append(f"盲解官独立解出 {blind_answer or '空'}，题面键定 {question.get('answer')}："
                              f"{str(blind_item.get('steps') or '')[:400]}"
                              + ("" if ruling else "；如确认标答正确，可派裁决官给 review.adjudication"))
            extras = [str(k).strip().upper() for k in (blind_item.get("also_valid") or []) if str(k).strip().upper() != str(question.get("answer") or "").strip().upper()]
            if extras:
                issues.append(f"盲解官认为 {'/'.join(extras)} 同样成立，答案不唯一")
            if blind_item.get("unsolvable") is not False:
                issues.append(f"盲解官认为此题无解：{str(blind_item.get('reason') or '')[:300]}")
            for key, label in (("difficulty_ok", "难度不匹配声明档位"), ("kaodian_ok", "没落在指定考法上"),
                               ("style_ok", "不像广东省考真题"), ("analysis_ok", "解析无法复算或与答案不自洽"),
                               ("brief_ok", "未满足额外命题要求")):
                if examiner_item.get(key) is not True:
                    issues.append(label)
            # 考法变式程序化核对：槽位分配了细分考法时，考官必须证明本题确按该变式的
            # 设问结构与解题动作命题，退回最常见默认考法/只换场景会被打回。
            variant_name = str(slot.get("kaofa_variant_name") or "").strip()
            if variant_name:
                match = examiner_item.get("variant_match")
                if not isinstance(match, dict) or match.get("ok") is not True \
                        or not str(match.get("reason") or "").strip():
                    issues.append(f"未按细分考法「{variant_name}」命题，须对照该变式的解题动作重出")
                elif not quote_in_question(match.get("quote"), question):
                    issues.append(f"考官变式核对缺少本题原文引用：variant_match.quote 须从题干或选项原样摘出"
                                  f"体现「{variant_name}」的一段（≥{QUOTE_MIN}字）")

            if str(examiner_item.get("verdict") or "").upper() != "PASS":
                issues.append("考官未明确通过")
            # 原句由程序切分（--dsh-claims 可提前列出），审查方逐句判定；这里只负责把
            # claim_index / 原句文本对齐成闸门格式，缺句和反例逐条报出，不代填通过。
            claims = dsh_claims(run, question)
            needs_usage = (run['module'] in {'言语理解与表达', '判断推理'}
                           and not (judged and judged.get('ask') != 'same_structure'))
            if needs_usage and claims and not examiner_item.get("necessity_checks") and examiner_item.get("usage_checks"):
                # 同一批原句只需逐句判一次：引用已填写的 usage_checks，不代填任何判定。
                examiner_item = {**examiner_item, "necessity_checks": examiner_item["usage_checks"],
                                 "necessity_checks_source": "usage_checks"}
            aligned, problems = align_claim_checks(examiner_item.get("necessity_checks"), claims)
            issues.extend("考官必要性断言核查：" + p for p in problems)
            examiner_item = {**examiner_item, "necessity_checks": aligned}
            if judged:
                # 结构比较只加程序拦截，仍保留独立断言和题面核查。
                if examiner_item.get('formal_ok') is not True or not str(examiner_item.get('formal_reason') or '').strip():
                    issues.append('考官须确认形式化忠实于题面：formal_ok=true 并写 formal_reason')
            if run['module'] in {'言语理解与表达', '判断推理'} and not (judged and judged.get('ask') != 'same_structure'):
                label = '独立断言核查：' if run['module'] == '判断推理' else '独立用法核查：'
                usage_aligned, usage_problems = align_claim_checks(examiner_item.get("usage_checks"), claims)
                issues.extend(label + p for p in usage_problems)
                examiner_item = {**examiner_item, "usage_checks": usage_aligned}
            if run.get('exam_difficulty_policy') in REFERENCE_POLICIES:
                issues.extend(quantity_review_issues(question, examiner_item, slot, run['exam_difficulty_policy'],
                                                    short_stem=run.get('quantity_stem_policy') == STEM_POLICY))
            reasoning_issues = lite_reasoning_issues(blind_item or {}, examiner_item or {}, tier_of(run, slot),
                                                     claims, run['module'], run.get('exam_difficulty_policy') or current_hard_policy(run['module']))
            if run.get('fill_option_policy') == FILL_OPTION_POLICY:
                issues.extend(fill_option_issues(question, examiner_item.get('option_group_check'), tier_of(run, slot)))
            if run.get('verbal_quality_policy') == VERBAL_QUALITY_POLICY:
                issues.extend(verbal_quality_issues(question, examiner_item))
            issues.extend(e for e in reasoning_issues
                          if not problems or not e.startswith(("必要性断言", "考官缺少必要性断言")))
            if run['module'] == '判断推理' and not (judged and judged.get('ask') != 'same_structure'):
                check = examiner_item.get('question_check')
                if not isinstance(check, dict) or check.get('valid') is not True or not str(check.get('reason') or '').startswith('PASS'):
                    issues.append('独立题面核查缺失或未通过')
        if issues:
            feedback[index] = issues
            rejected.append({"question_id": qid, "issues": issues})
            continue
        # auto 难度落库：言语/判断/政治常识按两位审核较低评级（与 build_batch 一致），其余按考官实际评级
        _tier = tier_of(run, slot)
        # 与 build_batch 同一口径：言语/判断/政治常识一律按两位较低评级记录，否则 v2 放行的 easy 会与闸门记账冲突。
        if run['module'] == '数量关系' and run.get('exam_difficulty_policy') == TRAINING_POLICY:
            _level = record_level(tier_of(run, slot), (blind_item or {}).get('actual_difficulty'),
                                  (examiner_item or {}).get('actual_difficulty'))
            if _level is None:
                issues.append(f"第 {index + 1} 题盲解官或考官未给出有效实际难度")
                feedback[index] = issues
                rejected.append({"question_id": qid, "issues": issues})
                continue
            question['difficulty'] = _level
        elif (run.get('exam_difficulty_policy') in REFERENCE_POLICIES
                or run['module'] in {'言语理解与表达', '判断推理', *SOURCE_MODULES}):
            question['difficulty'] = min(TIER_TO_LEVEL[role['actual_difficulty']]
                                         for role in (blind_item, examiner_item))
        elif _tier == 'auto':
            _blind_level = TIER_TO_LEVEL.get((blind_item or {}).get('actual_difficulty'))
            _examiner_level = TIER_TO_LEVEL.get((examiner_item or {}).get('actual_difficulty'))
            if _blind_level is None or _examiner_level is None:
                issues.append(f"第 {index + 1} 题盲解官或考官未给出有效实际难度")
                feedback[index] = issues
                rejected.append({"question_id": qid, "issues": issues})
                continue
            if run['module'] in {'言语理解与表达', '判断推理', *SOURCE_MODULES}:
                question['difficulty'] = min(_blind_level, _examiner_level)
            else:
                question['difficulty'] = _examiner_level
        # 通过：按 review() 输出结构记录（necessity_checks 已对齐）
        results[qid] = {
            "question_id": qid,
            "answer": str(question.get("answer") or ""),
            "verdict": "PASS",
            "blind": {
                "actual_difficulty": (blind_item or {}).get("actual_difficulty"),
                "difficulty_reason": (blind_item or {}).get("difficulty_reason"),
                "answer": str((blind_item or {}).get("answer") or "").strip().upper(),
                "also_valid": [str(k).strip().upper() for k in (blind_item or {}).get("also_valid") or []],
                "unsolvable": (blind_item or {}).get("unsolvable"),
                "steps": str((blind_item or {}).get("steps") or "")[:1500],
            },
            "examiner": {
                **({"quantity_check": examiner_item.get("quantity_check")}
                   if run.get("exam_difficulty_policy") in REFERENCE_POLICIES else {}),
                "actual_difficulty": (examiner_item or {}).get("actual_difficulty"),
                "difficulty_reason": (examiner_item or {}).get("difficulty_reason"),
                "analysis_check": (examiner_item or {}).get("analysis_check"),
                "necessity_checks": (examiner_item or {}).get("necessity_checks"),
                **({"necessity_checks_source": examiner_item["necessity_checks_source"]}
                   if (examiner_item or {}).get("necessity_checks_source") else {}),
                **({"formal": question['formal'], "formal_check": judged,
                    "formal_ok": examiner_item.get('formal_ok'), "formal_reason": examiner_item.get('formal_reason')}
                   if judged else {}),
                **({"usage_checks": (examiner_item or {}).get("usage_checks"),
                    "question_check": (examiner_item or {}).get("question_check")}
                   if not (judged and judged.get('ask') != 'same_structure') else {}),
                "necessity_claims": claims,
                **({'option_group_check': (examiner_item or {}).get('option_group_check')}
                   if run.get('fill_option_policy') else {}),
                **({'order_checks': (examiner_item or {}).get('order_checks')}
                   if run.get('verbal_quality_policy') else {}),
                "verdict": str((examiner_item or {}).get("verdict") or "REJECT").upper(),
                "difficulty_ok": (examiner_item or {}).get("difficulty_ok"),
                "kaodian_ok": (examiner_item or {}).get("kaodian_ok"),
                "style_ok": (examiner_item or {}).get("style_ok"),
                "analysis_ok": (examiner_item or {}).get("analysis_ok"),
                "brief_ok": (examiner_item or {}).get("brief_ok"),
                "topic_ok": (examiner_item or {}).get("topic_ok"),
                "variant_match": (examiner_item or {}).get("variant_match"),
                "issues": [str(item)[:300] for item in (examiner_item or {}).get("issues") or []],
            },
            "issues": [],
        }
        if ruling and results[qid]["blind"].get("answer") != results[qid]["answer"]:
            results[qid]["adjudication"] = ruling
        questions.append(question)

    if not rejected and len(questions) == total and run.get("theme_plan"):
        # DSH 出题链路不请求服务器模型：题材重复与元数据只做程序核对，语义审核由 DSH 侧自证。
        audit = themes.audit_batch(
            module=run["module"],
            batch_id=run["batch_id"],
            questions=questions,
            plan=run.get("theme_plan"),
            topic=run.get("theme_topic"),
            dedicated=run.get("theme_dedicated"),
            rules=run.get("theme_rules"),
            semantic_fn=None,
            model_label=run.get("dsh_auditor") or "dsh",
            allow_program_only=True,
        )
        run["theme_audit"] = audit
        if not audit["ok"]:
            detail = "；".join(
                f"第{int(row.get('bi') or 0)}题与第{int(row.get('ai') or 0)}题："
                f"{row.get('reason') or '具体场景与核心矛盾实质相同'}"
                for row in audit.get("pairs") or [] if row.get("conflict")
            ) or "；".join(
                str(item.get("reason") or "") for item in audit.get("violations") or []
            ) or "题材元数据或配额未通过"
            raise RuntimeError(
                f"主题多样性未通过，只重出后出现题（{detail[:800]}）；"
                "已通过的其他题和原考点/难度不变"
            )
    if rejected or len(questions) != total:
        passed_indices = {int(str(q["external_id"]).rsplit("_", 1)[1]) - 1 for q in questions}
        detail = "; ".join(
            f"第{index + 1}题：{'、'.join(feedback.get(index, ['未产出']))[:300]}"
            for index in range(total) if index not in passed_indices
        )
        raise RuntimeError(f"DSH 审核未通过 {len(questions)}/{total} 题（{detail}）")
    log = [{
        "round": 1,
        "asked": list(range(1, total + 1)),
        "accepted": total,
        "rejected": rejected,
        "seconds": round(time.monotonic() - started, 1),
    }]
    return questions, results, log


def restore_attempts(run: dict, directory: Path, source: str):
    """回放原始草稿和双审记录；旧批次按原种子恢复派审前的选项顺序。"""
    per_item = expand_slots(run['slots'])
    slots = [None] * int(run['planned_count'])
    results, feedback, previous, pending, log = {}, {}, {}, {}, []
    paths = sorted(directory.glob('attempt-*.json'), key=lambda path: int(path.stem.split('-')[1]))
    if not paths:
        raise ValueError('没有可恢复的出题记录')
    for path in paths:
        record = json.loads(path.read_text(encoding='utf-8'))
        review = record.get('review') or {}
        rejected = {item['question_id']: item['issues'] for item in record.get('rejected') or []}
        asks = {item['index'] - 1: item for item in record.get('items') or []}
        candidates = {}
        for raw in (record.get('draft') or {}).get('questions') or []:
            index = item_index(raw) - 1
            if not 0 <= index < len(slots):
                raise ValueError(f'{path.name} 题号越界')
            if asks.get(index, {}).get('repair') == 'analysis_only':
                raw = {**previous[index], 'analysis': raw.get('analysis') or raw.get('explanation') or '',
                       'unsuitable': raw.get('unsuitable', False)}
            question = stamp(run, raw, index, per_item[index], source)
            previous[index] = question
            pending[index] = question
            if question['external_id'] in review:
                candidates[index] = question
                pending.pop(index, None)
        if 'reviewed_questions' in record:
            candidates = {int(q['external_id'].rsplit('_', 1)[1]) - 1: q
                          for q in record['reviewed_questions']}
        elif candidates and run['module'] == '言语理解与表达':
            from quiz_verbal import balance_verbal_letters
            current = [candidates.get(i) or slots[i] for i in range(len(slots))]
            balance_verbal_letters([q for q in current if q], locked=set(results),
                                   seed=f"{run['batch_id']}:{record['round']}")
        for index, question in candidates.items():
            qid = question['external_id']
            item = review.get(qid) or {}
            previous[index] = question
            if item.get('verdict') == 'PASS' and qid not in rejected:
                if run.get('verbal_quality_policy'):
                    quality_issues = verbal_quality_issues(question, item.get('examiner') or {})
                    if quality_issues:
                        rejected[qid] = quality_issues
                        continue
                if run['module'] in SOURCE_MODULES:
                    from policy_quiz import validate_review
                    item = validate_review(run, question, per_item[index], item['blind'], item['examiner'],
                                           local_issues, tier_of)
                    if item['verdict'] != 'PASS':
                        rejected[qid] = item['issues']
                        continue
                if (run['module'] == '数量关系' and tier_of(run, per_item[index]) == 'auto'
                        and run.get('exam_difficulty_policy') not in REFERENCE_POLICIES):
                    question['difficulty'] = TIER_TO_LEVEL[item['examiner']['actual_difficulty']]
                elif (run['module'] == '数量关系'
                      and run.get('exam_difficulty_policy') == TRAINING_POLICY):
                    question['difficulty'] = record_level(
                        tier_of(run, per_item[index]),
                        item['blind'].get('actual_difficulty'),
                        item['examiner'].get('actual_difficulty')) or TIER_TO_LEVEL['mid']
                else:
                    question['difficulty'] = min(TIER_TO_LEVEL[item[role]['actual_difficulty']]
                                                 for role in ('blind', 'examiner'))
                slots[index], results[qid] = question, item
        for qid, reasons in rejected.items():
            index = int(qid.rsplit('_', 1)[1]) - 1
            slots[index] = None
            results.pop(qid, None)
            feedback[index] = reasons
        if record.get('theme_plan'):
            run['theme_plan'] = record['theme_plan']
        log.append({key: record[key] for key in ('round', 'asked', 'accepted', 'rejected', 'seconds') if key in record})
        log[-1].setdefault('round', int(path.stem.split('-')[1]))
    pending = {i: dict(q, index=i + 1) for i, q in pending.items() if slots[i] is None}
    return slots, results, feedback, previous, pending, log


def build_batch(run: dict, rounds: int, source: str, audit_dir: Path | None = None, progress=None,
                *, resume: bool = False) -> tuple[list[dict], dict, list[dict]]:
    """出稿 → 双审 → 只重出不合格的题。返回题目、逐题证据、每轮记录。"""
    if not resume and audit_dir is not None and audit_dir.exists() and any(audit_dir.iterdir()):
        raise ValueError("批次目录已有产物，不能覆盖旧证据；请使用新的 batch_id")
    total = int(run["planned_count"])
    per_item = expand_slots(run["slots"])
    slots: list[dict | None] = [None] * total
    results: dict[str, dict] = {}
    feedback: dict[int, list[str]] = {}
    previous: dict[int, dict] = {}
    analysis_repairs: set[int] = set()
    repaired: set[int] = set()
    log = []
    recovered = {}
    if resume:
        if audit_dir is None or run['module'] not in {'数量关系', '言语理解与表达', '判断推理', *SOURCE_MODULES}:
            raise ValueError('续跑目前仅支持已有数量、言语、文字判断、政治或常识批次')
        slots, results, feedback, previous, recovered, log = restore_attempts(run, audit_dir, source)

    def note(**kwargs):
        if progress is None:
            return
        try:
            progress(**kwargs)
        except Exception:
            return

    def passed_count():
        return sum(value is not None for value in slots)

    start = max((item['round'] for item in log), default=0)
    for attempt in range(start + 1, start + rounds + 1):
        todo = [index for index, value in enumerate(slots) if value is None]
        if not todo and (not run.get('theme_plan') or run.get('theme_audit', {}).get('ok')):
            break
        run["theme_kept"] = [
            value.get("theme_meta") for value in slots
            if value and isinstance(value.get("theme_meta"), dict)
        ]
        asks = []
        for index in todo:
            slot = per_item[index]
            ask = {
                "index": index + 1,
                "tag": str(slot["tag"]),
                "difficulty": tier_of(run, slot),
                "question_type": slot.get('question_type', 'single'),
            }
            theme_entry = themes.plan_entry(run.get("theme_plan"), index + 1)
            if theme_entry:
                ask["theme_plan"] = theme_entry
            if slot.get("brief"):
                ask["brief"] = str(slot["brief"])
            if slot.get("source_id"):
                ask["source_id"] = str(slot["source_id"])
            if feedback.get(index):
                ask["上一轮被退回的原因"] = feedback[index]
                if run['module'] in {'数量关系', '言语理解与表达', '判断推理'} and index in previous:
                    ask['上一轮题目'] = public(previous[index], with_answer=True)
                if index in analysis_repairs:
                    ask['repair'] = 'analysis_only'
            asks.append(ask)
        kept = [str(value.get("stem") or "") for value in slots if value]
        started = time.monotonic()
        # Freeze all selected definitions before the first bounded model request.
        for ask in asks:
            run_canon_card(run, ask['tag'])
        if audit_dir is not None and attempt == 1:
            audit_dir.mkdir(parents=True, exist_ok=True)
            (audit_dir / "generation-input.json").write_text(
                json.dumps({k: v for k, v in run.items() if k != "history"},
                           ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        draft = {"questions": []}
        attempt_record = {"round": attempt, "items": asks, "draft": draft, "groups": []}
        group_size = 3 if run['module'] in {'数量关系', '判断推理', *SOURCE_MODULES} else len(asks)
        strict_indices = run['module'] in {'数量关系', '言语理解与表达', '判断推理', *SOURCE_MODULES}
        writer_options = {}
        if run['module'] == '数量关系':
            from quiz_quantity import WRITER_SCHEMA
            writer_options['schema'] = WRITER_SCHEMA
        elif run['module'] == '判断推理':
            from quiz_reasoning import WRITER_SCHEMA
            writer_options['schema'] = WRITER_SCHEMA
        elif run['module'] == '言语理解与表达':
            from quiz_verbal import WRITER_SCHEMA
            writer_options['schema'] = WRITER_SCHEMA
        if writer_options.get('schema') and run.get("theme_plan"):
            writer_options['schema'] = themes.with_theme_schema(writer_options['schema'], required=not any(themes.is_number_sequence(ask) for ask in asks))
        cached = [ask for ask in asks if ask['index'] - 1 in recovered]
        grouped = [ask for ask in asks if ask['index'] - 1 not in recovered]
        if run['module'] == '判断推理':
            from logic_model import family_of
            from quiz_reasoning import FAMILY_ORDER
            grouped = sorted(grouped, key=lambda ask: FAMILY_ORDER.index(family_of(ask['tag'])))
        if run['module'] == '言语理解与表达':
            from quiz_verbal import verbal_groups
            groups = verbal_groups(grouped)
        else:
            groups = [grouped[start:start + group_size] for start in range(0, len(grouped), group_size)]
        if cached:
            groups.insert(0, cached)
        # 同一轮各组同时出。组间看不到彼此的题干，撞题留到本组返回后的查重。
        finished: list[dict | None] = [None] * len(groups)
        file_lock = threading.Lock()

        def produce(position: int) -> dict:
            group = groups[position]
            drafted = passed_count()
            first, last = group[0]["index"], group[-1]["index"]
            span = str(first) if first == last else f"{first}–{last}"
            note(stage="命题", detail=f"第{attempt}轮 · 正在出第 {span} 题",
                 passed=drafted, round_no=attempt, status="running",
                 progress=min(85, drafted * 85 // total) if total else 0)
            try:
                if all(ask['index'] - 1 in recovered for ask in group):
                    response = {'questions': [recovered[ask['index'] - 1] for ask in group], 'reused_drafts': True}
                else:
                    response = call(WRITER_SYSTEM, writer_prompt(run, group, list(kept)), 0.5, 600, **writer_options)
            except RuntimeError as exc:
                response = {"questions": [], "error": f"本组生成失败，只重出这几题：{exc}"[:500]}
            produced_group = [q for q in response.get('questions') or [] if isinstance(q, dict)]
            requested, candidates = {ask['index'] for ask in group}, []
            for offset, raw in enumerate(produced_group):
                # Missing indices fall back within this group, never to the first global slots.
                index = item_index(raw)
                if index == 0 and offset < len(group):
                    index = group[offset]['index']
                if strict_indices and index not in requested:
                    continue
                candidates.append({**raw, 'index': index})
            indices = [item['index'] for item in candidates]
            accepted = [item for item in candidates if not strict_indices or indices.count(item['index']) == 1]
            record = {'items': group, 'response': response, 'accepted': accepted}
            with file_lock:
                finished[position] = record
                attempt_record['groups'] = [
                    {'items': row['items'], 'response': row['response']} for row in finished if row
                ]
                attempt_record['draft'] = {
                    'questions': [item for row in finished if row for item in row['accepted']]
                }
                if audit_dir is not None:
                    (audit_dir / f"attempt-{attempt}.json").write_text(
                        json.dumps(attempt_record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            return record

        records = parallel_map([lambda position=position: produce(position) for position in range(len(groups))])
        draft['questions'] = [item for record in records for item in record['accepted']]
        attempt_record['groups'] = [{'items': record['items'], 'response': record['response']} for record in records]
        attempt_record['draft'] = draft
        recovered = {}

        produced = [item for item in draft.get("questions") or [] if isinstance(item, dict)]
        fresh: list[dict] = []
        rejected = []
        local_failed: dict[int, list[str]] = {}
        for record in records:
            error = str((record.get("response") or {}).get("error") or "")
            if not error:
                continue
            for ask in record["items"]:
                index = int(ask["index"]) - 1
                feedback[index] = [error]
                rejected.append({"question_id": f"{run['batch_id']}_{index + 1:02d}", "issues": [error]})
        for position, index in enumerate(todo):
            raw = next(
                (item for item in produced if item_index(item) == index + 1),
                produced[position] if not strict_indices and position < len(produced) else None,
            )
            if raw is None:
                continue
            if index in analysis_repairs:
                # Retain the already solved question; the replacement still receives full review.
                raw = {**previous[index], 'analysis': raw.get('analysis') or raw.get('explanation') or '',
                       'unsuitable': raw.get('unsuitable', False)}
                repaired.add(index)
                analysis_repairs.discard(index)
            question = stamp(run, raw, index, per_item[index], source)
            previous[index] = question
            # 结构问题和撞题都不花审核调用，当场退回。
            reasons = precheck_issues(run, question, index, per_item, [value for value in slots if value])
            if reasons and any("撞题" in r or "整题重复" in r for r in reasons):
                # 撞题要换整题，不适合“只改被点名部分”，留到下一轮重写。
                feedback[index] = reasons
                rejected.append({"question_id": str(question["external_id"]), "issues": reasons})
                continue
            if reasons:
                local_failed[index] = reasons
                continue
            slots[index] = question
            fresh.append(question)

        # 程序能直接查出的问题（字数、字段、形式化写法、设问）当轮只按原因改一次，改好即进入本轮审核。
        if local_failed:
            ask_of = {ask["index"] - 1: ask for ask in asks}

            def quick_fix(index):
                ask = {**ask_of[index], "上一轮被退回的原因": local_failed[index],
                       "上一轮题目": public(previous[index], with_answer=True),
                       "本次只修改": "只按退回原因修改被点名的部分，未点名的题干、选项、答案和解析保持不变"}
                try:
                    response = call(WRITER_SYSTEM, writer_prompt(run, [ask], list(kept)), 0.3, 600, **writer_options)
                except RuntimeError:
                    return index, None
                rows = [q for q in response.get("questions") or [] if isinstance(q, dict)]
                return index, (rows[0] if rows else None)

            fixes = parallel_map([lambda index=index: quick_fix(index) for index in sorted(local_failed)])
            attempt_record["quick_fix"] = []
            for index, raw in fixes:
                reasons = local_failed[index]
                if raw is not None:
                    question = stamp(run, {**raw, "index": index + 1}, index, per_item[index], source)
                    again = precheck_issues(run, question, index, per_item, [value for value in slots if value])
                    attempt_record["quick_fix"].append({"index": index + 1, "before": reasons, "after": again})
                    if not again:
                        previous[index] = question
                        slots[index] = question
                        fresh.append(question)
                        continue
                    previous[index], reasons = question, again
                feedback[index] = reasons
                rejected.append({"question_id": f"{run['batch_id']}_{index + 1:02d}", "issues": reasons})

        if fresh and run["module"] == "言语理解与表达":
            bad = set(duplicate_fill_ids([value for value in slots if value]))
            if bad:
                kept_fresh = []
                for question in fresh:
                    if str(question.get("external_id") or "") not in bad:
                        kept_fresh.append(question)
                        continue
                    index = int(str(question["external_id"]).rsplit("_", 1)[1]) - 1
                    slots[index] = None
                    feedback[index] = ["同批逻辑填空题干重复，只重出重复的这一题"]
                    rejected.append({"question_id": str(question["external_id"]), "issues": feedback[index]})
                fresh = kept_fresh

        current = [value for value in slots if value]
        if fresh:
            from quiz_verbal import balance_answer_letters
            balance_answer_letters(current, locked=set(results), seed=f"{run['batch_id']}:{attempt}")
        # 只审本轮新出的题；已过关的题不重审。跨题要求由新题审核时对照 batch_questions（整批现有题）检查。
        reviewed = fresh
        attempt_record['reviewed_questions'] = json.loads(json.dumps(reviewed, ensure_ascii=False))
        if audit_dir is not None:
            (audit_dir / f'attempt-{attempt}.json').write_text(
                json.dumps(attempt_record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        drafted = passed_count()
        note(stage="审核", detail=f"第{attempt}轮 · 正在审核 {len(reviewed)} 题",
             passed=drafted, round_no=attempt, status="running",
             progress=min(85, drafted * 85 // total) if total else 0)
        round_results = review(run, reviewed, per_item, current)
        results.update(round_results)
        for question in reviewed:
            qid = str(question["external_id"])
            if round_results[qid]["verdict"] == "PASS":
                index = int(qid.rsplit("_", 1)[1]) - 1
                if run['module'] == '数量关系' and run.get('exam_difficulty_policy') == TRAINING_POLICY:
                    question['difficulty'] = record_level(
                        tier_of(run, per_item[index]),
                        round_results[qid]['blind'].get('actual_difficulty'),
                        round_results[qid]['examiner'].get('actual_difficulty')) or TIER_TO_LEVEL['mid']
                elif (run.get('exam_difficulty_policy') in REFERENCE_POLICIES
                        or run['module'] in {'言语理解与表达', '判断推理', *SOURCE_MODULES}):
                    question['difficulty'] = min(TIER_TO_LEVEL[round_results[qid][role]['actual_difficulty']]
                                                 for role in ('blind', 'examiner'))
                elif tier_of(run, per_item[index]) == 'auto':
                    question['difficulty'] = TIER_TO_LEVEL[round_results[qid]['examiner']['actual_difficulty']]
                elif lite_allowed_tiers(tier_of(run, per_item[index]), run['module'], run.get('exam_difficulty_policy') or current_hard_policy(run['module'])) == ('mid', 'hard'):
                    question['difficulty'] = min(TIER_TO_LEVEL[round_results[qid][role]['actual_difficulty']]
                                                 for role in ('blind', 'examiner'))
                continue
            index = int(qid.rsplit("_", 1)[1]) - 1
            slots[index] = None
            feedback[index] = round_results[qid]["issues"]
            if run['module'] in {'言语理解与表达', '判断推理'} and index not in repaired:
                item = round_results[qid]
                blind, examiner = item['blind'], item['examiner']
                allowed = lite_allowed_tiers(tier_of(run, per_item[index]), run['module'], run.get('exam_difficulty_policy') or current_hard_policy(run['module']))
                if (blind['answer'] == question['answer'] and blind['unsolvable'] is False
                        and blind['also_valid'] == [] and all(role['actual_difficulty'] in allowed for role in (blind, examiner))
                        and (run.get('fill_option_policy') != FILL_OPTION_POLICY
                             or not fill_option_issues(question, examiner.get('option_group_check'), tier_of(run, per_item[index])))
                        and (not run.get('verbal_quality_policy') or not any('逻辑填空' in tag for tag in question.get('tags') or [])
                             or not verbal_quality_issues(question, examiner))
                        and (run['module'] != '判断推理' or (examiner.get('question_check') or {}).get('valid') is True
                             or (examiner.get('formal_check') or {}).get('verdict') == 'PASS' and examiner.get('formal_ok') is True)
                        and all(examiner[key] is True for key in ('kaodian_ok', 'style_ok', 'brief_ok'))):
                    analysis_repairs.add(index)
            results.pop(qid, None)
            # 退掉的题不会进 results，原因留在这里，否则事后无从判断审核官是否过严。
            rejected.append({"question_id": qid, "issues": round_results[qid]["issues"]})
        if audit_dir is not None:
            # 整批语义审计中断时，已完成的逐题审核仍能续用。
            attempt_record.update(asked=[index + 1 for index in todo], review=round_results,
                                  rejected=rejected, accepted=passed_count(),
                                  theme_plan=run.get('theme_plan') or [])
            (audit_dir / f'attempt-{attempt}.json').write_text(
                json.dumps(attempt_record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        # 整套题都过审后，再做逐题题材元数据 + 全部独立题对的语义审计。
        # 只退回后出现的冲突题；已通过的其他题、考点、考法、难度和审核证据都不动。
        if run.get("theme_plan") and len([value for value in slots if value]) == total:
            audit = themes.audit_batch(
                module=run["module"],
                batch_id=run["batch_id"],
                questions=[value for value in slots if value],
                plan=run.get("theme_plan"),
                topic=run.get("theme_topic"),
                dedicated=run.get("theme_dedicated"),
                rules=run.get("theme_rules"),
                semantic_fn=lambda items, pairs: theme_semantic_audit(items, pairs, run),
                model_label=MODEL,
            )
            run["theme_audit"] = audit
            if not audit["ok"]:
                if not audit.get("reject_indices"):
                    raise RuntimeError(
                        "主题审计未通过但无法定位应退回的后出现题："
                        + json.dumps(audit.get("violations") or [], ensure_ascii=False)[:800]
                    )
                by_id = {
                    str(item.get("question_id")): "；".join(item.get("issues") or [])
                    for item in audit.get("items") or []
                }
                for row in audit.get("violations") or []:
                    qid = str(row.get("question_id") or "")
                    reason = str(row.get("reason") or "题材重复")
                    by_id[qid] = "；".join(value for value in (by_id.get(qid), reason) if value)
                for index in audit.get("reject_indices") or []:
                    index = int(index) - 1
                    if not 0 <= index < total or slots[index] is None:
                        continue
                    question = slots[index]
                    qid = str(question.get("external_id") or "")
                    slots[index] = None
                    results.pop(qid, None)
                    analysis_repairs.discard(index)
                    repaired.discard(index)
                    feedback[index] = [by_id.get(qid) or "题材重复，换具体场景与核心问题后重出"]
                    rejected.append({"question_id": qid, "issues": feedback[index]})
                    context_seeds = None
                    if run['module'] == '判断推理':
                        from quiz_reasoning import logic_context_seeds
                        context_seeds = logic_context_seeds()
                    replacement = themes.reassign_entry(
                        plan=run.get("theme_plan"), questions=[value for value in slots if value],
                        index=index + 1, module=run["module"], topic=run.get("theme_topic"),
                        rules=run.get("theme_rules"), seeds=context_seeds,
                    )
                    # 数字推理没有题材条目，混合卷的题号不等于列表位置。
                    theme_position = next(i for i, entry in enumerate(run['theme_plan'])
                                          if int(entry['index']) == index + 1)
                    run['theme_plan'][theme_position] = replacement
                    run.setdefault("theme_decisions", []).append({
                        "question_id": qid,
                        "against": next((row.get("against") for row in audit.get("violations") or []
                                         if row.get("question_id") == qid), None),
                        "dimensions": next((row.get("dimensions") for row in audit.get("violations") or []
                                            if row.get("question_id") == qid), ["scene+core_issue"]),
                        "reason": feedback[index][0][:500],
                        "action": "rejected_and_replaced",
                    })
        log.append(
            {
                "round": attempt,
                "asked": [index + 1 for index in todo],
                "accepted": sum(1 for index in todo if slots[index] is not None),
                "rejected": rejected,
                "seconds": round(time.monotonic() - started, 1),
            }
        )
        if audit_dir is not None:
            attempt_record.update({**log[-1], "review": round_results, "theme_plan": run.get('theme_plan') or []})
            (audit_dir / f"attempt-{attempt}.json").write_text(
                json.dumps(attempt_record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        accepted = passed_count()
        note(stage="审核", detail=f"第{attempt}轮 · 已过审 {accepted}/{total}",
             passed=accepted, round_no=attempt, status="running",
             progress=min(85, accepted * 85 // total) if total else 0)

    missing = [index + 1 for index, value in enumerate(slots) if value is None]
    if missing:
        detail = "; ".join(
            f"第{index}题：{'、'.join(feedback.get(index - 1) or ['未产出'])[:300]}"
            for index in missing
        )
        raise RuntimeError(f"{rounds} 轮后仍有 {len(missing)} 道不合格（{detail}）")
    return [value for value in slots if value], results, log


def write_batch(run: dict, batch_dir: Path, questions: list[dict], source: str) -> None:
    batch_dir.mkdir(parents=True, exist_ok=True)
    if run["module"] == "言语理解与表达":
        validate_yanyu_fills(questions)
    letters = [str(question.get("answer") or "") for question in questions]
    counts: dict[str, int] = {}
    for letter in letters:
        counts[letter] = counts.get(letter, 0) + 1
    manifest = {
        "batch_id": run["batch_id"],
        "source": source,
        "region": "广东-省直",
        "year": 2026,
        "kind": "ai-generated",
        "difficulty_tier": source_difficulty_label(
            run.get("batch_id") or "", run.get("difficulty"),
            [{**slot, "difficulty": tier_of(run, slot)} for slot in run["slots"]],
        ),
        "generation": {
            "style_marker": "GONGKAO-STYLE-v1",
            "pipeline": "quiz_lite",
            "requested_scope": run.get("requested_scope"),
            "kaofa_canon": run.get("kaofa_canon", {}),
            "theme_policy": themes.THEME_POLICY if run.get("theme_plan") else None,
            "theme_topic": run.get("theme_topic"),
            "theme_dedicated": bool(run.get("theme_dedicated")),
            "theme_plan": run.get("theme_plan") or [],
            "theme_quota": run.get("theme_quota") or {},
            "theme_rules": run.get("theme_rules") or {},
            "batch_constraints": {
                "all_original": True,
                "question_count": len(questions),
                "targeted_drill": True,
                "no_images": True,
                "answer_max_per_letter": (
                    -(-len(questions) // 4)
                    if run["module"] == "言语理解与表达" and len(questions) >= 4
                    else (max(counts.values()) if counts else 1)
                ),
                "answer_min_letters": (
                    min(4, len(questions))
                    if run["module"] == "言语理解与表达" and len(questions) >= 4
                    else len(counts)
                ),
                "tag_counts": {
                    str(slot["tag"]): sum(
                        int(other["count"])
                        for other in run["slots"]
                        if str(other["tag"]) == str(slot["tag"])
                    )
                    for slot in run["slots"]
                },
                "slot_plan": [
                    {key: value for key, value in {**slot, "difficulty": tier_of(run, slot)}.items()
                     if value not in (None, "")}
                    for slot in run["slots"]
                ],
            },
            "generation_contexts": [],
            "evaluation_contexts": [],
        },
    }
    if run['module'] == '数量关系':
        manifest['generation']['quantity_hard_policy'] = QUANTITY_HARD_POLICY
    elif run['module'] == '言语理解与表达':
        manifest['generation']['verbal_difficulty_policy'] = VERBAL_PRACTICE_POLICY
        if run.get('fill_option_policy'):
            manifest['generation']['fill_option_policy'] = run['fill_option_policy']
        if run.get('verbal_quality_policy'):
            manifest['generation']['verbal_quality_policy'] = run['verbal_quality_policy']
    elif run['module'] == '判断推理':
        manifest['generation']['reasoning_difficulty_policy'] = REASONING_PRACTICE_POLICY
        if run.get('logic_structure_policy'):
            manifest['generation']['logic_structure_policy'] = run['logic_structure_policy']
    if run['module'] in SOURCE_MODULES:
        manifest['generation']['policy_difficulty_policy'] = POLICY_PRACTICE_POLICY
        (batch_dir / 'sources.json').write_text(json.dumps(run['source_pack'], ensure_ascii=False, indent=2), encoding='utf-8')
        manifest['generation'].update(source_grounded=True, source_as_of=run['source_pack']['as_of'],
                                      sources_sha256=digest(batch_dir / 'sources.json'))
    if run.get('exam_difficulty_policy'):
        manifest['generation']['exam_difficulty_policy'] = run['exam_difficulty_policy']
    if run.get('quantity_stem_policy'):
        manifest['generation']['quantity_stem_policy'] = run['quantity_stem_policy']
    if run['module'] == '数量关系' and questions:
        # 配比卷按真题位次排题：数字推理在最前，数学运算按真题平均出场顺序；
        # 专项训练单一考点，排序后仍是原顺序。
        from shuliang_order import order_questions, reorder_source
        questions = order_questions(questions)
        source_title = reorder_source(str(questions[0].get('source') or ''), questions)
        if source_title:
            questions = [{**question, 'source': source_title} for question in questions]
        constraints = ((manifest.get('generation') or {}).get('batch_constraints') or {})
        slots = constraints.get('slot_plan') or []
        if slots:
            # 题序变了，slot_plan 必须同序，否则闸门按位置核对主标签会失败
            pool = {}
            for slot in slots:
                pool.setdefault(str(slot.get('tag')), []).extend([slot] * int(slot.get('count') or 1))
            ordered, seen = [], {}
            for question in questions:
                tag = str((question.get('tags') or [''])[0])
                bucket = pool.get(tag) or []
                position = seen.get(tag, 0)
                if position < len(bucket):
                    ordered.append({**bucket[position], 'count': 1})
                    seen[tag] = position + 1
            if len(ordered) == len(questions):
                constraints['slot_plan'] = ordered
    (batch_dir / "questions.json").write_text(
        json.dumps(questions, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    if run.get("theme_plan"):
        if not run.get("theme_audit"):
            raise ValueError("主题计划缺少 theme-audit，不能静默入库")
        audit = dict(run["theme_audit"])
        audit["questions_sha256"] = digest(batch_dir / "questions.json")
        audit["decisions"] = list(run.get("theme_decisions") or [])
        (batch_dir / "theme-audit.json").write_text(
            json.dumps(audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    (batch_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def sign(batch_dir: Path, run: dict, results: dict[str, dict], log: list[dict], *, model_label: str | None = None) -> None:
    """写逐题复核证据并签发精简收据，import-batch 仍然要校验它。"""
    questions = json.loads((batch_dir / "questions.json").read_text(encoding="utf-8"))
    ids = [str(question["external_id"]) for question in questions]
    evidence = {
        "version": 10 if run.get('logic_structure_policy') else 9 if run['module'] == '判断推理' else 8 if run['module'] in SOURCE_MODULES else 7 if run['module'] == '言语理解与表达' else 3,
        "kind": "examsystem-lite-review",
        "batch_id": run["batch_id"],
        "model": model_label or MODEL,
        "reviewed_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "verdict": "PASS" if all(results[qid]["verdict"] == "PASS" for qid in ids) else "REJECT",
        "rounds": log,
        "questions_sha256": digest(batch_dir / "questions.json"),
        "results": [results[qid] for qid in ids],
    }
    evidence_dir = batch_dir / "evidence"
    if run.get('exam_difficulty_policy'):
        evidence['exam_difficulty_policy'] = run['exam_difficulty_policy']
    if run['module'] in SOURCE_MODULES:
        evidence['policy_difficulty_policy'] = POLICY_PRACTICE_POLICY
    if run['module'] in {'言语理解与表达', '判断推理'}:
        evidence['usage_model'] = model_label or MODEL
    if run['module'] == '数量关系':
        evidence['quantity_hard_policy'] = QUANTITY_HARD_POLICY
    elif run['module'] == '言语理解与表达':
        evidence['verbal_difficulty_policy'] = VERBAL_PRACTICE_POLICY
        if run.get('fill_option_policy'):
            evidence['fill_option_policy'] = run['fill_option_policy']
        if run.get('verbal_quality_policy'):
            evidence['verbal_quality_policy'] = run['verbal_quality_policy']
    elif run['module'] == '判断推理':
        evidence['reasoning_difficulty_policy'] = REASONING_PRACTICE_POLICY
        if run.get('logic_structure_policy'):
            evidence['logic_structure_policy'] = run['logic_structure_policy']
    evidence_dir.mkdir(parents=True, exist_ok=True)
    evidence_path = evidence_dir / "lite-review.json"
    evidence_path.write_text(
        json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    receipt = {
        "version": LITE_VERSION,
        "batch_id": run["batch_id"],
        "issued_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "manifest_sha256": digest(batch_dir / "manifest.json"),
        "questions_sha256": digest(batch_dir / "questions.json"),
        "question_ids": ids,
        "lite_review": {
            "path": str(evidence_path.relative_to(batch_dir)),
            "sha256": digest(evidence_path),
            "model": model_label or MODEL,
        },
    }
    theme_path = batch_dir / "theme-audit.json"
    if theme_path.is_file():
        receipt["theme_audit"] = {
            "path": str(theme_path.relative_to(batch_dir)),
            "sha256": digest(theme_path),
        }
    (batch_dir / RECEIPT).write_text(
        json.dumps(receipt, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def archive_dsh_residue(output_dir: Path, path: Path) -> Path:
    """失败证据移出批次路径保留备查，batch_id 可直接重导。"""
    target = output_dir / "_dsh-failed" / f"{path.name}-{time.strftime('%Y%m%d-%H%M%S')}-{time.time_ns() % 10**6}"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(path), str(target))
    return target


def import_batch(batch_dir: Path, db_path: Path) -> int:
    batch_dir = Path(batch_dir).resolve()
    db_path = Path(db_path).resolve()  # 绝对路径，避免校验子进程在 scripts/ cwd 下解析错
    env = {**os.environ, "EXAM_DB": str(db_path)}
    result = subprocess.run(
        [service_node(), str(ROOT / "scripts" / "import-batch.mjs"), str(batch_dir)],
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if result.returncode != 0:
        raise RuntimeError((result.stderr or result.stdout or "import failed").strip()[-2000:])
    conn = sqlite3.connect(db_path, timeout=30)
    try:
        return int(
            conn.execute(
                "SELECT COUNT(*) FROM questions WHERE batch_id=?", (batch_dir.name,)
            ).fetchone()[0]
        )
    finally:
        conn.close()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Hermes 轻量专项出题（盲解官 + 考官双审）")
    parser.add_argument("--module", default="", help="政治理论 / 常识判断 / 判断推理 / 数量关系 / 言语理解与表达 / 资料分析")
    parser.add_argument("--tag", help="规范主标签，如 判断推理-逻辑判断-翻译推理")
    parser.add_argument("--count", type=int)
    parser.add_argument(
        "--blueprint",
        help='多考法编排，内联 JSON 或 @路径：{"slots":[{"tag":"...","count":3,"difficulty":"hard"}]}',
    )
    parser.add_argument("--batch-id", required=True)
    parser.add_argument("--variant", help="点名考法变式（id 或名称，逗号分隔可多个），只在这些变式里出")
    parser.add_argument("--focus", choices=["weak"], help="weak：只在错得多的考法变式里出（无数据时退回全部变式）")
    parser.add_argument("--theme", help="用户明确点名的主题专项（如 医疗）。放宽大领域配额，但仍拦截同一具体场景换皮")
    parser.add_argument("--theme-rules", type=Path, help="可选的题材配额规则 JSON；默认用 quiz-pipeline/references/theme-rules.json")
    parser.add_argument("--difficulty", choices=["easy", "mid", "hard", "auto"])
    parser.add_argument("--rounds", type=int, default=3, help="最多几轮补题，默认 3")
    parser.add_argument('--resume', type=Path, help='续跑已有数量、言语、文字判断、政治或常识批次，保留通过题和审核记录，复用待审草稿')
    parser.add_argument("--output-dir", type=Path, default=ROOT / "data" / "hermes-batches")
    parser.add_argument("--db", type=Path, default=DB)
    parser.add_argument("--no-import", action="store_true", help="只出题签收据，不写库")
    parser.add_argument("--plan-only", action="store_true", help="只输出考点、配额和难度，不出题、不注册、不入库")
    parser.add_argument('--prior-plan', action='append', type=Path, default=[],
                        help='言语/文字逻辑 --plan-only：加入一份同批已冻结的前序 plan.json，可重复传参')
    parser.add_argument('--plan-file', type=Path,
                        help='DSH：沿用冻结的 plan.json（--plan-only 的输出），不再重算变式与题材分配；'
                             '与 --dsh-claims / --dsh-check / --dsh-import 同用，保证多次调用看到同一份计划')
    parser.add_argument("--balance-options", "--balance-verbal", dest="balance_verbal", type=Path,
                        help="派审前把文字单选正确项字母摊开，打印题目 JSON，不入库")
    parser.add_argument('--sources', help='政治/常识权威资料 ID，逗号分隔；默认按标签匹配')
    parser.add_argument('--as-of', help='资料截止日期 YYYY-MM-DD，默认今天')
    parser.add_argument('--question-type', choices=['single', 'multi', 'judge'], help='政治单考点可指定题型')
    parser.add_argument(
        '--dsh-import', type=Path,
        help='DSH 出题模式：读入 DSH 生成的题目+审核证据 JSON（由 DSH 子 agent 审核，不经服务器模型），'
             '复用现有签名/闸门/入库管线。JSON 结构见 build_dsh_review。',
    )
    parser.add_argument('--dsh-kit', type=Path,
                        help='与 --dsh-claims 同用：按角色分组写出子 agent 审核包（材料、输出模板、任务说明），'
                             '各组输出后用 scripts/dsh_kit.py assemble 组装 review.json')
    parser.add_argument(
        '--dsh-claims', type=Path,
        help='DSH：读题目 JSON（题目数组或含 questions 的 review.json），按闸门同一切分输出每题待核查原句及编号，'
             '供考官 / 独立核查官逐句判定。不写目录、不入库。',
    )
    parser.add_argument(
        '--dsh-check', type=Path,
        help='DSH：预检 review.json，在临时目录跑完导入校验 + 签收 + 闸门复核，一次报出全部问题；'
             '不写批次目录、不登记、不入库，batch_id 不会被占用。',
    )
    from figure_quiz import add_review_flags, is_figure_request
    add_review_flags(parser)
    args = parser.parse_args()
    if (args.figure_set or args.figure_prior or args.figure_snapshot) and (args.resume or args.balance_verbal):
        parser.error("审定图推不能混用文字题续跑或选项平衡")
    if args.prior_plan and (not args.plan_only or not args.blueprint
                            or args.module not in {'言语理解与表达', '判断推理'}
                            or any((args.resume, args.plan_file, args.balance_verbal, args.dsh_claims,
                                    args.dsh_check, args.dsh_import))):
        parser.error('--prior-plan 仅用于言语或文字逻辑新蓝图的 --plan-only，续跑请沿用 --plan-file')
    if args.resume and any((args.dsh_import, args.dsh_claims, args.dsh_check, args.balance_verbal,
                            args.tag, args.blueprint, args.count, args.variant, args.focus, args.theme, args.difficulty)):
        parser.error('--resume 沿用冻结计划，不能同时修改考点、题量、难度或使用 DSH 入口')
    if sum(bool(x) for x in (args.dsh_import, args.dsh_claims, args.dsh_check)) > 1:
        parser.error('--dsh-import / --dsh-claims / --dsh-check 只能选一个')
    # 只判一次并绑定分流结果。程序出图直接返回，绝不放行到服务器模型通道。
    try:
        args.program_figures = not (args.resume or args.balance_verbal) and is_figure_request(args)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    if args.program_figures:
        if any((args.plan_file, args.dsh_check, args.dsh_claims, args.dsh_import, args.dsh_kit, args.prior_plan)):
            parser.error('程序图推不能混用文字题审核、导入或冻结计划参数')
        return args
    # 服务器模型出题通道整体停用。
    dsh_mode = bool(args.dsh_import or args.dsh_claims or args.dsh_check or args.plan_only or args.balance_verbal)
    if not dsh_mode and args.resume is None and os.environ.get('QUIZ_LITE_ALLOW_MODEL') != '1':
        parser.error('外部模型出题已停用：题目由 DSH 撰写后走 --dsh-check / --dsh-import；'
                     '只剩计划可用 --plan-only。确需恢复旧通道，设 QUIZ_LITE_ALLOW_MODEL=1')
    return args


def main() -> int:
    args = parse_args()
    os.environ["EXAM_DB"] = str(args.db)
    started = time.monotonic()
    batch_dir = None
    tracked = False
    finished = False
    scene_lock = None
    try:
        if args.balance_verbal:
            from quiz_verbal import balance_answer_letters
            payload = json.loads(args.balance_verbal.read_text(encoding="utf-8"))
            if isinstance(payload, dict) and payload.get("review"):
                raise ValueError("答案打乱必须在派审之前做；已有审核记录时不能再改字母")
            questions = payload.get("questions") if isinstance(payload, dict) else payload
            if not isinstance(questions, list):
                raise ValueError("题目文件须为数组，或 {\"questions\": [...]}")
            for index, question in enumerate(questions):
                if isinstance(question, dict):
                    question.setdefault("category", args.module or "言语理解与表达")
                    question.setdefault("external_id", f"{args.batch_id}_{index + 1:02d}")
            balance_answer_letters(questions, locked=set(), seed=str(args.batch_id))
            print(json.dumps(payload, ensure_ascii=False))
            return 0
        if args.program_figures:
            from figure_quiz import run as run_figure
            return run_figure(args)
        today = local_today()
        if args.resume:
            batch_dir = args.resume.resolve()
            run = json.loads((batch_dir / 'generation-input.json').read_text(encoding='utf-8'))
            module, slots, total = run['module'], run['slots'], int(run['planned_count'])
            if run['batch_id'] != args.batch_id or batch_dir.name != args.batch_id:
                raise ValueError('--resume 的目录与 batch-id 不一致')
            if module not in {'数量关系', '言语理解与表达', '判断推理', *SOURCE_MODULES} or args.module and args.module != module:
                raise ValueError('续跑目前仅支持原数量、言语、文字判断、政治或常识批次')
            run.setdefault("theme_rules", themes.load_rules()).update(themes.history_rules(
                module, args.batch_id, today, [args.db.parent, args.output_dir],
            ))
            if "used_scenes" in run["theme_rules"] and not (args.plan_only or args.dsh_claims or args.dsh_check):
                scene_lock = FileLock(args.db.parent / "manual-theme-diversity" / "generation.lock")
                try:
                    scene_lock.__enter__()
                except AlreadyLocked:
                    raise RuntimeError("另一个言语或逻辑批次正在生成，完成后再试，避免同时占用同一场景") from None
                run["theme_rules"].update(themes.history_rules(
                    module, args.batch_id, today, [args.db.parent, args.output_dir],
                ))
            source = source_name(module, slots, today.fromisoformat(batch_dir.parent.name), run.get('difficulty'))
        else:
            if args.module in SOURCE_MODULES and not args.tag and not args.blueprint:
                from policy_quiz import module_slots
                module = args.module
                count = args.count if args.count is not None else (10 if module == '政治理论' else 5)
                if not 1 <= count <= MAX_COUNT:
                    raise ValueError('题量须为1–15')
                seeded = module_slots(module, count, args.difficulty)
                module, slots = resolve_slots(argparse.Namespace(**{
                    **vars(args), "blueprint": json.dumps({"slots": seeded}, ensure_ascii=False),
                    "tag": None, "count": None,
                }))
            else:
                module, slots = resolve_slots(args)
            if args.question_type:
                if module != '政治理论' and args.question_type != 'single':
                    raise ValueError('仅政治理论支持判断/多选专项')
                for slot in slots:
                    slot.setdefault('question_type', args.question_type)
            if module == '政治理论':
                from policy_quiz import default_question_types
                layout = default_question_types(sum(slot['count'] for slot in slots))
                expanded, cursor = [], 0
                for slot in slots:
                    for _ in range(slot['count']):
                        expanded.append({**slot, 'count': 1, 'question_type': slot.get('question_type') or layout[cursor]})
                        cursor += 1
                slots = expanded
            # 新批次在分配考法前统一缺省档位；续跑沿用 generation-input 的原计划。
            for slot in slots:
                slot['difficulty'] = tier_of(
                    {'difficulty': args.difficulty, 'exam_difficulty_policy': GD_EXAM_POLICY}, slot)
            if module == '数量关系':
                slots = training_slots(slots)
            frozen_plan = None
            if args.plan_file:
                frozen_plan = json.loads(args.plan_file.read_text(encoding='utf-8'))
                if frozen_plan.get('module') and frozen_plan['module'] != module:
                    raise ValueError(f"--plan-file 的模块与 --module 不一致：{frozen_plan['module']} != {module}")
                if frozen_plan.get('batch_id') and frozen_plan['batch_id'] != args.batch_id:
                    raise ValueError(f"--plan-file 的 batch_id 与 --batch-id 不一致：{frozen_plan['batch_id']} != {args.batch_id}")
                slots = frozen_plan['slots']
            else:
                from kaofa_variants import assign_variants, planned_variant_counts
                # B-2：变式分配种子与 batch_id 解耦——改用请求自身（module + 蓝图/标签配额）做稳定种子。
                # 这样换 batch_id（清理目录残留、失败重导）不再重排变式；同一请求重导时各题 kaofa_variant_name 保持一致。
                _variant_seed = json.dumps({"module": module, "slots": slots, "difficulty": args.difficulty},
                                           sort_keys=True, ensure_ascii=False)
                _variant_seed = hashlib.sha1(_variant_seed.encode('utf-8')).hexdigest()
                planned = planned_variant_counts(args.prior_plan, module, args.batch_id)
                slots = assign_variants(module, slots, seed=_variant_seed, difficulty=args.difficulty,
                                        planned_counts=planned)
            total = sum(int(slot["count"]) for slot in slots)
            if args.difficulty == 'auto' and module not in {'数量关系', '言语理解与表达', '判断推理', *SOURCE_MODULES}:
                raise ValueError('auto 难度目前仅用于数量关系、言语理解与表达、文字判断、政治理论和常识判断')
            if str(args.batch_id).startswith("daily-"):
                if total < 1 or total > DAILY_MAX_COUNT:
                    raise SystemExit(f"每日复习卷题量必须是 1–{DAILY_MAX_COUNT}")
            elif total < 1 or total > MAX_COUNT:
                raise SystemExit(f"专项题量必须是 1–{MAX_COUNT}；成套卷走日练")
            for slot in slots:
                reject_unsupported(module, str(slot["tag"]))
                slot["difficulty"] = tier_of(
                    {"module": module, "difficulty": args.difficulty}, slot,
                )
            if args.theme and module not in themes.THEME_MODULES:
                raise ValueError("--theme 只用于数量关系、言语理解与表达、判断推理的文字题专项")
            theme_rules = themes.load_rules(args.theme_rules)
            theme_rules.update(themes.history_rules(
                module, args.batch_id, today, [args.db.parent, args.output_dir],
            ))
            if "used_scenes" in theme_rules and not (args.plan_only or args.dsh_claims or args.dsh_check):
                scene_lock = FileLock(args.db.parent / "manual-theme-diversity" / "generation.lock")
                try:
                    scene_lock.__enter__()
                except AlreadyLocked:
                    raise RuntimeError("另一个言语或逻辑批次正在生成，完成后再试，避免同时占用同一场景") from None
                theme_rules.update(themes.history_rules(
                    module, args.batch_id, today, [args.db.parent, args.output_dir],
                ))
            context_seeds = None
            if module == '判断推理':
                from quiz_reasoning import logic_context_seeds
                context_seeds = logic_context_seeds()
            if frozen_plan is not None:
                theme_data = {"plan": frozen_plan.get("theme_plan") or [],
                              "quota": frozen_plan.get("theme_quota") or {},
                              "topic": frozen_plan.get("theme_topic"),
                              "dedicated": bool(frozen_plan.get("theme_dedicated"))}
            else:
                theme_data = themes.build_plan(
                    module, slots, topic=args.theme, seed=str(args.batch_id), rules=theme_rules, seeds=context_seeds,
                )
            batch_dir = args.output_dir / today.isoformat() / args.batch_id
            run = {
                "module": module,
                **({'logic_structure_policy': STRUCTURE_POLICY} if module == '判断推理' else {}),
                "exam_difficulty_policy": (TRAINING_POLICY if module == '数量关系' else GD_EXAM_POLICY_V2
                                           if module in {'言语理解与表达', '判断推理'} else GD_EXAM_POLICY),
                **({'quantity_stem_policy': STEM_POLICY} if module == '数量关系' else {}),
                "batch_id": args.batch_id,
                "planned_count": total,
                "slots": slots,
                "difficulty": args.difficulty,
                "requested_scope": args.tag,
                "theme_rules": theme_rules,
                "theme_plan": theme_data["plan"],
                "theme_quota": theme_data["quota"],
                "theme_topic": theme_data["topic"],
                "theme_dedicated": theme_data["dedicated"],
            }
            source = source_name(module, slots, today, args.difficulty)
            if module == "言语理解与表达":
                run['verbal_quality_policy'] = VERBAL_QUALITY_POLICY
                # 逻辑填空不再由词库指定正确项，改为先组词再写文段（quiz_verbal.FILL_DESIGN）。
                run["yanyu_avoid"] = recent_yanyu_avoid(args.db)
                if any('逻辑填空' in slot['tag'] for slot in slots):
                    run['fill_option_policy'] = FILL_OPTION_POLICY
        if args.plan_only:
            print(json.dumps({"status": "planned", "module": module, "batch_id": run["batch_id"], "slots": slots,
                              "exam_difficulty_policy": run.get('exam_difficulty_policy'),
                              **({'quantity_stem_policy': run['quantity_stem_policy']} if run.get('quantity_stem_policy') else {}),
                              "logic_structure_policy": run.get('logic_structure_policy'),
                              **({'fill_option_policy': run['fill_option_policy']} if run.get('fill_option_policy') else {}),
                              **({'verbal_quality_policy': run['verbal_quality_policy']} if run.get('verbal_quality_policy') else {}),
                              **({"gd_references": [reference_for(slot) for slot in slots]}
                                 if run.get("exam_difficulty_policy") in REFERENCE_POLICIES else {}),
                              "count": total, "source": source,
                              "theme_plan": run["theme_plan"], "theme_quota": run["theme_quota"],
                              "theme_topic": run["theme_topic"], "theme_dedicated": run["theme_dedicated"]},
                             ensure_ascii=False))
            return 0
        if args.dsh_claims:
            payload = json.loads(args.dsh_claims.read_text(encoding="utf-8"))
            raw_questions = payload.get("questions") if isinstance(payload, dict) else payload
            if not isinstance(raw_questions, list) or len(raw_questions) != total:
                raise ValueError(f"题目数量须为 {total}，实际 "
                                 f"{len(raw_questions) if isinstance(raw_questions, list) else 0}")
            per_item = expand_slots(slots)
            items = []
            stamped_all = []
            for index, raw in enumerate(raw_questions):
                if not isinstance(raw, dict):
                    raise ValueError(f"第 {index + 1} 题不是对象")
                stamped_question = stamp(run, raw, index, per_item[index], source)
                stamped_all.append(stamped_question)
                claims = dsh_claims(run, stamped_question)
                entry = themes.plan_entry(run.get("theme_plan"), index + 1)
                item = {"question": str(index + 1),
                        "kaofa_variant_name": per_item[index].get("kaofa_variant_name") or "",
                        "theme_plan": entry,
                        "theme_issues": themes.theme_issues(
                            module, stamped_question.get("theme_meta"), entry, run.get("theme_rules"),
                        ) if entry else [],
                        "claims": [{"claim_index": i, "claim": c} for i, c in enumerate(claims)]}
                if run.get('exam_difficulty_policy') in REFERENCE_POLICIES:
                    item['gd_reference'] = reference_for(per_item[index])
                if module in {'言语理解与表达', '判断推理'}:
                    from quiz_verbal import gd_anchor, gd_reference
                    item['gd_reference'] = gd_reference([per_item[index]])
                    if run.get('exam_difficulty_policy') == GD_EXAM_POLICY_V2:
                        item['gd_anchor'] = gd_anchor(per_item[index]['tag'], f"{args.batch_id}_{index + 1:02d}")
                judged = formal_check(run, stamped_question)
                if judged:
                    item["formal"] = {key: judged.get(key) for key in ("verdict", "issues", "correct", "options", "models")}
                    item["fields"] = (["necessity_checks", "formal_ok", "formal_reason"]
                                      + (["usage_checks", "question_check"] if judged.get('ask') == 'same_structure' else [])
                                      if judged["verdict"] == "PASS"
                                      else ["先按 formal.issues 改题，重跑 --dsh-claims 再派审"])
                # 与服务器出题同一套送审前检查；有问题先改题再派审，免得审完才在 --dsh-check 被退。
                item["precheck_issues"] = precheck_issues(run, stamped_question, index, per_item, stamped_all[:-1])
                from dsh_kit import option_mention_warnings
                item["precheck_warnings"] = option_mention_warnings(stamped_question)
                items.append(item)
            fields = {"necessity_checks": "考官逐句判定，覆盖全部 claims"}
            if run.get("exam_difficulty_policy") in REFERENCE_POLICIES:
                fields["quantity_check"] = REVIEW_CHECK
            if run.get("theme_plan"):
                fields["theme_meta"] = ("每题必填：{domain, scene, actors, core_issue, argument_structure, seed_id}；"
                                        "按 theme_plan 写具体场景与核心问题，不替代 tags 考点")
            if module in {'言语理解与表达', '判断推理'}:
                fields["usage_checks"] = ("独立解析审查官（看标答）逐句判定，覆盖全部 claims；necessity_checks 可留空并引用本字段"
                                          if module == "判断推理" else "独立核查官（不看答案）逐句判定，覆盖全部 claims")
            if run.get('fill_option_policy'):
                fields['option_group_check'] = (
                    '仅逻辑填空必填：考官给 {form_ok, form_reason, competitive, closest_distractor, '
                    'contrast_reason, context_quote}；最近干扰项须为本题错项，引用题干原文至少6字说明具体取舍；'
                    '形式突出或mid/hard没有真实近项不得通过，非填空题不要求此字段')
                if run.get('verbal_quality_policy'):
                    fields['option_group_check'] += '；另须blank_checks逐空给words、kinds、parts_of_speech四项数组，逐空等长、同词性、同表达类型'
            if run.get('verbal_quality_policy') and any('语句排序' in slot['tag'] for slot in slots):
                from quiz_verbal import ORDER_AUDIT
                fields['order_checks'] = ORDER_AUDIT
            if module == '判断推理':
                fields["question_check"] = "独立解析审查官：题面条件完整、答案唯一，reason 以 PASS 开头"
            if run.get('exam_difficulty_policy') == GD_EXAM_POLICY_V2:
                from quiz_verbal import ANCHOR_RULE
                fields["difficulty_ok"] = ("考官按 items[].gd_anchor 对照判定（easy 不单独退回）：" + ANCHOR_RULE.replace("\n", ""))
                fields["formal_ok"] = ("仅带 formal 且判定 PASS 的演绎题：考官核对 formal 忠实于题面，给 formal_ok 与 formal_reason；"
                                       "演绎题免 usage_checks 与 question_check；same_structure结构题保留这两项（以 items[].fields 为准）")
            pending = [item["question"] for item in items if item["precheck_issues"]]
            from dsh_kit import build_kit, changed_since_last
            changed = changed_since_last(args.batch_id, stamped_all)
            kit = None
            if args.dsh_kit:
                cards = {slot["tag"]: run_canon_card(run, slot["tag"]) for slot in per_item}
                kit = build_kit(args.dsh_kit.resolve(), run, per_item, stamped_all, items, raw_questions, cards,
                                anchored=run.get('exam_difficulty_policy') == GD_EXAM_POLICY_V2)
            print(json.dumps({"status": "claims", "module": module, "count": total,
                              "changed_since_last": (changed if changed is not None else "首次取 claims"),
                              **({"kit": {"dir": str(args.dsh_kit.resolve()),
                                          **({"review_mode": kit["review_mode"]} if kit.get("review_mode") else {}),
                                          "tasks": [{k: t[k] for k in ("role", "group", "questions", "prompt")}
                                                    for t in kit["tasks"]],
                                          "assemble": f"python3 scripts/dsh_kit.py assemble {args.dsh_kit.resolve()}"}}
                                 if kit else {}),
                              "precheck": ({"ok": False, "fix_first": pending,
                                            "note": "先按 items[].precheck_issues 改这些题并重跑 --dsh-claims，再派审"}
                                           if pending else {"ok": True}),
                              "theme_plan": run.get("theme_plan") or [],
                              "theme_quota": run.get("theme_quota") or {},
                              "theme_topic": run.get("theme_topic"),
                              "theme_dedicated": bool(run.get("theme_dedicated")),
                              "fields": fields, "items": items}, ensure_ascii=False))
            return 0
        if args.dsh_import:
            # 闸门复核失败的残留会归档，不再占用 batch_id；是否已入库由下方数据库检查把关。
            pass
        elif not args.dsh_check and not args.resume and batch_dir.exists() and any(batch_dir.iterdir()):
            raise ValueError("批次目录已有产物，不能覆盖旧证据；请使用新的 batch_id")
        if module in SOURCE_MODULES:
            if args.resume:
                from policy_sources import require_current_sources
                require_current_sources(run['source_pack'])
            else:
                run['source_pack'] = source_pack(slots, args.sources.split(',') if args.sources else None, args.as_of)
        conn = sqlite3.connect(args.db, timeout=30)
        try:
            exists = int(
                conn.execute(
                    "SELECT COUNT(*) FROM questions WHERE batch_id=?", (args.batch_id,)
                ).fetchone()[0]
            )
        finally:
            conn.close()
        if exists:
            raise RuntimeError(f"batch_id 已入库 {exists} 题，换一个序号")
        run["history"] = load_history(args.db, module, slots, args.batch_id)
        if args.dsh_check:
            from generation_gate import verify
            with tempfile.TemporaryDirectory(prefix="dsh-check-") as tmp:
                check_dir = Path(tmp) / args.batch_id
                questions, results, log = build_dsh_review(run, args.dsh_check, source)
                quota = quantity_repeat_issues(run, questions, args.db)
                if quota:
                    raise ValueError(quota[0])
                write_batch(run, check_dir, questions, source)
                sign(check_dir, run, results, log, model_label=run.get('dsh_auditor'))
                verify(check_dir)
            print(json.dumps({"status": "checked", "batch_id": args.batch_id, "passed": len(questions),
                              "count": total, "message": f"预检通过 {len(questions)}/{total} 题，"
                              "可用同一参数改 --dsh-import 正式入库"}, ensure_ascii=False))
            return 0
        from generation_progress import report

        def tick(**kwargs):
            nonlocal tracked, finished
            if finished:
                return
            tracked = True
            if kwargs.get("status") in ("done", "failed"):
                finished = True
            report(args.batch_id, module=module, title=source, planned=total, **kwargs)

        tick(stage="准备出题", detail=f"共 {total} 题", progress=2, passed=0, status="running")
        from quiz_scope import register_slots
        register_slots(slots, args.db)
        audit_token = MODEL_AUDIT_DIR.set(batch_dir / 'model-responses')
        try:
            if args.dsh_import:
                questions, results, log = build_dsh_review(run, args.dsh_import, source, progress=tick)
                quota = quantity_repeat_issues(run, questions, args.db)
                if quota:
                    raise ValueError(quota[0])
            else:
                questions, results, log = build_batch(run, max(1, args.rounds), source, batch_dir,
                                                    progress=tick, resume=bool(args.resume))
        finally:
            MODEL_AUDIT_DIR.reset(audit_token)
        # 复核与签发之间不许有任何东西再动 questions.json，否则证据对不上题面。
        tick(stage="签收", detail=f"已过审 {len(questions)}/{total}", passed=len(questions),
             progress=92, round_no=len(log), status="running")
        if args.dsh_import:
            # DSH 先在暂存目录签收并过闸门，通过后才落到正式批次目录。
            stage_dir = args.output_dir / ".dsh-staging" / args.batch_id
            if stage_dir.exists():
                shutil.rmtree(stage_dir)
        else:
            stage_dir = batch_dir
        write_batch(run, stage_dir, questions, source)
        sign(stage_dir, run, results, log,
             model_label=run.get('dsh_auditor') if args.dsh_import else None)
        from generation_gate import verify
        tick(stage="闸门", detail="正在核验收据", passed=len(questions), progress=95, status="running")
        verify(stage_dir)
        if stage_dir != batch_dir:
            if batch_dir.exists():
                archive_dsh_residue(args.output_dir, batch_dir)
            batch_dir.parent.mkdir(parents=True, exist_ok=True)
            stage_dir.rename(batch_dir)
            try:
                stage_dir.parent.rmdir()
            except OSError:
                pass
        if args.no_import:
            imported = 0
            tick(status="done", stage="已通过", detail=f"已出题 {len(questions)} 题，未入库",
                 passed=len(questions), progress=100)
        else:
            tick(stage="入库", detail="正在写入题库", passed=len(questions), progress=97, status="running")
            imported = import_batch(batch_dir, args.db)
            if imported:
                from kaofa_variants import record_variants
                record_variants(str(args.batch_id), slots,
                                question_ids=[f"{args.batch_id}_{i + 1:02d}" for i in range(len(questions))])
                try:
                    from policy_sources import record_source_usage
                    record_source_usage([s.get('source_id') for s in slots])
                except Exception:
                    pass  # 记账失败不影响入库
                if module in SOURCE_MODULES:
                    from policy_daily_plan import record_plan
                    record_plan(args.db, run, questions)
                if run.get("theme_audit"):
                    themes.record_theme_scenes(run["theme_audit"], args.db.parent)
                    try:
                        themes.record_custom_scenes(run["theme_audit"], batch_id=str(args.batch_id))
                    except Exception as exc:  # noqa: BLE001
                        print(f"警告：库外主题场景记账失败（不影响已入库题目）：{exc}", file=sys.stderr)
            tick(status="done", stage="已入库", detail=f"已入库 {imported} 题",
                 passed=len(questions), progress=100)
        print(
            json.dumps(
                {
                    "status": "success",
                    "batch_id": args.batch_id,
                    "imported": imported,
                    "batch_dir": str(batch_dir),
                    "slots": slots,
                    "actual_difficulty_counts": {
                        tier: sum(q['difficulty'] == level for q in questions)
                        for tier, level in TIER_TO_LEVEL.items()
                    },
                    "rounds": log,
                    "seconds": round(time.monotonic() - started, 1),
                    "message": f"已{'出题' if args.no_import else '入库'} {len(questions)} 题，"
                    f"批次 {args.batch_id}，耗时 {round(time.monotonic() - started)} 秒",
                },
                ensure_ascii=False,
            )
        )
        return 0
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        if os.environ.get('QUIZ_LITE_DEBUG'):
            import traceback
            traceback.print_exc()
        if tracked and not finished:
            from generation_progress import report
            report(args.batch_id, status="failed", stage="失败", error=str(exc), detail=str(exc)[:160])
        stage_dir = args.output_dir / ".dsh-staging" / args.batch_id
        if args.dsh_import and stage_dir.exists():
            archive_dsh_residue(args.output_dir, stage_dir)
        print(
            json.dumps(
                {
                    "status": "error",
                    "batch_id": args.batch_id,
                    "batch_dir": str(batch_dir) if batch_dir is not None else None,
                    "error": str(exc)[:2000],
                    "seconds": round(time.monotonic() - started, 1),
                    "message": f"{'预检未通过' if args.dsh_check else '出题失败'}：{str(exc)[:600]}",
                },
                ensure_ascii=False,
            )
        )
        return 1
    finally:
        if scene_lock is not None:
            scene_lock.__exit__(None, None, None)


if __name__ == "__main__":
    raise SystemExit(main())
