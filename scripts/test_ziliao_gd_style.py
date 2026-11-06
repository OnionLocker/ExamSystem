"""广东2024—2026材料形态、个数上限及升降选项的离线回归。"""
import random
import unittest

from quality_orchestrator import public_question
from ziliao_checklist import paper_issues, question_style_issues, rounding_issues
from ziliao_material_tools import build_question, finalize_material, mode_of
from ziliao_parallel_runner import valid_material
from ziliao_tracks import material_realism_errors, gd_rotating_paper, validate_gd_quota


class GuangdongStyleTest(unittest.TestCase):
    def test_count_stays_within_population_for_every_answer_position(self):
        for population in (3, 5, 8):
            for value in range(population + 1):
                for letter in 'ABCD':
                    q, c = build_question({'stem': '满足条件的有（ ）个', 'analysis': '逐一判断。',
                                           'population': population, 'value_expr': str(value)},
                                          {'kind': 'count', 'tag': 't', 'answer_key': letter}, 1, 'm')
                    values = [int(o['text']) for o in q['options']]
                    self.assertEqual(values, sorted(set(values)))
                    self.assertTrue(all(0 <= v <= population for v in values))
                    self.assertEqual(c['options'][q['answer']], value)
        with self.assertRaises(ValueError):
            build_question({'stem': '有几个', 'population': 5, 'value_expr': '6'},
                           {'kind': 'count', 'tag': 't'}, 1, 'm')

    def test_signed_options_pair_two_magnitudes_with_two_directions(self):
        self.assertEqual(mode_of({'kind': 'share_change', 'kaofa_variant_name': '两期比重升降判断',
                                  'brief': '问某部分占比上升还是下降，选项可带幅度。'}), 'signed')
        for value in (1.74, -1.74):
            for letter in 'ABCD':
                q, c = build_question({'stem': '比重比上年（ ）', 'analysis': '依据数据计算。',
                                       'value_expr': str(value), 'wrong_expr': '11.3-7.9', 'decimals': 1},
                                      {'kind': 'share_change', 'tag': 't', 'answer_key': letter}, 1, 'm')
                self.assertEqual(q['answer'], letter)
                self.assertEqual(sum(o['text'].startswith('上升') for o in q['options']), 2)
                self.assertEqual(sum(o['text'].startswith('下降') for o in q['options']), 2)
                self.assertEqual(len(set(o['text'] for o in q['options'])), 4)
                self.assertFalse(question_style_issues(q, c, {'kind': 'share_change'}))

    def test_table_only_has_no_required_prose_or_artificial_rounding_group(self):
        figure = {'kind': 'table', 'title': '广东省体育场地', 'headers': ['类别', '数量', '面积'],
                  'rows': [['甲', '23.4', '114.5'], ['乙', '34.7', '237.8'],
                           ['丙', '45.2', '352.1'], ['丁', '56.9', '482.3']]}
        material = finalize_material({'content': '', 'figure': figure, 'groups': []}, random.Random(1))
        material['reading_profile'] = 'table_only'
        self.assertTrue(valid_material({'material': material}))
        self.assertEqual(rounding_issues(material), [])
        self.assertEqual(material_realism_errors(material), [])
        reviewed = public_question({'material_content': '', 'material_figure': figure})
        self.assertEqual(reviewed['figure'], figure)

    def test_chart_length_and_necessary_reading_are_checked(self):
        material = {'external_id': 'm', 'reading_profile': 'chart', 'content': '广州市。',
                    'figure': {'kind': 'bars', 'series': [{'values': [114.5, 237.8, 352.1, 482.3]}]}}
        questions = [{'external_id': f'm-Q{i}', 'material_id': 'm', 'data_source': 'text',
                      'explanation': '正文数据计算。'} for i in range(1, 6)]
        self.assertTrue(any('至少3题' in e for e in paper_issues([material], questions)))
        for q in questions[:3]:
            q.update(data_source='figure', explanation='从图中取数114.5与237.8，237.8-114.5=123.3。')
        self.assertFalse(paper_issues([material], questions))
        material['content'] = '广州市' * 101
        self.assertTrue(any('300字' in e for e in material_realism_errors(material)))

    def test_original_paper_structures_are_reachable(self):
        seen, judges, two_readings, chart_final = set(), set(), False, False
        for seed in range(60):
            types, slots = gd_rotating_paper(rng=random.Random(seed))
            validate_gd_quota(slots)
            seen.add(tuple(types))
            judges.add(sum(s['kind'] == 'judge' for s in slots))
            two_readings |= any(sum(s['family'] == 'detail' for s in slots[i:i+5]) == 2 for i in range(0, 20, 5))
            chart_final |= any(s['kind'] == 'chart_match' for s in slots[4::5])
        self.assertGreaterEqual(len(seen), 3)
        self.assertTrue(any(layout[0] == 'table_only' for layout in seen))
        self.assertEqual(judges, {3, 4, 6})
        self.assertTrue(two_readings and chart_final)

    def test_material_writer_receives_every_judgment_requirement(self):
        from ziliao_material_pipeline import material_needs
        text = material_needs({'question_plan': '五题组合', 'slots': [
            {'kind': 'judge', 'judge_mix': '比较增长量'},
            {'kind': 'judge', 'judge_mix': '对照文字依据'}]})
        self.assertIn('第1题', text)
        self.assertIn('第2题', text)
        self.assertIn('对照文字依据', text)


if __name__ == '__main__':
    unittest.main()
