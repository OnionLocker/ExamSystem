import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import quiz_lite
import quiz_verbal
from generation_gate import HARD_POLICY, VERBAL_PRACTICE_POLICY, QUANTITY_HARD_POLICY, verify, lite_necessity_claims, lite_reasoning_issues, lite_allowed_tiers
from test_quiz_lite import blind_ok, examiner_ok

TAG = '言语理解与表达-片段阅读-中心理解题'
RAW = {'index': 1, 'stem': '城市公共空间的价值不仅在于设施数量，还在于居民能否便利地使用。因此，规划既要考虑布局，也要关注开放时间和使用门槛。这段文字主要强调：',
       'options': [{'key': k, 'text': text} for k, text in zip('ABCD', ['公共空间规划应关注实际可达性', '增加设施数量即可改善服务', '开放时间决定城市规划布局', '公共空间的规模应不断扩大'])],
       'answer': 'A', 'kaodian_signal': '归纳文段重点',
       'analysis': '文段指出公共空间价值取决于实际使用，布局、开放时间和门槛都是可达性的方面。A概括核心，B忽略使用条件，C倒置关系，D偏离重点。'}


class TaskContracts(unittest.TestCase):
    def test_reference_matches_current_sentence_leaf_names_and_keeps_technical_themes(self):
        guide = quiz_verbal.gd_reference([{'tag': f'言语理解与表达-语句表达-{kind}'}
                                          for kind in ['语句填空题','语句排序题']])
        profiles = json.loads(guide.split('：',1)[1].split('\n',1)[0])
        self.assertEqual(set(profiles), {'言语理解与表达-语句填空','言语理解与表达-语句排序'})
        self.assertIn('非政论题允许文化、社会、科普等主题', guide)
        self.assertIn('不因技术主题、术语数量或篇幅区别判退', guide)

    def test_task_drift_is_rejected_without_banning_negative_main_idea_or_examples(self):
        from quiz_generator import yanyu_contract_issues
        q = {'stem': '老人等候较久，青年用餐时间有限。该食堂面临的现实难题不包括：',
             'tags': [TAG], 'kaodian_signal': '概括中心'}
        self.assertTrue(any('细节选非' in x for x in yanyu_contract_issues(q)))
        q['stem'] = '老人等候较久，青年用餐时间有限。以下哪项最不符合本文主旨？'
        self.assertEqual(yanyu_contract_issues(q), [])
        q['tags'] = ['言语理解与表达-片段阅读-词句理解题-@quoted-argument-intent']
        q['stem'] = '公共服务应考虑不同群体需求。这段文字主要强调：'
        self.assertTrue(any('引语或例证' in x for x in yanyu_contract_issues(q)))
        q['stem'] = '某食堂延长开放时间后老人候餐缩短。文段列举该事例意在说明什么？'
        # 举例论证是该节点的合法变式，并不强制古语或引号。
        self.assertEqual(yanyu_contract_issues(q), [])

    def test_corrected_real_papers_are_not_rejected_by_task_contract(self):
        root = Path(__file__).resolve().parents[1]
        reference = json.loads((root/'hermes-skills/quiz-pipeline/references/gd-verbal-logic-reference.json').read_text())
        papers = {year: json.loads(next((root/'data/zhenti').glob(f'{year}年广东*.json')).read_text())['questions']
                  for year in (2024, 2025, 2026)}
        for row in reference['questions']:
            if row['module'] != '言语理解与表达':
                continue
            question = next(q for q in papers[row['year']] if q.get('number') == row['number'])
            tag = f"言语理解与表达-片段阅读-{row['family']}"
            self.assertEqual(quiz_verbal.task_contract_issues(question, tag), [], (row['year'], row['number']))


class RealExamAnchoredDifficulty(unittest.TestCase):
    def test_v2_accepts_easy_and_rejects_hard_for_mid_slots(self):
        from generation_gate import GD_EXAM_POLICY, GD_EXAM_POLICY_V2
        self.assertEqual(lite_allowed_tiers('mid', '言语理解与表达', GD_EXAM_POLICY_V2), ('easy', 'mid'))
        self.assertEqual(lite_allowed_tiers('mid', '判断推理', GD_EXAM_POLICY_V2), ('easy', 'mid'))
        # 2026-11-06：v1 口径也接受实评 easy；hard 仍不在 mid 的允许集合内。
        self.assertEqual(lite_allowed_tiers('mid', '言语理解与表达', GD_EXAM_POLICY), ('easy', 'mid'))
        self.assertEqual(lite_allowed_tiers('hard', '言语理解与表达', GD_EXAM_POLICY), ('mid', 'hard'))
        easy = {**blind_ok(tier='easy'), 'difficulty_reason': '一次语境比较'}
        exam = {**examiner_ok(tier='easy'), 'necessity_checks': []}
        self.assertEqual(lite_reasoning_issues(easy, exam, 'mid', [], '言语理解与表达', GD_EXAM_POLICY_V2), [])
        hard = {**exam, 'actual_difficulty': 'hard'}
        self.assertTrue(lite_reasoning_issues(easy, hard, 'mid', [], '言语理解与表达', GD_EXAM_POLICY_V2))

    def test_anchor_is_a_same_type_real_question(self):
        for tag, word in (('言语理解与表达-逻辑填空-语境分析-@opposite-relation', '逻辑填空'),
                          ('判断推理-逻辑判断-原因解释', '原因解释'),
                          ('判断推理-逻辑判断-组合排列-单题-@arr-cond', '分析推理'),
                          ('言语理解与表达-语句表达-语句排序题', '语句排序')):
            anchor = quiz_verbal.gd_anchor(tag, 'b_01')
            self.assertRegex(anchor['source'], r'^粤20(2[4-6])第\d+题$')
            self.assertEqual(len(anchor['options']), 4)
            self.assertEqual(anchor, quiz_verbal.gd_anchor(tag, 'b_01'))
            pool = [q for q in quiz_verbal._anchor_pool() if f"粤{q['year']}第{q.get('number')}题" == anchor['source']]
            self.assertIn(word, pool[0]['subtype'])
            # 锚题必须与本题同模块：“排序”会同时命中言语语句排序与分析推理的排序推理。
            self.assertEqual(anchor['module'], pool[0]['module'])
            self.assertEqual(anchor['module'], tag.split('-', 1)[0])


class VerbalReview(unittest.TestCase):
    def test_exam_policy_accepts_easy_and_rejects_hard_in_review_and_import(self):
        self.run['exam_difficulty_policy'] = quiz_lite.GD_EXAM_POLICY
        self.run['slots'][0]['difficulty'] = self.run['difficulty'] = 'mid'
        q = quiz_lite.stamp(self.run, RAW, 0, self.run['slots'][0], 'test')
        # 声明 mid：实评 easy 或 mid 都通过，出现 hard 才退。
        for b, e in [('easy', 'mid'), ('mid', 'easy'), ('easy', 'easy'), ('mid', 'mid')]:
            with self.subTest(blind=b, examiner=e), patch.object(quiz_lite, 'call', self.model(blind_ok(tier=b), examiner_ok(e))):
                self.assertEqual(quiz_lite.review(self.run, [q], self.run['slots'])['v_01']['verdict'], 'PASS')
        for b, e in [('hard', 'mid'), ('mid', 'hard')]:
            with self.subTest(blind=b, examiner=e), patch.object(quiz_lite, 'call', self.model(blind_ok(tier=b), examiner_ok(e))):
                self.assertEqual(quiz_lite.review(self.run, [q], self.run['slots'])['v_01']['verdict'], 'REJECT')
        with patch.object(quiz_lite, 'call', self.model(blind_ok(tier='mid'), examiner_ok('mid'))):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        evidence['results'][0]['blind']['actual_difficulty'] = 'hard'
        with self.assertRaisesRegex(ValueError, '不匹配声明档位'):
            from generation_gate import validate_lite_review
            validate_lite_review(self.directory, evidence, ['v_01'])

    def test_resume_keeps_reviewed_question_and_reviews_blocked_draft_without_writing(self):
        self.run['planned_count'] = 2
        self.run['slots'][0]['count'] = 2
        self.run['yanyu_avoid'] = {'blocked_families': ['医疗卫生与公共卫生'], 'recent_topics': ['将以下']}
        second = copy.deepcopy(RAW)
        second.update(index=2, stem='聋人患者就医需要无障碍沟通。医院引入远程手语翻译，让患者能够独立表达病情、理解诊疗方案。文段主要说明什么？')
        passed = quiz_lite.stamp(self.run, RAW, 0, self.run['slots'][0], 'test')
        passed['difficulty'] = 3
        review = {'question_id': 'v_01', 'verdict': 'PASS', 'blind': blind_ok(tier='mid'),
                  'examiner': examiner_ok('hard'), 'issues': []}
        record = {'round': 1, 'items': [{'index': 1}, {'index': 2}],
                  'draft': {'questions': [RAW, second]}, 'asked': [1, 2], 'accepted': 1, 'seconds': 1,
                  'review': {'v_01': review},
                  'rejected': [{'question_id': 'v_02', 'issues': ['主题族近14天已重复，本次需换主题']}]}
        path = self.directory / 'attempt-1.json'
        path.write_text(json.dumps(record, ensure_ascii=False))
        original = path.read_bytes()

        def check_review(run, questions, per_item, current):
            self.assertEqual([q['external_id'] for q in questions], ['v_02'])
            self.assertEqual(len(current), 2)
            return {'v_02': {'question_id': 'v_02', 'verdict': 'PASS', 'issues': [],
                             'blind': blind_ok(questions[0]['answer'], 'mid'), 'examiner': examiner_ok('mid')}}

        with patch.object(quiz_lite, 'call') as writer, patch.object(quiz_lite, 'review', side_effect=check_review):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test', self.directory, resume=True)
        writer.assert_not_called()
        self.assertEqual(questions[0], passed)
        self.assertEqual(questions[1]['stem'], second['stem'])
        self.assertEqual(results['v_01'], review)
        self.assertEqual(log[-1]['asked'], [2])
        self.assertEqual(path.read_bytes(), original)
        resumed = json.loads((self.directory / 'attempt-2.json').read_text())
        self.assertTrue(resumed['groups'][0]['response']['reused_drafts'])
        again = quiz_lite.restore_attempts(self.run, self.directory, 'test')
        self.assertEqual(again[0], questions)

    def test_old_topic_blacklist_is_not_sent_to_writer(self):
        run = {**self.run, 'yanyu_avoid': {'blocked_families': ['医疗卫生与公共卫生'],
                                         'recent_topics': ['将以下'], 'recent_openings': ['参考开头']}}
        prompt = quiz_verbal.writer_prompt(run, [{'index': 1, 'tag': TAG}], [], {})
        self.assertNotIn('blocked_families', prompt)
        self.assertNotIn('recent_topics', prompt)
        self.assertIn('参考开头', prompt)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.run = {'module': '言语理解与表达', 'batch_id': 'v', 'planned_count': 1,
                    'difficulty': 'hard', 'slots': [{'tag': TAG, 'count': 1, 'difficulty': 'hard'}],
                    'kaofa_canon': {TAG: '只考文段中心理解，不限定题面及解法。'}}

    def model(self, blind, examiner):
        def call(system, prompt, temperature, timeout, *, schema=None):
            if system == quiz_lite.WRITER_SYSTEM:
                return {'questions': [copy.deepcopy(RAW)]}
            if quiz_verbal.is_blind_system(system):
                self.assertNotIn('"answer"', prompt)
                self.assertNotIn('"analysis"', prompt)
                self.assertNotIn("语句排序", system)
                return {'questions': [dict(blind, id='v_01')]}
            if system == quiz_lite.ADJUDICATOR:
                return {'questions': [{'verdict': 'blind', 'refute_blind': '', 'key_reason': '测试：盲解所选项更符合题意'}]}
            if system == quiz_verbal.USAGE:
                self.assertEqual(set(schema["required"]), set(json.loads(prompt)))
                payload = json.loads(prompt)
                return {key: 'PASS 测试逐句核查' for key in payload}
            self.assertTrue(quiz_verbal.is_examiner_system(system))
            self.assertNotIn("语句排序", system)
            self.assertNotIn('"blind_work"', prompt)
            payload = json.loads(prompt.split('\n', 1)[1])
            checks = [dict(claim_index=i, valid=True, reason='测试原句核查') for i in range(len(payload['items'][0]['necessity_claims']))]
            return {'questions': [dict(examiner, id='v_01', necessity_checks=checks)]}
        return call

    def test_training_accepts_difficulty_variation_and_records_actual_rating(self):
        # Mock ratings exercise plumbing; live acceptance separately checks actual content difficulty.
        for b, e in [('easy', 'mid'), ('hard', 'easy'), ('mid', 'hard'), ('hard', 'mid'), ('mid', 'mid'), ('hard', 'hard')]:
            with self.subTest(blind=b, examiner=e), patch.object(quiz_lite, 'call', self.model(blind_ok(tier=b), examiner_ok(e))):
                questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
            self.assertEqual(questions[0]['difficulty'], min(quiz_lite.TIER_TO_LEVEL[t] for t in (b, e)))
            quiz_lite.write_batch(self.run, self.directory, questions, 'test')
            quiz_lite.sign(self.directory, self.run, results, log)
            self.assertTrue(verify(self.directory)['ok'])
            manifest = json.loads((self.directory / 'manifest.json').read_text())
            self.assertEqual(manifest['generation']['verbal_difficulty_policy'], VERBAL_PRACTICE_POLICY)
            evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
            self.assertEqual(evidence['usage_model'], quiz_lite.MODEL)
            self.assertEqual(evidence['model'], evidence['usage_model'])

    def test_relaxed_difficulty_keeps_scope_answer_uniqueness_and_reasoning_checks(self):
        question = quiz_lite.stamp(self.run, RAW, 0, self.run['slots'][0], 'test')
        cases = [(blind_ok('B'), examiner_ok()), ({**blind_ok(), 'also_valid': ['B']}, examiner_ok()),
                 (blind_ok(), {**examiner_ok(), 'kaodian_ok': False}),
                 (blind_ok(), {**examiner_ok(), 'analysis_ok': False}),
                 (blind_ok(), {**examiner_ok(), 'difficulty_reason': ''})]
        for blind, examiner in cases:
            with self.subTest(blind=blind, examiner=examiner), patch.object(quiz_lite, 'call', self.model(blind, examiner)):
                result = quiz_lite.review(self.run, [question], self.run['slots'])['v_01']
                self.assertEqual(result['verdict'], 'REJECT')
        self.run['slots'][0]['difficulty'] = 'mid'
        with patch.object(quiz_lite, 'call', self.model(blind_ok(tier='easy'), examiner_ok('mid'))):
            self.assertEqual(quiz_lite.review(self.run, [question], self.run['slots'])['v_01']['verdict'], 'PASS')

    def test_auto_defaults_and_relaxation_stay_verbal_only(self):
        self.assertEqual(quiz_lite.tier_of({'module': '言语理解与表达'}, {}), 'mid')
        self.run['difficulty'] = 'auto'
        self.run['slots'][0]['difficulty'] = 'auto'
        with patch.object(quiz_lite, 'call', side_effect=self.model(blind_ok(tier='easy'), examiner_ok('mid'))) as model:
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        self.assertEqual(model.call_count, 3, 'ordinary explanation needs only writer, blind and examiner')
        self.assertEqual(questions[0]['difficulty'], 2)
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        self.assertEqual(lite_allowed_tiers('hard', '数量关系', QUANTITY_HARD_POLICY), ('mid', 'hard'))
        self.assertEqual(lite_allowed_tiers('mid', '数量关系', QUANTITY_HARD_POLICY), ('mid',))
        self.assertEqual(lite_allowed_tiers('hard', '判断推理', VERBAL_PRACTICE_POLICY), ('hard',))
        for requested in ('easy', 'mid', 'hard'):
            self.assertEqual(lite_allowed_tiers(requested, '言语理解与表达', VERBAL_PRACTICE_POLICY), ('easy', 'mid', 'hard'))

    def test_old_verbal_evidence_remains_strict_and_actual_rating_cannot_be_inflated(self):
        with patch.object(quiz_lite, 'call', self.model(blind_ok(tier='mid'), examiner_ok('hard'))):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        questions[0]['difficulty'] = 4
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        with self.assertRaisesRegex(ValueError, '较低评级'):
            verify(self.directory)
        for filename in ['manifest.json', 'evidence/lite-review.json']:
            path = self.directory / filename
            data = json.loads(path.read_text())
            (data['generation'] if filename == 'manifest.json' else data).pop('verbal_difficulty_policy')
            if filename != 'manifest.json':
                data['version'] = 5
            path.write_text(json.dumps(data))
        from generation_gate import digest, validate_lite_review
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        evidence['questions_sha256'] = digest(self.directory / 'questions.json')
        with self.assertRaisesRegex(ValueError, '不匹配声明档位 hard'):
            validate_lite_review(self.directory, evidence, ['v_01'])
        manifest = json.loads((self.directory / 'manifest.json').read_text())
        manifest['generation']['hard_difficulty_policy'] = HARD_POLICY
        (self.directory / 'manifest.json').write_text(json.dumps(manifest))
        evidence['hard_difficulty_policy'] = HARD_POLICY
        with self.assertRaisesRegex(ValueError, '较低评级'):
            validate_lite_review(self.directory, evidence, ['v_01'])

    def test_grouping_keeps_global_slots_and_rejects_foreign_indices(self):
        self.run['planned_count'] = 4
        self.run['slots'][0]['count'] = 4
        stems = ['文物保护应兼顾公众使用，修缮方案要考虑居民出行与游客参观的不同需求。这段文字主要强调什么？',
                 '江河治理需要跨区域协同，上游的污染治理与下游的生态修复不能各自推进。作者意在说明什么？',
                 '科学假说必须接受实践检验，能够解释已有现象还不足以证明它适用于未知条件。文段的中心是什么？',
                 '社区议事重在表达不同诉求，公开讨论应给持不同观点的居民充分说明理由的机会。主旨最恰当的是？']
        calls = []
        def model(system, prompt, temperature, timeout, *, schema=None):
            if system == quiz_lite.WRITER_SYSTEM:
                items = json.loads(prompt.splitlines()[1])['items']
                indices = [item['index'] for item in items]
                calls.append(indices)
                rows = [dict(copy.deepcopy(RAW), index=i, stem=stems[i - 1]) for i in indices]
                if indices == [1, 2]:
                    rows += [dict(copy.deepcopy(RAW), index=2), dict(copy.deepcopy(RAW), index=4)]
                return {'questions': rows}
            if system == quiz_verbal.USAGE:
                return {key: 'PASS 测试逐句核查' for key in json.loads(prompt)}
            payload = json.loads(prompt.split('\n', 1)[1])
            if quiz_verbal.is_blind_system(system):
                self.assertLessEqual(len(payload['questions']), 3)
                return {'questions': [dict(blind_ok(tier='mid'), id=q['id']) for q in payload['questions']]}
            return {'questions': [dict(examiner_ok('mid'), id=i['question']['id'], necessity_checks=[dict(claim_index=j,valid=True,reason='测试原句核查') for j in range(len(i['necessity_claims']))]) for i in payload['items']]}
        with patch("quiz_verbal.balance_answer_letters", return_value=0), patch.object(quiz_lite, "call", model):
            questions, _, log = quiz_lite.build_batch(self.run, 2, "test")
        # 同轮各组并行出题，[1,2] 与 [3,4] 的先后取决于线程调度（不保证顺序）；最后一组是第 2 轮重写被退回的第 2 题，顺序确定。
        self.assertEqual(len(calls), 3)
        self.assertCountEqual(calls[:2], [[1, 2], [3, 4]])
        self.assertEqual(calls[-1], [2])
        self.assertEqual([q['stem'] for q in questions], stems)
        self.assertEqual([q['difficulty'] for q in questions], [3] * 4)
        self.assertEqual(log[1]['asked'], [2])

    def test_verbal_usage_claims_require_each_check_and_preserve_legacy(self):
        q = {'category': '言语理解与表达', 'analysis': '梳理与权责边界搭配不当。此词不能用于抽象对象。A更贴切。'}
        self.assertEqual(lite_necessity_claims(q), [])
        claims = lite_necessity_claims(q, verbal=True)
        self.assertEqual(len(claims), 2)
        self.assertIn('必要性断言核验未覆盖全部原句', lite_reasoning_issues(blind_ok(), examiner_ok(), 'hard', claims))
        examiner = examiner_ok()
        examiner['necessity_checks'] = [{'claim_index': i, 'valid': i != 0, 'reason': '存在自然反例' if i == 0 else '对象冲突'} for i in range(2)]
        self.assertTrue(any('必要性断言不成立' in issue for issue in lite_reasoning_issues(blind_ok(), examiner, 'hard', claims)))

    def test_new_usage_review_is_targeted_without_changing_legacy_full_review(self):
        question = {'category': '言语理解与表达', 'analysis':
                    'A概括了文段重点。B只能用于具体对象。C为中性词，不能出现在批评语境。D仅重复背景。'}
        targeted = lite_necessity_claims(question, verbal=True, usage_v2=True)
        self.assertEqual(targeted, ['B只能用于具体对象', 'C为中性词，不能出现在批评语境'])
        self.assertEqual(len(lite_necessity_claims(question, verbal=True, usage_v2=True, verbal_all=True)), 4)
        ordinary = {**question, 'analysis': RAW['analysis']}
        self.assertEqual(lite_necessity_claims(ordinary, verbal=True, usage_v2=True), [])

    def test_training_policy_requires_matching_manifest_and_verbal_category(self):
        with patch.object(quiz_lite, 'call', self.model(blind_ok(tier='easy'), examiner_ok('mid'))):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        from generation_gate import digest, validate_lite_review
        evidence = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        mismatched = {**evidence, 'verbal_difficulty_policy': None}
        with self.assertRaisesRegex(ValueError, '策略与复核记录不一致'):
            validate_lite_review(self.directory, mismatched, ['v_01'])
        questions[0]['category'] = '数量关系'
        (self.directory / 'questions.json').write_text(json.dumps(questions))
        evidence['questions_sha256'] = digest(self.directory / 'questions.json')
        with self.assertRaisesRegex(ValueError, '仅适用于言语'):
            validate_lite_review(self.directory, evidence, ['v_01'])

    def test_analysis_repair_preserves_solved_question_and_is_fully_reviewed(self):
        base = self.model(blind_ok(tier='mid'), examiner_ok('mid'))
        writers, usage_calls, reviews = [], [], []
        def model(system, prompt, temperature, timeout, **kwargs):
            if system == quiz_lite.WRITER_SYSTEM:
                ask = json.loads(prompt.splitlines()[1])['items'][0]
                writers.append(ask)
                return {'questions': [{**RAW, 'analysis': RAW['analysis'] + '可达性只能用于开放时间。'} if len(writers) == 1 else {
                    **RAW, 'stem': '不应替换题面', 'answer': 'B', 'analysis': RAW['analysis'] + '这是修正后的完整说明。'}]}
            if system == quiz_verbal.USAGE:
                usage_calls.append(prompt)
                return {key: 'REJECT 解析理由错误'
                        for key in json.loads(prompt)}
            if quiz_verbal.is_examiner_system(system):
                reviews.append(prompt)
            return base(system, prompt, temperature, timeout, **kwargs)
        with patch.object(quiz_lite, 'call', model):
            questions, results, log = quiz_lite.build_batch(self.run, 2, 'test')
        self.assertEqual(writers[1]['repair'], 'analysis_only')
        self.assertEqual(questions[0]['stem'], RAW['stem'])
        self.assertEqual(questions[0]['answer'], RAW['answer'])
        self.assertIn('修正后的完整说明', questions[0]['analysis'])
        self.assertEqual(len(usage_calls), 1)
        self.assertEqual(len(reviews), 2)
        self.assertEqual(results['v_01']['verdict'], 'PASS')

    def test_signed_verbal_receipt_requires_independent_usage_checks(self):
        raw = {**RAW, 'analysis': RAW['analysis'] + 'B只能表达设施规模。'}
        exam = examiner_ok('mid')
        exam['necessity_checks'] = [{'claim_index': 0, 'valid': True, 'reason': '核对选项语义'}]
        base = self.model(blind_ok(tier='mid'), exam)
        def model(system, prompt, temperature, timeout, *, schema=None):
            if system == quiz_lite.WRITER_SYSTEM:
                return {'questions': [raw]}
            if system == quiz_verbal.USAGE:
                self.assertNotIn('"answer"', prompt)
                return {key: 'PASS 核对原句范围' for key in json.loads(prompt)}
            return base(system, prompt, temperature, timeout)
        with patch.object(quiz_lite, 'call', model):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        results['v_01']['examiner']['usage_checks'] = []
        quiz_lite.sign(self.directory, self.run, results, log)
        with self.assertRaisesRegex(ValueError, '未覆盖全部原句'):
            verify(self.directory)

    def test_ten_questions_are_one_batch_split_only_inside(self):
        reading = [{"index": i, "tag": "言语理解与表达-片段阅读-中心理解题-@turning-point"} for i in range(1, 11)]
        groups = quiz_verbal.verbal_groups(reading)
        self.assertEqual([len(group) for group in groups], [2, 2, 2, 2, 2])
        fills = [{"index": i, "tag": "言语理解与表达-逻辑填空-词的辨析-@collocation-object"} for i in range(1, 11)]
        self.assertEqual([len(group) for group in quiz_verbal.verbal_groups(fills)], [3, 3, 3, 1])

    def test_prompt_rules_follow_the_question_family(self):
        run = {"yanyu_avoid": {}}
        fill = quiz_verbal.writer_prompt(run, [{
            "index": 1, "tag": "言语理解与表达-逻辑填空-词的辨析-@collocation-object",
            "difficulty": "auto", "vocab_brief": "指定词：赓续（实词）。释义：接续。",
        }], [], {})
        self.assertIn("先组词", fill)
        self.assertNotIn("赓续", fill)
        self.assertNotIn("排序要按指代", fill)
        reading = quiz_verbal.writer_prompt(run, [{
            "index": 1, "tag": "言语理解与表达-片段阅读-中心理解题-@turning-point", "difficulty": "auto",
        }], [], {})
        self.assertIn("主旨", reading)
        self.assertNotIn("排序要按指代", reading)
        self.assertNotIn("排序要按指代", quiz_verbal.examiner_system({"reading"}))
        self.assertIn("排序要按指代", quiz_verbal.examiner_system({"sentence"}))

    def test_one_writer_group_failing_retries_only_that_group(self):
        self.run["planned_count"] = 4
        self.run["slots"][0]["count"] = 4
        stems = ["文物保护应兼顾公众使用，修缮方案要考虑居民出行与游客参观的不同需求。这段文字主要强调什么？",
                 "江河治理需要跨区域协同，上游的污染治理与下游的生态修复不能各自推进。作者意在说明什么？",
                 "科学假说必须接受实践检验，能够解释已有现象还不足以证明它适用于未知条件。文段的中心是什么？",
                 "社区议事重在表达不同诉求，公开讨论应给持不同观点的居民充分说明理由的机会。主旨最恰当的是？"]
        calls, failed = [], {"once": False}

        def model(system, prompt, temperature, timeout, *, schema=None):
            if system == quiz_lite.WRITER_SYSTEM:
                items = json.loads(prompt.splitlines()[1])["items"]
                indices = [item["index"] for item in items]
                calls.append(indices)
                if indices == [1, 2] and not failed["once"]:
                    failed["once"] = True
                    raise RuntimeError("模拟回答被截断")
                return {"questions": [dict(copy.deepcopy(RAW), index=i, stem=stems[i - 1]) for i in indices]}
            payload = json.loads(prompt.split("\n", 1)[1])
            if quiz_verbal.is_blind_system(system):
                return {"questions": [dict(blind_ok(tier="mid"), id=q["id"]) for q in payload["questions"]]}
            return {"questions": [dict(examiner_ok("mid"), id=item["question"]["id"], necessity_checks=[
                dict(claim_index=j, valid=True, reason="测试原句核查") for j in range(len(item["necessity_claims"]))
            ]) for item in payload["items"]]}

        with patch("quiz_verbal.balance_answer_letters", return_value=0), patch.object(quiz_lite, "call", model):
            questions, _, log = quiz_lite.build_batch(self.run, 2, "test")
        self.assertEqual(len(calls), 3)
        self.assertCountEqual(calls[:2], [[1, 2], [3, 4]])
        self.assertEqual(calls[-1], [1, 2])
        self.assertEqual([q["stem"] for q in questions], stems)
        self.assertEqual(log[0]["accepted"], 2)
        self.assertEqual(log[1]["asked"], [1, 2])


class VerbalLetterBalance(unittest.TestCase):
    def question(self, index, answer="A"):
        return {
            "external_id": f"b_{index:02d}",
            "category": "言语理解与表达",
            "question_type": "single",
            "stem": "这段文字讨论的是公共文化服务如何触达居民。" * 2,
            "answer": answer,
            "analysis": f"{answer}项符合文意，故选{answer}。",
            "explanation": f"{answer}项符合文意，故选{answer}。",
            "options": [{"key": key, "text": f"{key}-内容{index}"} for key in "ABCD"],
        }

    def test_unit_suffixed_numeric_options_are_not_reordered(self):
        """数量/资料的带单位数值选项必须保持单调，换位会直接破坏升序或降序。

        2026-11-10 B 套实测：["10天","5天","12天","20天"] 被 --balance-options 打乱成非单调。
        """
        ordered = [
            ["10天", "5天", "12天", "20天"],
            ["100种", "150种", "210种", "155种"],
            ["65分钟", "113分钟", "81分钟", "127分钟"],
            ["215元", "335元", "255元", "395元"],
            ["30万立方米", "40万立方米", "50万立方米", "60万立方米"],
        ]
        for texts in ordered:
            with self.subTest(texts=texts):
                self.assertTrue(quiz_verbal._numeric_options(texts))
                question = self.question(1)
                question["category"] = "数量关系"
                for key, text in zip("ABCD", texts):
                    question["options"][ord(key) - 65]["text"] = text
                self.assertFalse(quiz_verbal.letters_movable(question))
        # 文字型选项仍可换位，不能被误判成数值。
        for texts in (["无解", "唯一解", "两个解", "无穷多解"],
                      ["提高了20%", "降低了20%", "不变", "无法确定"]):
            with self.subTest(texts=texts):
                self.assertFalse(quiz_verbal._numeric_options(texts))

    def test_clumped_answers_spread_and_the_correct_wording_follows(self):
        questions = [self.question(index) for index in range(1, 11)]
        quiz_verbal.balance_verbal_letters(questions, locked=set(), seed="20261024")
        counts = {letter: sum(item["answer"] == letter for item in questions) for letter in "ABCD"}
        self.assertEqual(max(counts.values()), 3)
        self.assertEqual(len([letter for letter, count in counts.items() if count]), 4)
        for item in questions:
            correct = next(option["text"] for option in item["options"] if option["key"] == item["answer"])
            self.assertTrue(correct.startswith("A-内容"))
            self.assertIn(f"故选{item['answer']}", item["analysis"])
            self.assertIn(f"{item['answer']}项符合", item["analysis"])

    def test_already_reviewed_letters_stay_put(self):
        questions = [self.question(index) for index in range(1, 5)]
        questions[1]["answer"] = "B"
        questions[1]["analysis"] = "B项符合文意，故选B。"
        locked = {questions[0]["external_id"], questions[1]["external_id"]}
        quiz_verbal.balance_verbal_letters(questions, locked=locked, seed="20261024")
        self.assertEqual([item["answer"] for item in questions[:2]], ["A", "B"])
        self.assertEqual(questions[0]["options"][0]["text"], "A-内容1")
        self.assertEqual(sorted(item["answer"] for item in questions), list("ABCD"))

    def test_plain_number_options_are_not_reordered(self):
        questions = [self.question(1), self.question(2)]
        for item in questions:
            for option, number in zip(item["options"], (12, 18, 20, 25)):
                option["text"] = str(number)
        quiz_verbal.balance_verbal_letters(questions, locked=set(), seed="numbers")
        self.assertEqual([item["answer"] for item in questions], ["A", "A"])

    def test_other_text_modules_and_numeric_quantity_options_are_treated_differently(self):
        # 判断/政治/常识的数值答案仍按答案字母摊平（换位不影响作答）。
        for module in ('判断推理', '政治理论', '常识判断'):
            with self.subTest(module=module):
                questions = [self.question(i) for i in range(15)]
                for q in questions:
                    q['category'] = module
                    for option, number in zip(q['options'], (12, 18, 20, 25)):
                        option['text'] = str(number)
                quiz_verbal.balance_answer_letters(questions, locked=set(), seed='whole-paper')
                self.assertEqual(sorted(sum(q['answer'] == key for q in questions) for key in 'ABCD'),
                                 [3, 4, 4, 4])
                for q in questions:
                    self.assertEqual(next(o['text'] for o in q['options'] if o['key'] == q['answer']), '12')

    def test_numeric_quantity_and_ziliao_options_are_never_reordered(self):
        # 2026-11-08：数量/资料的数值选项必须升序或降序，换位会破坏顺序且无法再摊平，
        # 答案分布改由写题端分配数值档位来保证。
        for module in ('数量关系', '资料分析'):
            for texts in (('12', '18', '20', '25'), ('$\\frac{2}{11}$', '$\\frac{3}{11}$', '$\\frac{4}{11}$', '$\\frac{5}{11}$')):
                with self.subTest(module=module, texts=texts):
                    questions = [self.question(i) for i in range(15)]
                    for q in questions:
                        q['category'] = module
                        for option, text in zip(q['options'], texts):
                            option['text'] = text
                    before = [q['answer'] for q in questions]
                    self.assertEqual(quiz_verbal.balance_answer_letters(questions, locked=set(), seed='whole-paper'), 0)
                    self.assertEqual([q['answer'] for q in questions], before)
                    self.assertEqual([o['text'] for o in questions[0]['options']], list(texts))

    def test_formal_and_source_checks_follow_the_option_payload(self):
        from logic_model import check
        q = self.question(1)
        q['category'] = '判断推理'
        q['formal'] = {'vars': [{'name': name, 'values': ['1', '2', '3']} for name in ('x', 'y')],
                       'constraints': ['x + y == 4', 'x < y'],
                       'options': {'A': 'x == 1', 'B': 'x == 2', 'C': 'x == 3', 'D': 'x > 1'},
                       'ask': 'must_true'}
        q['source_evidence'] = {'checks': [{'key': 'A', 'valid': True, 'reason': 'A项正确'}],
                                'claim_ids': ['unchanged-clause']}
        self.assertTrue(quiz_verbal.swap_answer_letters(q, 'A', 'D'))
        self.assertEqual(check(q['formal'], 'D')['verdict'], 'PASS')
        self.assertEqual(q['source_evidence']['checks'][0], {'key': 'D', 'valid': True, 'reason': 'D项正确'})
        self.assertEqual(q['source_evidence']['claim_ids'], ['unchanged-clause'])

    def test_letter_references_keep_variables_and_project_names(self):
        original = '如果A则B，A项目启动。\nA项正确，B项错误；排除B、C项。\n正确答案为 A。\nA：理由。'
        changed = quiz_verbal.remap_option_mentions(original, 'A', 'D')
        self.assertEqual(changed, '如果A则B，A项目启动。\nD项正确，B项错误；排除B、C项。\n正确答案为 D。\nD：理由。')
        self.assertEqual(quiz_verbal.remap_option_mentions(changed, 'A', 'D'), original)

    def test_structure_premises_and_conclusions_move_with_option_letters(self):
        from logic_model import check
        from test_logic_model import STRUCTURE
        q = self.question(1)
        q['formal'] = copy.deepcopy(STRUCTURE)
        q['formal']['options']['C'] = 'implies(Q,P) and not P'
        q['formal']['option_conclusions']['C'] = 'not Q'
        self.assertEqual(check(q['formal'], 'A')['verdict'], 'PASS')
        self.assertTrue(quiz_verbal.swap_answer_letters(q, 'A', 'D'))
        self.assertEqual(check(q['formal'], 'D')['verdict'], 'PASS')
        self.assertEqual(q['formal']['option_conclusions']['D'], 'P')

    def test_image_questions_and_reviewed_questions_are_unchanged(self):
        questions = [self.question(i) for i in range(5)]
        questions[0]['stem_images'] = ['/q-images/composite.png']
        questions[1]['options'][0]['images'] = ['/q-images/option.png']
        original = copy.deepcopy(questions[:3])
        quiz_verbal.balance_answer_letters(questions, locked={questions[2]['external_id']}, seed='locked')
        self.assertEqual(questions[:3], original)

    def test_generation_reviews_balanced_options_before_accepting_them(self):
        from test_quiz_lite import FakeModel, TAG as MATH_TAG, question
        for module, tag in [('数量关系', MATH_TAG), ('判断推理', '判断推理-逻辑判断-削弱题型')]:
            with self.subTest(module=module):
                run = {'module': module, 'batch_id': 'balanced', 'planned_count': 4,
                       'slots': [{'tag': tag, 'count': 4, 'difficulty': 'auto'}]}
                stems = ['甲乙两队合作完成工程，甲单独需要十二天，乙十八天，合作多少天？',
                         '袋中红球三只蓝球五只，随机取出两个，颜色相同的概率是多少？',
                         '商品原价三百元，打八折再减二十元，实际售价为多少元？',
                         '五名选手分数共一百六十分，最高四十五分，第二名至少多少分？']
                drafts = [question(i, stem=stem) for i, stem in enumerate(stems, 1)]
                model = FakeModel([drafts[:3], drafts[3:]], {}, {})
                seen = []

                def review(run, questions, slots, current):
                    seen.extend(copy.deepcopy(questions))
                    return {q['external_id']: {'question_id': q['external_id'], 'verdict': 'PASS', 'issues': [],
                            'blind': blind_ok(q['answer'], 'mid'), 'examiner': examiner_ok('mid')}
                            for q in questions}

                with patch.object(quiz_lite, 'call', model), patch.object(quiz_lite, 'review', review), \
                        patch.object(quiz_lite, 'run_canon_card', return_value='仅测试选项换位在审核之前完成'):
                    questions, _, _ = quiz_lite.build_batch(run, 1, 'test')
                if module == '数量关系':
                    # 2026-11-10：数值（含单位）选项必须保持单调，不再参与换位摊平。
                    self.assertEqual([q['answer'] for q in seen], ['A', 'A', 'A', 'A'])
                    self.assertEqual([q['answer'] for q in questions], ['A', 'A', 'A', 'A'])
                    for q in seen:
                        self.assertEqual([o['text'] for o in q['options']], ['25本', '26本', '27本', '28本'])
                else:
                    self.assertEqual(sorted(q['answer'] for q in seen), list('ABCD'))
                    self.assertEqual([q['answer'] for q in questions], [q['answer'] for q in seen])
                    for q in seen:
                        self.assertEqual(next(o['text'] for o in q['options'] if o['key'] == q['answer']), '25本')

    def test_dsh_import_rejects_clumping_before_using_old_reviews(self):
        questions = [self.question(i) for i in range(5)]
        run = {'module': '判断推理', 'planned_count': 5,
               'slots': [{'tag': '判断推理-逻辑判断-削弱题型', 'count': 5}]}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'review.json'
            path.write_text(json.dumps({'module': run['module'], 'questions': questions, 'review': {}}))
            with self.assertRaisesRegex(ValueError, '答案过度集中.*--balance-options'):
                quiz_lite.build_dsh_review(run, path, 'test')
        quiz_verbal.balance_answer_letters(questions, locked=set(), seed='dsh')
        quiz_verbal.validate_answer_spread(questions)


class LiteraryAuthenticityTest(unittest.TestCase):
    def test_mid_poetry_repair_requires_competing_distractor_and_verified_quotes(self):
        ask = {'index': 8, 'tag': '言语理解与表达-片段阅读-词句理解题-@poetry-scene-match',
               'difficulty': 'mid', 'brief': '本题考法变式：意象时令辨别',
               '上一轮被退回的原因': ['正确诗句被逐句改写，三个错项季节明显不合，实际easy']}
        with patch.object(quiz_verbal, 'verbal_corpus_refs', return_value=''):
            prompt = quiz_verbal.writer_prompt({'module': '言语理解与表达'}, [ask], [], {})
        self.assertIn('至少一个与正确项同季节、同类景象或相近情绪的有效干扰项', prompt)
        self.assertIn('不得把正确诗句逐句散文化扩写', prompt)
        self.assertIn('不叠加多层隐含线索拔高到hard', prompt)
        self.assertIn('只用以下已核验引文的完整text', prompt)
        self.assertIn('意象时令辨别', prompt)

    def test_verified_quotes_pass_but_invented_line_is_blocked(self):
        import quiz_verbal
        from quiz_generator import yanyu_contract_issues
        quotes = quiz_verbal.literary_quotes()
        q = {'tags': ['言语理解与表达-片段阅读-词句理解题-@poetry-view-match'],
             'stem': '下列哪句古语与文段观点最贴切？', 'kaodian_signal': '古语观点匹配',
             'options': [{'key': key, 'text': row['text']} for key, row in zip('ABCD', quotes[:4])]}
        self.assertEqual(yanyu_contract_issues(q), [])
        q['options'][0]['text'] = '培壅须教根柢固，扶持莫待岁寒侵'
        self.assertTrue(any('未命中已核验引文' in issue for issue in yanyu_contract_issues(q)))

    def test_sentence_fill_mixing_real_and_invented_quotes_is_checked(self):
        from quiz_verbal import literary_option_issues
        real = quiz_verbal.literary_quotes()[0]['text']
        q = {'tags': ['言语理解与表达-语句表达-语句填空题'], 'stem': '____。各地要把这项工作抓实抓细。',
             'options': [{'key': 'A', 'text': real}, {'key': 'B', 'text': '功夫不负有心人，百炼方能成真钢'},
                         {'key': 'C', 'text': '抓实工作细节'}, {'key': 'D', 'text': '久久为功见实效'}]}
        self.assertTrue(any('未命中已核验引文' in issue for issue in literary_option_issues(q)))
        q['options'][0]['text'] = '把工作抓实抓细'
        self.assertEqual(literary_option_issues(q), [])

    def test_gov_register_rules_follow_theme_plan(self):
        ask = {'index': 1, 'tag': '言语理解与表达-逻辑填空-成语实词综合', 'difficulty': 'mid'}
        run = {'module': '言语理解与表达'}
        self.assertNotIn('政论语体（本组', quiz_verbal.writer_prompt(run, [ask], [], {}))
        ask['theme_plan'] = {'domain': '党建与作风建设', 'register': '政论评论'}
        prompt = quiz_verbal.writer_prompt(run, [ask], [], {})
        self.assertIn('政论语体（本组', prompt)
        self.assertIn('80—120字', prompt)

    def test_ordinary_context_explanation_is_not_forced_to_quote(self):
        from quiz_verbal import literary_option_issues
        q = {'tags': ['言语理解与表达-片段阅读-词句理解题-@word-context-meaning'],
             'stem': '文段中这句话是什么意思？', 'options': [{'key': 'A', 'text': '上下文限定的普通含义'}]}
        self.assertEqual(literary_option_issues(q), [])

    def test_sentence_quote_variant_reaches_actual_child(self):
        import kaofa_variants as variants
        tag = '言语理解与表达-语句表达-语句填空题-@yy-yu-ju-tian-ru'
        with tempfile.TemporaryDirectory() as tmp:
            rows = variants.assign_variants('言语理解与表达',
                [{'tag': tag, 'count': 1, 'kaofa_variant': ['quote-principle-insertion']}],
                catalog=variants.load_catalog(), ledger=Path(tmp)/'empty.jsonl', boost={})
        self.assertEqual(rows[0]['kaofa_variant_name'], '名言引语呼应')
        self.assertIn('名言、诗句', rows[0]['brief'])


class FillOptionReview(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.tag = '言语理解与表达-逻辑填空-语境分析-@opposite-relation'
        # 本组只验填空选项规则，@ 结尾的测试考点不必真进登记库；否则整套测试并发跑时
        # 别的用例把 EXAM_DB 指到临时库，这里会误报“新子考点须先 --register”。
        registration = patch('kaodian_taxonomy.registered_canonical_tags', return_value={self.tag})
        registration.start()
        self.addCleanup(registration.stop)
        self.run = {'module': '言语理解与表达', 'batch_id': 'fill', 'planned_count': 1,
                    'difficulty': 'mid', 'exam_difficulty_policy': quiz_lite.GD_EXAM_POLICY,
                    'fill_option_policy': quiz_verbal.FILL_OPTION_POLICY,
                    'verbal_quality_policy': quiz_verbal.VERBAL_QUALITY_POLICY,
                    'slots': [{'tag': self.tag, 'count': 1, 'difficulty': 'mid'}]}
        self.good = {
            'index': 1,
            'stem': '某村的民宿原以家常菜和节气农事体验吸引回头客。经营者认为这些项目“不够时髦”，便撤掉农事活动、解散厨师团队，仿建网红艺术客房和西式餐厅。然而，新项目所需人才迟迟未能配齐，原来的熟客也因乡土体验消失而不再光顾。看似是在升级业态，这样的转型实则________。填入画横线部分最恰当的一项是：',
            'options': [{'key': key, 'text': text} for key, text in zip('ABCD', ['东施效颦', '邯郸学步', '亦步亦趋', '削足适履'])],
            'answer': 'B', 'kaodian_signal': '相反相对关系（表面实质反转）',
            'analysis': '新项目因人才不足未能形成服务能力，原有乡土体验也已撤掉，体现新本领未学成、原有长处又丢失。邯郸学步概括了双重损失，东施效颦虽有模仿失当之意，但未充分体现原有优势也已丧失，故B最佳。',
        }
        self.bad = {
            'index': 1,
            'stem': '过去申领生育津贴，产妇往往要在单位盖章、医院出具证明、准备各类复印件之间辗转奔波。近年来多地推行“免申即享”改革，看似只是免除纸质证明的微小减法，实则________。它不仅需要医保部门打通与卫健、人社等系统的数据接口，以跨部门信息实时核验替代纸面自证，更推动政务服务由“群众被动跑腿”转向“系统主动兑现”，带动了基层协同治理机制的深层重组。',
            'options': [{'key': key, 'text': text} for key, text in zip('ABCD', ['牵一发而动全身', '举重若轻', '标本兼治', '见微知著'])],
            'answer': 'A', 'kaodian_signal': '相反相对关系（表面实质反转）',
            'analysis': '微小减法带动全局协同治理机制重组，对应牵一发而动全身。其余选项分别侧重能力、同时解决表象和根本问题、从细微迹象推知发展趋势。故A最佳。',
        }
        self.check = {'form_ok': True, 'form_reason': '四项都是模仿与转型相关的四字成语，褒贬和外形不突出答案。',
                      'blank_checks': [{'words': [o['text'] for o in self.good['options']],
                                        'kinds': ['成语'] * 4, 'parts_of_speech': ['谓语性'] * 4}],
                      'competitive': True, 'closest_distractor': 'A',
                      'contrast_reason': '东施效颦也能概括模仿失当；邯郸学步还包含未学成又失去原有长处，覆盖双重结果。',
                      'context_quote': '新项目所需人才迟迟未能配齐，原来的熟客也因乡土体验消失而不再光顾'}

    def model(self, raw, check):
        def call(system, prompt, temperature, timeout, **kwargs):
            if system == quiz_lite.WRITER_SYSTEM:
                return {'questions': [copy.deepcopy(raw)]}
            if quiz_verbal.is_blind_system(system):
                return {'questions': [dict(blind_ok(raw['answer'], 'mid'), id='fill_01')]}
            self.assertTrue(quiz_verbal.is_examiner_system(system))
            return {'questions': [dict(examiner_ok('mid'), id='fill_01', option_group_check=check)]}
        return call

    def test_original_question_cannot_pass_with_generic_pass_flags(self):
        q = quiz_lite.stamp(self.run, self.bad, 0, self.run['slots'][0], 'test')
        for check in (None, {'form_ok': False, 'form_reason': '唯一七字熟语混在三个四字成语中。',
                             'competitive': False, 'closest_distractor': 'C',
                             'contrast_reason': '三个错项分别对应不同维度，没有真正的近项。',
                             'context_quote': '看似只是免除纸质证明的微小减法'}):
            with self.subTest(check=check), patch.object(quiz_lite, 'call', self.model(self.bad, check)):
                result = quiz_lite.review(self.run, [q], self.run['slots'])['fill_01']
                self.assertEqual(result['verdict'], 'REJECT')
                self.assertTrue(any('逻辑填空' in issue for issue in result['issues']))
            payload = {'module': self.run['module'], 'questions': [self.bad], 'review': {
                'blind': {'1': blind_ok('A', 'mid')},
                'examiner': {'1': dict(examiner_ok('mid'), usage_checks=[], option_group_check=check)}}}
            path = self.directory / 'review.json'
            path.write_text(json.dumps(payload, ensure_ascii=False))
            with self.assertRaisesRegex(RuntimeError, '逻辑填空'):
                quiz_lite.build_dsh_review(self.run, path, 'test')

    def test_replacement_review_survives_signing_and_gate_rechecks_it(self):
        with patch.object(quiz_lite, 'call', self.model(self.good, self.check)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        self.assertEqual(results['fill_01']['examiner']['option_group_check'], self.check)
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        from generation_gate import validate_lite_review
        original = json.loads((self.directory / 'evidence/lite-review.json').read_text())
        for change in ({'form_ok': False}, {'competitive': False}, {'closest_distractor': 'B'},
                       {'closest_distractor': ['A']}, {'contrast_reason': ''},
                       {'context_quote': '带动了基层协同治理机制的深层重组'}):
            evidence = copy.deepcopy(original)
            evidence['results'][0]['examiner']['option_group_check'].update(change)
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, '逻辑填空'):
                validate_lite_review(self.directory, evidence, ['fill_01'])
        for field in ('option_group_check', 'fill_option_policy'):
            evidence = copy.deepcopy(original)
            holder = evidence['results'][0]['examiner'] if field == 'option_group_check' else evidence
            holder.pop(field)
            with self.subTest(missing=field), self.assertRaisesRegex(ValueError, '逻辑填空'):
                validate_lite_review(self.directory, evidence, ['fill_01'])

    def test_dsh_import_retains_the_same_group_evidence(self):
        payload = {'module': self.run['module'], 'questions': [self.good], 'review': {
            'blind': {'1': blind_ok('B', 'mid')},
            'examiner': {'1': dict(examiner_ok('mid'), usage_checks=[], option_group_check=self.check)}}}
        path = self.directory / 'review.json'
        path.write_text(json.dumps(payload, ensure_ascii=False))
        questions, results, log = quiz_lite.build_dsh_review(self.run, path, 'test')
        self.assertEqual(results['fill_01']['examiner']['option_group_check'], self.check)
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log, model_label='dsh-subagent')
        self.assertTrue(verify(self.directory)['ok'])

    def test_bad_option_group_is_rewritten_instead_of_only_repairing_analysis(self):
        drafts = []
        def call(system, prompt, temperature, timeout, **kwargs):
            if system == quiz_lite.WRITER_SYSTEM:
                ask = json.loads(prompt.splitlines()[1])['items'][0]
                drafts.append(ask)
                if len(drafts) > 1:
                    self.assertNotIn('repair', ask)
                return {'questions': [copy.deepcopy(self.bad if len(drafts) == 1 else self.good)]}
            raw = self.bad if len(drafts) == 1 else self.good
            return self.model(raw, None if len(drafts) == 1 else self.check)(
                system, prompt, temperature, timeout, **kwargs)
        with patch.object(quiz_lite, 'call', call), patch.object(quiz_verbal, 'balance_answer_letters', return_value=0):
            questions, results, log = quiz_lite.build_batch(self.run, 2, 'test')
        self.assertEqual(questions[0]['stem'], self.good['stem'])
        self.assertEqual(results['fill_01']['verdict'], 'PASS')
        self.assertEqual([row['asked'] for row in log], [[1], [1]])
        self.assertTrue(any('option_group_check' in issue for issue in log[0]['rejected'][0]['issues']))

    def test_legacy_receipt_and_non_fill_questions_remain_supported(self):
        self.run.pop('fill_option_policy')
        self.run.pop('verbal_quality_policy')
        with patch.object(quiz_lite, 'call', self.model(self.good, None)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        self.assertEqual(quiz_verbal.fill_option_issues(
            {**questions[0], 'tags': [TAG]}, None, 'mid'), [])

    def test_legacy_length_rule_and_easy_competition_remain_supported(self):
        q = quiz_lite.stamp(self.run, self.good, 0, self.run['slots'][0], 'test')
        easy = {**self.check, 'competitive': False, 'closest_distractor': ''}
        self.assertEqual(quiz_verbal.fill_option_issues(q, easy, 'easy'), [])
        self.assertTrue(quiz_verbal.fill_option_issues(q, easy, 'mid'))
        # Unequal lengths alone do not replace the examiner's semantic judgment.
        q['options'][2]['text'] = '紧紧跟随他人'
        self.assertEqual(quiz_verbal.fill_option_issues(q, self.check, 'mid'), [])

    def test_screenshot_and_per_blank_lengths_cannot_be_overridden_by_pass(self):
        raw = {**self.good, 'stem': '运算差距压缩至数倍以内，充其量只是一种________的性能优势。',
               'options': [{'key': k, 'text': w} for k, w in zip('ABCD', ['有限', '微弱', '压倒性', '巨大'])],
               'answer': 'A', 'analysis': '优势存在但受到限制，有限最贴切。'}
        with patch.object(quiz_lite, 'call', self.model(raw, self.check)):
            q = quiz_lite.stamp(self.run, raw, 0, self.run['slots'][0], 'test')
            result = quiz_lite.review(self.run, [q], self.run['slots'])['fill_01']
        self.assertEqual(result['verdict'], 'REJECT')
        self.assertTrue(any('字数不一致' in x for x in result['issues']))
        q['stem'] = '________，________。'
        # Total length is equal, but corresponding blanks are not.
        q['options'] = [{'key': k, 'text': w} for k, w in zip('ABCD', ['有限 显著', '微小 巨大', '压倒性 小', '轻微 强大'])]
        self.assertTrue(any('字数不一致' in x for x in quiz_verbal.verbal_quality_issues(q, {})))

    def test_new_gate_checks_types_lengths_and_exact_words(self):
        with patch.object(quiz_lite, 'call', self.model(self.good, self.check)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        from generation_gate import validate_lite_review
        original = json.loads((self.directory/'evidence/lite-review.json').read_text())
        self.assertEqual(original['verbal_quality_policy'], quiz_verbal.VERBAL_QUALITY_POLICY)
        for field, value in [('kinds', ['成语', '实词', '成语', '成语']),
                             ('parts_of_speech', ['动词', '', '动词', '动词']),
                             ('words', ['东施效颦', '邯郸学步', '亦步亦趋', '其他成语'])]:
            evidence = copy.deepcopy(original)
            evidence['results'][0]['examiner']['option_group_check']['blank_checks'][0][field] = value
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, '逻辑填空'):
                validate_lite_review(self.directory, evidence, ['fill_01'])
        # 真题同空词性未必一致（粤2026第16题），词性不同但表达类型相同仍可通过。
        evidence = copy.deepcopy(original)
        evidence['results'][0]['examiner']['option_group_check']['blank_checks'][0]['parts_of_speech'] = \
            ['动词', '形容词', '动词', '动词']
        validate_lite_review(self.directory, evidence, ['fill_01'])
        evidence = copy.deepcopy(original)
        del evidence['verbal_quality_policy']
        with self.assertRaisesRegex(ValueError, '策略不一致'):
            validate_lite_review(self.directory, evidence, ['fill_01'])

    def test_multiple_blanks_can_have_different_types_and_option_order(self):
        q = quiz_lite.stamp(self.run, self.good, 0, self.run['slots'][0], 'test')
        q['stem'] = '________资源，典籍________。'
        q['options'] = [{'key': k, 'text': w} for k, w in zip('ABCD',
                        ['盘活 浩如烟海', '发掘 车载斗量', '改造 凤毛麟角', '优化 寥若晨星'])]
        groups = list(zip(*(o['text'].split() for o in q['options'])))
        check = {'option_group_check': {'blank_checks': [
            {'words': list(groups[0]), 'kinds': ['实词'] * 4, 'parts_of_speech': ['动词'] * 4},
            {'words': list(groups[1]), 'kinds': ['成语'] * 4, 'parts_of_speech': ['形容词性'] * 4}]}}
        q['options'].reverse()
        self.assertEqual(quiz_verbal.verbal_quality_issues(q, check), [])


class SentenceOrderQuality(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.tag = '言语理解与表达-语句表达-语句排序题'
        self.run = {'module': '言语理解与表达', 'batch_id': 'order', 'planned_count': 1,
                    'difficulty': 'mid', 'exam_difficulty_policy': quiz_lite.GD_EXAM_POLICY,
                    'verbal_quality_policy': quiz_verbal.VERBAL_QUALITY_POLICY,
                    'slots': [{'tag': self.tag, 'count': 1, 'difficulty': 'mid'}]}
        self.raw = {'index': 1,
                    'stem': '将以下句子排序：\n'
                            '①但是，加工时间被挤压之后，他们对题目细节的核对明显变得仓促，常凭第一印象作答。\n'
                            '②实验要求受试者在限定时间内完成一系列判断任务，以此考察他们在压力下的反应速度与判断质量。\n'
                            '③这种反应加快与错误增多同时出现的现象，在心理学中被称为速度与准确率的权衡。\n'
                            '④把答题时限压缩到原来的一半之后，受试者的平均反应速度明显加快，提交也更干脆。\n'
                            '⑤为此，日常训练应当在提速之外兼顾准确率，避免为了追求答题数量而牺牲判断质量。\n'
                            '⑥与此同时，错误率随之上升，尤其集中在需要反复比对、逐项核验的题目上。',
                    'options': [{'key': k, 'text': w} for k, w in zip('ABCD',
                                ['④①⑥②③⑤', '②⑥③④①⑤', '②④①⑥③⑤', '③②⑥④①⑤'])],
                    'answer': 'C', 'kaodian_signal': '句群指代与话题推进',
                    'analysis': '②引入背景，应为首句，排除A、D。①说明加工受限，⑥补充后果，①应先于⑥，排除B。'}
        self.checks = [
            {'relation': 'first', 'sentences': '②', 'excluded_options': ['A', 'D'],
             'analysis_quote': '②引入背景，应为首句，排除A、D', 'reason': '其余首句缺少背景或指代对象'},
            {'relation': 'before', 'sentences': '①⑥', 'excluded_options': ['B'],
             'analysis_quote': '①说明加工受限，⑥补充后果，①应先于⑥，排除B', 'reason': '先说明信息加工受限，再补充错误率后果'}]

    def model(self, checks):
        def call(system, prompt, temperature, timeout, **kwargs):
            if system == quiz_lite.WRITER_SYSTEM:
                return {'questions': [copy.deepcopy(self.raw)]}
            if quiz_verbal.is_blind_system(system):
                return {'questions': [dict(blind_ok('C', 'mid'), id='order_01')]}
            if system == quiz_verbal.USAGE:
                return {key: 'PASS，已按实际序列核对。' for key in json.loads(prompt)}
            self.assertTrue(quiz_verbal.is_examiner_system(system))
            claims = quiz_lite.dsh_claims(self.run, self.question())
            return {'questions': [dict(examiner_ok('mid'), id='order_01', order_checks=checks,
                necessity_checks=[{'claim_index': i, 'valid': True, 'reason': '已核查实际选项'} for i in range(len(claims))]) ]}
        return call

    def question(self):
        return quiz_lite.stamp(self.run, self.raw, 0, self.run['slots'][0], 'test')

    def test_shared_pair_never_eliminates_an_option_even_with_all_pass_flags(self):
        self.raw['analysis'] = '④①构成紧邻捆绑，排除B、D。'
        checks = [{'relation': 'adjacent', 'sentences': '④①', 'excluded_options': ['B', 'D'],
                   'analysis_quote': '④①构成紧邻捆绑，排除B、D', 'reason': '虽然但是关联配对'}]
        with patch.object(quiz_lite, 'call', self.model(checks)):
            result = quiz_lite.review(self.run, [self.question()], self.run['slots'])['order_01']
        self.assertEqual(result['verdict'], 'REJECT')
        self.assertTrue(any('B项也满足' in x for x in result['issues']))
        self.assertTrue(any('D项也满足' in x for x in result['issues']))
        self.assertIn(self.raw['analysis'].rstrip('。'), quiz_lite.dsh_claims(self.run, self.question()))

    def test_valid_nonadjacent_relation_survives_signing_and_gate_rechecks(self):
        with patch.object(quiz_lite, 'call', self.model(self.checks)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, 'test')
        self.assertEqual(results['order_01']['examiner']['order_checks'], self.checks)
        quiz_lite.write_batch(self.run, self.directory, questions, 'test')
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)['ok'])
        from generation_gate import validate_lite_review
        original = json.loads((self.directory/'evidence/lite-review.json').read_text())
        for change in ({'relation': 'adjacent', 'sentences': '④①'}, {'sentences': '⑥①'},
                       {'excluded_options': ['C']}, {'analysis_quote': '旧题解析'}):
            evidence = copy.deepcopy(original)
            evidence['results'][0]['examiner']['order_checks'][1].update(change)
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, '语句排序'):
                validate_lite_review(self.directory, evidence, ['order_01'])

    def test_missing_malformed_and_incomplete_evidence_is_rejected(self):
        for checks in (None, [], [None], self.checks[:1], [{**self.checks[0], 'relation': []}],
                       [{**self.checks[0], 'excluded_options': [{}]}]):
            with self.subTest(checks=checks):
                self.assertTrue(quiz_verbal.verbal_quality_issues(self.question(), {'order_checks': checks}))
        q = self.question()
        q['options'][0]['text'] = '②④①⑥⑤⑤'
        self.assertTrue(any('遗漏' in x for x in quiz_verbal.verbal_quality_issues(q, {})))

    def test_adjacent_and_last_relations_use_real_sequences(self):
        q = self.question()
        q['options'][1]['text'] = '②④①⑥⑤③'
        q['analysis'] = '②为首句，排除A、D。⑤为尾句，排除B。⑥③紧邻，排除B。'
        for relation, pair, quote in [('last', '⑤', '⑤为尾句，排除B'),
                                      ('adjacent', '⑥③', '⑥③紧邻，排除B')]:
            checks = [{**self.checks[0], 'analysis_quote': '②为首句，排除A、D'},
                      {'relation': relation, 'sentences': pair, 'excluded_options': ['B'],
                       'analysis_quote': quote, 'reason': '对应的总结与衔接关系'}]
            with self.subTest(relation=relation):
                self.assertEqual(quiz_verbal.verbal_quality_issues(q, {'order_checks': checks}), [])

    def test_natural_label_order_and_split_sentences_are_rejected(self):
        q = self.question()
        labels = '①②③④⑤⑥'
        for sequence, blocked in [('①②③④⑤⑥', True), ('①②③④⑥⑤', True), ('①②⑤④⑥③', False),
                                  ('②④①⑥③⑤', False)]:
            with self.subTest(sequence=sequence):
                issues = quiz_verbal.order_form_issues(q, labels, sequence)
                self.assertEqual(any('自然顺序' in x for x in issues), blocked)
        four = {'stem': '将下列句子重新排列，语序正确的是（    ）。\n'
                        '①野外考察时，队员习惯用普通记号笔在标本袋上直接编号，遇到雨水或冷凝水，字迹很快就模糊。\n'
                        '②因此，标识材料的耐水性与编号规则的统一，应当提前列入考察前的准备清单。\n'
                        '③野外考察中，样品的标识看似琐碎，却直接决定后续数据能否在研究中被准确使用。\n'
                        '④等到样品运回实验室，编号已经难以辨认，同一批次的样品便无法与记录本逐条对应。'}
        self.assertTrue(quiz_verbal.order_form_issues(four, '①②③④', '①②③④'))
        self.assertEqual(quiz_verbal.order_form_issues(four, '①②③④', '①②④③'), [])
        split = {'stem': '将下列句子重新排列，语序正确的是（    ）。\n'
                         '①虽然把答题时限压缩到原来的一半，确实可以让受试者更快地完成作答并提交，\n'
                         '②但是加工深度不足会使错误率明显上升，尤其在需要反复核对的题目类型上表现得更突出。\n'
                         '③这项实验主要考察受试者在时间压力之下的判断表现，以及速度与准确之间的取舍。\n'
                         '④因此，日常训练应当在提速之外兼顾准确率，不能为了追求完成数量而牺牲判断质量与训练效果。'}
        self.assertTrue(any('完整句' in x for x in quiz_verbal.order_form_issues(split, '①②③④', '③①②④')))

    def test_thin_order_text_is_rejected_at_real_exam_volume(self):
        labels = '①②③④⑤⑥'
        question = self.question()
        self.assertEqual(quiz_verbal.order_form_issues(question, labels, '②④①⑥③⑤'), [])
        thin = {**question, 'stem': '将以下句子排序：\n' + ''.join(f'{label}短句。' for label in labels)}
        self.assertTrue(any('低于真题体量下限' in issue
                            for issue in quiz_verbal.order_form_issues(thin, labels, '②④①⑥③⑤')))
        three = {'stem': '将以下句子排序：\n①甲。\n②乙。\n③丙。'}
        self.assertTrue(any('只有3个编号' in issue
                            for issue in quiz_verbal.order_form_issues(three, '①②③', '②①③')))

    def test_independent_order_claims_are_opt_in_for_legacy_receipts(self):
        q = self.question()
        q['analysis'] = '④①捆绑即可排除B。'
        self.assertEqual(lite_necessity_claims(q, verbal=True, usage_v2=True), [])
        self.assertEqual(lite_necessity_claims(q, verbal=True, usage_v2=True, verbal_order=True), ['④①捆绑即可排除B'])

    def test_dsh_uses_same_relations_and_requires_independent_claim_checks(self):
        q = self.question()
        claims = quiz_lite.dsh_claims(self.run, q)
        claim_checks = [{'claim_index': i, 'valid': True, 'reason': 'PASS，已核查实际序列'} for i in range(len(claims))]
        examiner = dict(examiner_ok('mid'), order_checks=self.checks,
                        necessity_checks=claim_checks, usage_checks=claim_checks)
        payload = {'module': self.run['module'], 'questions': [self.raw],
                   'review': {'blind': {'1': blind_ok('C', 'mid')}, 'examiner': {'1': examiner}}}
        path = self.directory/'dsh.json'
        path.write_text(json.dumps(payload, ensure_ascii=False))
        questions, results, log = quiz_lite.build_dsh_review(self.run, path, 'test')
        self.assertEqual(results['order_01']['verdict'], 'PASS')
        # 逐句判定只做一次：考官不给 necessity_checks 时沿用独立核查官的 usage_checks，并注明来源。
        examiner.pop('necessity_checks')
        path.write_text(json.dumps(payload, ensure_ascii=False))
        questions, results, log = quiz_lite.build_dsh_review(dict(self.run, batch_id='order_merge'), path, 'test')
        self.assertEqual(results['order_merge_01']['examiner']['necessity_checks_source'], 'usage_checks')
        merged_run = dict(self.run, batch_id='order_merge')
        quiz_lite.write_batch(merged_run, self.directory / 'merge', questions, 'test')
        quiz_lite.sign(self.directory / 'merge', merged_run, results, log, model_label='dsh-subagent')
        self.assertTrue(verify(self.directory / 'merge')['ok'])
        examiner['necessity_checks'] = claim_checks
        examiner['order_checks'] = [{**self.checks[0], 'relation': 'adjacent', 'sentences': '④①'}]
        path.write_text(json.dumps(payload, ensure_ascii=False))
        with self.assertRaisesRegex(RuntimeError, '语句排序'):
            quiz_lite.build_dsh_review(self.run, path, 'test')


if __name__ == '__main__':
    unittest.main()
