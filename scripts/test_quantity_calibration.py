"""New batches restore original difficulty; frozen calibration receipts remain valid."""
import unittest
import contextlib
import io
import sys
import json
from pathlib import Path
from unittest.mock import patch
import dsh_kit
import quiz_lite
import quiz_quantity
from test_quiz_lite import FakeModel, blind_ok, examiner_ok, question
from quiz_quantity import CALIBRATION_POLICY, TRAINING_POLICY, STEM_POLICY, analysis_math_issues, training_slots, reference_for, reference_questions, quantity_review_issues, quantity_stem_issues, writer_prompt
import test_quantity_auto_gate as legacy

class QuantityCalibration(unittest.TestCase):
    def test_short_stem_limit_is_checked_locally_and_at_import_even_if_examiner_passes(self):
        self.use_training()
        self.fixture.question['stem'] = '甲' * 140
        self.fixture.manifest['generation']['quantity_stem_policy'] = STEM_POLICY
        self.fixture.check()
        self.assertEqual(quantity_stem_issues(self.fixture.question), [])
        self.fixture.question['stem'] += '乙'
        self.assertTrue(any('140字' in s for s in quiz_lite.local_issues(self.fixture.question)))
        with self.assertRaisesRegex(ValueError, '140字'):
            self.fixture.check()
        self.fixture.manifest['generation'].pop('quantity_stem_policy')
        self.fixture.check()  # 冻结旧批次不追加新篇幅策略。

    def test_visible_length_counts_formula_values_but_not_tex_markup_or_options(self):
        q = {'category':'数量关系','tags':['数量关系-数学运算-概率问题'],
             'stem':'甲'*138 + '$\\frac{1}{2}$', 'options':[{'text':'乙'*200}]}
        self.assertEqual(quantity_stem_issues(q), [])
        q['stem'] += '丙'
        self.assertTrue(quantity_stem_issues(q))
        q['category'] = '判断推理'; q['tags'] = ['判断推理-逻辑判断-加强题型']
        self.assertEqual(quantity_stem_issues(q), [])

    def test_short_multi_plan_engineering_is_allowed_by_length_check(self):
        q = {'category':'数量关系','tags':['数量关系-数学运算-工程问题-@basic-special-value'],
             'stem':'若甲先做2天，再甲乙合作3天，乙丙合作4天完成；若乙先做2天，再三队合作3天，甲做4天完成；'
                    '若丙先做4天，再乙丙合作4天，甲乙合作3天完成。实际甲丙先做2天，再三队合作3天，乙丙收尾，问共几天？'}
        self.assertEqual(quantity_stem_issues(q), [])
        q['stem'] += '甲' * 141
        self.assertEqual(len(quantity_stem_issues(q)), 1)
        self.assertIn('140字', quantity_stem_issues(q)[0])
        q['stem'] = '甲单独做需12天，乙单独做需18天。甲先做2天后，乙加入合作，问还需几天？'
        self.assertEqual(quantity_stem_issues(q), [])

    def setUp(self):
        self.fixture = legacy.QuantityAutoGate()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        f = self.fixture
        f.question['stem'] = '甲盒有2个白球、1个黑球，随机取一球，取到白球的概率为多少？'
        f.question['difficulty'] = 2
        f.manifest['generation']['exam_difficulty_policy'] = CALIBRATION_POLICY
        f.evidence['exam_difficulty_policy'] = CALIBRATION_POLICY
        self.slot = f.manifest['generation']['batch_constraints']['slot_plan'][0]
        self.slot['difficulty'] = 'hard'
        self.slot['tag'] = '数量关系-数学运算-概率问题-@classical'
        f.question['tags'] = [self.slot['tag']]
        self.check = {'reference_id': reference_for(self.slot)['id'],
                      'shortest_solution': '白球数除以总数得2/3。',
                      'difficulty_comparison': '比参照少一次分类，为基础。',
                      'structure_ok': True, 'structure_reason': '只给取球机制和必要数量。',
                      'removable_text': []}
        f.evidence['results'][0]['examiner']['quantity_check'] = self.check

    def test_new_reference_anchored_plan_uses_two_tiers(self):
        slots = [{'tag': '数量关系-数学运算-概率问题-@total-probability', 'count': 1,
                  'scope_title': '概率问题', 'difficulty': tier} for tier in ('easy', 'mid')]
        output = io.StringIO()
        args = ['quiz_lite.py', '--module', '数量关系', '--tag', self.slot['tag'],
                '--count', '3', '--batch-id', 'rollback-policy', '--plan-only',
                '--db', str(self.fixture.directory / 'unused.db'),
                '--output-dir', str(self.fixture.directory / 'batches')]
        with patch.object(sys, 'argv', args), \
                patch.object(quiz_lite, 'resolve_slots', return_value=('数量关系', slots)), \
                patch.object(quiz_lite.sqlite3, 'connect') as connect, \
                patch.object(quiz_lite, 'build_batch') as generate, contextlib.redirect_stdout(output):
            self.assertEqual(quiz_lite.main(), 0, output.getvalue())
        plan = json.loads(output.getvalue())
        self.assertEqual(plan['exam_difficulty_policy'], TRAINING_POLICY)
        self.assertEqual(plan['quantity_stem_policy'], STEM_POLICY)
        self.assertEqual([slot['difficulty'] for slot in plan['slots']], ['easy', 'mid'])
        self.assertEqual(len(plan['gd_references']), 2)
        self.assertTrue(all(r['shortest_solution'] for r in plan['gd_references']))
        connect.assert_not_called()
        generate.assert_not_called()

    def test_new_writer_receives_reference_and_its_solution(self):
        run = {'batch_id': 'rollback-policy', 'slots': [self.slot],
               'exam_difficulty_policy': TRAINING_POLICY}
        prompt = writer_prompt(run, [], [], {})
        self.assertIn('删除后不影响理解、条件或答案的背景句', prompt)
        self.assertIn('shortest_solution', prompt)
        self.assertIn('整卷档位数量用于报告，不触发追档重写', prompt)

    def test_quantity_kit_delivers_shared_rules_and_hard_evidence_fields(self):
        slots = [{**self.slot, 'difficulty': tier} for tier in ('hard', 'mid')]
        questions = [{**question(i), 'external_id': f'kit_{i:02d}'} for i in (1, 2)]
        kit = dsh_kit.build_kit(
            self.fixture.directory / 'kit',
            {'module': '数量关系', 'batch_id': 'kit', 'slots': slots},
            slots, questions, [{'claims': []}, {'claims': []}], questions, {}, False)
        hard_fields = {'insight', 'steps', 'classes', 'extra_unknowns'}
        for task in kit['tasks']:
            prompt = Path(task['prompt']).read_text()
            payload = json.loads(Path(task['input']).read_text())
            if task['role'] == 'blind':
                self.assertIn(quiz_quantity.BLIND, prompt)
                self.assertNotIn(quiz_quantity.REVIEW_CHECK, prompt)
                for row in payload['questions']:
                    self.assertTrue({'answer', 'analysis', 'declared_difficulty'}.isdisjoint(row))
            else:
                self.assertIn(quiz_quantity.REVIEW_CHECK, prompt)
                rows = json.loads(Path(task['template']).read_text())['questions']
                self.assertTrue(hard_fields.issubset(rows[0]['quantity_check']))
                self.assertTrue(hard_fields.isdisjoint(rows[1]['quantity_check']))
            for old_rule in ('90~110', '低于 60 字', '须有两个相互制约', '任何一位审核认为hard'):
                self.assertNotIn(old_rule, prompt)

    def use_training(self):
        self.fixture.manifest['generation']['exam_difficulty_policy'] = TRAINING_POLICY
        self.fixture.evidence['exam_difficulty_policy'] = TRAINING_POLICY
        self.slot.update(tag='数量关系-数学运算-概率问题-@total-probability', difficulty='mid')
        self.fixture.question['tags'] = [self.slot['tag']]
        self.check.update(reference_id=reference_for(self.slot)['id'], burden_ok=True,
                          training_value='按等可能样本计数求概率。', added_burden='没有新增分类或未知量。')

    def test_training_allows_truthful_easy_in_mid_slot_but_rejects_either_hard_rating(self):
        self.use_training()
        self.fixture.check()
        for role in ('blind', 'examiner'):
            item = self.fixture.evidence['results'][0][role]
            old = item['actual_difficulty']
            item['actual_difficulty'] = 'hard'
            with self.subTest(role=role), self.assertRaises(ValueError):
                self.fixture.check()
            item['actual_difficulty'] = old

    def test_training_burden_check_cannot_be_omitted_or_failed_after_resigning(self):
        self.use_training()
        for field, value in [('burden_ok', False), ('training_value', ''), ('added_burden', '')]:
            old = self.check.pop(field)
            with self.subTest(field=field, state='missing'), self.assertRaises(ValueError):
                self.fixture.check()
            self.check[field] = value
            with self.subTest(field=field, state='failed'), self.assertRaises(ValueError):
                self.fixture.check()
            self.check[field] = old

    def test_training_anchors_hard_targets_and_refuses_hard_reference_on_mid_slots(self):
        # 2026-11-10：hard 通道恢复。压轴槽必须锚在较难真题上；基础/常规槽仍不得挂较难参照。
        slot = {'tag': '数量关系-数学运算-工程问题-@multischeme-equation',
                'count': 1, 'difficulty': 'hard', 'brief': ''}
        [built] = training_slots([slot])
        self.assertIn(built['reference_scope'], {'exact', 'hard'})
        self.assertIn('广东2025-39', built['brief'])
        # 2026-11-12：难度按“说破即归零的结构”卡，不再要求分类次数不少于参照。
        self.assertIn('说破后的动作数不得超过参照', built['brief'])
        self.assertIn('不得靠增加对象、增加条件、增加分类或加大数字充难度', built['brief'])
        self.assertNotIn('不得少于参照', built['brief'])
        with self.assertRaisesRegex(ValueError, '较难真题参照'):
            training_slots([{'tag': '数量关系-数学运算-排列组合问题-@grouping-order-reduction',
                             'count': 1, 'difficulty': 'mid', 'brief': '只考：广东2025-42'}])

    def test_variant_without_own_mid_reference_falls_back_to_same_point(self):
        # 同变式只有较难参照时，退到同考点的中等参照，整批不再因此失败。
        slot = {'tag': '数量关系-数学运算-工程问题-@multischeme-equation',
                'count': 1, 'difficulty': 'mid', 'brief': ''}
        [built] = training_slots([slot])
        self.assertEqual(built['reference_scope'], 'sibling')
        self.assertIn('同考点另一变式', built['brief'])
        self.assertIn('广东', built['brief'])
        reference = reference_for(built)
        self.assertIn(reference['difficulty'], {'easy', 'mid'})
        self.assertEqual(reference['tag'].split('-@')[0], '数量关系-数学运算-工程问题')

    def test_number_sequence_without_reference_is_planned_with_family_anchor(self):
        # 省考题型会变，数字推理里近三年没出现的考法不能让整批规划失败：借同类数列锚难度与结构。
        slot = {'tag': '数量关系-数字推理-多级数列-@diff-triangle',
                'count': 1, 'difficulty': 'mid', 'brief': ''}
        [built] = training_slots([slot])
        self.assertEqual(built['reference_scope'], 'family')
        self.assertIn('近三年广东真题未覆盖', built['brief'])
        self.assertNotIn('只考：', built['brief'])  # 不能把别家考法顶成这题的考法
        reference = reference_for(built)
        self.assertIn(reference['difficulty'], {'easy', 'mid'})
        self.assertTrue(reference['tag'].startswith('数量关系-数字推理-'))
        self.assertNotEqual(reference['tag'].split('-@')[0], '数量关系-数字推理-多级数列')
        self.assertNotIn('grid-relations', reference['tag'])  # 数阵要配图，结构不可比，不作锚

    def test_math_operation_without_any_reference_is_planned_without_an_anchor(self):
        # 2026-11-08 用户确认：没有同考点真题参照不该让整批规划失败。
        # 延伸考法（近三年未考）本来就没有参照，按知识点页动作与常规难度命题。
        slot = {'tag': '数量关系-数学运算-溶液问题-@cross-mixing',
                'count': 1, 'difficulty': 'mid',
                'brief': '延伸考法：只考「溶质不变与浓度反推」。参照：知识点页：30%糖水80克，加水至120克。'}
        [built] = training_slots([slot])
        self.assertEqual(built['reference_scope'], 'none')
        self.assertEqual(built['brief'], slot['brief'])  # 不改写作者已给出的知识点页参照
        self.assertIsNone(reference_for(built))
        # 审核侧不再因为缺参照直接退回；其余证据字段仍照常要求。
        issues = quantity_review_issues({'stem': '甲' * 30, 'options': []},
                                        {'quantity_check': {'reference_id': '', 'shortest_solution': 'x',
                                                            'difficulty_comparison': 'y', 'structure_ok': True,
                                                            'structure_reason': 'z', 'removable_text': [],
                                                            'training_value': 'v', 'added_burden': 'w',
                                                            'burden_ok': True}},
                                        built, TRAINING_POLICY)
        self.assertNotIn('数量校准缺少同考法真题参照', issues)
        self.assertEqual(issues, [])

    def test_missing_reference_still_fails_for_slots_that_never_declared_none(self):
        # 冻结旧批次没有 reference_scope 字段：缺参照仍然报错，不静默放行。
        issues = quantity_review_issues({'stem': '甲' * 30, 'options': []}, {'quantity_check': {}},
                                        {'tag': '数量关系-数学运算-溶液问题-@cross-mixing'}, TRAINING_POLICY)
        self.assertEqual(issues, ['数量校准缺少同考法真题参照'])

    def test_analysis_arithmetic_that_does_not_match_its_claim_is_caught_locally(self):
        import re as _re
        cases = [
            ('「88」把修正量错取为第二项，算成 $6 \\times 11 + 11$。', '实为 77'),
            ('「25」把箱数当成互不相同，算 $3x+8+9=96$ 得 25.3 再取整。', '解得 26.33'),
            ('$540 \\div 60 = 60$，故答案错误。', '不成立'),
        ]
        for analysis, expected in cases:
            with self.subTest(expected=expected):
                q = {'category': '数量关系', 'tags': ['数量关系-数学运算-经济利润问题'],
                     'stem': '某店进货100件，售价每件20元。', 'analysis': analysis}
                self.assertTrue(any(expected in issue for issue in analysis_math_issues(q)),
                                analysis_math_issues(q))
                self.assertTrue(any(_re.search('算式|方程', issue) for issue in quiz_lite.local_issues(q)))

    def test_expression_split_by_math_markup_is_not_reported_as_a_mismatch(self):
        # 「合计8+1+$\frac{1}{2}$=9.5」里的 $…$ 只是算式的一截，
        # 不能把 0.5 当成完整算式去和结论 9.5 硬比（2026-11-08 实测假警报）。
        q = {'category': '数量关系', 'tags': ['数量关系-数学运算-工程问题'],
             'stem': '甲机单独耕完需8小时，乙机需12小时，交替耕地共需多少小时？',
             'analysis': '第9小时轮到甲，完成3，余1；乙每小时2，再做$\\frac{1}{2}$小时。'
                         '合计8+1+$\\frac{1}{2}$=9.5小时，余量不能除以周期效率和5。'}
        self.assertEqual(analysis_math_issues(q), [])
        # 同样的片段单独成句时仍然要抓出错误结论。
        wrong = {**q, 'analysis': '直接计算 $\\frac{1}{2}$，得 9.5。'}
        self.assertTrue(analysis_math_issues(wrong))

    def test_analysis_arithmetic_check_keeps_normal_number_work(self):
        clean = [
            '「88」把修正量错取为第二项的2倍，算成 $6 \\times 11 + 22$。',
            '$4500-3960=540$，$540 \\div 60=9$，故破损 9 件。',
            '$96 \\div 60\\% = 160$，原价为 160 元。',
            '$61 \\div 5 = 12$（取整），余 1 人。',
            '$10\\text{小时} - 30\\text{分钟}$ 需换算后再减。',
            '$40T=50(T-4)$ 解得 $T=20$。',
            '$\\frac{3}{4}\\times\\frac{2}{3}=\\frac{1}{2}$。',
        ]
        q = {'category': '数量关系', 'tags': ['数量关系-数学运算-工程问题'],
             'stem': '甲单独做需12天，乙单独做需18天，问合作几天完成？'}
        for analysis in clean:
            with self.subTest(analysis=analysis):
                q['analysis'] = analysis
                self.assertEqual(analysis_math_issues(q), [])

    def test_new_server_and_dsh_preserve_training_value_and_burden_evidence(self):
        self.use_training()
        run = {'module': '数量关系', 'batch_id': 'training', 'planned_count': 1,
               'difficulty': 'mid', 'slots': [self.slot], 'exam_difficulty_policy': TRAINING_POLICY}
        raw = question(1)
        blind = blind_ok(raw['answer'], 'easy')
        examiner = {**examiner_ok('mid'), 'quantity_check': self.check}
        stamped = quiz_lite.stamp(run, raw, 0, self.slot, 'test')
        self.assertEqual(stamped['source_evidence'], {'gd_quantity_reference_id': reference_for(self.slot)['id']})
        fake = FakeModel([], {'training_01': blind}, {'training_01': examiner})
        with patch.object(quiz_lite, 'call', fake):
            checked = quiz_lite.review(run, [stamped], [self.slot])['training_01']
        self.assertEqual(checked['verdict'], 'PASS', checked['issues'])
        self.assertEqual(checked['examiner']['quantity_check'], self.check)
        path = self.fixture.directory / 'training.json'
        path.write_text(json.dumps({'module': '数量关系', 'auditor': 'dsh-subagent',
            'questions': [raw], 'review': {'blind': {'1': blind}, 'examiner': {'1': examiner}}}))
        questions, results, log = quiz_lite.build_dsh_review(run, path, 'test')
        self.assertFalse(log[-1]['rejected'])
        self.assertEqual(questions[0]['difficulty'], 2)
        self.assertEqual(results['training_01']['examiner']['quantity_check'], self.check)

    def test_frozen_target_is_soft_and_lower_review_is_saved(self):
        self.fixture.check()
        self.fixture.question['difficulty'] = 3
        with self.assertRaises(ValueError):
            self.fixture.check()

    def test_reject_missing_wrong_or_failed_evidence(self):
        for key, value in [('reference_id', 'wrong'), ('shortest_solution', ''),
                           ('difficulty_comparison', ''), ('structure_reason', ''),
                           ('structure_ok', False), ('removable_text', ['为提高效率'])]:
            old = self.check[key]
            self.check[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.fixture.check()
            self.check[key] = old
        self.fixture.evidence['results'][0]['examiner'].pop('quantity_check')
        with self.assertRaises(ValueError):
            self.fixture.check()

    def test_reject_exact_original_even_when_resigned(self):
        self.fixture.question['stem'] = reference_questions()[0]['stem']
        with self.assertRaisesRegex(ValueError, '真题原文'):
            self.fixture.check()

    def test_server_and_dsh_preserve_calibration_evidence(self):
        run = {'module': '数量关系', 'batch_id': 'cal', 'planned_count': 1,
               'difficulty': 'hard', 'slots': [self.slot],
               'exam_difficulty_policy': CALIBRATION_POLICY}
        raw = question(1)
        blind = blind_ok(raw['answer'], 'easy')
        examiner = {**examiner_ok('mid'), 'quantity_check': self.check}
        stamped = quiz_lite.stamp(run, raw, 0, self.slot, 'test')
        fake = FakeModel([], {'cal_01': blind}, {'cal_01': examiner})
        with patch.object(quiz_lite, 'call', fake):
            checked = quiz_lite.review(run, [stamped], [self.slot])['cal_01']
        self.assertEqual(checked['verdict'], 'PASS', checked['issues'])
        self.assertEqual(checked['examiner']['quantity_check'], self.check)
        path = self.fixture.directory / 'dsh.json'
        path.write_text(json.dumps({'module': '数量关系', 'auditor': 'dsh-subagent',
            'questions': [raw], 'review': {'blind': {'1': blind}, 'examiner': {'1': examiner}}}))
        questions, results, log = quiz_lite.build_dsh_review(run, path, 'test')
        self.assertFalse(log[-1]["rejected"])
        self.assertEqual(questions[0]['difficulty'], 2)
        self.assertEqual(results['cal_01']['examiner']['quantity_check'], self.check)

    def test_no_mechanical_length_cutoff(self):
        q = {'stem': '必要条件。' * 100}
        self.assertEqual(quantity_review_issues(q, {'quantity_check': self.check}, self.slot), [])

    def test_other_modules_cannot_adopt_quantity_policy(self):
        self.fixture.question['category'] = '判断推理'
        with self.assertRaises(ValueError):
            self.fixture.check()

    def test_reference_restores_fraction_options_and_grid(self):
        for tag, reference_id in (
                ('数量关系-数字推理-分数数列-@fraction-expand', '2024-33'),
                ('数量关系-数字推理-分数数列-@fraction-expand', '2025-34'),
                ('数量关系-数字推理-分数数列-@fraction-expand', '2026-35'),
                ('数量关系-数字推理-机械划分-@grid-relations', '2024-31'),
                ('数量关系-数字推理-机械划分-@grid-relations', '2025-35')):
            slot = {'tag': tag, 'brief': '广东' + reference_id}
            reference = reference_for(slot)
            self.assertIn('source_note', reference)
            check = {**self.check, 'reference_id': reference['id']}
            issues = quantity_review_issues({'stem': reference['stem']}, {'quantity_check': check}, slot)
            self.assertTrue(any('真题原文' in issue for issue in issues))
        reference = reference_for({'tag': '数量关系-数字推理-分数数列-@fraction-expand',
                                   'brief': '广东2026-35'})
        self.assertEqual(len(reference['options']), 4)

    def test_policy_mismatch_fails(self):
        self.fixture.evidence.pop('exam_difficulty_policy')
        with self.assertRaises(ValueError):
            self.fixture.check()

    def test_hard_burden_caps_reject_enumeration_inflation(self):
        """2026-11-12：压轴不得靠加分类/加未知量/加枚举抬档；参照=2025-45（3步、1类）。"""
        slot = {'tag': '数量关系-数学运算-概率问题-@classical', 'count': 1,
                'difficulty': 'hard', 'reference_scope': 'exact'}
        reference = reference_for(slot)
        base = {'reference_id': reference['id'], 'shortest_solution': '分步计数',
                'difficulty_comparison': '与参照相当', 'structure_ok': True,
                'structure_reason': '只给抽样机制', 'removable_text': [],
                'burden_ok': True, 'training_value': '唯一结构计数', 'added_burden': '无',
                'insight': '8次抽取盖5个对象必有两处重复', 'steps': 3,
                'classes': 1, 'extra_unknowns': 0}
        question = {'stem': '某题', 'options': [], 'content': '某题'}

        def issues(**changes):
            check = {**base, **changes}
            return quantity_review_issues(question, {'quantity_check': check}, slot, TRAINING_POLICY)

        self.assertFalse(issues())
        self.assertTrue(any('分类数' in s for s in issues(classes=3)))
        self.assertTrue(any('动作数' in s for s in issues(steps=5)))
        self.assertTrue(any('未知量' in s for s in issues(extra_unknowns=1)))
        self.assertTrue(any('insight' in s for s in issues(insight='')))
        self.assertTrue(any('steps' in s for s in issues(steps=None)))

    def test_repeat_key_catches_same_skeleton_across_sets(self):
        """同末级+同参数画像+同设问 = 同母题；11-11 的 10669/10683 与 10729/10772 即此情形。"""
        from kaofa_variants import repeat_key, repeat_issues
        a = '某农技题库共 7 道题。3 名农技员各自独立地从题库中随机抽取 3 道不同的题作答，问恰有 1 道题没有被抽到的概率是（ ）'
        b = '3 名外派人员参加面试，每人在 7 道考题中随机抽取 3 道不同的题作答，求恰有 1 道题未被抽到的概率'
        c = '4 名调查员各自从 6 个候补监测样点中随机选择 2 个不同样点，恰有 1 个样点没有被任何选到的概率'
        d = '某仿生实验室有 6 种荷叶表面结构样本，4 名研究者每人随机抽取 2 种样本观测，恰有 1 种样本没有被任何研究者抽到的概率'
        leaf = '数量关系-数学运算-概率问题-@classical'
        self.assertEqual(repeat_key(a, leaf), repeat_key(b, leaf))
        self.assertEqual(repeat_key(c, leaf), repeat_key(d, leaf))
        self.assertNotEqual(repeat_key(a, leaf), repeat_key(c, leaf))
        hits = repeat_issues([{'stem': b, 'tag': leaf}],
                             [{'stem': a, 'tag': leaf, 'batch_id': 'B1', 'index': 12}])
        self.assertTrue(hits and '同母题' in hits[0])
        self.assertFalse(repeat_issues([{'stem': b, 'tag': leaf}], []))


if __name__ == '__main__':
    unittest.main()
