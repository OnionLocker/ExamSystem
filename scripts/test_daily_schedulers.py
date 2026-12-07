#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Unit tests for weekday calendar and daily schedulers."""

from __future__ import annotations

import contextlib
import datetime as dt
import io
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import daily_batch_scheduler
import daily_paper_scheduler
import daily_plan_scheduler
import daily_politics_scheduler
import daily_review_plan
from quantity_exam import REFERENCE, daily_core, extension_pool, parent, tier_counts
from china_workday import is_workday, workday_reason
from kaodian_profile import ensure_schema
from scheduler_common import (
    DAILY_SLUG,
    MODULE_QUOTAS,
    PAUSED_DAILY_MODULES,
    REVIEW_QUOTAS,
    daily_source_for_batch,
    module_from_batch_id,
    pause_retired_modules,
    reserve_runs,
)


SNAPSHOT = {
    "as_of": "2026-09-20T04:00:00+08:00",
    "summary": {"profiles": 0},
    "recommended_targets": [],
    "weaknesses": [],
    "needs_measurement": [],
    "open_mistake_families": [],
    "compact": "test snapshot",
}


class PaperSchedulerTest(unittest.TestCase):
    def setUp(self):
        history = mock.patch.object(daily_paper_scheduler, 'recent_history', return_value=[])
        history.start()
        self.addCleanup(history.stop)

    def test_observation_plan_closes_only_after_both_modules_finish_three_days(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            plan_path = root/'alignment-plan.json'
            plan_path.write_text(json.dumps({'phases':[{'id':'P5','status':'awaiting_observation'}]}))
            for n in (5,6,7):
                for module in ('判断推理','言语理解与表达'):
                    day = dt.date(2026,11,n)
                    directory = root/str(day)/'batch';directory.mkdir(parents=True,exist_ok=True)
                    questions = [{'external_id':str(i),'category':module,'difficulty':3,
                                  'tags':['判断推理-逻辑判断-原因解释' if module == '判断推理' else f'{module}-片段阅读-中心理解题'],'stem':'原文。',
                                  'options':[{'key':k,'text':'选项'} for k in 'ABCD']} for i in range(15)]
                    (directory/'questions.json').write_text(json.dumps(questions))
                    with mock.patch.object(daily_paper_scheduler,'OUTPUT_ROOT',root), \
                            mock.patch.object(daily_paper_scheduler,'ALIGNMENT_OBSERVATIONS',root/'observations'), \
                            mock.patch('generation_gate.verify',return_value={'ok':True}):
                        daily_paper_scheduler.record_alignment_observation(module,day,'batch')
                    phase = json.loads(plan_path.read_text())['phases'][0]
                    self.assertEqual(phase['status'],'complete' if n == 7 and module == '言语理解与表达' else 'awaiting_observation')
            self.assertEqual(len(phase['observed_reports']),6)

    def test_observation_failure_preserves_successful_import_status(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp)/'test.db'
            with sqlite3.connect(db) as conn:
                conn.execute('CREATE TABLE questions(id INTEGER PRIMARY KEY,batch_id TEXT)')
            with mock.patch.object(daily_paper_scheduler, 'DB', db), \
                    mock.patch.object(daily_paper_scheduler, 'run_quiz', return_value={'imported':15,'error':None}), \
                    mock.patch.object(daily_paper_scheduler, 'record_alignment_observation', side_effect=ValueError('bad evidence')):
                result = daily_paper_scheduler.run_paper('判断推理', dt.date(2026,11,5))
            self.assertEqual(result['status'], 'imported')
            self.assertEqual(result['imported_count'], 15)
            self.assertEqual(result['observation_error'], 'bad evidence')

    def test_observation_records_three_dates_without_modifying_batch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            questions = [{'external_id': f'b_{i}', 'category': '判断推理', 'difficulty': 3,
                          'tags': ['判断推理-逻辑判断-论证结构'], 'stem': '甲推出乙。',
                          'options': [{'key':k,'text':'选项'} for k in 'ABCD']} for i in range(15)]
            for offset in range(3):
                day = dt.date(2026,11,5) + dt.timedelta(days=offset)
                directory = root/str(day)/'batch';directory.mkdir(parents=True)
                path = directory/'questions.json';path.write_text(json.dumps(questions))
                before = path.read_bytes()
                with mock.patch.object(daily_paper_scheduler, 'OUTPUT_ROOT', root), \
                        mock.patch.object(daily_paper_scheduler, 'ALIGNMENT_OBSERVATIONS', root/'observations'), \
                        mock.patch('generation_gate.verify', return_value={'ok':True}) as gate:
                    report = Path(daily_paper_scheduler.record_alignment_observation('判断推理',day,'batch'))
                gate.assert_called_once_with(directory)
                data = json.loads(report.read_text())
                self.assertEqual(data['plan_date'], str(day))
                self.assertEqual(data['metrics']['论证结构']['stem_median'], 5)
                self.assertEqual(data['difficulty_counts'], {'3':15})
                self.assertEqual(data['necessary_premise_count'], 0)
                self.assertEqual(path.read_bytes(), before)
            self.assertEqual(len(list((root/'observations').glob('*.json'))),3)

    def test_quantity_runner_uses_rotating_five_and_ten_slots(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp)/'test.db'
            with sqlite3.connect(db) as conn:
                conn.execute('CREATE TABLE questions(id INTEGER PRIMARY KEY,batch_id TEXT)')
            blueprints = []
            def generated(module, batch_id, blueprint):
                slots = json.loads(blueprint)['slots']
                blueprints.append(slots)
                return {'imported': sum(s['count'] for s in slots), 'error': None}
            with mock.patch.object(daily_paper_scheduler, 'DB', db), \
                    mock.patch.object(daily_paper_scheduler, 'OUTPUT_ROOT', Path(tmp)), \
                    mock.patch.object(daily_paper_scheduler, 'run_quiz', side_effect=generated):
                result = daily_paper_scheduler.run_paper('数量关系', dt.date(2026,11,2))
            self.assertEqual(result['status'], 'imported')
            self.assertEqual(result['imported_count'], 15)
            self.assertEqual([len(s) for s in blueprints], [5,10])
            self.assertIn('数量关系-数字推理-机械划分', [parent(s['tag']) for s in blueprints[0]])

    def test_four_weeks_keep_all_papers_and_cover_new_methods(self):
        from collections import Counter
        start = dt.date(2026, 11, 2)
        math_seen, reading_seen, seq_seen = set(), set(), set()
        history = []
        for i in range(28):
            day = start + dt.timedelta(days=i)
            for module in ('数量关系', '言语理解与表达', '判断推理'):
                slots = daily_paper_scheduler.paper_slots(module, day, history=history)
                self.assertEqual(sum(s['count'] for s in slots), 15)
                if module == '数量关系':
                    self.assertEqual(Counter(s['difficulty'] for s in slots),
                                     Counter(tier_counts(day, 'sequence')) + Counter(tier_counts(day, 'math')))
                    self.assertTrue(all('数字推理' in s['tag'] for s in slots[:5]))
                    self.assertTrue(all('数学运算' in s['tag'] for s in slots[5:]))
                    self.assertLessEqual(max(Counter(parent(s['tag']) for s in slots[5:]).values()), 3)
                    math_seen.update(parent(s['tag']) for s in slots[5:])
                    seq_seen.update(parent(s['tag']) for s in slots[:5])
                    self.assertIn('数量关系-数字推理-机械划分', [parent(s['tag']) for s in slots[:5]])
                    history.extend({'day':str(day),'tag':s['tag']} for s in slots)
                elif module == '言语理解与表达':
                    self.assertTrue(all(s['difficulty'] == 'mid' for s in slots))
                    self.assertEqual(sum(s['count'] for s in slots if '逻辑填空' in s['tag']), 5)
                    counts = Counter(s['tag'].split('-')[2] for s in slots if '逻辑填空' not in s['tag'])
                    self.assertIn(counts['语句排序题'], (1, 2))
                    self.assertIn(counts['细节判断题'], (1, 2))
                    self.assertLessEqual(counts['词句理解题'], 1)
                    self.assertTrue(all(s['tag'].endswith('-@poetry-view-match')
                                        for s in slots if '词句理解题' in s['tag']))
                    reading_seen.update(s['tag'] for s in slots if s['tag'] in daily_paper_scheduler.DISTRIBUTION['reading_cycle'])
                    reading_seen.update(s['brief'][:5] for s in slots if s['tag'].endswith('-语句排序题'))
                    reading_seen.update('quote' for s in slots if s.get('kaofa_variant') == 'quote-principle-insertion')
                    reading_seen.update('spirit' for s in slots if s.get('kaofa_variant') == 'spirit-slogan-match')
                    reading_seen.update('detail-negative' for s in slots
                                        if s['tag'].endswith('-细节判断题') and '不能得出' in str(s.get('brief')))
                    reading_seen.update('author-agree' for s in slots if '最有可能认同' in str(s.get('brief')))
                else:
                    hard = [s for s in slots if s['difficulty'] == 'hard']
                    self.assertEqual([s['tag'].split('-')[2] for s in hard], ['组合排列', '削弱题型'])
                    self.assertEqual({s['kaofa_variant'] for s in hard},
                                     {'ranking-identity-grid', 'absolute-decision-necessary-condition'})
                    self.assertTrue(all(s['difficulty'] == 'mid' for s in slots if s not in hard))
                    counts = Counter(s['tag'].split('-')[2] for s in slots)
                    self.assertEqual(counts['加强题型'], 3)
                    self.assertEqual(counts['原因解释'], 3)
                    self.assertEqual(counts['论证结构'] + counts['论证缺陷'], 3)
                    self.assertEqual(counts['组合排列'], 2)
                    self.assertEqual(counts['翻译推理'] + counts['真假推理'], 2)
                    self.assertEqual(counts['削弱题型'], 2)
                    gaps = {'linear-seat-position', 'add-condition-must', 'add-premise-derive'}
                    self.assertEqual(len([s for s in slots if s.get('kaofa_variant') in gaps]), 1)
                    gaps |= {'cannot-explain-except', 'impossible-option-substitution'}
                    reading_seen.update(s['kaofa_variant'] for s in slots if s.get('kaofa_variant') in gaps)
        self.assertEqual(seq_seen, {parent(r['tag']) for r in REFERENCE['references'] if '-数字推理-' in r['tag']}
                         | {parent(e['tag']) for e in REFERENCE.get('extensions', []) if '-数字推理-' in e['tag']})
        self.assertEqual(reading_seen, set(daily_paper_scheduler.DISTRIBUTION['reading_cycle'])
                         | {'本题用4个', '本题用6个', 'quote',
                            'linear-seat-position', 'add-condition-must', 'add-premise-derive',
                            'cannot-explain-except', 'impossible-option-substitution',
                            'spirit', 'detail-negative', 'author-agree'})
        self.assertEqual(math_seen, {parent(r['tag']) for r in REFERENCE['references'] if '-数学运算-' in r['tag']}
                         | {parent(e['tag']) for e in REFERENCE.get('extensions', []) if '-数学运算-' in e['tag']})

    def test_three_day_internal_quotas_survive_leaf_and_variant_resolution(self):
        from collections import Counter
        from kaofa_variants import assign_variants, load_catalog, variants_for
        start = dt.date(2026, 11, 2)
        premise_count = 0
        with tempfile.TemporaryDirectory() as tmp:
            for i in range(3):
                day = start + dt.timedelta(days=i)
                for module in ('言语理解与表达', '判断推理'):
                    slots = daily_paper_scheduler.paper_slots(module, day)
                    for slot in slots:
                        if slot.get('kaofa_variant'):
                            self.assertIn(slot['kaofa_variant'], [v['id'] for v in variants_for(slot['tag'], load_catalog())])
                    resolved = assign_variants(module, slots, seed=str(day), ledger=Path(tmp)/'empty', boost={})
                    self.assertEqual(sum(s['count'] for s in resolved), 15)
                    hard = [s for s in resolved if s['difficulty'] == 'hard']
                    if module == '判断推理':
                        self.assertEqual([s['tag'].split('-')[2] for s in hard], ['组合排列', '削弱题型'])
                        self.assertTrue(all(s['difficulty'] == 'mid' for s in resolved if s not in hard))
                    else:
                        self.assertTrue(all(s['difficulty'] == 'mid' for s in resolved))
                    if module == '言语理解与表达':
                        blanks = [int(re.search(r'恰为(\d)空', s['brief'])[1])
                                  for s in resolved if '逻辑填空' in s['tag']]
                        self.assertEqual(Counter(blanks), [Counter({1:1,2:3,3:1}), Counter({1:2,2:2,3:1}), Counter({1:3,2:2})][i])
                        self.assertFalse(any('connective-logic' in s['tag'] or 'poetry-scene-match' in s['tag'] for s in resolved))
                    else:
                        premise_count += sum(s['count'] for s in resolved if '@strengthen-premise' in s['tag'])
            self.assertEqual(premise_count, 5)

    def test_same_day_rotation_changes_content_and_keeps_paper_sizes(self):
        from collections import Counter
        day = dt.date(2026, 11, 13)
        support, sequence_hard, signatures = set(), [], []
        for index in range(3):
            logic = daily_paper_scheduler.paper_slots('判断推理', day, rotation_index=index)
            signatures.append([(s['tag'], s.get('kaofa_variant')) for s in logic])
            support.update(s.get('kaofa_variant') for s in logic if '加强题型' in s['tag'])
            self.assertEqual(sum(s['count'] for s in logic), 15)
            math = daily_paper_scheduler.paper_slots('数量关系', day, history=[], rotation_index=index)
            self.assertEqual(len(math), 15)
            counts = Counter(s['difficulty'] for s in math)
            self.assertGreaterEqual(counts['hard'], 2)
            self.assertGreaterEqual(counts['mid'], 6)
            self.assertLessEqual(counts['easy'], 7)
            sequence_hard.append(sum(s['difficulty'] == 'hard' for s in math[:5]))
        self.assertEqual(len({str(s) for s in signatures}), 3)
        self.assertTrue({'mechanism-support', 'except-causal-support', 'means-goal-bridge',
                         'single-variable-control'} <= support)
        self.assertEqual(sequence_hard, [1, 0, 0])
        blueprint = json.loads(daily_paper_scheduler.blueprint_of('判断推理', day, rotation_index=1))
        self.assertEqual(blueprint['slots'], daily_paper_scheduler.paper_slots('判断推理', day, rotation_index=1))

    def test_batch_text_blueprints_offer_compatible_variants_with_same_quotas(self):
        from kaofa_variants import load_catalog, resolve_variants, variants_for

        day = dt.date(2026, 11, 13)
        catalog = load_catalog()
        for module in ('言语理解与表达', '判断推理'):
            for index in range(12):
                single = daily_paper_scheduler.paper_slots(module, day, rotation_index=index)
                batch = json.loads(daily_paper_scheduler.blueprint_of(
                    module, day, rotation_index=index, batch_rotation=True))['slots']
                self.assertEqual(len(batch), len(single))
                for original, slot in zip(single, batch):
                    self.assertEqual({k: v for k, v in slot.items() if k != 'kaofa_variant'},
                                     {k: v for k, v in original.items() if k != 'kaofa_variant'})
                    choices = slot.get('kaofa_variant')
                    if choices:
                        variants = resolve_variants(slot['tag'], choices, variants_for(slot['tag'], catalog))
                        if slot['difficulty'] == 'hard':
                            self.assertGreater(len(variants), 1)
                            self.assertTrue(all(v['level'] == 3 for v in variants))

    def test_daily_and_batch_start_new_text_coverage_cycles(self):
        from collections import Counter

        start = dt.date.fromisoformat(daily_paper_scheduler.DISTRIBUTION['start'])
        for daily in (True, False):
            counts = Counter()
            for index in range(12):
                for module in ('言语理解与表达', '判断推理'):
                    slots = daily_paper_scheduler.paper_slots(
                        module, start + dt.timedelta(days=index) if daily else start,
                        rotation_index=None if daily else index, batch_rotation=not daily)
                    for slot in slots:
                        tag = slot['tag']
                        if 'explanation-relation' in tag:
                            counts['解释对应'] += 1
                            self.assertIn('恰为2空，各空均填四字成语', slot['brief'])
                        if 'morpheme-emphasis' in tag:
                            counts['语素侧重'] += 1
                            self.assertIn('恰为1空，填常见实词', slot['brief'])
                        if '真假推理' in tag:
                            counts[slot['kaofa_variant']] += 1
                            if slot['kaofa_variant'] == 'mixed-truth-count':
                                self.assertIn('两真两假', slot['brief'])
                        if '论证缺陷' in tag:
                            counts['论证缺陷'] += 1
                            self.assertIn('直接辨认', slot['brief'])
                        variant = slot.get('kaofa_variant')
                        if isinstance(variant, str) and variant in {
                            'short-fallacy-pattern',
                            'conjunction-contrapositive-demorgan',
                            'contrapositive-then-add-premise',
                        }:
                            counts[variant] += 1
            self.assertEqual(counts, {'解释对应': 4, '语素侧重': 2, 'compound-two-truths-sub': 2,
                                      'mixed-truth-count': 1, 'assume-speaker-truth': 1,
                                      'short-fallacy-pattern': 1, 'conjunction-contrapositive-demorgan': 1,
                                      'contrapositive-then-add-premise': 1, '论证缺陷': 1})

    def test_rotation_index_rejects_invalid_values(self):
        for value in [-1, 1.5, True]:
            with self.subTest(value=value), self.assertRaises(ValueError):
                daily_paper_scheduler.paper_slots('判断推理', dt.date(2026, 11, 13), rotation_index=value)

    def test_quantity_batch_rotates_frozen_slots_before_import(self):
        from collections import Counter

        day = dt.date(2026, 11, 13)
        with mock.patch.object(daily_paper_scheduler, 'recent_history', return_value=[]) as history:
            batch = daily_paper_scheduler.quantity_batch_blueprints(day, 12, start_rotation_index=0)
        history.assert_called_once_with(daily_paper_scheduler.DB, day)
        standalone = [daily_paper_scheduler.paper_slots('数量关系', day, history=[], rotation_index=i)
                      for i in range(12)]
        self.assertEqual(len(batch), len(standalone))
        self.assertEqual(batch[0]['slots'], standalone[0])
        extension_tags = []
        for blueprint, previous in zip(batch, standalone):
            slots = blueprint['slots']
            for kind, part, baseline in (('sequence', slots[:5], previous[:5]),
                                         ('math', slots[5:], previous[5:])):
                self.assertEqual(Counter(s['difficulty'] for s in part),
                                 Counter(s['difficulty'] for s in baseline))
                self.assertTrue(daily_core(kind == 'sequence') <= {parent(s['tag']) for s in part})
                extension = [s['tag'] for s in part if s.get('extension')]
                self.assertEqual(len(extension), 1)
                if kind == 'math':
                    self.assertGreaterEqual(sum(parent(s['tag']) in daily_core() for s in part), 6)
                    extension_tags.extend(extension)
        self.assertEqual(set(extension_tags[:len(extension_pool('math'))]),
                         {s['tag'] for s in extension_pool('math')})
        self.assertNotEqual(extension_tags[0], extension_tags[1])

        def regular_tags(slots):
            return {s['tag'] for s in slots if not s.get('extension')}

        shared = regular_tags(batch[0]['slots']) & regular_tags(batch[1]['slots'])
        self.assertLess(len(shared), len(regular_tags(standalone[0]) & regular_tags(standalone[1])))

    def test_review_row_does_not_block_paper_set(self):
        conn = sqlite3.connect(":memory:")
        conn.executescript("""
            CREATE TABLE ai_daily_batch_runs (
                plan_date TEXT NOT NULL, module TEXT NOT NULL, batch_id TEXT, status TEXT NOT NULL,
                UNIQUE (plan_date, module));
            CREATE TABLE questions (id INTEGER PRIMARY KEY, batch_id TEXT);
        """)
        day = dt.date(2026, 10, 27)
        conn.execute(
            "INSERT INTO ai_daily_batch_runs(plan_date,module,batch_id,status) VALUES (?,?,?,?)",
            ("2026-10-27", "数量关系", "daily-20261027-shuliang-aaa", "imported"),
        )
        # 20 题复习卷占着模块行，不能把真题样式那套误判成“今天已出”
        self.assertFalse(daily_paper_scheduler.already_done(conn, "数量关系", "shuliangzt", day))
        conn.executemany("INSERT INTO questions(batch_id) VALUES (?)", [("daily-20261027-shuliangzt-bbb",)] * 5)
        self.assertFalse(daily_paper_scheduler.already_done(conn, "数量关系", "shuliangzt", day))
        conn.executemany("INSERT INTO questions(batch_id) VALUES (?)", [("daily-20261027-shuliangzt-bbb",)] * 10)
        self.assertTrue(daily_paper_scheduler.already_done(conn, "数量关系", "shuliangzt", day))

    def test_quantity_recovery_reuses_parts_and_merges_only_complete_paper(self):
        for math_count in (0, 10):
            with self.subTest(math_count=math_count), tempfile.TemporaryDirectory() as tmp:
                root, day = Path(tmp), dt.date(2026, 11, 3)
                db = root / 'test.db'
                seq_id, math_id = (f'daily-20261103-shuliangzt-{part}' for part in ('seq', 'math'))
                slots = daily_paper_scheduler.paper_slots('数量关系', day)
                for bid, part in ((seq_id, slots[:5]), (math_id, slots[5:])):
                    directory = root / str(day) / bid
                    directory.mkdir(parents=True)
                    (directory / 'generation-input.json').write_text(json.dumps({
                        'batch_id': bid, 'module': '数量关系', 'planned_count': len(part), 'slots': part}))
                with sqlite3.connect(db) as conn:
                    conn.execute('CREATE TABLE questions(id INTEGER PRIMARY KEY,batch_id TEXT)')
                    conn.executemany('INSERT INTO questions(batch_id) VALUES (?)', [(seq_id,)] * 5 + [(math_id,)] * math_count)
                    daily_paper_scheduler.ensure_run_schema(conn)
                    conn.execute("INSERT INTO ai_daily_batch_runs(plan_date,module,batch_id,status,planned_count,source)"
                                 " VALUES (?, '数量关系', ?, 'failed', 15, 'daily-paper')", (str(day), math_id))

                def generate(module, bid, blueprint):
                    self.assertEqual(bid, math_id)
                    with sqlite3.connect(db) as conn:
                        conn.executemany('INSERT INTO questions(batch_id) VALUES (?)', [(bid,)] * 10)
                    return {'imported': 10, 'error': None}

                with mock.patch.object(daily_paper_scheduler, 'DB', db), \
                        mock.patch.object(daily_paper_scheduler, 'OUTPUT_ROOT', root), \
                        mock.patch.object(daily_paper_scheduler, 'run_quiz', side_effect=generate) as runner:
                    result = daily_paper_scheduler.run_paper('数量关系', day)
                    again = daily_paper_scheduler.run_paper('数量关系', day)
                self.assertEqual(result['imported_count'], 15)
                self.assertEqual(again['status'], 'skipped_imported')
                self.assertEqual(runner.call_count, 0 if math_count else 1)
                with sqlite3.connect(db) as conn:
                    self.assertEqual(conn.execute('SELECT batch_id, COUNT(*) FROM questions GROUP BY batch_id').fetchall(), [(math_id, 15)])
                    self.assertEqual(conn.execute('SELECT status,error FROM ai_daily_batch_runs').fetchall(), [('imported', None)])

    def test_quantity_run_quiz_uses_resume_without_new_blueprint(self):
        with tempfile.TemporaryDirectory() as tmp:
            root, bid = Path(tmp), 'daily-20261103-shuliangzt-math'
            directory = root / '2026-11-03' / bid
            directory.mkdir(parents=True)
            (directory / 'generation-input.json').write_text('{}')
            db = root / 'test.db'
            with sqlite3.connect(db) as conn:
                conn.execute('CREATE TABLE questions(id INTEGER PRIMARY KEY,batch_id TEXT)')
                daily_paper_scheduler.ensure_run_schema(conn)
            result = subprocess.CompletedProcess([], 1, '{"error":"test failure"}', '')
            with mock.patch.object(daily_paper_scheduler, 'DB', db), \
                    mock.patch.object(daily_paper_scheduler, 'OUTPUT_ROOT', root), \
                    mock.patch.object(daily_paper_scheduler.subprocess, 'run', return_value=result) as runner:
                daily_paper_scheduler.run_quiz('数量关系', bid, '{"slots":[]}')
            command = runner.call_args.args[0]
            self.assertEqual(command[command.index('--resume') + 1], str(directory))
            self.assertNotIn('--blueprint', command)
            self.assertNotIn('--count', command)

    def test_quantity_partial_import_does_not_report_complete(self):
        with tempfile.TemporaryDirectory() as tmp:
            root, day = Path(tmp), dt.date(2026, 11, 3)
            db = root / 'test.db'
            with sqlite3.connect(db) as conn:
                conn.execute('CREATE TABLE questions(id INTEGER PRIMARY KEY,batch_id TEXT)')
            with mock.patch.object(daily_paper_scheduler, 'DB', db), \
                    mock.patch.object(daily_paper_scheduler, 'OUTPUT_ROOT', root), \
                    mock.patch.object(daily_paper_scheduler, 'run_quiz', side_effect=[
                        {'imported': 5, 'error': None}, {'imported': 9, 'error': None}]):
                result = daily_paper_scheduler.run_paper('数量关系', day)
            self.assertEqual(result['status'], 'failed')
            self.assertIn('9/10', result['error'])
            with sqlite3.connect(db) as conn:
                self.assertEqual(conn.execute('SELECT status FROM ai_daily_batch_runs').fetchone(), ('failed',))


class WorkdayCalendarTest(unittest.TestCase):
    def test_national_day_is_holiday(self):
        self.assertFalse(is_workday(dt.date(2026, 10, 1)))
        self.assertEqual(
            workday_reason(dt.date(2026, 10, 1))[1], "statutory_holiday"
        )

    def test_regular_weekend_is_skipped(self):
        self.assertFalse(is_workday(dt.date(2026, 8, 29)))
        self.assertEqual(workday_reason(dt.date(2026, 8, 29))[1], "weekend")

    def test_makeup_weekend_is_workday(self):
        self.assertTrue(is_workday(dt.date(2026, 9, 20)))
        self.assertEqual(
            workday_reason(dt.date(2026, 9, 20))[1], "makeup_workday"
        )


class SchedulerTest(unittest.TestCase):
    def test_daily_placeholder_reservation_is_stopped(self):
        conn = sqlite3.connect(":memory:")
        first = reserve_runs(conn, dt.date(2026, 9, 20))
        second = reserve_runs(conn, dt.date(2026, 9, 20))
        self.assertEqual(MODULE_QUOTAS, ())
        self.assertEqual(first, [])
        self.assertEqual(second, [])
        self.assertEqual(
            conn.execute("SELECT COUNT(*) FROM ai_daily_batch_runs").fetchone()[0],
            0,
        )
        self.assertNotIn("图形题目", {module for module, _slug, _count in MODULE_QUOTAS})
        self.assertEqual(DAILY_SLUG["tuxing"], "图形题目")
        # 只剩数量关系的每日复习卷；它不走占位，也不能被“停用模块”暂停
        self.assertEqual(REVIEW_QUOTAS, (("数量关系", "shuliang", 20),))
        self.assertNotIn("数量关系", PAUSED_DAILY_MODULES)
        conn.close()


class PoliticsPreflightTest(unittest.TestCase):
    def test_merge_preserves_specific_common_question_plan(self):
        from policy_daily_plan import record_plan
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'exam.db'
            with sqlite3.connect(path) as conn:
                conn.executescript('CREATE TABLE questions(batch_id TEXT); '
                                   'CREATE TABLE ai_daily_batch_runs(batch_id TEXT, updated_at TEXT);')
                for batch in ('zz', 'cs'):
                    conn.execute('INSERT INTO questions VALUES(?)', (batch,))
                    conn.execute('INSERT INTO ai_daily_batch_runs(batch_id) VALUES(?)', (batch,))
            for module, batch in (('政治理论', 'zz'), ('常识判断', 'cs')):
                record_plan(path, {'module': module, 'batch_id': batch, 'slots': [
                    {'tag': module + '-时事政治-重要文件', 'count': 1, 'source_id': batch,
                     'policy_point': {'id': batch + ':p1', 'title': '原文考点', 'role': 'coverage',
                                      'reason': '补充覆盖'}}]}, [{'external_id': batch + '_01'}])
            results = [{'module': module, 'batch_id': batch, 'status': 'imported', 'planned_count': 1}
                       for module, batch in (('政治理论', 'zz'), ('常识判断', 'cs'))]
            with mock.patch.object(daily_politics_scheduler, 'DB', path):
                daily_politics_scheduler.merge_into_single_paper(results)
            with sqlite3.connect(path) as conn:
                raw, = conn.execute('SELECT plan_json FROM daily_review_plans WHERE batch_id="zz"').fetchone()
                self.assertEqual({q['external_id'] for q in json.loads(raw)['questions']}, {'zz_01', 'cs_01'})
                self.assertEqual(conn.execute('SELECT DISTINCT batch_id FROM questions').fetchall(), [('zz',)])

    def test_missing_source_coverage_is_saved_to_daily_status(self):
        with tempfile.TemporaryDirectory() as temp:
            db = Path(temp) / "exam.db"
            day = dt.date(2026, 10, 28)
            slot = {"tag": "政治理论-时事政治-重要文件-@topic", "count": 1, "difficulty": "auto"}
            with (
                mock.patch.object(daily_politics_scheduler, "DB", db),
                mock.patch.object(daily_politics_scheduler, "resolve_generation_slots", return_value=[slot]),
                mock.patch.object(daily_politics_scheduler, "ensure_selected_sources_current",
                                  return_value=["缺少能覆盖此考点的有效原文：" + slot["tag"]]),
                mock.patch("policy_quiz.module_slots", return_value=[slot]),
            ):
                result = daily_politics_scheduler.run_politics_round("政治理论", "zhengzhi", 1, day)
            self.assertEqual(result["status"], "failed")
            self.assertIn("@topic", result["error"])
            conn = sqlite3.connect(db)
            row = conn.execute("SELECT status,error FROM ai_daily_batch_runs").fetchone()
            conn.close()
            self.assertEqual(row[0], "failed")
            self.assertIn("@topic", row[1])

    def test_leftover_scheduled_runs_are_paused_not_recreated(self):
        conn = sqlite3.connect(":memory:")
        reserve_runs(conn, dt.date(2026, 9, 21))
        conn.execute(
            """
            INSERT INTO ai_daily_batch_runs(
              plan_date,module,batch_id,status,planned_count,source
            ) VALUES (?,?,?,?,?,?)
            """,
            (
                "2026-09-21",
                "判断推理",
                "daily-20260921-panduan-old",
                "scheduled",
                20,
                "daily-scheduler",
            ),
        )
        conn.commit()
        rows = reserve_runs(conn, dt.date(2026, 9, 21))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["status"], "paused")
        self.assertEqual(
            conn.execute("SELECT COUNT(*) FROM ai_daily_batch_runs").fetchone()[0],
            1,
        )
        conn.close()

    def test_scheduled_yanyu_is_paused_not_regenerated(self):
        conn = sqlite3.connect(":memory:")
        reserve_runs(conn, dt.date(2026, 9, 21))
        conn.execute(
            """
            INSERT INTO ai_daily_batch_runs(
              plan_date,module,batch_id,status,planned_count,source
            ) VALUES (?,?,?,?,?,?)
            """,
            (
                "2026-09-21",
                "言语理解与表达",
                "daily-20260921-yanyu-old",
                "scheduled",
                15,
                "daily-scheduler",
            ),
        )
        conn.commit()
        self.assertEqual(pause_retired_modules(conn, dt.date(2026, 9, 21)), 1)
        row = conn.execute(
            "SELECT status, error FROM ai_daily_batch_runs WHERE module=?",
            ("言语理解与表达",),
        ).fetchone()
        self.assertEqual(row[0], "paused")
        self.assertIn("已停", row[1])
        conn.execute(
            """
            INSERT INTO ai_daily_batch_runs(
              plan_date,module,batch_id,status,planned_count,source
            ) VALUES (?,?,?,?,?,?)
            """,
            (
                "2026-09-21",
                "科学推理",
                "daily-20260921-kepui-old",
                "scheduled",
                5,
                "daily-scheduler",
            ),
        )
        conn.commit()
        self.assertEqual(pause_retired_modules(conn, dt.date(2026, 9, 21)), 1)
        kepui = conn.execute(
            "SELECT status FROM ai_daily_batch_runs WHERE module=?",
            ("科学推理",),
        ).fetchone()
        self.assertEqual(kepui[0], "paused")
        conn.close()

    def test_tuxing_slug_names_without_generation_quota(self):
        batch_id = "daily-20260910-tuxing-abc123"
        self.assertEqual(module_from_batch_id(batch_id), "图形题目")
        self.assertEqual(
            daily_source_for_batch(batch_id, "判断推理"),
            "广东省考行测-图形题目-20260910",
        )
        self.assertEqual(
            daily_source_for_batch("daily-20260909-yanyu-zzzz", ""),
            "广东省考行测-言语理解与表达-20260909",
        )

    def test_batch_dry_run_never_calls_subprocess(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with (
                mock.patch.object(daily_batch_scheduler.subprocess, "run") as run,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                code = daily_batch_scheduler.main(
                    [
                        "--date",
                        "2026-09-20",
                        "--db",
                        str(root / "exam.db"),
                        "--lock-file",
                        str(root / "batch.lock"),
                        "--dry-run",
                    ]
                )
            self.assertEqual(code, 0)
            run.assert_not_called()
            conn = sqlite3.connect(root / "exam.db")
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute("SELECT * FROM ai_daily_batch_runs").fetchall()
            conn.close()

    def test_plan_dry_run_never_calls_subprocess_or_reserves_rows(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with (
                mock.patch.object(
                    daily_plan_scheduler, "load_snapshot", return_value=SNAPSHOT
                ),
                mock.patch.object(daily_plan_scheduler.subprocess, "run") as run,
                contextlib.redirect_stdout(io.StringIO()),
            ):
                code = daily_plan_scheduler.main(
                    [
                        "--date",
                        "2026-09-20",
                        "--db",
                        str(root / "exam.db"),
                        "--lock-file",
                        str(root / "plan.lock"),
                        "--dry-run",
                    ]
                )
            self.assertEqual(code, 0)
            run.assert_not_called()
            conn = sqlite3.connect(root / "exam.db")
            with self.assertRaises(sqlite3.OperationalError):
                conn.execute("SELECT * FROM ai_daily_batch_runs").fetchall()
            conn.close()

    def test_wait_unlocked_can_be_disabled(self):
        daily_plan_scheduler.wait_unlocked(Path("/tmp/missing.lock"), 0)


REVIEW_DAY = dt.date(2026, 10, 16)
MATH = "数量关系-数学运算-"


def stub_leaves(module, tags):
    """测试不读知识点目录，只提供当前真题考法。"""
    table = {tag: [{'tag': t, 'title': t.rsplit('-@', 1)[-1]} for t in sorted({
        r['tag'] for r in REFERENCE['references'] if parent(r['tag']) == tag})] for tag in tags}
    return table, {leaf["tag"]: leaf["tag"] for items in table.values() for leaf in items}


def seed_review_db(path: Path) -> None:
    conn = sqlite3.connect(path)
    ensure_schema(conn)
    conn.executescript(
        """
        CREATE TABLE questions (id INTEGER PRIMARY KEY, batch_id TEXT, tags TEXT, category TEXT, sub_category TEXT);
        CREATE TABLE practice_answers (id INTEGER PRIMARY KEY, session_id INTEGER, question_id INTEGER,
          user_answer TEXT, is_correct INTEGER, time_spent_sec INTEGER, answered_at TEXT);
        """
    )
    names = ("工程问题", "行程问题", "几何问题", "概率问题", "最值问题", "容斥原理问题", "溶液问题", "年龄问题")
    for index, name in enumerate(names):
        for n in range(6):
            qid = conn.execute(
                "INSERT INTO questions(tags, category, sub_category) VALUES (?,?,?)",
                (json.dumps([f"{MATH}{name}-@a"], ensure_ascii=False), "数量关系", "数学运算"),
            ).lastrowid
            conn.execute(
                "INSERT INTO practice_answers(session_id, question_id, user_answer, is_correct, time_spent_sec, answered_at)"
                " VALUES (?,?,?,?,?,?)",
                (1, qid, "A", int(n % 3 != 0), 150, f"{REVIEW_DAY - dt.timedelta(days=3 + index)} 04:00:00"),
            )
    conn.commit()
    conn.close()


class FakeQuizLite:
    """替身 quiz_lite：按 blueprint 把题写进 questions，或者按要求失败、超时。"""

    def __init__(self, db: Path, fail: bool = False, timeout: bool = False):
        self.db, self.fail, self.timeout, self.calls = db, fail, timeout, []

    def __call__(self, command, **kwargs):
        self.calls.append(command)
        if self.timeout:
            raise subprocess.TimeoutExpired(command, kwargs.get("timeout"))
        if self.fail:
            return subprocess.CompletedProcess(
                command, 1, json.dumps({"status": "error", "error": "5 轮后仍有 1 道不合格"}, ensure_ascii=False), ""
            )
        batch_id = command[command.index("--batch-id") + 1]
        slots = json.loads(command[command.index("--blueprint") + 1])["slots"]
        conn = sqlite3.connect(self.db)
        conn.executemany(
            "INSERT INTO questions(batch_id, tags, category, sub_category) VALUES (?,?,?,?)",
            [(batch_id, json.dumps([slot["tag"]], ensure_ascii=False), "数量关系", "数学运算") for slot in slots],
        )
        conn.commit()
        conn.close()
        return subprocess.CompletedProcess(command, 0, "进度\n" + json.dumps({"status": "success"}), "")


class ReviewSchedulerTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.db = self.root / "exam.db"
        seed_review_db(self.db)
        real = daily_review_plan.build_plan
        self.patch = mock.patch.object(
            daily_batch_scheduler, "build_plan",
            lambda conn, module, day: real(conn, module, day, leaves_loader=stub_leaves),
        )
        self.patch.start()
        self.env = mock.patch.dict(os.environ, {"EXAM_DB": str(self.db)})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.patch.stop()
        self.temp.cleanup()

    def run_scheduler(self, fake, *extra, day=REVIEW_DAY):
        out = io.StringIO()
        with (
            mock.patch.object(daily_batch_scheduler.subprocess, "run", side_effect=fake),
            contextlib.redirect_stdout(out),
        ):
            code = daily_batch_scheduler.main(
                ["--date", str(day), "--db", str(self.db), "--lock-file", str(self.root / "batch.lock"),
                 "--output-root", str(self.root / "batches"), *extra]
            )
        return code, json.loads(out.getvalue())

    def rows(self, sql, *params):
        conn = sqlite3.connect(self.db)
        try:
            return conn.execute(sql, params).fetchall()
        finally:
            conn.close()

    def answer_one(self, batch_id):
        conn = sqlite3.connect(self.db)
        qid = conn.execute("SELECT id FROM questions WHERE batch_id=? LIMIT 1", (batch_id,)).fetchone()[0]
        conn.execute(
            "INSERT INTO practice_answers(session_id, question_id, user_answer, is_correct, time_spent_sec, answered_at)"
            " VALUES (9, ?, 'A', 1, 80, datetime('now'))",
            (qid,),
        )
        conn.commit()
        conn.close()

    def test_sunday_set_goes_through_quiz_lite(self):
        fake = FakeQuizLite(self.db)
        sunday = dt.date(2026, 10, 18)
        code, out = self.run_scheduler(fake, day=sunday)
        self.assertEqual(code, 0)
        run = out["runs"][0]
        self.assertEqual(run["status"], "imported")
        self.assertTrue(run["batch_id"].startswith("daily-20261018-shuliang-"))
        command = fake.calls[0]
        self.assertTrue(command[1].endswith("quiz_lite.py"))
        self.assertEqual(command[command.index("--module") + 1], "数量关系")
        self.assertEqual(command[command.index("--rounds") + 1], "5")
        slots = json.loads(command[command.index("--blueprint") + 1])["slots"]
        self.assertEqual(len(slots), 20)
        self.assertTrue(all(slot["tag"].startswith(MATH) for slot in slots))
        self.assertEqual(
            self.rows("SELECT status, source FROM ai_daily_batch_runs WHERE batch_id=?", run["batch_id"]),
            [("imported", "daily-review")],
        )
        stored = self.rows("SELECT plan_date, plan_json FROM daily_review_plans WHERE batch_id=?", run["batch_id"])
        self.assertEqual(stored[0][0], "2026-10-18")
        self.assertEqual(json.loads(stored[0][1])["slots"], slots)
        # 06:30 那次补跑：今天已经有了，什么都不做
        code, out = self.run_scheduler(fake, day=sunday)
        self.assertEqual((code, out["runs"][0]["status"]), (0, "skipped_imported"))
        self.assertEqual(len(fake.calls), 1)

    def test_untouched_previous_set_blocks_the_next_one(self):
        fake = FakeQuizLite(self.db)
        _code, out = self.run_scheduler(fake)
        first = out["runs"][0]["batch_id"]
        _code, out = self.run_scheduler(fake, day=REVIEW_DAY + dt.timedelta(days=1))
        self.assertEqual(out["runs"][0]["status"], "skipped_untouched")
        self.assertEqual(out["runs"][0]["batch_id"], first)
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual(self.rows("SELECT COUNT(*) FROM ai_daily_batch_runs WHERE plan_date='2026-10-17'"), [(0,)])
        # 动过一题就照常出
        self.answer_one(first)
        _code, out = self.run_scheduler(fake, day=REVIEW_DAY + dt.timedelta(days=1))
        self.assertEqual(out["runs"][0]["status"], "imported")
        # 又一套没动；--force 照出
        _code, out = self.run_scheduler(fake, day=REVIEW_DAY + dt.timedelta(days=2))
        self.assertEqual(out["runs"][0]["status"], "skipped_untouched")
        _code, out = self.run_scheduler(fake, "--force", day=REVIEW_DAY + dt.timedelta(days=2))
        self.assertEqual(out["runs"][0]["status"], "imported")
        self.assertEqual(len(fake.calls), 3)

    def test_failure_is_recorded_and_retry_uses_a_new_batch_id(self):
        code, out = self.run_scheduler(FakeQuizLite(self.db, fail=True))
        self.assertEqual(code, 1)
        failed = out["runs"][0]
        self.assertEqual(failed["status"], "failed")
        self.assertIn("不合格", failed["error"])
        self.assertEqual(self.rows("SELECT status FROM ai_daily_batch_runs WHERE batch_id=?", failed["batch_id"]), [("failed",)])
        code, out = self.run_scheduler(FakeQuizLite(self.db))
        self.assertEqual(code, 0)
        retry = out["runs"][0]
        self.assertNotEqual(retry["batch_id"], failed["batch_id"])
        self.assertEqual(
            self.rows("SELECT batch_id, status FROM ai_daily_batch_runs WHERE plan_date=?", str(REVIEW_DAY)),
            [(retry["batch_id"], "imported")],
        )

    def test_timeout_marks_the_generation_job_failed(self):
        code, out = self.run_scheduler(FakeQuizLite(self.db, timeout=True))
        self.assertEqual(code, 1)
        run = out["runs"][0]
        self.assertIn("没完成", run["error"])
        self.assertEqual(self.rows("SELECT status FROM generation_jobs WHERE batch_id=?", run["batch_id"]), [("failed",)])

    def test_plan_item_row_is_left_alone(self):
        conn = sqlite3.connect(self.db)
        daily_batch_scheduler.ensure_run_schema(conn)
        conn.execute(
            "INSERT INTO ai_daily_batch_runs(plan_date,module,batch_id,status,planned_count,source) VALUES (?,?,?,?,?,?)",
            (str(REVIEW_DAY), "数量关系", "20261016_hermes_jishu_01", "imported", 10, "hermes"),
        )
        conn.commit()
        conn.close()
        fake = FakeQuizLite(self.db)
        _code, out = self.run_scheduler(fake)
        self.assertEqual(out["runs"][0]["status"], "imported")
        self.assertEqual(
            self.rows("SELECT batch_id, status FROM ai_daily_batch_runs WHERE plan_date=?", str(REVIEW_DAY)),
            [("20261016_hermes_jishu_01", "imported")],
        )
        # 认“今天出过没有”靠 daily_review_plans，不靠那一行
        _code, out = self.run_scheduler(fake)
        self.assertEqual(out["runs"][0]["status"], "skipped_imported")

    def test_deleted_set_is_not_regenerated(self):
        fake = FakeQuizLite(self.db)
        _code, out = self.run_scheduler(fake)
        batch_id = out["runs"][0]["batch_id"]
        conn = sqlite3.connect(self.db)
        conn.execute("DELETE FROM questions WHERE batch_id=?", (batch_id,))
        conn.execute("UPDATE ai_daily_batch_runs SET status='deleted' WHERE batch_id=?", (batch_id,))
        conn.commit()
        conn.close()
        _code, out = self.run_scheduler(fake)
        self.assertEqual(out["runs"][0]["status"], "skipped_deleted")
        self.assertEqual(len(fake.calls), 1)

    def test_dry_run_plans_without_writing(self):
        before = self.rows("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        code, out = self.run_scheduler(FakeQuizLite(self.db), "--dry-run")
        self.assertEqual(code, 0)
        self.assertEqual(out["reviews"][0]["count"], 20)
        self.assertEqual(self.rows("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"), before)


if __name__ == "__main__":
    unittest.main()
