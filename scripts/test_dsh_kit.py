import copy
import json
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

import dsh_kit


OPTIONS = [{"key": "A", "text": "该观察由福利机构委托第三方开展，数据由机构统一汇总录入"},
           {"key": "B", "text": "家庭式小组养育每组配备的保育员人数明显多于传统班组"},
           {"key": "C", "text": "部分儿童进入福利机构前已存在语言发育迟缓的情况"},
           {"key": "D", "text": "另在三个城市的同类观察中，家庭式小组养育组得分同样更高"}]


class DshKit(unittest.TestCase):
    def test_letter_mismatch_is_flagged_but_correct_mentions_are_not(self):
        wrong = {"options": OPTIONS, "analysis": "D项重复观察最能支持。C项提示可能存在保育员配比这一其他原因，A项说明部分儿童起点较低。"}
        right = {"options": OPTIONS, "analysis": "D项重复观察最能支持。B项提示可能存在保育员配比这一其他原因，C项说明部分儿童起点较低。"}
        self.assertEqual(len(dsh_kit.option_mention_warnings(wrong)), 2)
        self.assertEqual(dsh_kit.option_mention_warnings(right), [])

    def test_changed_since_last_lists_only_edited_questions(self):
        questions = [{"stem": f"题{i}", "options": OPTIONS, "answer": "D", "analysis": "解析"} for i in range(3)]
        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(dsh_kit.changed_since_last("b", questions, Path(tmp)))
            questions[1] = {**questions[1], "analysis": "改过的解析"}
            self.assertEqual(dsh_kit.changed_since_last("b", questions, Path(tmp)), [2])
            self.assertEqual(dsh_kit.changed_since_last("b", questions, Path(tmp)), [])

    def test_assemble_merges_roles_by_global_index_and_reports_missing_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "questions.json").write_text(json.dumps({"questions": [{"stem": "a"}, {"stem": "b"}]}))
            tasks = []
            for role, data in (("blind", {"questions": [{"id": "x_01", "answer": "A"}, {"id": "x_02", "answer": "B"}]}),
                               ("examiner", {"questions": [{"id": "x_01", "verdict": "PASS"}, {"id": "x_02", "verdict": "PASS"}]}),
                               ("checker", {"usage": {"2": {"usage_checks": [], "question_check": {"valid": True, "reason": "PASS"}}}})):
                out = root / f"{role}.out.json"
                out.write_text(json.dumps(data))
                tasks.append({"role": role, "output": str(out)})
            (root / "kit.json").write_text(json.dumps({"module": "判断推理", "questions": str(root / "questions.json"),
                                                       "tasks": tasks}))
            review = json.loads(dsh_kit.assemble(root).read_text())
            self.assertEqual(review["auditor"], "dsh-subagent")
            self.assertEqual(review["review"]["blind"]["2"]["answer"], "B")
            self.assertEqual(review["review"]["examiner"]["2"]["question_check"]["valid"], True)
            (root / "blind.out.json").unlink()
            with self.assertRaises(SystemExit):
                dsh_kit.assemble(root)


    def _kit(self, module, count, claims, tag):
        questions, items, per_item = [], [], []
        for i in range(count):
            qid = f"b_{i + 1:02d}"
            questions.append({"external_id": qid, "stem": f"题干{i + 1}", "options": OPTIONS,
                              "answer": "D", "analysis": "解析", "tags": [tag]})
            items.append({"claims": [{"claim_index": j, "claim": f"第{i + 1}题断言{j}"} for j in range(claims[i])]})
            per_item.append({"tag": tag, "difficulty": "mid"})
        run = {"module": module, "batch_id": "b", "slots": [{"tag": tag, "count": count}]}
        return dsh_kit.build_kit(self.directory, run, per_item, questions, items, questions, {}, False)

    def test_checker_is_only_dispatched_when_there_are_claims(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            tag = "言语理解与表达-逻辑填空-词的辨析"
            kit = self._kit("言语理解与表达", 3, [0, 1, 0], tag)
            roles = [(t["role"], t["questions"]) for t in kit["tasks"]]
            self.assertEqual([r for r in roles if r[0] == "blind"], [("blind", [1, 2, 3])])
            self.assertEqual([r for r in roles if r[0] == "checker"], [("checker", [2])])

    def test_logic_examiner_keeps_question_check_even_without_claims(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            tag = "判断推理-逻辑判断-原因解释"
            kit = self._kit("判断推理", 2, [0, 0], tag)
            checker = [t for t in kit["tasks"] if t["role"] == "checker"]
            self.assertEqual(checker, [])
            examiner = next(t for t in kit["tasks"] if t["role"] == "examiner")
            rows = json.loads(Path(examiner["template"]).read_text())["questions"]
            self.assertTrue(all(row["usage_checks"] == [] and row["question_check"]["valid"] is None for row in rows))

    def test_logic_grouped_two_roles_cover_claims_and_blind_only_sees_question(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            kit = self._kit("判断推理", 15, [2] * 15, "判断推理-逻辑判断-原因解释")
            self.assertEqual(kit["review_mode"], dsh_kit.LOGIC_REVIEW_MODE)
            self.assertEqual([(t["role"], len(t["questions"])) for t in kit["tasks"]],
                             [("blind", 15), ("examiner", 8), ("examiner", 7)])
            for task in kit["tasks"]:
                payload = json.loads(Path(task["input"]).read_text())
                if task["role"] == "blind":
                    self.assertEqual(set(payload), {"questions"})
                    self.assertTrue(all(set(q) == {"id", "stem", "options"} for q in payload["questions"]))
                else:
                    self.assertTrue(all(len(item["usage_claims"]) == 2 for item in payload["items"]))
                    rows = json.loads(Path(task["template"]).read_text())["questions"]
                    self.assertTrue(all(row["necessity_checks"] == [] and len(row["usage_checks"]) == 2 for row in rows))
                    self.assertIn("不是无答案核查官", Path(task["prompt"]).read_text())

    def test_logic_existing_kit_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            frozen = self.directory / "dispatch-manifest.json"
            frozen.write_text('legacy frozen contents')
            with self.assertRaisesRegex(ValueError, "已有批次不得覆盖"):
                self._kit("判断推理", 1, [1], "判断推理-逻辑判断-原因解释")
            self.assertEqual(frozen.read_text(), 'legacy frozen contents')
            self.assertEqual(list(self.directory.iterdir()), [frozen])

    def test_two_role_assemble_rejects_omitted_or_duplicate_question_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            kit = self._kit("判断推理", 2, [1, 1], "判断推理-逻辑判断-原因解释")
            for task in kit['tasks']:
                Path(task['output']).write_bytes(Path(task['template']).read_bytes())
            task = kit['tasks'][0]
            data = json.loads(Path(task['output']).read_text())
            for rows in (data['questions'][:1], [data['questions'][0]] * 2):
                Path(task['output']).write_text(json.dumps({'questions': rows}))
                with self.assertRaisesRegex(ValueError, "完整覆盖"):
                    dsh_kit.assemble(self.directory)
            Path(task['output']).write_text(json.dumps(data))
            review = json.loads(dsh_kit.assemble(self.directory).read_text())
            self.assertEqual(review['review_mode'], dsh_kit.LOGIC_REVIEW_MODE)
            self.assertIsNone(review['review']['examiner']['1']['usage_checks'][0]['valid'])

    def test_groups_scale_to_batch_size(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            tag = "言语理解与表达-片段阅读-中心理解题"
            kit = self._kit("言语理解与表达", 15, [0] * 15, tag)
            self.assertEqual(len([t for t in kit["tasks"] if t["role"] == "blind"]), 1)
            self.assertEqual(len([t for t in kit["tasks"] if t["role"] == "examiner"]), 2)
            self.assertEqual(len([t for t in kit["tasks"] if t["role"] == "checker"]), 0)


class LogicTwoReviewGate(unittest.TestCase):
    def setUp(self):
        import quiz_lite
        from test_quiz_reasoning import RAW, TAG
        from test_quiz_lite import blind_ok, examiner_ok
        self.ql = quiz_lite
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.run = dict(module='判断推理', batch_id='r', planned_count=1, difficulty='mid',
                        slots=[dict(tag=TAG, count=1, difficulty='mid')], kaofa_canon={TAG: '条件推理'})
        self.raw = copy.deepcopy(RAW)
        self.raw.pop('index')
        self.claims = quiz_lite.dsh_claims(self.run, {**self.raw, 'category': '判断推理'})
        checks = [dict(claim_index=i, valid=True, reason='测试证据：按题面逐项验证该句') for i in range(len(self.claims))]
        self.examiner = {**examiner_ok('mid'), 'necessity_checks': [], 'usage_checks': checks,
                         'question_check': {'valid': True, 'reason': 'PASS 测试证据：逆否命题唯一支持A'}}
        self.blind = blind_ok(tier='mid')
        self.addCleanup(patch.stopall)
        patch.object(quiz_lite, 'history_duplicate', return_value=None).start()
        patch('sqlite3.connect', side_effect=AssertionError('Tests must not access any database')).start()
        patch.object(quiz_lite, 'call', side_effect=AssertionError('Tests must not call any model')).start()

    def validate(self, examiner=None, blind=None):
        payload = {'module': '判断推理', 'review_mode': dsh_kit.LOGIC_REVIEW_MODE,
                   'questions': [self.raw], 'review': {'blind': {'1': blind or self.blind},
                                                     'examiner': {'1': examiner or self.examiner}}}
        path = self.directory / 'review.json'
        path.write_text(json.dumps(payload))
        return self.ql.build_dsh_review(self.run, path, 'test')

    def gate(self, questions, results):
        from generation_gate import digest, REASONING_PRACTICE_POLICY, validate_lite_review
        self.ql.write_batch(self.run, self.directory, questions, 'test')
        evidence = {'version': 9, 'kind': 'examsystem-lite-review', 'batch_id': 'r', 'model': 'dsh-test-fixture',
                    'verdict': 'PASS', 'questions_sha256': digest(self.directory / 'questions.json'),
                    'reasoning_difficulty_policy': REASONING_PRACTICE_POLICY, 'results': list(results.values())}
        validate_lite_review(self.directory, evidence, ['r_01'])
        return evidence

    def test_two_authored_roles_pass_existing_gate_without_checker_or_signature(self):
        question = self.ql.stamp(self.run, self.raw, 0, self.run['slots'][0], 'test')
        items = [{'claims': [{'claim_index': i, 'claim': claim} for i, claim in enumerate(self.claims)]}]
        kit_dir = self.directory / 'kit'
        kit = dsh_kit.build_kit(kit_dir, self.run, self.run['slots'], [question], items, [self.raw], {}, False)
        for task in kit['tasks']:
            row = self.blind if task['role'] == 'blind' else self.examiner
            Path(task['output']).write_text(json.dumps({'questions': [{'id': 'r_01', **row}]}))
        path = dsh_kit.assemble(kit_dir)
        questions, results, _ = self.ql.build_dsh_review(self.run, path, 'test')
        self.assertEqual(results['r_01']['examiner']['necessity_checks'], self.examiner['usage_checks'])
        self.assertEqual(results['r_01']['examiner']['necessity_checks_source'], 'usage_checks')
        self.gate(questions, results)
        self.assertFalse((self.directory / 'generation-receipt.json').exists())

    def test_kit_formal_deduction_and_structure_keep_distinct_check_requirements(self):
        from test_quiz_reasoning import ReasoningReview
        fixture = ReasoningReview()
        fixture.run = copy.deepcopy(self.run)
        structure = fixture.structure_question()
        for name, raw, run in [('deduction', {**self.raw, 'formal': ReasoningReview.FORMAL}, self.run),
                               ('structure', structure, fixture.run)]:
            question = self.ql.stamp(run, raw, 0, run['slots'][0], 'test')
            formal = self.ql.formal_check(run, question)
            self.assertEqual(formal['verdict'], 'PASS')
            claims = self.ql.dsh_claims(run, question)
            items = [{'formal': formal, 'claims': [{'claim_index': i, 'claim': claim} for i, claim in enumerate(claims)]}]
            kit = dsh_kit.build_kit(self.directory / name, run, run['slots'], [question], items, [raw], {}, False)
            self.assertEqual([t['role'] for t in kit['tasks']], ['blind', 'examiner'])
            row = json.loads(Path(kit['tasks'][1]['template']).read_text())['questions'][0]
            self.assertIn('formal_ok', row)
            self.assertEqual('usage_checks' in row, name == 'structure')
            self.assertEqual('question_check' in row, name == 'structure')
            checks = row['usage_checks'] if name == 'structure' else row['necessity_checks']
            self.assertEqual(len(checks), len(claims))

    def test_missing_false_claim_and_question_check_still_fail(self):
        bad_checks = copy.deepcopy(self.examiner['usage_checks'])
        bad_checks[0]['valid'] = False
        cases = [dict(self.examiner, usage_checks=self.examiner['usage_checks'][:-1]),
                 dict(self.examiner, usage_checks=bad_checks), dict(self.examiner, question_check=None),
                 dict(self.examiner, question_check={'valid': False, 'reason': 'REJECT 存在第二解'}),
                 dict(self.examiner, analysis_ok=False)]
        for examiner in cases:
            with self.subTest(examiner=examiner), self.assertRaises(RuntimeError):
                self.validate(examiner=examiner)

    def test_blind_answer_disagreement_multi_answer_and_unsolvable_still_fail(self):
        for changed in ({'answer': 'B'}, {'also_valid': ['B']}, {'unsolvable': True}):
            with self.subTest(changed=changed), self.assertRaises(RuntimeError):
                self.validate(blind={**self.blind, **changed})

    def test_gate_rechecks_claims_and_question_check_after_import(self):
        from generation_gate import validate_lite_review
        questions, results, _ = self.validate()
        original = self.gate(questions, results)
        for key, value in [('usage_checks', []), ('question_check', None), ('necessity_checks', [])]:
            evidence = copy.deepcopy(original)
            evidence['results'][0]['examiner'][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate_lite_review(self.directory, evidence, ['r_01'])


if __name__ == "__main__":
    unittest.main()
