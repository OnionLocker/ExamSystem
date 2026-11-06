"""真题范围、跨日配比和正式出题入口的离线检查。"""
import datetime as dt
from collections import Counter
import json
import re
import sqlite3
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from quantity_exam import REFERENCE, parent, reference_slots, tier_counts, daily_core, frequency_years, recent_history


class QuantityExamTest(unittest.TestCase):
    def test_frequency_counts_years_including_hard_boundary_but_never_generates_hard(self):
        self.assertEqual(frequency_years('数量关系-数学运算-工程问题'), 3)
        self.assertEqual(frequency_years('数量关系-数学运算-概率问题'), 2)
        self.assertEqual(frequency_years('数量关系-数学运算-工程问题-@basic-special-value'), 2)
        self.assertNotIn('数量关系-数学运算-概率问题', daily_core())
        self.assertEqual(daily_core(), set(REFERENCE['math_core']))
        self.assertEqual(daily_core(True), set(REFERENCE['sequence_core']))

    def test_month_rotation_covers_every_eligible_method_repeatedly_and_keeps_core(self):
        for kind in ('sequence', 'math', 'extra_math'):
            history, seen, grids = [], {}, []
            eligible = {r['tag'] for r in REFERENCE['references'] if r['difficulty'] != 'hard'
                        and ('-数字推理-' in r['tag']) == (kind == 'sequence')}
            for n in range(30):
                day = dt.date(2026, 11, 5) + dt.timedelta(days=n)
                slots = reference_slots(day, kind, history=history)
                self.assertEqual(Counter(s['difficulty'] for s in slots), Counter(tier_counts(day, kind)))
                self.assertTrue(daily_core(kind == 'sequence') <= {parent(s['tag']) for s in slots})
                for slot in slots:
                    seen.setdefault(slot['tag'], []).append(n)
                    history.append({'day': str(day), 'tag': slot['tag'],
                                    'reference_id': re.search(r'广东(20\d{2}-\d+)', slot['brief']).group(1)})
                grid_count = sum(s['tag'].endswith('-@grid-relations') for s in slots)
                self.assertLessEqual(grid_count, 1)
                if grid_count:
                    grids.append(n)
            self.assertEqual(set(seen), eligible)
            for tag, days in seen.items():
                with self.subTest(kind=kind, tag=tag):
                    self.assertGreaterEqual(len(set(days)), 3)
                    self.assertLessEqual(max(b-a for a,b in zip([-1]+days, days+[30])), 10)
            if kind == 'sequence':
                self.assertLessEqual(max(b-a for a,b in zip([-1]+grids, grids+[30])), 2)
                self.assertLessEqual(len(grids), 20)

    def test_history_uses_import_date_and_provenance_not_answers_or_unbatched_questions(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/'history.db'
            with sqlite3.connect(path) as conn:
                conn.execute('CREATE TABLE questions(id INTEGER PRIMARY KEY,category TEXT,batch_id TEXT,'
                             'created_at TEXT,tags TEXT,source_evidence TEXT)')
                tag = '数量关系-数字推理-机械划分-@grid-relations'
                for batch, date, category in [('b', '2026-11-04 17:00:00', '数量关系'),
                        (None, '2026-11-04 17:00:00', '数量关系'),
                        ('old', '2026-09-01 00:00:00', '数量关系'),
                        ('future', '2026-11-06 00:00:00', '数量关系'),
                        ('other', '2026-11-04 17:00:00', '判断推理')]:
                    conn.execute('INSERT INTO questions(category,batch_id,created_at,tags,source_evidence) VALUES(?,?,?,?,?)',
                                 (category,batch,date,json.dumps([tag]),json.dumps({'gd_quantity_reference_id':'2024-31'})))
            expected = [{'day':'2026-11-05','tag':tag,'reference_id':'2024-31'}]
            self.assertEqual(recent_history(path, dt.date(2026,11,5)), expected)
            with sqlite3.connect(path) as conn:
                self.assertEqual(recent_history(conn, dt.date(2026,11,5)), expected)
                self.assertEqual(conn.execute('SELECT COUNT(*) FROM questions').fetchone()[0],5)

    def test_three_days_match_observed_difficulty_and_keep_daily_core(self):
        paper, extra, sequence, math = Counter(), Counter(), Counter(), Counter()
        for n in range(3):
            day = dt.date(2026, 11, 5) + dt.timedelta(days=n)
            for kind, total in [('sequence', 5), ('math', 10), ('extra_math', 20)]:
                slots = reference_slots(day, kind)
                counts = Counter(s['difficulty'] for s in slots)
                self.assertEqual(len(slots), total)
                self.assertEqual(counts, Counter(tier_counts(day, kind)))
                self.assertNotIn('hard', counts)
                core = REFERENCE['sequence_core' if kind == 'sequence' else 'math_core']
                self.assertTrue(set(core) <= {parent(s['tag']) for s in slots})
                self.assertEqual(len({s['brief'] for s in slots}), total)
                if kind == 'sequence':
                    self.assertLessEqual(sum(s['tag'].endswith('-@grid-relations') for s in slots), 1)
                if kind == 'extra_math':
                    extra.update(counts)
                else:
                    paper.update(counts)
                    (sequence if kind == 'sequence' else math).update(counts)
        self.assertEqual(paper, {'easy': 24, 'mid': 21})
        self.assertEqual(sequence, {'easy': 8, 'mid': 7})
        self.assertEqual(math, {'easy': 16, 'mid': 14})
        self.assertEqual(extra, {'easy': 32, 'mid': 28})

    def test_cooldown_and_priorities_cannot_expand_the_source_pool(self):
        tags = {parent(r['tag']) for r in REFERENCE['references'] if '-数学运算-' in r['tag']}
        caps = {t: 3 if t in REFERENCE['math_core'] else 1 for t in tags}
        wide = '数量关系-数学运算-溶液问题'
        for n in range(28):
            day = dt.date(2026, 11, 5) + dt.timedelta(days=n)
            slots = reference_slots(day, 'extra_math', caps=caps, priorities={wide: 999})
            counts = Counter(parent(s['tag']) for s in slots)
            self.assertEqual(len(slots), 20)
            self.assertNotIn(wide, counts)
            self.assertTrue(all(count <= caps[tag] for tag, count in counts.items()))
            self.assertEqual(slots, reference_slots(day, 'extra_math', caps=caps, priorities={wide: 999}))

    def test_missing_required_leaf_fails_without_broadening(self):
        allowed = {r['tag'] for r in REFERENCE['references'] if '-工程问题-' not in r['tag']}
        with self.assertRaisesRegex(ValueError, '重点缺少有效子考法'):
            reference_slots(dt.date(2026, 11, 5), 'extra_math', allowed=allowed)

    def test_exact_leaf_and_brief_survive_actual_resolver_and_variant_assignment(self):
        from quiz_generator import resolve_slots
        from kaofa_variants import assign_variants
        nodes = {}
        for row in REFERENCE['references']:
            tag = row['tag']
            for p in [tag.split('-@')[0].rsplit('-', 1)[0], parent(tag), tag]:
                nodes[p] = {'tag': p, 'title': p, 'parentTag': parent(tag) if '-@' in p else p.rsplit('-', 1)[0],
                            'definition': row['brief']}
        with tempfile.TemporaryDirectory() as tmp:
            for n in range(3):
                day = dt.date(2026, 11, 5) + dt.timedelta(days=n)
                for kind in ['sequence', 'math', 'extra_math']:
                    slots = reference_slots(day, kind)
                    args = SimpleNamespace(module='数量关系', blueprint=json.dumps({'slots': slots}),
                                           tag=None, count=None, db=Path(tmp)/'empty.db')
                    with patch('quiz_scope.catalog', return_value=nodes), patch('kaofa_variants.leaf_usage', return_value={}):
                        _, resolved = resolve_slots(args)
                    resolved = assign_variants('数量关系', resolved, ledger=Path(tmp)/'absent', boost={})
                    self.assertEqual([(s['tag'], s['difficulty'], s['brief']) for s in resolved],
                                     [(s['tag'], s['difficulty'], s['brief']) for s in slots])


if __name__ == '__main__':
    unittest.main()
