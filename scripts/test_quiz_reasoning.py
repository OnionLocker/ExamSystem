import copy
import json
from pathlib import Path
import tempfile
import unittest
import io
import sys
import sqlite3
from contextlib import redirect_stdout
from datetime import date
from unittest.mock import MagicMock, patch

import quiz_lite
import quiz_reasoning
from generation_gate import REASONING_PRACTICE_POLICY, digest, lite_necessity_claims, validate_lite_review, verify
from test_quiz_lite import blind_ok, examiner_ok

TAG = '判断推理-逻辑判断-翻译推理'
RAW = {'index': 1, 'stem': '某培训中心规定，只有通过考核，才能取得证书。小陈未通过考核。根据以上信息，以下哪项必然成立？',
       'options': [dict(key=k, text=t) for k, t in zip('ABCD', [
           '小陈不能取得证书', '通过考核的人都能取得证书', '未取得证书的人都未通过考核', '小陈没有参加培训'])],
       'answer': 'A', 'kaodian_signal': '必要条件与逆否推理',
       'analysis': '取得证书以通过考核为必要条件。小陈未通过考核，因此不能取得证书，选A。B将必要条件误当充分条件，C否定前件，D未提及。'}


class LogicContexts(unittest.TestCase):
    def test_required_premise_cannot_collapse_into_ordinary_support(self):
        question = {'tags': ['判断推理-逻辑判断-加强题型-@strengthen-premise'],
                    'stem': '投诉渠道增加，所以违法会减少。以下最能支持上述推论的是：'}
        self.assertTrue(quiz_reasoning.stem_issues(question))
        question['stem'] = '投诉渠道增加，所以违法会减少。上述推论必须补充的前提是：'
        self.assertEqual(quiz_reasoning.stem_issues(question), [])

    def test_answer_that_is_clearly_longest_is_sent_back(self):
        options = lambda answer_text: [{'key': 'A', 'text': answer_text}, {'key': 'B', 'text': '投诉多来自外地游客'},
                                       {'key': 'C', 'text': '景区门票价格上涨'}, {'key': 'D', 'text': '部分商户已经搬离'}]
        question = {'tags': ['判断推理-逻辑判断-削弱题型'], 'stem': '……以下最能削弱上述结论的是：', 'answer': 'A',
                    'options': options('拓宽投诉渠道后违法成本并未提高，商家违规获利仍远高于被投诉后的处罚金额')}
        self.assertTrue(any('长度' in x for x in quiz_reasoning.stem_issues(question)))
        question['options'] = options('违规获利仍远高于处罚')
        self.assertEqual(quiz_reasoning.stem_issues(question), [])

    def test_stem_over_gd_ceiling_is_sent_back(self):
        question = {'tags': ['判断推理-逻辑判断-原因解释'], 'stem': '甲' * 175 + '以下最能解释上述现象的是：'}
        self.assertTrue(any('180字' in x for x in quiz_reasoning.stem_issues(question)))
        question['stem'] = '甲' * 130 + '以下最能解释上述现象的是：'
        self.assertEqual(quiz_reasoning.stem_issues(question), [])
        question = {'tags': ['判断推理-逻辑判断-论证结构-@structure-parallel'], 'stem': '甲' * 101}
        self.assertTrue(quiz_reasoning.stem_issues(question))

    def test_research_voice_only_allowed_for_research_seeds_and_experiment_variants(self):
        q = {'tags': ['判断推理-逻辑判断-原因解释'], 'stem': '某研究团队发现，社区食堂开业后老人就餐人数反而下降。'}
        general = {'seed_id': 'elder-canteen-01', 'domain': '养老服务'}
        self.assertTrue(quiz_reasoning.research_voice_issues(q, general))
        self.assertEqual(quiz_reasoning.research_voice_issues(q, {'seed_id': 'research-pmid-1'}), [])
        experiment = {**q, 'tags': ['判断推理-逻辑判断-加强题型-@strengthen-experiment']}
        self.assertEqual(quiz_reasoning.research_voice_issues(experiment, general), [])
        plain = {**q, 'stem': '某社区食堂开业后，老人就餐人数反而下降。'}
        self.assertEqual(quiz_reasoning.research_voice_issues(plain, general), [])
        science_topic = {'seed_id': 'reproducibility-09', 'domain': '实验设计与科研复现'}
        self.assertEqual(quiz_reasoning.research_voice_issues(q, science_topic), [])

    def test_option_mean_over_gd_ceiling_is_sent_back(self):
        options = [{'key': k, 'text': '乙' * 32} for k in 'ABCD']
        question = {'tags': ['判断推理-逻辑判断-加强题型'], 'stem': '甲' * 100, 'answer': 'A', 'options': options}
        self.assertTrue(any('选项平均32字' in x for x in quiz_reasoning.stem_issues(question)))
        question['options'] = [{'key': k, 'text': '乙' * 24} for k in 'ABCD']
        self.assertEqual(quiz_reasoning.stem_issues(question), [])

    def test_library_has_600_distinct_training_contexts(self):
        rows = quiz_reasoning.load_logic_contexts()
        self.assertGreaterEqual(len(rows), 600)
        self.assertEqual(len(rows), len({row['id'] for row in rows}))
        self.assertEqual(len(rows), len({row['scene'] for row in rows}))
        self.assertGreaterEqual(len({row['domain'] for row in rows}), 15)

    def test_each_group_gets_only_its_assigned_contexts(self):
        rows = quiz_reasoning.load_logic_contexts()
        first = {'index': 1, 'seed_id': rows[0]['id']}
        second = {'index': 4, 'seed_id': rows[1]['id']}
        a = quiz_reasoning.logic_corpus_refs([first])
        b = quiz_reasoning.logic_corpus_refs([second])
        self.assertIn(rows[0]['scene'], a)
        self.assertNotIn(rows[1]['scene'], a)
        self.assertIn(rows[1]['scene'], b)
        self.assertNotIn(rows[0]['scene'], b)
        self.assertIn('可以自拟实验', a)
        self.assertIn('不要求复现论文', a)
        self.assertEqual(quiz_reasoning.logic_corpus_refs(), '')
        self.assertEqual(a, quiz_reasoning.logic_corpus_refs([first]))

    def test_missing_or_invalid_contexts_fail_clearly(self):
        with self.assertRaisesRegex(ValueError, '不存在'):
            quiz_reasoning.logic_corpus_refs([{'index': 1, 'seed_id': 'research-pmid-missing'}])
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'contexts.json'
            path.write_text(json.dumps({'themes': [{'id': 'broken'}]}))
            with patch.object(quiz_reasoning, 'LOGIC_CONTEXTS', path):
                with self.assertRaisesRegex(ValueError, '缺少必要字段'):
                    quiz_reasoning.load_logic_contexts()

    def test_cli_uses_logic_pool_and_removes_used_scene_from_other_module(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            args = ['quiz_lite.py', '--module', '判断推理', '--tag', TAG, '--count', '3',
                    '--batch-id', 'daily-20261104-panduan-context-test', '--plan-only',
                    '--db', str(root / 'empty.db'), '--output-dir', temp]
            def preview():
                out = io.StringIO()
                with patch.object(sys, 'argv', args), patch.object(quiz_lite, 'local_today', return_value=date(2026, 11, 3)), redirect_stdout(out):
                    self.assertEqual(quiz_lite.main(), 0)
                plan = json.loads(out.getvalue())
                self.assertEqual(plan['logic_structure_policy'], quiz_lite.STRUCTURE_POLICY)
                return plan['theme_plan']
            before = preview()
            pool = {row['id'] for row in quiz_reasoning.logic_context_seeds()['scenes']}
            gov = set(__import__('theme_diversity').load_seeds()['domain_modules'])
            self.assertTrue(all(row['seed_id'] in pool and row['domain'] not in gov for row in before))
            path = root / 'manual-theme-diversity' / 'used-verbal-scenes.jsonl'
            path.parent.mkdir()
            path.write_text(json.dumps({'batch_id': 'old-verbal', **before[0]}) + '\n')
            after = preview()
            self.assertNotIn(before[0]['seed_id'], [row['seed_id'] for row in after])
            self.assertEqual(after, preview())
            self.assertFalse((path.parent / 'generation.lock').exists())

    def test_failed_generation_releases_shared_lock_without_consuming_scene(self):
        from scheduler_common import FileLock
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            db_path = root / 'empty.db'
            with sqlite3.connect(db_path) as db:
                db.execute('CREATE TABLE questions(id INTEGER, external_id TEXT, batch_id TEXT, tags TEXT, category TEXT, created_at TEXT, content TEXT, options TEXT, question_type TEXT)')
            args = ['quiz_lite.py', '--module', '判断推理', '--tag', TAG, '--count', '3',
                    '--batch-id', 'daily-20261104-panduan-failure-test',
                    '--db', str(db_path), '--output-dir', temp]
            out = io.StringIO()
            with patch.dict('os.environ', {'QUIZ_LITE_ALLOW_MODEL': '1'}), \
                    patch.object(sys, 'argv', args), patch.object(quiz_lite, 'local_today', return_value=date(2026, 11, 3)), \
                    patch('quiz_scope.register_slots'), patch('generation_progress.report'), \
                    patch.object(quiz_lite, 'build_batch', side_effect=RuntimeError('模拟生成失败')), redirect_stdout(out):
                self.assertEqual(quiz_lite.main(), 1)
            self.assertIn('模拟生成失败', out.getvalue())
            with FileLock(root / 'manual-theme-diversity' / 'generation.lock'):
                pass
            self.assertFalse((root / 'manual-theme-diversity' / 'used-theme-scenes.jsonl').exists())


class ReasoningReview(unittest.TestCase):
    def test_exam_policy_accepts_easy_and_mid_under_mid(self):
        self.run['exam_difficulty_policy'] = quiz_lite.GD_EXAM_POLICY
        self.run['slots'][0]['difficulty'] = self.run['difficulty'] = 'mid'
        q = quiz_lite.stamp(self.run, RAW, 0, self.run['slots'][0], 'test')
        # 2026-11-06 用户确认：声明 mid 时实评 easy 也收，只有 hard 才退。
        for b, e in [('easy', 'mid'), ('mid', 'easy'), ('easy', 'easy'), ('mid', 'mid')]:
            with self.subTest(blind=b, examiner=e), patch.object(quiz_lite, 'call', self.model(blind_ok(tier=b), examiner_ok(e))):
                self.assertEqual(quiz_lite.review(self.run, [q], self.run['slots'])['r_01']['verdict'], 'PASS')
        for b, e in [('hard', 'mid'), ('mid', 'hard')]:
            with self.subTest(blind=b, examiner=e), patch.object(quiz_lite, 'call', self.model(blind_ok(tier=b), examiner_ok(e))):
                self.assertEqual(quiz_lite.review(self.run, [q], self.run['slots'])['r_01']['verdict'], 'REJECT')
        questions, evidence = self.build('mid', 'mid')
        self.assertTrue(verify(self.directory)['ok'])
        evidence['results'][0]['examiner']['actual_difficulty'] = 'hard'
        with self.assertRaisesRegex(ValueError, '不匹配声明档位'):
            validate_lite_review(self.directory, evidence, [questions[0]['external_id']])

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.run = dict(module='判断推理', batch_id='r', planned_count=1, difficulty='hard',
                        slots=[dict(tag=TAG, count=1, difficulty='hard')],
                        kaofa_canon={TAG: '考查条件翻译、推理与选项辨析，不限步骤。'})

    def model(self, blind, examiner):
        def call(system, prompt, temperature, timeout, *, schema=None):
            if system == quiz_lite.WRITER_SYSTEM:
                return {'questions': [copy.deepcopy(RAW)]}
            if quiz_reasoning.is_blind_system(system):
                for field in ('"answer"', '"analysis"', '"declared_difficulty"'):
                    self.assertNotIn(field, prompt)
                return {'questions': [dict(blind, id='r_01')]}
            if system == quiz_lite.ADJUDICATOR:
                return {'questions': [{'verdict': 'blind', 'refute_blind': '', 'key_reason': '测试：盲解所选项更符合题意'}]}
            if system == quiz_reasoning.CLAIMS:
                self.assertNotIn('"answer"', prompt)
                self.assertEqual(set(schema['required']), set(json.loads(prompt)))
                return {k: 'PASS 题干与选项支持该句' for k in json.loads(prompt)}
            self.assertTrue(quiz_reasoning.is_examiner_system(system), system[:40])
            self.assertNotIn('"blind_work"', prompt)
            items = json.loads(prompt.split('\n', 1)[1])['items']
            checks = [dict(claim_index=i, valid=True, reason='取得证书蕴含通过考核，逆否成立')
                      for i in range(len(items[0]['necessity_claims']))]
            return {'questions': [dict(examiner, id='r_01', necessity_checks=examiner.get('necessity_checks') or checks)]}
        return call

    def build(self, b='easy', e='mid'):
        with patch.object(quiz_lite, 'call', self.model(blind_ok(tier=b), examiner_ok(e))):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        return questions, json.loads((self.directory / 'evidence/lite-review.json').read_text())

    def test_relaxed_difficulty_is_honest_signed_and_independent(self):
        for requested in ('auto', 'easy', 'mid', 'hard'):
            self.run['difficulty'] = self.run['slots'][0]['difficulty'] = requested
            for b, e in [('easy', 'mid'), ('hard', 'easy'), ('mid', 'hard')]:
                with self.subTest(requested=requested, b=b, e=e):
                    questions, evidence = self.build(b, e)
                    self.assertEqual(questions[0]['difficulty'], min(quiz_lite.TIER_TO_LEVEL[t] for t in (b, e)))
                    self.assertEqual(evidence['version'], 9)
                    self.assertEqual(evidence['reasoning_difficulty_policy'], REASONING_PRACTICE_POLICY)
                    self.assertTrue(verify(self.directory)['ok'])

    def test_answer_scope_ambiguity_and_false_claims_still_fail(self):
        q = quiz_lite.stamp(self.run, RAW, 0, self.run['slots'][0], 'test')
        q['analysis'] += '小陈必须参加培训。'
        cases = [(blind_ok('B'), examiner_ok()), ({**blind_ok(), 'also_valid': ['B']}, examiner_ok()),
                 ({**blind_ok(), 'unsolvable': True}, examiner_ok()),
                 (blind_ok(), {**examiner_ok(), 'kaodian_ok': False}),
                 (blind_ok(), {**examiner_ok(), 'analysis_ok': False}),
                 (blind_ok(), {**examiner_ok(), 'necessity_checks': [dict(claim_index=0, valid=False, reason='培训无依据')]} )]
        for b, e in cases:
            with self.subTest(b=b, e=e), patch.object(quiz_lite, 'call', self.model(b, e)):
                self.assertEqual(quiz_lite.review(self.run, [q], self.run['slots'])['r_01']['verdict'], 'REJECT')

    def test_blind_dissent_is_adjudicated_and_only_specific_rulings_pass_the_gate(self):
        from generation_gate import adjudication_ok
        q = quiz_lite.stamp(self.run, RAW, 0, self.run['slots'][0], 'test')
        base = self.model(blind_ok('B'), examiner_ok())
        for ruling, verdict in [({'verdict': 'key', 'refute_blind': 'B项把“取得证书”误当成通过考核的必要条件',
                                  'key_reason': 'A项由逆否直接推出，其余三项均与条件方向冲突'}, 'PASS'),
                                ({'verdict': 'key', 'refute_blind': '', 'key_reason': '标答更好'}, 'REJECT'),
                                ({'verdict': 'both', 'refute_blind': '', 'key_reason': 'A与B都能推出'}, 'REJECT')]:
            def call(system, prompt, temperature, timeout, *, schema=None, ruling=ruling):
                if system == quiz_lite.ADJUDICATOR:
                    self.assertIn('"answer"', prompt)
                    return {'questions': [ruling]}
                return base(system, prompt, temperature, timeout, schema=schema)
            with self.subTest(verdict=ruling['verdict']), patch.object(quiz_lite, 'call', call):
                row = quiz_lite.review(self.run, [q], self.run['slots'])['r_01']
                self.assertEqual(row['verdict'], verdict)
                self.assertEqual(adjudication_ok(row, 'A'), verdict == 'PASS')
        self.assertFalse(adjudication_ok({'blind': {'answer': 'A'}, 'adjudication': {
            'verdict': 'key', 'blind_answer': 'A', 'refute_blind': 'x' * 20, 'key_reason': 'y' * 20}}, 'A'))
        good = {'verdict': 'key', 'refute_blind': 'B项把“取得证书”误当成通过考核的必要条件',
                'key_reason': 'A项由逆否直接推出，其余三项均与条件方向冲突'}

        def call(system, prompt, temperature, timeout, *, schema=None):
            return {'questions': [good]} if system == quiz_lite.ADJUDICATOR else base(system, prompt, temperature, timeout, schema=schema)
        with patch.object(quiz_lite, 'call', call):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])

    def test_evidence_cannot_inflate_difficulty_relax_old_reviews_or_escape_module(self):
        questions, evidence = self.build()
        original = copy.deepcopy(questions)
        questions[0]['difficulty'] = 4
        (self.directory / 'questions.json').write_text(json.dumps(questions))
        evidence['questions_sha256'] = digest(self.directory / 'questions.json')
        with self.assertRaisesRegex(ValueError, '较低评级'):
            validate_lite_review(self.directory, evidence, ['r_01'])
        for category, sub in [('数量关系', '数学运算'), ('判断推理', '图形推理')]:
            questions = copy.deepcopy(original)
            questions[0].update(category=category, sub_category=sub)
            (self.directory / 'questions.json').write_text(json.dumps(questions))
            evidence['questions_sha256'] = digest(self.directory / 'questions.json')
            with self.assertRaisesRegex(ValueError, '仅适用于逻辑判断'):
                validate_lite_review(self.directory, evidence, ['r_01'])
        for change in ({'version': 3}, {'reasoning_difficulty_policy': None}):
            with self.assertRaisesRegex(ValueError, '策略与复核版本不一致'):
                validate_lite_review(self.directory, {**evidence, **change}, ['r_01'])
        (self.directory / 'questions.json').write_text(json.dumps(original))
        evidence.update(version=3, questions_sha256=digest(self.directory / 'questions.json'))
        evidence.pop('reasoning_difficulty_policy')
        evidence['results'][0]['examiner']['necessity_claims'] = lite_necessity_claims(original[0])
        evidence['results'][0]['examiner']['necessity_checks'] = []
        manifest = json.loads((self.directory / 'manifest.json').read_text())
        manifest['generation'].pop('reasoning_difficulty_policy')
        (self.directory / 'manifest.json').write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, '不匹配声明档位 hard'):
            validate_lite_review(self.directory, evidence, ['r_01'])

    def test_new_review_covers_each_original_sentence_and_legacy_is_unchanged(self):
        q = dict(category='判断推理', analysis='科长D为假。等等，科长D为真。另一城市也下降，因此切断因果。')
        self.assertEqual(lite_necessity_claims(q), [])
        self.assertEqual(len(lite_necessity_claims(q, reasoning=True)), 3)
        _, evidence = self.build()
        evidence['results'][0]['examiner']['necessity_checks'].pop()
        with self.assertRaisesRegex(ValueError, '未覆盖全部原句'):
            validate_lite_review(self.directory, evidence, ['r_01'])

    def test_independent_claim_rejection_repairs_only_analysis_and_cannot_be_omitted(self):
        base = self.model(blind_ok(tier='easy'), examiner_ok('mid'))
        writers, checks = [], []
        def model(system, prompt, temperature, timeout, **kwargs):
            if system == quiz_lite.WRITER_SYSTEM:
                writers.append(json.loads(prompt.splitlines()[1])['items'][0])
                return {'questions': [dict(RAW, analysis=RAW['analysis'] + '修订后的说明。')]} if len(writers) > 1 else base(system, prompt, temperature, timeout)
            if system == quiz_reasoning.CLAIMS:
                checks.append(prompt)
                return {k: ('REJECT 测试错误理由' if len(checks) == 1 and k.startswith('c') else 'PASS 题干可推出') for k in json.loads(prompt)}
            return base(system, prompt, temperature, timeout, **kwargs)
        with patch.object(quiz_lite, 'call', model):
            questions, results, log = quiz_lite.build_batch(self.run, 2, 'test')
        self.assertEqual(writers[1]['repair'], 'analysis_only')
        self.assertEqual(questions[0]['stem'], RAW['stem'])
        self.assertEqual(len(checks), 2)
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        evidence['results'][0]['examiner']['usage_checks'] = []
        with self.assertRaisesRegex(ValueError, '未覆盖全部原句'):
            validate_lite_review(self.directory, evidence, ['r_01'])

    def test_independent_question_check_cannot_be_omitted_or_repaired_as_analysis(self):
        base = self.model(blind_ok(), examiner_ok())
        writers = []
        def model(system, prompt, temperature, timeout, **kwargs):
            if system == quiz_lite.WRITER_SYSTEM:
                writers.append(json.loads(prompt.splitlines()[1])['items'][0])
            if system == quiz_reasoning.CLAIMS:
                return {k: ('REJECT 两项同构' if k.startswith('q') and len(writers) == 1 else 'PASS 原文支持')
                        for k in json.loads(prompt)}
            return base(system, prompt, temperature, timeout, **kwargs)
        with patch.object(quiz_lite, 'call', model):
            questions, results, log = quiz_lite.build_batch(self.run, 2, 'test')
        self.assertNotIn('repair', writers[1], 'Ambiguous question needs a rewrite, not just new explanation')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        evidence['results'][0]['examiner'].pop('question_check')
        with self.assertRaisesRegex(ValueError, '独立题面核查缺失'):
            validate_lite_review(self.directory, evidence, ['r_01'])

    FORMAL = {'vars': [{'name': n, 'values': ['bool']} for n in ('考核', '证书', '培训')],
              'constraints': ['implies(证书, 考核)', 'not 考核'],
              'options': {'A': 'not 证书', 'B': '考核', 'C': '证书 or 考核', 'D': 'not 培训'},
              'ask': 'must_true'}

    def formal_model(self, raw, calls):
        base = self.model(blind_ok(), {**examiner_ok(), 'formal_ok': True, 'formal_reason': '两条约束对应题干，A–D逐项对应'})
        def model(system, prompt, temperature, timeout, **kwargs):
            calls.append(system)
            if system == quiz_lite.WRITER_SYSTEM:
                return {'questions': [copy.deepcopy(raw)]}
            if quiz_reasoning.is_examiner_system(system):
                item = json.loads(prompt.split('\n', 1)[1])['items'][0]
                self.assertEqual(item['formal_result']['correct'], ['A'])
                self.assertIn('formal_ok', system)
            return base(system, prompt, temperature, timeout, **kwargs)
        return model

    def test_formal_deduction_skips_claim_checker_and_gate_rejudges(self):
        calls = []
        with patch.object(quiz_lite, 'call', self.formal_model(dict(RAW, formal=self.FORMAL), calls)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        self.assertNotIn(quiz_reasoning.CLAIMS, calls)
        self.assertEqual(results['r_01']['examiner']['formal_check']['verdict'], 'PASS')
        self.assertNotIn('question_check', results['r_01']['examiner'])
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        for change, needle in [({'formal': {**self.FORMAL, 'constraints': ['not 考核']}}, '不一致'),
                               ({'formal_ok': False}, '未确认形式化')]:
            broken = copy.deepcopy(evidence)
            broken['results'][0]['examiner'].update(change)
            with self.subTest(needle=needle), self.assertRaisesRegex(ValueError, needle):
                validate_lite_review(self.directory, broken, ['r_01'])

    def test_formal_failure_is_rejected_before_review(self):
        calls = []
        loose = {**self.FORMAL, 'options': {**self.FORMAL['options'], 'D': 'not 证书 or 培训'}}
        with patch.object(quiz_lite, 'call', self.formal_model(dict(RAW, formal=loose), calls)), \
                self.assertRaisesRegex(RuntimeError, '形式化判定：.*A、D 都满足'):
            quiz_lite.build_batch(self.run, 1, 'test')
        # 当轮按原因修正一次仍不合格才退回，全程不进入审核。
        self.assertEqual(calls, [quiz_lite.WRITER_SYSTEM] * 2)

    def test_local_failure_is_fixed_within_the_same_round(self):
        calls, drafts = [], [dict(RAW, formal={**self.FORMAL, 'options': {**self.FORMAL['options'], 'D': 'not 证书 or 培训'}}),
                             dict(RAW, formal=self.FORMAL)]
        base = self.formal_model(None, [])

        def model(system, prompt, temperature, timeout, **kwargs):
            calls.append(system)
            if system == quiz_lite.WRITER_SYSTEM:
                if len(drafts) == 1:
                    self.assertIn('只按退回原因修改', prompt)
                return {'questions': [copy.deepcopy(drafts.pop(0))]}
            return base(system, prompt, temperature, timeout, **kwargs)

        with patch.object(quiz_lite, 'call', model):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        self.assertEqual(len(questions), 1)
        self.assertEqual(len(log), 1, '当轮修正后直接送审，不占第二轮')
        self.assertEqual(calls[:2], [quiz_lite.WRITER_SYSTEM] * 2)

    def test_group_review_parse_failure_falls_back_to_single_reviews(self):
        seen = []

        def fake_review(run, questions, per_item, batch=None, *, _chunked=False):
            if not _chunked:
                return original(run, questions, per_item, batch)
            seen.append(len(questions))
            if len(questions) > 1:
                raise RuntimeError('模型返回的数据无法解析：逐句审核未覆盖全部编号')
            qid = questions[0]['external_id']
            return {qid: {'question_id': qid, 'verdict': 'PASS'}}

        original = quiz_lite.review
        questions = [{'external_id': f'r_{i:02d}', 'tags': ['判断推理-逻辑判断-加强题型']} for i in range(1, 4)]
        with patch.object(quiz_lite, 'review', side_effect=fake_review):
            out = quiz_lite.review(self.run, questions, [])
        self.assertEqual(seen, [3, 1, 1, 1])
        self.assertTrue(all(row['verdict'] == 'PASS' for row in out.values()))

    def structure_question(self):
        from test_logic_model import STRUCTURE
        tag = '判断推理-逻辑判断-论证结构'
        self.run.update(logic_structure_policy=quiz_lite.STRUCTURE_POLICY,
                        exam_difficulty_policy=quiz_lite.GD_EXAM_POLICY, difficulty='mid',
                        slots=[{'tag': tag, 'count': 1, 'difficulty': 'mid'}],
                        kaofa_canon={tag: '统一翻译后比较题干和选项的论证结构。'})
        formal = copy.deepcopy(STRUCTURE)
        formal['options']['C'] = 'implies(Q,P) and not P'
        formal['option_conclusions']['C'] = 'not Q'
        return {'index': 1, 'stem': '如果账户完成实名认证，就能使用高级功能。小周能使用高级功能，因此小周完成了实名认证。下列哪项犯了相同的逻辑错误？',
                'options': [{'key': key, 'text': text} for key, text in zip('ABCD', [
                    '如果通过考试，就能获得证书。小李获得了证书，所以小李通过了考试。',
                    '如果通过考试，就能获得证书。小李通过了考试，所以小李获得了证书。',
                    '只有通过考试才能获得证书。小李未通过考试，所以小李没有获得证书。',
                    '如果通过考试，就能获得证书。小李未通过考试，所以小李没有获得证书。'])],
                'answer': 'A', 'analysis': '题干由结果成立反推条件成立，属于肯定后件错误。A项同构。B项肯定前件有效。C项为逆否推理，成立。D项否定前件，与题干不同。',
                'kaodian_signal': '肯定后件同误', 'formal': formal}

    def structure_model(self, raw, calls):
        base = self.model(blind_ok(tier='mid'), {**examiner_ok('mid'), 'formal_ok': True,
                                               'formal_reason': '逐项核对前提、结论以及只有的蕴含方向。'})
        def model(system, prompt, temperature, timeout, **kwargs):
            calls.append(system)
            if system == quiz_lite.WRITER_SYSTEM:
                self.assertIn('option_conclusions', prompt)
                return {'questions': [copy.deepcopy(raw)]}
            return base(system, prompt, temperature, timeout, **kwargs)
        return model

    def test_structure_formal_keeps_independent_checks_and_gate_rejudges(self):
        raw, calls = self.structure_question(), []
        with patch.object(quiz_lite, 'call', self.structure_model(raw, calls)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        self.assertIn(quiz_reasoning.CLAIMS, calls)
        examiner = results['r_01']['examiner']
        self.assertTrue(examiner['question_check']['valid'])
        self.assertTrue(examiner['usage_checks'])
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        self.assertEqual(evidence['version'], 10)
        for missing in ['question_check', 'usage_checks', 'formal_check']:
            broken = copy.deepcopy(evidence)
            broken['results'][0]['examiner'].pop(missing)
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                validate_lite_review(self.directory, broken, ['r_01'])
        for change in ({'version': 9}, {'logic_structure_policy': None}):
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, '结构策略'):
                validate_lite_review(self.directory, {**evidence, **change}, ['r_01'])
        tampered = copy.deepcopy(questions)
        tampered[0]['formal']['options']['C'] = 'implies(Q,P) and P'
        tampered[0]['formal']['option_conclusions']['C'] = 'Q'
        (self.directory / 'questions.json').write_text(json.dumps(tampered))
        broken = copy.deepcopy(evidence)
        broken['questions_sha256'] = digest(self.directory / 'questions.json')
        broken['results'][0]['examiner']['formal'] = tampered[0]['formal']
        # Keep a forged PASS/correct=[A] record: the gate must recompute from expressions.
        with self.assertRaisesRegex(ValueError, 'A、C.*答案不唯一'):
            validate_lite_review(self.directory, broken, ['r_01'])

    def test_structure_double_answer_and_missing_formal_fail_before_model_review(self):
        for defect in ['double', 'missing']:
            raw, calls = self.structure_question(), []
            if defect == 'double':
                raw['formal']['options']['C'] = 'implies(Q,P) and P'
                raw['formal']['option_conclusions']['C'] = 'Q'
            else:
                raw.pop('formal')
            with self.subTest(defect=defect), patch.object(quiz_lite, 'call', self.structure_model(raw, calls)), \
                    self.assertRaisesRegex(RuntimeError, '形式化判定'):
                quiz_lite.build_batch(self.run, 1, 'test')
            self.assertEqual(calls, [quiz_lite.WRITER_SYSTEM] * 2)

    def test_structure_gate_requires_formal_even_with_pass_model_only_evidence(self):
        raw, calls = self.structure_question(), []
        with patch.object(quiz_lite, 'call', self.structure_model(raw, calls)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        questions[0].pop('formal')
        (self.directory / 'questions.json').write_text(json.dumps(questions))
        evidence['questions_sha256'] = digest(self.directory / 'questions.json')
        for key in ['formal', 'formal_check', 'formal_ok', 'formal_reason']:
            evidence['results'][0]['examiner'].pop(key)
        with self.assertRaisesRegex(ValueError, 'same_structure'):
            validate_lite_review(self.directory, evidence, ['r_01'])

    def test_dsh_structure_import_uses_same_formal_and_independent_checks(self):
        raw = self.structure_question()
        raw.pop('index')
        claims = lite_necessity_claims({**raw, 'category': '判断推理'}, reasoning=True)
        checks = [{'claim_index': i, 'valid': True, 'reason': '逐项归一后，原解析成立'} for i in range(len(claims))]
        examiner = {**examiner_ok('mid'), 'necessity_checks': checks, 'usage_checks': checks,
                    'formal_ok': True, 'formal_reason': '只有P才Q已译为Q到P，四项前提与结论均对应原文。',
                    'question_check': {'valid': True, 'reason': 'PASS 逐项检查仅A与题干同构'}}
        payload = {'module': '判断推理', 'questions': [raw],
                   'review': {'blind': {'1': blind_ok(tier='mid')}, 'examiner': {'1': examiner}}}
        path = self.directory / 'review.json'
        path.write_text(json.dumps(payload))
        questions, results, log = quiz_lite.build_dsh_review(self.run, path, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log, model_label='dsh-subagent')
        self.assertTrue(verify(self.directory)['ok'])

    def test_dsh_claims_advertises_all_structure_review_fields(self):
        path = self.directory / 'structure.json'
        path.write_text(json.dumps([self.structure_question()]))
        args = ['quiz_lite.py', '--module', '判断推理', '--tag', '判断推理-逻辑判断-论证结构',
                '--count', '1', '--batch-id', 'structure-claims', '--dsh-claims', str(path),
                '--db', str(self.directory / 'unused.db'), '--output-dir', str(self.directory)]
        output = io.StringIO()
        with patch.object(sys, 'argv', args), redirect_stdout(output):
            self.assertEqual(quiz_lite.main(), 0)
        item = json.loads(output.getvalue())['items'][0]
        self.assertEqual(item['formal']['verdict'], 'PASS')
        self.assertEqual(set(item['fields']), {'necessity_checks', 'formal_ok', 'formal_reason',
                                              'usage_checks', 'question_check'})

    def dsh_payload(self, **examiner_extra):
        question = dict(RAW, formal=self.FORMAL, question_type='single')
        question.pop('index')
        claims = lite_necessity_claims({**question, 'category': '判断推理'}, reasoning=True)
        examiner = {**examiner_ok(), 'necessity_checks': [dict(claim_index=i, valid=True, reason='题干支持')
                                                         for i in range(len(claims))], **examiner_extra}
        return {'module': '判断推理', 'auditor': 'dsh-subagent', 'questions': [question],
                'review': {'blind': {'1': blind_ok()}, 'examiner': {'1': examiner}}}

    def test_dsh_import_accepts_formal_instead_of_independent_checks(self):
        path = self.directory / 'review.json'
        path.write_text(json.dumps(self.dsh_payload(formal_ok=True, formal_reason='约束与选项逐条对应')), encoding='utf-8')
        questions, results, log = quiz_lite.build_dsh_review(self.run, path, 'test')
        self.assertEqual(results['r_01']['examiner']['formal_check']['verdict'], 'PASS')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log, model_label='dsh-subagent')
        self.assertTrue(verify(self.directory)['ok'])
        path.write_text(json.dumps(self.dsh_payload()), encoding='utf-8')
        with self.assertRaisesRegex(Exception, 'formal_ok'):
            quiz_lite.build_dsh_review(dict(self.run, batch_id='r'), path, 'test')

    def test_dsh_v2_mid_slot_rated_easy_records_lower_level_and_passes_gate(self):
        run = dict(self.run, exam_difficulty_policy=quiz_lite.GD_EXAM_POLICY_V2, difficulty='mid',
                   slots=[dict(self.run['slots'][0], difficulty='mid')])
        payload = self.dsh_payload(formal_ok=True, formal_reason='约束与选项逐条对应')
        payload['review']['blind']['1']['actual_difficulty'] = 'easy'
        payload['review']['examiner']['1']['actual_difficulty'] = 'mid'
        path = self.directory / 'review.json'
        path.write_text(json.dumps(payload), encoding='utf-8')
        questions, results, log = quiz_lite.build_dsh_review(run, path, 'test')
        self.assertEqual(questions[0]['difficulty'], quiz_lite.TIER_TO_LEVEL['easy'])
        quiz_lite.write_batch(run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, run, results, log, model_label='dsh-subagent')
        self.assertTrue(verify(self.directory)['ok'])

    def test_rules_are_sliced_by_family(self):
        deduction = quiz_reasoning.examiner_system({'deduction'})
        argument = quiz_reasoning.examiner_system({'argument'})
        self.assertIn('真假推理须把每人整句话', deduction)
        self.assertNotIn('必要前提的选项', deduction)
        self.assertIn('必要前提的选项', argument)
        self.assertNotIn('formal_result', argument)
        self.assertEqual(quiz_reasoning.family_of('判断推理-逻辑判断-组合排列-@arr-elim-sub'), 'deduction')
        self.assertEqual(quiz_reasoning.family_of('判断推理-逻辑判断-削弱题型-@weaken-causal'), 'argument')

    def test_structured_writer_uses_native_tool_and_fails_closed(self):
        for rows, valid in [([RAW], True), ('not an array', False), (['not an object'], False)]:
            response = MagicMock()
            response.__enter__.return_value.read.return_value = json.dumps({'choices': [{
                'finish_reason': 'tool_calls', 'message': {'content': 'ignored', 'tool_calls': [{
                    'function': {'name': 'submit_questions', 'arguments': json.dumps({'questions': rows})},
                }]},
            }]}).encode()
            with self.subTest(rows=rows), patch.object(quiz_lite, 'api_key', return_value='test'), \
                    patch.object(quiz_lite.urllib.request, 'urlopen', return_value=response) as request:
                if valid:
                    self.assertEqual(quiz_lite.call('system', 'prompt', 0, 1, schema=quiz_reasoning.WRITER_SCHEMA), {'questions': rows})
                    request.assert_called_once()
                else:
                    with self.assertRaisesRegex(RuntimeError, '无法解析.*已原样重试一次'):
                        quiz_lite.call('system', 'prompt', 0, 1, schema=quiz_reasoning.WRITER_SCHEMA)
                    # 结构化结果解析失败也原样重试一次，仍失败才止步。
                    self.assertEqual(request.call_count, 2)
                body = json.loads(request.call_args.args[0].data)
                self.assertEqual(body['tool_choice']['function']['name'], 'submit_questions')
                self.assertEqual(body['model'], quiz_lite.MODEL)

    def test_writer_accepts_only_complete_json_when_provider_uses_content(self):
        for content, valid in [(json.dumps({'questions': [RAW]}), True),
                               (json.dumps({'questions': [RAW]}) + '附言', False)]:
            response = MagicMock()
            response.__enter__.return_value.read.return_value = json.dumps({'choices': [{
                'finish_reason': 'stop', 'message': {'content': content},
            }]}).encode()
            with self.subTest(valid=valid), patch.object(quiz_lite, 'api_key', return_value='test'), \
                    patch.object(quiz_lite.urllib.request, 'urlopen', return_value=response) as request:
                if valid:
                    self.assertEqual(quiz_lite.call('system', 'prompt', 0, 1, schema=quiz_reasoning.WRITER_SCHEMA), {'questions': [RAW]})
                    request.assert_called_once()
                else:
                    # 2026-11-06：命题类请求返回非法 JSON 时原样重试一次，正文附言仍不当成题目。
                    with self.assertRaisesRegex(RuntimeError, '无法解析.*已原样重试一次'):
                        quiz_lite.call('system', 'prompt', 0, 1, schema=quiz_reasoning.WRITER_SCHEMA)
                    self.assertEqual(request.call_count, 2)


if __name__ == '__main__':
    unittest.main()
