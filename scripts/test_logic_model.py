#!/usr/bin/env python3
import unittest
import copy

import logic_model as lm

TRANSLATION = {
    "vars": [{"name": n, "values": ["bool"]} for n in ("考核", "证书", "小陈培训")],
    "constraints": ["implies(证书, 考核)", "not 考核"],
    "options": {"A": "not 证书", "B": "考核", "C": "证书 or 考核", "D": "not 小陈培训"},
    "ask": "must_true",
}

# 甲：乙说谎；乙：丙说谎；丙：甲乙都说谎。只有一人说真话。
TRUTH = {
    "vars": {"甲真": ["bool"], "乙真": ["bool"], "丙真": ["bool"]},
    "constraints": ["iff(甲真, not 乙真)", "iff(乙真, not 丙真)", "iff(丙真, not 甲真 and not 乙真)",
                    "exactly(1, 甲真, 乙真, 丙真)"],
    "options": {"A": "甲真", "B": "乙真", "C": "丙真", "D": "not 乙真"},
    "ask": "must_true",
}

# 甲乙丙丁排 1–4 号；甲不在 1 号，乙紧挨丙，丁在乙前面。
ARRANGE = {
    "vars": {n: ["1", "2", "3", "4"] for n in ("甲", "乙", "丙", "丁")},
    "constraints": ["distinct(甲, 乙, 丙, 丁)", "甲 != 1", "adjacent(乙, 丙)", "丁 < 乙"],
    "options": {"A": "丁 == 1", "B": "甲 == 4", "C": "丙 == 4", "D": "乙 == 2"},
    "ask": "must_true",
}

STRUCTURE = {
    'vars': {name: ['bool'] for name in ('P', 'Q')},
    'ask': 'same_structure', 'constraints': ['implies(P,Q)', 'Q'], 'conclusion': 'P',
    'options': {'A': 'Q and implies(P,Q)', 'B': 'implies(P,Q) and P',
                'C': 'implies(Q,P) and P', 'D': 'implies(P,Q) and not P'},
    'option_conclusions': {'A': 'P', 'B': 'Q', 'C': 'Q', 'D': 'not Q'},
}


class StructureModelTest(unittest.TestCase):
    def test_only_if_and_if_can_produce_the_same_error(self):
        result = lm.check(STRUCTURE, 'A')
        self.assertEqual(result['correct'], ['A', 'C'])
        self.assertEqual(result['verdict'], 'REJECT')
        self.assertIn('答案不唯一', result['issues'][0])

    def test_correcting_c_to_contraposition_leaves_only_a(self):
        fixed = copy.deepcopy(STRUCTURE)
        fixed['options']['C'] = 'implies(Q,P) and not P'
        fixed['option_conclusions']['C'] = 'not Q'
        self.assertEqual(lm.check(fixed, 'A')['verdict'], 'PASS')
        self.assertIn('满足设问的是 A', lm.check(fixed, 'B')['issues'][0])

    def test_renaming_order_and_equivalent_connectives_do_not_hide_duplicates(self):
        changed = copy.deepcopy(STRUCTURE)
        changed['options']['A'] = 'not not Q and (not P or Q)'
        changed['options']['C'] = 'P and implies(not P, not Q)'
        self.assertEqual(lm.check(changed, 'A')['correct'], ['A', 'C'])
        renamed = copy.deepcopy(STRUCTURE)
        renamed['vars'] = {name: ['bool'] for name in ('P', 'Q', 'X', 'Y')}
        renamed['options']['C'] = 'Y and implies(X,Y)'
        renamed['option_conclusions']['C'] = 'X'
        self.assertEqual(lm.check(renamed, 'A')['correct'], ['A', 'C'])

    def test_categorical_syllogism_preserves_quantifiers_and_direction(self):
        formal = {'vars': {name: ['bool'] for name in ('P', 'Q', 'R')}, 'ask': 'same_structure',
                  'constraints': ['all(P,Q)', 'all(Q,R)'], 'conclusion': 'all(P,R)',
                  'options': {'A': 'all(R,P) and all(Q,R)', 'B': 'all(P,Q) and all(R,Q)',
                              'C': 'some(P,Q) and all(Q,R)', 'D': 'all(P,Q) and all(Q,R)'},
                  'option_conclusions': {'A': 'all(Q,P)', 'B': 'all(P,R)',
                                         'C': 'all(P,R)', 'D': 'some(P,R)'}}
        self.assertEqual(lm.check(formal, 'A')['correct'], ['A'])

    def test_category_symbols_accept_any_declared_values_and_call_style_connectives(self):
        formal = {'vars': [{'name': 'A', 'values': ['domain']}, {'name': 'B', 'values': ['超出容量的设施']},
                           {'name': 'C', 'values': ['true', 'false']}], 'ask': 'same_structure',
                  'constraints': ['all(A, B)', 'all(B, C)'], 'conclusion': 'all(A, C)',
                  'options': {'A': 'some(A, B) and all(B, C)', 'B': 'and(all(A, B), all(B, C))',
                              'C': 'all(B, A) and all(B, C)', 'D': 'all(A, B) and all(C, B)'},
                  'option_conclusions': {'A': 'some(A, C)', 'B': 'all(A, C)', 'C': 'all(A, C)', 'D': 'all(A, C)'}}
        self.assertEqual(lm.check(formal, 'B')['verdict'], 'PASS')
        disjunctive = copy.deepcopy(STRUCTURE)
        disjunctive['constraints'] = ['or(P, Q)', 'not(Q)']
        disjunctive['options'] = {'A': 'and(or(P, Q), not(P))', 'B': 'P or Q and not Q',
                                  'C': 'implies(P, Q) and P', 'D': '(P or Q) and not Q'}
        disjunctive['option_conclusions'] = {'A': 'Q', 'B': 'P', 'C': 'Q', 'D': 'Q'}
        self.assertEqual(lm.check(disjunctive, 'A')['correct'], ['A'])

    def test_missing_malformed_and_unsafe_structures_are_rejected(self):
        for patch in ({'option_conclusions': {}}, {'constraints': []}, {'conclusion': None},
                      {'vars': {str(n): ['bool'] for n in range(7)}},
                      {'vars': {f'P{n}': ['bool'] for n in range(7)}},
                      {'constraints': ["__import__('os')"]}, {'constraints': ['P.real']},
                      {'constraints': ['unknown']}, {'constraints': ['implies(P)']},
                      {'constraints': ['P' * 501]}, {'background': ['P']}):
            with self.subTest(patch=patch):
                self.assertEqual(lm.check({**STRUCTURE, **patch}, 'A')['verdict'], 'REJECT')

    def test_categorical_negation_and_contraposition_cannot_hide_second_match(self):
        names = {'P','Q','R'}
        signature = lm.structure_signature(['all(P,Q)','some(P,R)'],'some(Q,R)',names)
        self.assertEqual(signature, lm.structure_signature(
            ['not some(P,not Q)','not all(P,not R)'],'not all(Q,not R)',names))
        self.assertEqual(signature, lm.structure_signature(
            ['all(not Q,not P)','some(R,P)'],'some(R,Q)',names))
        self.assertNotEqual(signature, lm.structure_signature(
            ['all(Q,P)','some(P,R)'],'some(Q,R)',names))

    def test_new_structure_contract_cannot_fall_back_to_model_only(self):
        q = {'tags': ['判断推理-逻辑判断-论证结构'], 'answer': 'A', 'question_type': 'single'}
        self.assertIsNone(lm.check_question(q))
        self.assertEqual(lm.check_question(q, require_structure=True)['verdict'], 'REJECT')
        self.assertIsNone(lm.check_question({
            **q,
            'formal_skip': '粤2027 Q65型联言否前匹配单条件否前，考同一逻辑谬误而非严格符号元数镜像',
        }, require_structure=True))
        self.assertEqual(lm.check_question({**q, 'formal_skip': '太短'}, require_structure=True)['verdict'], 'REJECT')
        self.assertEqual(lm.check_question({**q, 'formal': STRUCTURE})['verdict'], 'REJECT')
        self.assertEqual(lm.check_question({**q, 'tags': ['判断推理-逻辑判断-翻译推理'],
                                          'formal': STRUCTURE})['verdict'], 'REJECT')


class LogicModelTest(unittest.TestCase):
    def test_translation_entailment_and_echo(self):
        self.assertEqual(lm.check(TRANSLATION, "A", depth=False)["verdict"], "PASS")
        wrong = lm.check(TRANSLATION, "B")
        self.assertIn("满足设问的是 A", wrong["issues"][0])
        echo = {**TRANSLATION, "options": {**TRANSLATION["options"], "A": "not 考核"}}
        self.assertIn("复述题干", lm.check(echo, "A")["issues"][0])

    def test_truth_teller_unique(self):
        result = lm.check(TRUTH, "B", depth=False)
        self.assertEqual(result["verdict"], "PASS", result)
        self.assertEqual(result["models"], 1)

    def test_arrangement_detects_double_answer(self):
        result = lm.solve(ARRANGE)
        self.assertEqual(result["correct"], ["A"])
        double = {**ARRANGE, "options": {**ARRANGE["options"], "D": "乙 != 1"}}
        self.assertIn("A、D 都满足", lm.check(double, "A")["issues"][0])

    def test_hard_arrangement_requires_more_than_one_model(self):
        single = {"vars": {n: ["1", "2"] for n in ("甲", "乙")},
                  "background": ["distinct(甲, 乙)"], "constraints": ["甲 == 1"],
                  "options": {"A": "乙 == 2", "B": "甲 == 2", "C": "乙 == 1", "D": "甲 != 1"},
                  "ask": "must_true"}
        self.assertEqual(lm.solve(single)["models"], 1)
        self.assertEqual(lm.check(single, "A", depth=False)["verdict"], "PASS")
        out = lm.check(single, "A", depth=False, require_multi=True)
        self.assertEqual(out["verdict"], "REJECT")
        self.assertIn("一解直排", out["issues"][0])
        multi = lm.check(ARRANGE, "A", depth=False, require_multi=True)
        self.assertEqual(multi["verdict"], "PASS", multi)
        # 只有声明 hard 的组合排列才走多解校验，mid 不因单一排列被退。
        hard = {"tags": ["判断推理-逻辑判断-组合排列-单题"], "difficulty": 4, "answer": "A", "formal": single}
        self.assertIn("一解直排", lm.check_question(hard)["issues"][0])
        self.assertIsNone(lm.check_question({**hard, "difficulty": 3})["issues"] or None)

    def test_possible_not_must_and_premise(self):
        possible = {**ARRANGE, "ask": "possible", "options": {"A": "甲 == 1", "B": "丙 == 2", "C": "丁 == 4", "D": "乙 == 1"}}
        self.assertEqual(lm.solve(possible)["correct"], ["B"])
        premise = {"vars": {n: ["bool"] for n in ("面试", "笔试", "录用")},
                   "constraints": ["implies(面试, 笔试)"], "conclusion": "implies(面试, 录用)",
                   "options": {"A": "implies(笔试, 录用)", "B": "implies(录用, 笔试)", "C": "not 面试 and not 笔试 and 录用 and False",
                               "D": "implies(录用, 面试)"},
                   "ask": "sufficient_premise"}
        out = lm.check(premise, "A", depth=False)
        self.assertEqual(out["verdict"], "PASS", out)
        self.assertEqual(out["options"]["C"], "补充后与题干矛盾")

    def test_max_question(self):
        formal = {"vars": {n: ["bool"] for n in ("甲", "乙", "丙", "丁")},
                  "constraints": ["implies(甲, not 乙)", "implies(丙, 丁)", "not (乙 and 丁)"],
                  "target": "count(甲, 乙, 丙, 丁)", "options": {"A": "1", "B": "2", "C": "3", "D": "4"}, "ask": "max"}
        self.assertEqual(lm.check(formal, "C", depth=False)["verdict"], "PASS")

    def test_condition_deletion_is_diagnostic_not_a_difficulty_proof(self):
        padded = {**ARRANGE, "constraints": ARRANGE["constraints"] + ["甲 != 2 or 甲 != 3", "丙 != 0"]}
        out = lm.check(padded, "A")
        self.assertEqual(out['verdict'], 'PASS', out)
        self.assertIn(len(padded['constraints']) - 1, out['redundant'])
        tight = {**ARRANGE, "background": ["distinct(甲, 乙, 丙, 丁)"], "constraints": ARRANGE["constraints"][1:]}
        self.assertEqual(lm.check(tight, "A")["verdict"], "PASS", lm.check(tight, "A"))
        one_step = {**TRANSLATION, "background": ["implies(证书, 考核)"], "constraints": ["not 考核"]}
        self.assertEqual(lm.check(one_step, "A")["verdict"], 'PASS')
        duplicated = {**TRANSLATION, 'constraints': TRANSLATION['constraints'] * 2}
        diagnosed = lm.check(duplicated, 'A')
        self.assertEqual(diagnosed['verdict'], 'PASS')
        self.assertEqual(len(diagnosed['redundant']), len(duplicated['constraints']))
        self.assertNotEqual(lm.solve({**duplicated, 'constraints': ['True']})['correct'], ['A'])

    def test_rejects_unsafe_or_malformed(self):
        for bad, needle in [({**TRANSLATION, "constraints": ["__import__('os')"]}, "只能调用"),
                            ({**TRANSLATION, "constraints": ["未声明 == 1"]}, "未声明"),
                            ({**TRANSLATION, "ask": "guess"}, "ask 只能是"),
                            ({**TRANSLATION, "options": {"A": "证书"}}, "A/B/C/D"),
                            ({**TRANSLATION, "constraints": ["证书.real"]}, "不允许的语法"),
                            ({"vars": {f"x{i}": list(range(10)) for i in range(7)}, "constraints": ["x0 == 1"],
                              "options": dict.fromkeys("ABCD", "x0 == 1"), "ask": "must_true"}, "超过")]:
            with self.subTest(needle=needle):
                result = lm.check(bad, "A")
                self.assertEqual(result["verdict"], "REJECT")
                self.assertIn(needle, result["issues"][0])
        contradiction = {**TRANSLATION, "constraints": ["考核", "not 考核"]}
        self.assertIn("自相矛盾", lm.check(contradiction, "A")["issues"][0])


if __name__ == "__main__":
    unittest.main()
