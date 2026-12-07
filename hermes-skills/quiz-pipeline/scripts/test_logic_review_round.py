import copy
import json
from pathlib import Path
import tempfile
import unittest

import logic_review_round as tool
import prepare_logic_review as frozen
from dsh_kit import build_kit
from generation_gate import lite_necessity_claims


class RoundTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.spec = self.base / "spec.md"
        self.spec.write_text("质量标识 **`test-r9`**。\n<!-- logic-review-mode: two-role-v1 -->\n" + "\n".join(
            f"<!-- logic-card:{key} -->\n```text\nCARD {key}\n```\n<!-- /logic-card:{key} -->" for key in frozen.CARD_KEYS))
        self.risk = self.base / "risk.json"
        tool.write(self.risk, {"M": [], "N": [1], "S": [], "R": []})
        self.tag = "判断推理-逻辑判断-加强题型-@strengthen-premise"
        self.questions = [{"external_id": f"round_test_{i:02d}", "stem": f"这是第{i}道独立测试题目，请判断何项成立？",
                           "options": [{"key": key, "text": f"选项{key}的具体测试内容"} for key in "ABCD"],
                           "answer": "A", "analysis": "这一句原解析必须核查。", "tags": [self.tag]}
                          for i in range(1, 4)]
        self.plan = {"module": "判断推理", "batch_id": "round_test", "slots": [
            {"tag": self.tag, "count": 1, "difficulty": "mid", "brief": "冻结任务", "definition": "冻结考点卡"}
            for _ in self.questions]}
        self.plan_path = self.base / "plan.json"
        tool.write(self.plan_path, self.plan)

    def kit(self, name, questions=None):
        root = self.base / name
        questions = questions or self.questions
        items = [{"claims": [{"claim_index": i, "claim": c} for i, c in enumerate(lite_necessity_claims({**q, "category": "判断推理"}, reasoning=True))]}
                 for q in questions]
        build_kit(root, self.plan, self.plan["slots"], questions, items, questions, {self.tag: "冻结考点卡"}, False)
        return root

    def prepare(self, root, previous=None, changed=None):
        changes = None
        if changed is not None:
            changes = self.base / "changes.json"
            tool.write(changes, changed)
        return tool.prepare_round(root, self.plan_path, self.risk, previous, changes, self.spec)

    def fill(self, root, failures=()):
        state = tool.read(root / tool.ROUND)
        if state["dispatch"] == "none":
            return
        target = root / "pending" if state["dispatch"] == "pending" else root
        kit = tool.read(target / "kit.json")
        questions = tool.read(kit["questions"])["questions"]
        for task in kit["tasks"]:
            data = tool.read(task["template"])
            for row in data["questions"]:
                n = frozen.number(row["id"], kit["batch_id"])
                q = questions[n - 1]
                if task["role"] == "blind":
                    row.update(answer=q["answer"], steps="从当前题面条件独立推出该项，其他选项不能成立。",
                               actual_difficulty="mid", difficulty_reason="需要识别条件关系", reason="")
                else:
                    for key in ("difficulty_ok", "kaodian_ok", "style_ok", "analysis_ok", "brief_ok"):
                        row[key] = True
                    row.update(verdict="REJECT" if n in failures else "PASS", actual_difficulty="mid",
                               difficulty_reason="核对最短解题路径", analysis_check="逐条复核了当前解析",
                               variant_match={"ok": True, "reason": "符合冻结考法", "quote": q["stem"][:10]},
                               issues=["当前解析存在错误"] if n in failures else [])
                    for key in ("necessity_checks", "usage_checks"):
                        for check in row.get(key, []):
                            check.update(valid=True, reason="原句可由题面支持")
                    if "question_check" in row:
                        row["question_check"] = {"valid": True, "reason": "PASS 四项比较后唯一"}
            tool.write(task["output"], data)

    def collect(self, root):
        return tool.collect_round(root, self.spec)

    def first(self, failures=()):
        root = self.kit("r1")
        self.prepare(root)
        self.fill(root, failures)
        self.collect(root)
        return root

    def changes(self, kind="repair", n=1):
        return {str(n): {"kind": kind, "issues": ["前轮指出具体错误"], "actions": ["按原机制修正该处论证"]}}

    def test_first_round_collect_preserves_real_rows(self):
        root = self.first()
        result = tool.read(root / tool.RESULT)
        self.assertEqual(result["status"], "collected")
        self.assertEqual(set(tool.read(root / "review.json")["review"]), {"blind", "examiner"})
        record = result["evidence"]["blind"]["1"]
        self.assertEqual(record["row"], tool.read(record["output"])["questions"][0])
        self.assertEqual(record["row"]["reason"], "")
        self.assertEqual(frozen.verify(root, self.spec)["status"], "verified")

    def test_actual_plan_shape_without_batch_id(self):
        root = self.kit("no_batch_in_plan")
        self.plan.pop("batch_id")
        tool.write(self.plan_path, self.plan)
        self.assertEqual(self.prepare(root)["pending"], {role: [1, 2, 3] for role in tool.ROLES})

    def test_analysis_only_dispatches_examiner_preserves_other_evidence(self):
        first = self.first(failures=(1,))
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "修复之后的新解析。"
        second = self.kit("r2", qs)
        result = self.prepare(second, first, self.changes())
        self.assertEqual(result["pending"], {"blind": [], "examiner": [1]})
        partial = tool.read(second / "pending/kit.json")
        self.assertEqual([t["role"] for t in partial["tasks"]], ["examiner"])
        self.assertEqual(partial["tasks"][0]["questions"], [1])
        self.fill(second)
        self.assertEqual(self.collect(second)["status"], "collected")
        old = tool.read(first / tool.RESULT)["evidence"]
        new = tool.read(second / tool.RESULT)["evidence"]
        self.assertEqual(new["blind"], old["blind"])
        self.assertEqual(new["examiner"]["2"], old["examiner"]["2"])
        self.assertEqual(new["examiner"]["1"]["source_round"], str(second / "pending"))

    def test_stem_change_only_reaudits_changed_question_both_roles(self):
        first = self.first()
        qs = copy.deepcopy(self.questions)
        qs[0]["stem"] += "补充一个必要条件。"
        second = self.kit("r2", qs)
        result = self.prepare(second, first, self.changes())
        self.assertEqual(result["pending"], {"blind": [1], "examiner": [1]})
        blind = tool.read(second / "pending/blind_g1.json")
        self.assertEqual(set(blind), {"questions"})
        self.assertEqual(set(blind["questions"][0]), {"id", "stem", "options"})
        self.assertEqual(blind["questions"][0]["id"], "round_test_01")

    def test_answer_change_reuses_only_old_blind_matching_new_key(self):
        root = self.kit("r1")
        self.prepare(root)
        self.fill(root)
        path = root / "blind_g1.out.json"
        data = tool.read(path)
        data["questions"][0]["answer"] = "B"
        tool.write(path, data)
        self.assertEqual(self.collect(root)["status"], "needs_revision")
        qs = copy.deepcopy(self.questions)
        qs[0]["answer"] = "B"
        second = self.kit("r2", qs)
        self.assertEqual(self.prepare(second, root, self.changes())["pending"], {"blind": [], "examiner": [1]})

    def test_wrong_or_nonunique_old_blind_is_not_reused(self):
        root = self.kit("r1")
        self.prepare(root)
        self.fill(root)
        path = root / "blind_g1.out.json"
        data = tool.read(path)
        data["questions"][0]["also_valid"] = ["B"]
        tool.write(path, data)
        self.collect(root)
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "本轮补充解析依据。"
        second = self.kit("r2", qs)
        self.assertEqual(self.prepare(second, root, self.changes())["pending"], {"blind": [1], "examiner": [1]})

    def test_unchanged_failed_question_cannot_reroll(self):
        first = self.first(failures=(1,))
        with self.assertRaisesRegex(ValueError, "不能刷评审"):
            self.prepare(self.kit("r2"), first, {})

    def test_empty_template_missing_claim_boolean_and_duplicate_id_rejected(self):
        for mutation in ("template", "claim", "boolean", "duplicate", "answer"):
            with self.subTest(mutation=mutation):
                isolated = self.base / (mutation + "-plan")
                isolated.mkdir()
                self.plan_path = isolated / "plan.json"
                tool.write(self.plan_path, self.plan)
                root = self.kit(mutation)
                self.prepare(root)
                self.fill(root)
                path = root / ("blind_g1.out.json" if mutation == "answer" else "examiner_g1.out.json")
                data = tool.read(path)
                if mutation == "template":
                    data = tool.read(root / "examiner_g1.template.json")
                elif mutation == "claim":
                    data["questions"][0]["usage_checks"] = []
                elif mutation == "boolean":
                    data["questions"][0]["analysis_ok"] = None
                elif mutation == "duplicate":
                    data["questions"][1]["id"] = data["questions"][0]["id"]
                else:
                    data["questions"][0]["answer"] = ""
                tool.write(path, data)
                with self.assertRaises(ValueError):
                    self.collect(root)
                self.assertFalse((root / "review.json").exists())

    def test_frozen_input_and_old_evidence_tampering_detected(self):
        first = self.first()
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "新的修复解析。"
        second = self.kit("r2", qs)
        self.prepare(second, first, self.changes())
        self.fill(second)
        path = first / "blind_g1.out.json"
        path.write_bytes(path.read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "hash"):
            self.collect(second)
        path = second / "pending/examiner_g1.json"
        path.write_bytes(path.read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "冻结文件"):
            self.collect(second)

    def test_forged_previous_result_row_cannot_replace_real_output(self):
        first = self.first()
        path = first / tool.RESULT
        data = tool.read(path)
        data["evidence"]["blind"]["1"]["row"]["steps"] = "伪造新论证"
        tool.write(path, data)
        with self.assertRaisesRegex(ValueError, "真实原行|源轮真实task|结果hash"):
            self.prepare(self.kit("r2"), first, {})

    def test_unassigned_output_cannot_impersonate_real_review(self):
        first = self.first()
        path = first / tool.RESULT
        data = tool.read(path)
        record = data["evidence"]["blind"]["1"]
        record["row"]["steps"] = "伪造一个从未派发的审核输出"
        fake = first / "unassigned-forged.out.json"
        tool.write(fake, {"questions": [record["row"]]})
        record.update(output=str(fake), sha256=tool.hash_file(fake))
        tool.write(path, data)
        with self.assertRaisesRegex(ValueError, "源轮真实task"):
            tool.previous_evidence(first, self.spec)
        with self.assertRaisesRegex(ValueError, "结果hash"):
            self.prepare(self.kit("r2"), first, {})

    def adjudicated_first(self, also_valid=()):
        first = self.kit("r1")
        self.prepare(first)
        self.fill(first, failures=(2,))
        path = first / "blind_g1.out.json"
        data = tool.read(path)
        data["questions"][0].update(answer="B", also_valid=list(also_valid))
        tool.write(path, data)
        self.collect(first)
        ruling = {"verdict": "key", "refute_blind": "盲解把必要条件错误地当成充分条件", "key_reason": "题干给出的原始条件只能推出选项A"}
        payload = tool.read(first / "review.json")
        payload["review"]["adjudication"] = {"1": ruling}
        tool.write(first / "review.json", payload)
        return first, ruling

    def test_key_adjudication_survives_another_questions_revision(self):
        first, ruling = self.adjudicated_first()
        qs = copy.deepcopy(self.questions)
        qs[1]["analysis"] = "第二题修复后的完整论证。"
        second = self.kit("r2", qs)
        result = self.prepare(second, first, self.changes(n=2))
        self.assertEqual(result["pending"], {"blind": [], "examiner": [2]})
        self.fill(second)
        self.assertEqual(self.collect(second)["status"], "collected")
        review = tool.read(second / "review.json")["review"]
        self.assertEqual(review["blind"]["1"]["answer"], "B")
        self.assertEqual(review["adjudication"]["1"], ruling)
        self.assertEqual(tool.read(second / tool.ROUND)["adjudications"]["1"]["sha256"], tool.hash_file(first / "review.json"))

    def test_adjudication_cannot_excuse_multiple_answers(self):
        first, _ = self.adjudicated_first(also_valid=("A",))
        qs = copy.deepcopy(self.questions)
        qs[1]["analysis"] = "第二题修复后的完整论证。"
        with self.assertRaisesRegex(ValueError, "不能刷评审"):
            self.prepare(self.kit("r2", qs), first, self.changes(n=2))

    def test_incomplete_and_nonkey_adjudication_not_reused(self):
        first, ruling = self.adjudicated_first()
        qs = copy.deepcopy(self.questions)
        qs[1]["analysis"] = "第二题修复后的完整论证。"
        for index, bad in enumerate(({"verdict": "key"}, {**ruling, "verdict": "both"})):
            payload = tool.read(first / "review.json")
            payload["review"]["adjudication"] = {"1": bad}
            tool.write(first / "review.json", payload)
            with self.assertRaisesRegex(ValueError, "不能刷评审"):
                self.prepare(self.kit(f"r2_bad{index}", qs), first, self.changes(n=2))

    def test_plan_change_rejected_and_risk_change_reaudits_without_reset(self):
        first = self.first()
        self.plan["other_policy"] = "changed"
        tool.write(self.plan_path, self.plan)
        with self.assertRaisesRegex(ValueError, "冻结plan不得改变"):
            self.prepare(self.kit("bad_plan"), first, {})
        self.plan.pop("other_policy")
        tool.write(self.plan_path, self.plan)
        tool.write(self.risk, {"M": [2], "N": [1], "S": [], "R": []})
        result = self.prepare(self.kit("r2"), first, {})
        self.assertEqual(result["pending"], {role: [2] for role in tool.ROLES})

    def test_third_content_change_rejected_and_redesign_failure_blocks(self):
        first = self.first()
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "第一次修复。"
        second = self.kit("r2", qs)
        self.prepare(second, first, self.changes())
        self.fill(second)
        self.collect(second)
        qs[0]["stem"] += "这是重新设计的约束。"
        third = self.kit("r3", qs)
        self.prepare(third, second, self.changes("redesign"))
        self.fill(third, failures=(1,))
        self.assertEqual(self.collect(third)["status"], "blocked")
        self.assertTrue((third / "review.json").exists())
        qs[0]["analysis"] = "第三次内容变化。"
        with self.assertRaisesRegex(ValueError, "blocked"):
            self.prepare(self.kit("r4", qs), third, self.changes("redesign"))
        # Editing the status label cannot override a real failed redesign.
        state = tool.read(third / tool.RESULT)
        state["status"] = "collected"
        tool.write(third / tool.RESULT, state)
        with self.assertRaisesRegex(ValueError, "结果hash"):
            self.prepare(self.kit("r4_status_forged", qs), third, self.changes("redesign"))

    def test_passed_redesign_still_rejects_third_change(self):
        previous = self.first()
        qs = copy.deepcopy(self.questions)
        for index, kind in ((2, "repair"), (3, "redesign")):
            qs[0]["analysis"] = f"第{index}版修订后的论证。"
            root = self.kit(f"r{index}", qs)
            self.prepare(root, previous, self.changes(kind))
            self.fill(root)
            self.collect(root)
            previous = root
        qs[0]["analysis"] = "第三次内容变化。"
        with self.assertRaisesRegex(ValueError, "第三次内容变更"):
            self.prepare(self.kit("r4", qs), previous, self.changes("redesign"))

    def test_exhausted_question_can_be_replaced_by_new_item_once(self):
        first = self.first()
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "第一次修复后的解析。"
        second = self.kit("r2", qs)
        self.prepare(second, first, self.changes())
        self.fill(second, failures=(1,))
        self.assertEqual(self.collect(second)["status"], "needs_revision")
        qs[0]["analysis"] = "重设计之后的解析。"
        third = self.kit("r3", qs)
        self.prepare(third, second, self.changes("redesign"))
        self.fill(third, failures=(1,))
        self.assertEqual(self.collect(third)["status"], "blocked")
        # 继续改同一题的字面仍被拒绝。
        qs[0]["analysis"] = "再改一次。"
        with self.assertRaisesRegex(ValueError, "blocked"):
            self.prepare(self.kit("r3b", qs), third, self.changes("redesign"))
        # 换成同槽位的实质新题则允许；计数重置，新题重新双审。
        qs[0]["stem"] = "某社区在加装电梯后对电梯运行噪音进行监测，发现投诉量先降后升，以下哪项最能解释这一变化？"
        qs[0]["options"] = [{"key": key, "text": f"新选项{key}的解释内容与机制"} for key in "ABCD"]
        qs[0]["analysis"] = "新题的解析说明先降后升来自监测范围与投诉渠道的先后变化。"
        fourth = self.kit("r4", qs)
        result = self.prepare(fourth, third, {"1": {"kind": "replace", "issues": ["旧题必要前提不成立"],
                                                       "actions": ["把第1题位换成同槽位新题"]}})
        self.assertEqual(result["dispatch"], "pending")
        state = tool.read(fourth / tool.ROUND)
        self.assertEqual(state["changes_used"]["1"], 0)
        self.assertEqual(state["replacements"]["1"], 1)
        self.fill(fourth)
        self.assertEqual(self.collect(fourth)["status"], "collected")

    def test_replacement_requires_new_stem_and_is_capped_per_question(self):
        first = self.first()
        qs = copy.deepcopy(self.questions)
        previous = first
        for index, kind in ((2, "repair"), (3, "redesign")):
            qs[0]["analysis"] = f"第{index}版修订后的论证。"
            root = self.kit(f"r{index}", qs)
            self.prepare(root, previous, self.changes(kind))
            self.fill(root, failures=(1,))
            self.collect(root)
            previous = root
        similar = copy.deepcopy(qs)
        similar[0]["stem"] += "（补充一句）"
        with self.assertRaisesRegex(ValueError, "过近"):
            self.prepare(self.kit("r3x", similar), previous,
                         {"1": {"kind": "replace", "issues": ["旧题不成立"], "actions": ["替换"]}})
        qs[0]["stem"] = "全新情境：某县推广电子证照后窗口排队反而变长，以下哪项最能解释？"
        qs[0]["options"] = [{"key": key, "text": f"全新选项{key}的内容说明"} for key in "ABCD"]
        qs[0]["analysis"] = "全新解析：线下核验与系统切换造成短期拥堵。"
        fourth = self.kit("r4", qs)
        self.prepare(fourth, previous, {"1": {"kind": "replace", "issues": ["旧题不成立"], "actions": ["替换"]}})
        self.fill(fourth)
        self.collect(fourth)
        previous = fourth
        for index, kind in ((5, "repair"), (6, "redesign")):
            qs[0]["analysis"] = f"替换后第{index}版解析。"
            root = self.kit(f"r{index}", qs)
            self.prepare(root, previous, self.changes(kind))
            self.fill(root, failures=(1,))
            self.collect(root)
            previous = root
        qs[0]["stem"] = "另一个完全不同的情境，用于测试第二次整题替换被拒绝。"
        with self.assertRaisesRegex(ValueError, "已替换过一次"):
            self.prepare(self.kit("r7", qs), previous,
                         {"1": {"kind": "replace", "issues": ["仍不成立"], "actions": ["再次替换"]}})

    def test_head_prevents_reset_skip_and_advance_on_failure(self):
        first = self.first()
        with self.assertRaisesRegex(ValueError, "不得省略previous"):
            self.prepare(self.kit("reset"))
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "当前轮真实修复。"
        second = self.kit("r2", qs)
        self.prepare(second, first, self.changes())
        with self.assertRaisesRegex(ValueError, "当前head尚未collect"):
            self.prepare(self.kit("before_collect", qs), second, {})
        self.fill(second)
        self.collect(second)
        with self.assertRaisesRegex(ValueError, "跳回旧轮"):
            self.prepare(self.kit("skip", qs), first, {})
        renamed = self.base / "renamed-plan.json"
        tool.write(renamed, self.plan)
        with self.assertRaisesRegex(ValueError, "固定原plan"):
            tool.prepare_round(self.kit("renamed", qs), renamed, self.risk, second, None, self.spec)

    def test_spec_change_reaudits_and_keeps_repair_count(self):
        first = self.first()
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "首次修复后的解析。"
        second = self.kit("r2", qs)
        self.prepare(second, first, self.changes())
        self.fill(second)
        self.collect(second)
        self.spec.write_text(self.spec.read_text().replace("test-r9", "test-r10"))
        third = self.kit("r3", qs)
        result = self.prepare(third, second, {})
        self.assertEqual(result["pending"], {role: [1, 2, 3] for role in tool.ROLES})
        self.assertEqual(tool.read(third / tool.ROUND)["changes_used"]["1"], 1)

    def test_invalid_fresh_kit_does_not_leave_round_freeze(self):
        root = self.kit("bad")
        path = root / "blind_g1.json"
        data = tool.read(path)
        data["answer_hint"] = "A"
        tool.write(path, data)
        with self.assertRaisesRegex(ValueError, "只能含题号"):
            self.prepare(root)
        self.assertFalse((root / tool.ROUND).exists())
        self.assertFalse((root / frozen.MANIFEST).exists())

    def test_missing_actions_and_metadata_canon_mismatch_rejected(self):
        first = self.first()
        qs = copy.deepcopy(self.questions)
        qs[0]["analysis"] = "修复文字。"
        bad = self.changes()
        bad["1"]["actions"] = []
        with self.assertRaisesRegex(ValueError, "issues/actions"):
            self.prepare(self.kit("no_actions", qs), first, bad)
        for field in ("declared_brief", "canon"):
            root = self.kit(field)
            path = root / "examiner_g1.json"
            data = tool.read(path)
            if field == "canon":
                data["kaofa_canon"][self.tag] = "漂移考点"
            else:
                data["items"][0][field] = "另一槽位"
            tool.write(path, data)
            with self.assertRaisesRegex(ValueError, "canon|metadata"):
                self.prepare(root, first, {})

    def test_plain_prepare_still_rejects_examiner_only(self):
        root = self.kit("plain")
        data = tool.read(root / "kit.json")
        data["tasks"] = [t for t in data["tasks"] if t["role"] == "examiner"]
        tool.write(root / "kit.json", data)
        with self.assertRaisesRegex(ValueError, "覆盖相同题号"):
            frozen.prepare(root, self.risk, self.spec)


if __name__ == "__main__":
    unittest.main()
