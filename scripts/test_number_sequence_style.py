import copy
import unittest
from unittest.mock import patch

import quiz_lite
import quiz_quantity
import theme_diversity as themes
from generation_gate import validate_paper_hard_rules
from test_theme_diversity import q, semantic_all_pass
from test_quiz_lite import FakeModel, question, blind_ok, examiner_ok

SEQ = '数量关系-数字推理-递推数列'
MATH = '数量关系-数学运算-最值问题'


class NumberSequenceStyle(unittest.TestCase):
    def test_mixed_batch_reassigns_sparse_theme_entry_and_retries_only_math(self):
        slots = [{'tag': SEQ, 'count': 3}, {'tag': MATH, 'count': 1}]
        plan = themes.build_plan('数量关系', slots)['plan']
        run = {'module': '数量关系', 'batch_id': 'mixed', 'planned_count': 4,
               'slots': slots, 'difficulty': None, 'theme_plan': plan}
        rows = [question(i, stem=f'{i}，{i+2}，{i+4}，（ ）') for i in range(1, 4)] + [question(4)]
        fake = FakeModel([rows[:3], rows[3:], [question(4, stem='某机关八个科室共完成六百二十件任务，问第二名最少完成多少件？')]],
                         {f'mixed_{i:02d}': blind_ok(tier='mid') for i in range(1, 5)},
                         {f'mixed_{i:02d}': examiner_ok('mid') for i in range(1, 5)})
        replacement = {**plan[0], 'core_issue': '替换后的核心问题'}
        audits = [{'ok': False, 'reject_indices': [4], 'items': [], 'violations': []}, {'ok': True}]
        with patch.object(quiz_lite, 'call', fake), patch.object(themes, 'theme_issues', return_value=[]), \
             patch('quiz_verbal.balance_answer_letters'), \
             patch.object(themes, 'audit_batch', side_effect=audits), \
             patch.object(themes, 'reassign_entry', return_value=replacement):
            questions, results, log = quiz_lite.build_batch(run, 2, 'test')
        self.assertEqual([r['asked'] for r in log], [[1, 2, 3, 4], [4]])
        self.assertEqual(run['theme_plan'], [replacement])
        self.assertEqual([q['external_id'] for q in questions], [f'mixed_{i:02d}' for i in range(1, 5)])
        self.assertEqual(len(results), 4)

    def test_grid_array_with_conventional_instruction(self):
        stem = ('从所给的四个选项中，选出最合适的一项填入表格中，使各行均满足相同的规律。'
                r'$$\begin{array}{ccc}4&6&5\\7&3&8\end{array}$$')
        self.assertEqual(quiz_quantity.sequence_stem_issues({
            'tags': ['数量关系-数字推理-机械划分-@grid-relations'], 'stem': stem}), [])

    def test_grid_keeps_necessary_position_labels_but_rejects_story(self):
        tag = '数量关系-数字推理-机械划分-@grid-relations'
        stem = ('下表给出了三组数阵中外周与中心的对应数字，其中中心数字均由外周数字按同一运算规律计算得出：\n'
                '|位置|第一组|第二组|第三组|\n|上|2|4|5|\n|下|7|3|6|\n|左|3|6|4|\n|右|5|2|3|\n|中心|29|24|（ ）|\n问号处应填入的数字是：')
        row = q('grid_1', tag=tag, stem=stem)
        self.assertEqual(quiz_quantity.sequence_stem_issues(row), [])
        validate_paper_hard_rules({'generation': {'batch_constraints': {'targeted_drill': True}}}, [row])
        self.assertTrue(quiz_quantity.sequence_stem_issues({**row, 'tags': [SEQ]}))
        self.assertTrue(quiz_quantity.sequence_stem_issues({**row, 'stem': '某工厂加工零件，统计生产数据如下：' + stem}))

    def test_pure_sequence_has_no_theme_even_with_requested_topic(self):
        for topic in (None, '农业'):
            plan = themes.build_plan('数量关系', [{'tag': SEQ, 'count': 5}], topic=topic)
            self.assertEqual(plan['plan'], [])
            self.assertEqual(plan['quota'], {})

    def test_short_pure_sequence_is_valid_but_story_is_rejected_twice(self):
        question = q('sequence_1', tag=SEQ, stem='1，3，7，（ ）')
        self.assertEqual(quiz_lite.local_issues(question), [])
        manifest = {'generation': {'batch_constraints': {'targeted_drill': True}}}
        validate_paper_hard_rules(manifest, [question])
        for prefix in ['为遏制耕地撂荒，某村各批复耕面积依次为：', '针对智能客服适老化，记录的数据量为：']:
            bad = {**question, 'stem': prefix + question['stem']}
            self.assertTrue(quiz_quantity.sequence_stem_issues(bad))
            self.assertTrue(quiz_lite.local_issues(bad))
            with self.assertRaisesRegex(ValueError, '数字推理题干只给数列本体'):
                validate_paper_hard_rules(manifest, [bad])
        math = {**question, 'tags': [MATH], 'stem': '某村复耕面积为1、3、7亩，合计多少亩？'}
        self.assertEqual(quiz_quantity.sequence_stem_issues(math), [])

    def test_fraction_and_conventional_instruction_are_allowed(self):
        for stem in ['观察下列数列，选择最合适的一项填入括号：3，7，19，55，163，（ ）',
                     '$\\frac{1}{2}$，$1$，$\\frac{7}{6}$，$\\frac{5}{4}$，（ ），$\\frac{4}{3}$']:
            self.assertEqual(quiz_quantity.sequence_stem_issues({'tags': [SEQ], 'stem': stem}), [])

    def test_mixed_plan_and_audit_keep_original_indices(self):
        slots = [{'tag': SEQ, 'count': 1}, {'tag': MATH, 'count': 1}, {'tag': SEQ, 'count': 1}, {'tag': MATH, 'count': 2}]
        plan = themes.build_plan('数量关系', slots)
        self.assertEqual([p['index'] for p in plan['plan']], [2, 4, 5])
        questions = []
        for index in range(1, 6):
            row = q(f'mixed_{index}', tag=SEQ if index in (1, 3) else MATH)
            entry = themes.plan_entry(plan, index)
            if entry:
                row['theme_meta'] = {**entry, 'argument_structure': ''}
            else:
                row['stem'] = '1，3，7，（ ）'
                row.pop('theme_meta')
            questions.append(row)
        audit = themes.audit_batch(module='数量关系', batch_id='mixed', questions=questions,
                                   plan=plan, semantic_fn=semantic_all_pass)
        self.assertTrue(audit['ok'], audit)
        self.assertEqual([f"{p['ai']}-{p['bi']}" for p in audit['pairs']], ['2-4', '2-5', '4-5'])
        manifest = {'batch_id': 'mixed', 'generation': {'theme_plan': plan['plan']}}
        themes.validate_audit(audit, questions, manifest)
        broken = copy.deepcopy(audit)
        broken['items'].pop()
        with self.assertRaises(ValueError):
            themes.validate_audit(broken, questions, manifest)


if __name__ == '__main__':
    unittest.main()
