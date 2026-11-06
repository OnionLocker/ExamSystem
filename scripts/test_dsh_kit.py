import json
import tempfile
import unittest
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

    def test_judge_keeps_checker_even_without_claims(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            tag = "判断推理-逻辑判断-原因解释"
            kit = self._kit("判断推理", 2, [0, 0], tag)
            checker = [t for t in kit["tasks"] if t["role"] == "checker"]
            self.assertEqual(len(checker), 1)
            self.assertEqual(checker[0]["questions"], [1, 2])

    def test_groups_scale_to_batch_size(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.directory = Path(tmp)
            tag = "言语理解与表达-片段阅读-中心理解题"
            kit = self._kit("言语理解与表达", 15, [0] * 15, tag)
            self.assertEqual(len([t for t in kit["tasks"] if t["role"] == "blind"]), 1)
            self.assertEqual(len([t for t in kit["tasks"] if t["role"] == "examiner"]), 2)
            self.assertEqual(len([t for t in kit["tasks"] if t["role"] == "checker"]), 0)


if __name__ == "__main__":
    unittest.main()
