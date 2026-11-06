"""整卷超额时只回修冲突题；无法定位的问题不能退化成整卷重出。"""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import ziliao_agent_paper as paper


class Recovery(unittest.TestCase):
    def test_repairs_only_extra_lookup_and_keeps_other_questions(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'batch'
            out.mkdir()
            questions = [{'external_id': f'batch-M{m:02d}-Q{n}', 'family': 'growth',
                          'stem': '同比增长约多少', 'explanation': '(12.4-11.2)/11.2≈10.7%'}
                         for m in range(1, 5) for n in range(1, 6)]
            questions[1].update(stem='增速排序正确的是', explanation='直接读取4个增速。')
            questions[10].update(family='detail', stem='数值最大的是', explanation='直接读数。')
            questions[5].update(family='detail', stem='数值最大的是', explanation='直接读数。')
            questions[15].update(family='detail', stem='数值最大的是', explanation='直接读数。')
            original = copy.deepcopy(questions)

            def assemble(*args):
                (out / 'questions.json').write_text(json.dumps(questions))

            def repair(mid, targets):
                self.assertEqual(mid, 'M01')
                self.assertEqual(list(targets), ['2'])
                questions[1]['explanation'] = '(12.4-11.2)/11.2≈10.7%'
                return Path(tmp) / mid

            with patch('ziliao_checklist.DETAIL_MAX', 3), \
                 patch.object(paper, 'assemble_paper', side_effect=assemble), \
                 patch.object(paper, 'issue_assembly', side_effect=[ValueError('读数超额'), {}]):
                paper.assemble_with_repairs(out, [Path(tmp) / f'M{i:02d}' for i in range(1, 5)],
                                            [], 'test', 'mid', repair)
            self.assertEqual([q for i, q in enumerate(questions) if i != 1],
                             [q for i, q in enumerate(original) if i != 1])

    def test_unknown_gate_error_does_not_regenerate_questions(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / 'questions.json').write_text('[]')
            with patch.object(paper, 'assemble_paper'), \
                 patch.object(paper, 'issue_assembly', side_effect=ValueError('签名无效')), \
                 patch.object(paper, 'worker', create=True) as repair:
                with self.assertRaisesRegex(ValueError, '签名无效'):
                    paper.assemble_with_repairs(out, [], [], 'test', 'mid', repair)
                repair.assert_not_called()


if __name__ == '__main__':
    unittest.main()
