import copy
import unittest

import seq_rules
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

    def test_grid_keeps_real_positions_but_rejects_story(self):
        tag = '数量关系-数字推理-机械划分-@grid-relations'
        stem = ('下列各组数阵，问号处应填入的数字是：\n'
                r'$$\begin{array}{ccc}&6&\\ 3&18&5\\ &4&\end{array}\quad'
                r'\begin{array}{ccc}&9&\\ 2&53&7\\ &5&\end{array}\quad'
                r'\begin{array}{ccc}&8&\\ 3&14&4\\ &6&\end{array}\quad'
                r'\begin{array}{ccc}&15&\\ 4&?&3\\ &6&\end{array}$$')
        row = _seq_row(stem, ['78', '69', '42', '21'], 'D', tag=tag)
        self.assertEqual(quiz_quantity.sequence_stem_issues(row), [])
        self.assertEqual(quiz_lite.local_issues(row), [])
        validate_paper_hard_rules({'generation': {'batch_constraints': {'targeted_drill': True}}}, [row])
        self.assertTrue(quiz_quantity.sequence_stem_issues({**row, 'tags': [SEQ]}))
        self.assertTrue(quiz_quantity.sequence_stem_issues({**row, 'stem': '某工厂加工零件，统计生产数据如下：' + stem}))

    def test_grid_position_fields_are_rejected_before_review_and_import(self):
        stems = [
            r'$$\begin{array}{ccccc}上&下&左&右&中心\\ 6&4&3&5&18\\ 9&5&2&7&53\\ 8&6&3&4&14\\ 15&6&4&3&?\end{array}$$',
            r'$$\begin{array}{ccccc}\text{上}&\text{下}&\text{左}&\text{右}&\text{中心}\\ 6&4&3&5&18\end{array}$$',
            r'$$\begin{array}{cccccc}&\mathrm{右}&\mathbf{中心}&\text{左}&\text{下}&\text{上}\\ &5&18&3&4&6\end{array}$$',
            '|上|下|左|右|中心|\n|6|4|3|5|18|\n|15|6|4|3|?|',
            '|位置|第一组|第二组|第三组|\n|上|2|4|5|\n|下|7|3|6|\n|左|3|6|4|\n|右|5|2|3|\n|中心|29|24|（ ）|',
        ]
        for stem in stems:
            with self.subTest(stem=stem):
                row = _seq_row(stem, ['78', '69', '42', '21'], 'D',
                               tag='数量关系-数字推理-机械划分-@grid-relations')
                self.assertTrue(any('表格字段' in issue for issue in quiz_lite.local_issues(row)))
                with self.assertRaisesRegex(ValueError, '表格字段'):
                    validate_paper_hard_rules({'generation': {'batch_constraints': {'targeted_drill': True}}}, [row])

    def test_ordinary_numeric_table_and_image_grid_are_allowed(self):
        tag = '数量关系-数字推理-机械划分-@grid-relations'
        for stem in [
            r'$$\begin{array}{ccccc}6&4&3&5&18\\ 9&5&2&7&53\\ 8&6&3&4&14\\ 15&6&4&3&?\end{array}$$',
            r'$$\begin{array}{ccc}\text{左}&\text{中心}&\text{右}\\ 3&18&5\\ 2&53&7\\ 4&?&3\end{array}$$',
        ]:
            self.assertEqual(quiz_quantity.sequence_stem_issues({'tags': [tag], 'stem': stem}), [])
        self.assertEqual(quiz_quantity.sequence_stem_issues({
            'tags': [tag], 'stem': '问号处应填（ ）。', 'stem_images': ['/q-images/grid.svg']}), [])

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
                     '$\\frac{1}{2}$，$1$，$\\frac{7}{6}$，$\\frac{5}{4}$，（ ），$\\frac{4}{3}$',
                     '6，8，3，16，24，2，12，4，（ ），（ ）']:
            self.assertEqual(quiz_quantity.sequence_stem_issues({'tags': [SEQ], 'stem': stem}), [])
            self.assertEqual(quiz_lite.local_issues(q('seq_2027_q32', tag=SEQ, stem=stem)), [])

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


def _seq_row(stem, texts, answer, tag=SEQ):
    return {'external_id': 'seq_x', 'category': '数量关系', 'sub_category': '数字推理',
            'tags': [tag], 'stem': stem, 'answer': answer, 'analysis': '解析' * 20,
            'question_type': 'single', 'difficulty': 2,
            'options': [{'key': key, 'text': text, 'images': []} for key, text in zip('ABCD', texts)]}


class SequenceFormGate(unittest.TestCase):
    """只拦命题硬伤，不限定考法；广东真题一条都不能被误伤。"""

    def test_detached_first_term_is_rejected(self):
        row = _seq_row('97，17，31，45，59，（    ）', ['67', '73', '71', '77'], 'B')
        issues = seq_rules.sequence_style_issues(row)
        self.assertTrue(any('首项游离' in issue for issue in issues), issues)

    def test_first_term_can_define_the_repeated_increment(self):
        for stem in ['12，13，25，37，49，（ ）', '14，17，31，45，59，（ ）']:
            row = _seq_row(stem, ['46', '57', '61', '78'], 'C')
            self.assertEqual(seq_rules.sequence_style_issues(row), [])
            self.assertIn('整体:首项作增量', seq_rules.cross_rules(seq_rules.parse_sequence(stem)))

    def test_local_only_rule_with_four_terms_is_rejected(self):
        # 场次 682 第 4 题：只有"整数=十分位×百分位"，没有跨项规律，且只给 4 项
        row = _seq_row('16.28，27.39，35.57，42.67，（    ）',
                       ['54.69', '48.69', '45.68', '56.79'], 'A')
        issues = seq_rules.sequence_style_issues(row)
        self.assertTrue(any('单层自洽且样本不足' in issue for issue in issues), issues)

    def test_more_terms_lift_local_only_question(self):
        row = _seq_row('16.28，27.39，35.57，42.67，54.69，（    ）',
                       ['66.7', '67.8', '68.9', '69.1'], 'A')
        self.assertEqual(seq_rules.sequence_style_issues(row), [])

    def test_batch_good_sequences_pass(self):
        for stem, answer in [('3，4，14，4，5，22，5，7，37，6，9，（    ）', 'D'),
                             ('27，4，125，16，343，36，（    ）', 'A'),
                             ('$\\frac{7}{4}$，$\\frac{16}{11}$，$\\frac{27}{19}$，$\\frac{43}{31}$，'
                              '$\\frac{65}{48}$，$\\frac{91}{68}$，（    ）', 'C')]:
            row = _seq_row(stem, ['1', '2', '3', '4'], answer)
            self.assertEqual(seq_rules.sequence_style_issues(row), [], stem)

    def test_guangdong_real_questions_are_never_rejected(self):
        real = [
            '12，13，25，37，49，（ ）',                           # 粤2025第32：首项作增量
            '1，4，27，16，125，36，（ ）',                        # 粤2025第33：隔项幂次
            '17，27，39，（ ）',                                    # 粤2022第31：只有 3 项
            '389，569，479，587，299，（ ）',                        # 粤2021第34：数位和恒为 20
            '92.46，84.42，76.38，68.34，（ ）',                     # 粤2023第27：组内倍数 + 小数列等差
            '9.19，4.27，5.35，2.43，（ ）',                         # 粤2020第28：小数列等差
            '3，5，20，4，6，30，7，9，72，12，14，（ ）',           # 粤2026第34：11 项三重分组
            '23，24，22，25，21，26，（ ），（ ）',                  # 粤2021第31：双空交叉
            '1，0，1，5，4，5，9，（ ）',                            # 粤2022第30：周期差
            '1，11，23，33，45，55，67，（ ）',                      # 粤2024第32：数位两列
            '21.98，18.77，17.49，14.55，（ ）',                     # 粤2024第34：整数小数交叉
        ]
        for stem in real:
            row = _seq_row(stem, ['1', '2', '3', '4'], 'A')
            self.assertEqual(seq_rules.sequence_style_issues(row), [], stem)

    def test_grid_and_radical_sequences_are_skipped(self):
        grid = ('从所给的四个选项中，选出最合适的一项填入表格中，使各行均满足相同的规律。'
                r'$$\begin{array}{ccc}4&6&5\\7&3&8\end{array}$$')
        radical = r'$2+\sqrt{6}$，6，$5+\sqrt{13}$，$7+3\sqrt{2}$，$11+2\sqrt{6}$，（    ）'
        for stem in (grid, radical):
            self.assertEqual(seq_rules.sequence_style_issues(_seq_row(stem, ['1', '2', '3', '4'], 'A')), [])

    def test_paper_gate_raises_on_detached_first_term(self):
        row = _seq_row('97，17，31，45，59，（    ）', ['67', '73', '71', '77'], 'B')
        manifest = {'generation': {'batch_constraints': {'targeted_drill': True}}}
        with self.assertRaisesRegex(ValueError, '首项游离'):
            validate_paper_hard_rules(manifest, [row])


if __name__ == '__main__':
    unittest.main()
