#!/usr/bin/env python3
"""每日真题样式卷调度：判断推理 15 题、言语理解与表达 15 题、数量真题样式 15 题。

按 2024–2026 真题与五套模考调整内部轮换（不含图形推理 5 道与科学推理）：
  - 判断推理：15 题，以广东原卷题位为基线，普通翻译和结构题位轮入真假推理及论证缺陷；组合排列第2题、削弱第2题为 hard 压轴
  - 言语：逻辑填空5 + 中心理解4 + 词句理解1 + 语句填空2 + 细节1 + 标题1 + 排序1
  - 数量真题样式：数字推理5 + 数学运算10（两组各自生成后拼成一套 15 题）

与政治/常识（daily_politics_scheduler）同一机制：quiz_lite 生成入库 + ai_daily_batch_runs 记账。
Hermes 定时任务分别调用 --module 判断推理 / --module 言语理解与表达 / --module 数量关系。
"""

from __future__ import annotations

import argparse
from collections import Counter
import datetime as dt
import json
import os
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

from quantity_exam import REFERENCE as QUANTITY_REFERENCE, extension_slots, reference_slots, recent_history, tier_counts

sys.path.insert(0, str(Path(__file__).resolve().parent))

from scheduler_common import (  # noqa: E402
    DB,
    EXIT_ERROR,
    EXIT_OK,
    FileLock,
    ensure_run_schema,
    local_today,
    new_batch_id,
)
import quiz_verbal  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
LOCK_FILE = Path("/tmp/examsystem-daily-paper.lock")
OUTPUT_ROOT = ROOT / "data" / "daily-batches"
PER_ROUND_TIMEOUT = 3000
ROUNDS = 5
SERVICE_PATH = f"{Path.home() / '.local' / 'bin'}:/usr/local/bin:/usr/bin:/bin"

# 原卷位置与训练轮换分开：题量固定，细分考法按八卷证据覆盖。
PAPER_LAYOUTS = json.loads((ROOT / 'src/aiPractice/gd2026PaperLayout.json').read_text(encoding='utf-8'))
DISTRIBUTION = json.loads((ROOT / 'hermes-skills/quiz-pipeline/references/gd-exam-distribution.json').read_text(encoding='utf-8'))
ALIGNMENT_OBSERVATIONS = ROOT / 'data/manual-verbal-logic-alignment-20261104/observations'
JUDGMENT_SLOTS = [(f"判断推理-逻辑判断-{family}" + ('-单题' if family == '组合排列' else ''), 1)
                  for family in PAPER_LAYOUTS['判断推理']]
VERBAL_SLOTS = [
    ("言语理解与表达-逻辑填空-语境分析", 2),
    ("言语理解与表达-逻辑填空-词的辨析", 2),
    ("言语理解与表达-逻辑填空-成语实词综合", 1),
    *[(f"言语理解与表达-{'语句表达' if family.startswith('语句') else '片段阅读'}-{family}", 1)
      for family in PAPER_LAYOUTS['言语理解与表达'][5:]],
]
# 同一空数下可互换的命题动作。名言、精神表述等专门配额仍由日期/套序控制。
VERBAL_BATCH_FILL_ALTERNATIVES = {
    'severity-degree-match': ('tone-intensity', 'neutral-versus-evaluative', 'positive-negative-color'),
    'turn-marker-after-blank': ('turn-marker-before-blank', 'not-but-contrast', 'surface-essence-contrast'),
    'modifier-head-collocation': ('verb-object-collocation', 'subject-predicate-collocation',
                                  'policy-fixed-collocation'),
    'multi-blank-object-chain': ('policy-fixed-collocation',),
    'parallel-clause-correspondence': ('not-only-but-also-progress',),
}
PAPERS = {
    "判断推理": {"slug": "panduan", "slots": JUDGMENT_SLOTS},
    "言语理解与表达": {"slug": "yanyu", "slots": VERBAL_SLOTS},
    "数量关系": {"slug": "shuliangzt", "count": 15},
}


def _last_json(text: str) -> dict:
    for line in reversed((text or "").splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                return json.loads(line)
            except json.JSONDecodeError:
                continue
    return {}


def imported_count(conn, batch_id: str) -> int:
    try:
        return int(conn.execute(
            "SELECT COUNT(*) FROM questions WHERE batch_id=?", (batch_id,)
        ).fetchone()[0])
    except Exception:
        return 0


def already_done(conn, module: str, slug: str, day: dt.date) -> bool:
    """今天这套真题样式是否已出过。

    不能只看 (plan_date, module)：数量关系还有一套 20 题复习卷占着同一格，
    必须按 batch_id 前缀认出“今天这套真题样式”，否则真题样式那套会被误判为已出。
    """
    prefix = f"daily-{day:%Y%m%d}-{slug}-"
    required = 15 if module == '数量关系' else 1
    if conn.execute("SELECT batch_id FROM questions WHERE batch_id LIKE ? GROUP BY batch_id HAVING COUNT(*) >= ?",
                    (prefix + "%", required)).fetchone():
        return True
    row = conn.execute(
        "SELECT batch_id, status FROM ai_daily_batch_runs WHERE plan_date=? AND module=?",
        (str(day), module),
    ).fetchone()
    if not row:
        return False
    batch_id, status = str(row[0] or ""), row[1]
    if not batch_id.startswith(prefix):
        return False
    if status == "deleted":
        return True
    return module != '数量关系' and status in ("imported", "completed")


def blueprint_of(module: str, day: dt.date | None = None, *, rotation_index: int | None = None,
                 batch_rotation: bool = False) -> str:
    slots = paper_slots(module, day, rotation_index=rotation_index, batch_rotation=batch_rotation)
    return json.dumps({"slots": slots}, ensure_ascii=False)


def quantity_batch_blueprints(day: dt.date, count: int, *, start_rotation_index: int) -> list[dict]:
    """按套序规划同批数量卷，让下一套能看到本批已选考法。"""
    if type(count) is not int or count < 1:
        raise ValueError('套数须为正整数')
    if type(start_rotation_index) is not int or start_rotation_index < 0:
        raise ValueError('start_rotation_index 须为非负整数')
    history = recent_history(DB, day)
    planned_counts = Counter()
    blueprints = []
    for index in range(start_rotation_index, start_rotation_index + count):
        slots = paper_slots('数量关系', day, history=history, rotation_index=index,
                            planned_counts=planned_counts)
        blueprints.append({'slots': slots})
        for slot in slots:
            planned_counts[slot['tag']] += slot['count']
    return blueprints


def paper_slots(module: str, day: dt.date | None = None, *, history=None,
                rotation_index: int | None = None, planned_counts=None,
                batch_rotation: bool = False) -> list[dict]:
    day = day or local_today()
    offset = (day - dt.date.fromisoformat(DISTRIBUTION['start'])).days
    if rotation_index is not None:
        if type(rotation_index) is not int or rotation_index < 0:
            raise ValueError('rotation_index 须为非负整数')
        offset = rotation_index
    if module == '数量关系':
        if history is None:
            history = recent_history(DB, day)
        # 15 题卷：数推 5 = 4 真题 + 1 延伸；运算 10 = 9 真题 + 1 延伸；整卷档位配比不变。
        def _quantity(kind):
            seed = f'{day}:{kind}:{rotation_index}' if rotation_index is not None else None
            extension = extension_slots(day, kind, 1, history=history, seed=seed,
                                        planned_counts=planned_counts)
            tiers = (dict(QUANTITY_REFERENCE['tier_cycles'][kind][offset % len(QUANTITY_REFERENCE['tier_cycles'][kind])])
                     if rotation_index is not None else tier_counts(day, kind))
            # DSH整卷仍须满足原有两道压轴下限，数推无压轴时由运算承接。
            if rotation_index is not None and kind == 'math':
                sequence = QUANTITY_REFERENCE['tier_cycles']['sequence']
                missing = max(0, 2 - tiers.get('hard', 0) - sequence[offset % len(sequence)].get('hard', 0))
                tiers['hard'] += missing
                tiers['mid'] -= missing
            for slot in extension:
                tiers[slot['difficulty']] -= 1
            return reference_slots(day, kind, history=history, tiers=tiers, seed=seed,
                                   planned_counts=planned_counts) + extension

        return _quantity('sequence') + _quantity('math')
    slots = [{'tag': tag, 'count': count, 'difficulty': 'mid'} for tag, count in PAPERS[module]['slots']]
    if module == '言语理解与表达':
        # 轮换三年观察到的 1/3/1、2/2/1、3/2/0（单/双/三空），不默认只考关联词。
        blanks = DISTRIBUTION['verbal_blank_cycles'][offset % len(DISTRIBUTION['verbal_blank_cycles'])]
        fills = [
            ('词的辨析-@semantic-weight-emotion', 'severity-degree-match'),
            ('语境分析-@opposite-relation', 'double-blank-antonym-pair' if blanks[1] == 2 else 'turn-marker-after-blank'),
            ('词的辨析-@collocation-object', 'multi-blank-object-chain' if blanks[2] == 2 else 'modifier-head-collocation'),
            ('成语实词综合', 'double-blank-idioms'),
            ('语境分析-@parallel-succession', 'triple-parallel-sequence' if blanks[4] == 3 else 'parallel-clause-correspondence'),
        ]
        fill_rotation = DISTRIBUTION['verbal_fill_rotation'].get(str(offset % 6))
        if fill_rotation:
            fills[fill_rotation['slot']] = (fill_rotation['tag'], fill_rotation['variant'])
        idioms = DISTRIBUTION['fill_idiom_cycles'][offset % len(DISTRIBUTION['fill_idiom_cycles'])]
        words = {'all': '各空均填四字成语', 'some': '至少一空填四字成语，其余可为实词', 'none': '填常见实词'}
        slots = [{'tag': f'言语理解与表达-逻辑填空-{tag}', 'count': 1, 'difficulty': 'mid',
                  'kaofa_variant': variant,
                  'brief': f'恰为{n}空，{words[kind]}；允许一空定位后核对其余空，保留一次必要语境比较。'}
                 for (tag, variant), n, kind in zip(fills, blanks, idioms)] + [s for s in slots if '逻辑填空' not in s['tag']]
        if batch_rotation:
            for slot in slots[:len(fills)]:
                variant = slot['kaofa_variant']
                alternatives = VERBAL_BATCH_FILL_ALTERNATIVES.get(variant)
                if alternatives:
                    slot['kaofa_variant'] = [variant, *alternatives]
            if idioms[3] == 'some':
                slots[3]['kaofa_variant'] = ['double-blank-idioms', 'idiom-content-word-mix', 'association-and-idiom']
        for slot in slots:
            if slot['tag'].endswith('-词句理解题'):
                slot['tag'] = DISTRIBUTION['reading_cycle'][offset % len(DISTRIBUTION['reading_cycle'])]
        sizes = DISTRIBUTION.get('sentence_order_cycle') or [6]
        for k, slot in enumerate(s for s in slots if s['tag'].endswith('-语句排序题')):
            size = sizes[(offset + k) % len(sizes)]
            subject_chars = quiz_verbal.ORDER_STEM_CHARS.get(size, 220)
            slot['brief'] = (f'本题用{size}个完整句子排序，每个编号是一个完整句，句群（含设问）总字数不少于'
                             f'{subject_chars}字；正确次序不得按编号自然顺序排列。')
        quote_days = DISTRIBUTION.get('quote_fill_cycle') or [False]
        sentence_fills = [s for s in slots if s['tag'].endswith('-语句填空题')]
        if sentence_fills and quote_days[offset % len(quote_days)]:
            sentence_fills[-1]['kaofa_variant'] = 'quote-principle-insertion'
            sentence_fills[-1]['brief'] = '四项均为已核验名言古语原句，不用领导论述；按横线与前后文的论述关系择优，不考出处记忆。'
        negative_days = DISTRIBUTION.get('detail_negative_cycle') or [False]
        details = [s for s in slots if s['tag'].endswith('-细节判断题')]
        if details and negative_days[offset % len(negative_days)]:
            details[0]['brief'] = ('设问用选非：“根据这段文字，不能得出的是”“这段文字没有体现”“作者最不可能认同的是”或“下列说法不正确的是”（对标粤2027 Q25/Q28/Q29）；'
                                   '三项能由原文得出，答案项含一处偷换、边界越界或无中生有。')
        spirit_days = DISTRIBUTION.get('spirit_cycle') or [False]
        if spirit_days[offset % len(spirit_days)]:
            slot = next(s for s in slots if s['tag'].endswith('-中心理解题'))
            slot['tag'] += '-@parallel-general-specific'
            slot['kaofa_variant'] = 'spirit-slogan-match'
        agree_days = DISTRIBUTION.get('author_agree_cycle') or [False]
        if agree_days[offset % len(agree_days)]:
            slot = next(s for s in slots if s['tag'].endswith('-中心理解题') and not s.get('kaofa_variant'))
            slot['brief'] = '设问用“根据这段文字，作者最有可能认同的是”，选项为观点句，须与作者立场的对象、力度和边界一致。'
    elif module == '判断推理':
        cycle = DISTRIBUTION['strengthen_cycles'][offset % len(DISTRIBUTION['strengthen_cycles'])]
        strengthen = [s for s in slots if s['tag'].endswith('-加强题型')]
        if len(cycle) != len(strengthen):
            raise ValueError('加强轮换须逐一对应蓝图题位，不能静默丢弃考法')
        for slot, spec in zip(strengthen, cycle):
            slot['tag'] += '-@' + spec['node']
            slot['kaofa_variant'] = spec['variant']
        gaps = DISTRIBUTION.get('logic_gap_cycle') or [[]]
        for spec in gaps[offset % len(gaps)]:
            slot = next(s for s in slots if s['tag'].endswith('-' + spec['family']) and not s.get('kaofa_variant'))
            slot['tag'] += '-@' + spec['node']
            slot['kaofa_variant'] = spec['variant']
        rotation = DISTRIBUTION['logic_family_rotation'].get(str(offset % 12))
        if rotation:
            tag = '判断推理-逻辑判断-' + rotation['replace']
            slot = next(s for s in reversed(slots) if s['tag'] == tag)
            slot.update(tag='判断推理-逻辑判断-' + rotation['tag'],
                        kaofa_variant=rotation['variant'], brief=rotation['brief'])
        # 2026-11-10：每套两道压轴（组合排列第2题、削弱第2题），其余 mid。
        weaken_groups = ('weaken-causal', 'weaken-experiment', 'weaken-measure', 'weaken-gap-bridge')
        seen = Counter()
        for slot in slots:
            family = slot['tag'].split('-')[2]
            seen[family] += 1
            if family == '组合排列' and seen[family] == 2:
                slot['difficulty'] = 'hard'
                slot['tag'] = '判断推理-逻辑判断-组合排列-单题-@arr-matrix-grid'
                slot['kaofa_variant'] = 'ranking-identity-grid'
                if batch_rotation:
                    slot['kaofa_variant'] = ['ranking-identity-grid', 'three-dimension-grid', 'time-person-place-grid']
            elif family == '削弱题型' and seen[family] == 2:
                slot['difficulty'] = 'hard'
                slot['tag'] = '判断推理-逻辑判断-削弱题型-@weaken-absolute'
                slot['kaofa_variant'] = 'absolute-decision-necessary-condition'
                if batch_rotation:
                    slot['kaofa_variant'] = ['absolute-decision-necessary-condition',
                                             'absolute-decision-collaboration-gap', 'absolute-decision-longterm-cost']
            elif family == '削弱题型':
                weaken_group = weaken_groups[offset % len(weaken_groups)]
                slot['tag'] = f'判断推理-逻辑判断-削弱题型-@{weaken_group}'
                # 2027 广东真题校准：常规削弱槽轮入“拆隐藏机制前提（Q59）”与“削弱选非（Q63）”
                if weaken_group == 'weaken-causal':
                    cycle_pick = (offset // len(weaken_groups)) % 3
                    if cycle_pick == 1:
                        slot['kaofa_variant'] = 'cut-hidden-mechanism-premise'
                    elif cycle_pick == 2:
                        slot['kaofa_variant'] = 'except-causal-weaken'
    return slots


def run_quiz(module: str, batch_id: str, blueprint: str | None) -> dict:
    command = [
        sys.executable, str(ROOT / "scripts" / "quiz_lite.py"),
        "--module", module,
        "--batch-id", batch_id,
        "--rounds", str(ROUNDS),
        "--output-dir", str(OUTPUT_ROOT),
        "--db", str(DB),
    ]
    day = dt.datetime.strptime(batch_id.split('-')[1], '%Y%m%d').date()
    directory = OUTPUT_ROOT / str(day) / batch_id
    if module == '数量关系' and (directory / 'generation-input.json').exists():
        command += ['--resume', str(directory)]
    elif blueprint:
        command += ["--blueprint", blueprint]
    else:
        command += ["--count", "10"] if module == "数量关系" else ["--count", "5"]
    env = {**os.environ, "EXAM_DB": str(DB), "PATH": f"{SERVICE_PATH}:{os.environ.get('PATH', '')}"}
    started = time.monotonic()
    try:
        result = subprocess.run(
            command, cwd=ROOT, env=env, capture_output=True, text=True, encoding="utf-8",
            timeout=PER_ROUND_TIMEOUT,
        )
        outcome = _last_json(result.stdout)
        error = None
        if result.returncode != 0 or outcome.get("status") != "success":
            error = str(outcome.get("error") or (result.stderr or result.stdout or "quiz_lite 出题失败").strip())
    except subprocess.TimeoutExpired:
        error = f"出题超过 {PER_ROUND_TIMEOUT} 秒未完成，已停止"
    conn = sqlite3.connect(str(DB), timeout=30)
    try:
        imported = imported_count(conn, batch_id)
        if error is None and imported == 0:
            error = "quiz_lite 返回成功，但没有题目入库"
        if error:
            conn.execute(
                "UPDATE ai_daily_batch_runs SET status='failed', error=?, updated_at=CURRENT_TIMESTAMP WHERE batch_id=?",
                (error[-2000:], batch_id),
            )
        else:
            conn.execute(
                "UPDATE ai_daily_batch_runs SET status='imported', generated_at=CURRENT_TIMESTAMP,"
                " imported_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE batch_id=?",
                (batch_id,),
            )
        conn.commit()
    finally:
        conn.close()
    return {"imported": imported, "error": error, "elapsed_sec": round(time.monotonic() - started, 1)}


def record_alignment_observation(module: str, day: dt.date, batch_id: str) -> str:
    """前三个新日练落盘观察证据；篇幅只记录，不据此改题或改难度。"""
    from generation_gate import verify
    from quiz_verbal import gd_batch_metrics
    directory = OUTPUT_ROOT / str(day) / batch_id
    receipt = verify(directory)
    questions = json.loads((directory / 'questions.json').read_text(encoding='utf-8'))
    if len(questions) != 15 or any(q.get('category') != module for q in questions):
        raise ValueError('观察批次不是该模块完整15题')
    report = {'plan_date': str(day), 'module': module, 'batch_id': batch_id,
              'gate_ok': receipt['ok'], 'count': len(questions), 'metrics': gd_batch_metrics(questions),
              'difficulty_counts': dict(Counter(q.get('difficulty') for q in questions)),
              'necessary_premise_count': sum('@strengthen-premise' in ' '.join(q.get('tags') or []) for q in questions),
              'formal_structure_count': sum((q.get('formal') or {}).get('ask') == 'same_structure' for q in questions),
              'target_slots': paper_slots(module, day),
              'note': '实际生成批次的自动观察，重点记录考点配额、前提题、结构核验和难度；篇幅只作附带参考。已通过正常审核与闸门，不代替考场难度实测。'}
    ALIGNMENT_OBSERVATIONS.mkdir(parents=True, exist_ok=True)
    path = ALIGNMENT_OBSERVATIONS / f'{day}-{PAPERS[module]["slug"]}.json'
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    expected = [ALIGNMENT_OBSERVATIONS / f'2026-11-{n:02d}-{slug}.json'
                for n in (5, 6, 7) for slug in ('panduan', 'yanyu')]
    plan_path = ALIGNMENT_OBSERVATIONS.parent / 'alignment-plan.json'
    if plan_path.is_file() and all(p.is_file() for p in expected):
        reports = [json.loads(p.read_text(encoding='utf-8')) for p in expected]
        if all(r.get('gate_ok') is True and r.get('count') == 15 for r in reports):
            plan = json.loads(plan_path.read_text(encoding='utf-8'))
            for phase in plan['phases']:
                if phase['id'] == 'P5':
                    phase['status'] = 'complete'
                    phase['observed_reports'] = [str(p) for p in expected]
            plan['updated_at'] = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat(timespec='seconds')
            plan_path.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return str(path)


def quantity_part(day: dt.date, slots: list[dict]) -> tuple[str, int]:
    """恢复当天对应半卷；多份残留不猜，避免拼错卷或重复入库。"""
    part = '数字推理' if '数字推理' in slots[0]['tag'] else '数学运算'
    candidates = []
    for path in (OUTPUT_ROOT / str(day)).glob(f'daily-{day:%Y%m%d}-shuliangzt-*/generation-input.json'):
        run = json.loads(path.read_text(encoding='utf-8'))
        if (run.get('module') == '数量关系' and run.get('planned_count') == sum(s['count'] for s in slots)
                and run.get('slots') and all(f'-{part}-' in s['tag'] for s in run['slots'])):
            if run['batch_id'] != path.parent.name:
                raise ValueError(f'批次目录与冻结计划不一致：{path.parent}')
            candidates.append(run['batch_id'])
    if len(candidates) > 1:
        raise ValueError(f'当天{part}有多个待恢复批次，需核对：{candidates}')
    batch_id = candidates[0] if candidates else new_batch_id(day, 'shuliangzt')
    with sqlite3.connect(str(DB), timeout=30) as conn:
        count = imported_count(conn, batch_id)
    if count not in (0, sum(s['count'] for s in slots)):
        raise ValueError(f'{batch_id} 入库题量异常：{count}')
    return batch_id, count


def run_paper(module: str, day: dt.date) -> dict:
    conf = PAPERS[module]
    slug = conf["slug"]
    base = {"plan_date": str(day), "module": module}
    conn = sqlite3.connect(str(DB), timeout=30)
    try:
        ensure_run_schema(conn)
        if already_done(conn, module, slug, day):
            return {**base, "status": "skipped_imported"}
        batch_id = new_batch_id(day, slug)
        planned = sum(c for _t, c in conf['slots']) if 'slots' in conf else conf['count']
        prefix = f"daily-{day:%Y%m%d}-{slug}-"
        row = conn.execute(
            "SELECT batch_id FROM ai_daily_batch_runs WHERE plan_date=? AND module=?",
            (str(day), module),
        ).fetchone()
        foreign = bool(row and row[0] and not str(row[0]).startswith(prefix))
        if not foreign:
            conn.execute(
                """
                INSERT INTO ai_daily_batch_runs(plan_date,module,batch_id,status,planned_count,source)
                VALUES (?,?,?,'running',?,'daily-paper')
                ON CONFLICT(plan_date,module) DO UPDATE SET
                  batch_id=excluded.batch_id, status='running', error=NULL,
                  planned_count=excluded.planned_count, source=excluded.source,
                  generated_at=NULL, imported_at=NULL, updated_at=CURRENT_TIMESTAMP
                """,
                (str(day), module, batch_id, planned),
            )
            conn.commit()
        # 同一模块已被别的来源占着行（数量关系 20 题复习卷先出）时不抢，照样出这套真题样式。
    finally:
        conn.close()

    if module == "数量关系":
        # 数字推理 5 与数学运算 10 各自独立生成，随后拼成一套 15 题
        all_slots = paper_slots(module, day)
        sequence, math_slots = all_slots[:5], all_slots[5:]
        seq_id, seq_count = quantity_part(day, sequence)
        math_id, math_count = quantity_part(day, math_slots)
        with sqlite3.connect(str(DB), timeout=30) as conn:
            conn.execute(
                "UPDATE ai_daily_batch_runs SET batch_id=?, updated_at=CURRENT_TIMESTAMP WHERE batch_id=?",
                (math_id, batch_id))
        seq = {'imported': seq_count, 'error': None} if seq_count else run_quiz("数量关系", seq_id, json.dumps(
            {"slots": sequence},
            ensure_ascii=False))
        math = {'imported': math_count, 'error': None} if math_count else run_quiz("数量关系", math_id, json.dumps(
            {"slots": math_slots},
            ensure_ascii=False))
        for result, expected in ((seq, 5), (math, 10)):
            if not result['error'] and result['imported'] != expected:
                result['error'] = f"半卷入库题量不完整：{result['imported']}/{expected}"
        if not seq["error"] and not math["error"]:
            conn = sqlite3.connect(str(DB), timeout=30)
            try:
                conn.execute("UPDATE questions SET batch_id=? WHERE batch_id=?", (math_id, seq_id))
                conn.execute("UPDATE ai_daily_batch_runs SET status='imported', error=NULL,"
                             " generated_at=CURRENT_TIMESTAMP, imported_at=CURRENT_TIMESTAMP,"
                             " updated_at=CURRENT_TIMESTAMP WHERE batch_id=?", (math_id,))
                conn.commit()
            finally:
                conn.close()
            return {**base, "batch_id": math_id, "status": "imported",
                    "imported_count": seq["imported"] + math["imported"], "error": None,
                    "merged": True}
        with sqlite3.connect(str(DB), timeout=30) as conn:
            conn.execute("UPDATE ai_daily_batch_runs SET status='failed', error=?, updated_at=CURRENT_TIMESTAMP"
                         " WHERE batch_id=?", ((seq['error'] or math['error'])[-2000:], math_id))
        return {**base, "batch_id": math_id if math['error'] else seq_id, "status": "failed",
                "error": (seq["error"] or math["error"])[-2000:]}

    # 判断推理 / 言语：单一批次直接出
    batch_id = new_batch_id(day, slug)
    conn = sqlite3.connect(str(DB), timeout=30)
    conn.execute(
        "UPDATE ai_daily_batch_runs SET batch_id=?, updated_at=CURRENT_TIMESTAMP WHERE plan_date=? AND module=? AND status='running'",
        (batch_id, str(day), module),
    )
    conn.commit()
    conn.close()
    result = run_quiz(module, batch_id, blueprint_of(module, day))
    observation = {}
    if not result['error'] and dt.date(2026, 11, 5) <= day <= dt.date(2026, 11, 7):
        try:
            observation['alignment_observation'] = record_alignment_observation(module, day, batch_id)
        except (OSError, ValueError, KeyError) as exc:
            # 入库已完成，观察失败必须可见，不能假报未入库再重出一批。
            observation['observation_error'] = str(exc)
    return {**base, "batch_id": batch_id,
            "status": "failed" if result["error"] else "imported",
            "imported_count": result["imported"], "error": result["error"], **observation}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--module", choices=list(PAPERS.keys()))
    parser.add_argument("--date", type=dt.date.fromisoformat, default=local_today())
    args = parser.parse_args(argv)
    os.environ["EXAM_DB"] = str(DB)
    day = args.date
    modules = [args.module] if args.module else list(PAPERS.keys())
    try:
        with FileLock(LOCK_FILE):
            results = [run_paper(m, day) for m in modules]
            failed = [row for row in results if row["status"] == "failed" or row.get('observation_error')]
            print(json.dumps({"ok": not failed, "date": str(day), "runs": results}, ensure_ascii=False, indent=2))
            return EXIT_ERROR if failed else EXIT_OK
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return EXIT_ERROR


if __name__ == "__main__":
    raise SystemExit(main())
