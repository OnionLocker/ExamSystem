import json
from pathlib import Path
import tempfile
import unittest

import prepare_logic_review as tool
from dsh_kit import build_kit, LOGIC_REVIEW_MODE


class PrepareLogicReviewTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.kit_dir = self.base / "kit"
        self.spec = self.base / "spec.md"
        self.spec.write_text("质量标识 **`test-r8`**。\n<!-- logic-review-mode: two-role-v1 -->\n" + "\n".join(
            f"<!-- logic-card:{key} -->\n```text\nCARD {key}\n```\n<!-- /logic-card:{key} -->"
            for key in tool.CARD_KEYS))
        self.risk_file = self.base / "risk.json"
        self.risk_file.write_text(json.dumps({"M": [1], "N": [2], "S": [], "R": [2, 3]}))
        batch = "test_logic"
        tag = "判断推理-逻辑判断-加强题型-@strengthen-premise"
        qs = [{"external_id": f"{batch}_{i:02d}", "stem": f"第{i}题", "options": [
            {"key": key, "text": key, "source_note": "题稿元数据不进入_public"} for key in "ABCD"],
            "answer": "A", "analysis": "解析", "tags": [tag]}
            for i in range(1, 4)]
        slots = [{"tag": tag, "count": 1, "difficulty": "mid", "brief": "冻结槽位"} for _ in qs]
        self.kit = build_kit(self.kit_dir, {"module": "判断推理", "batch_id": batch, "slots": slots},
                             slots, qs, [{"claims": [{"claim_index": 0, "claim": "解析"}]} for _ in qs],
                             qs, {}, False)

    def prepare(self):
        return tool.prepare(self.kit_dir, self.risk_file, self.spec)

    def test_real_kit_two_roles_preserves_inputs_and_dynamic_contract(self):
        originals = {Path(t[k]): Path(t[k]).read_bytes() for t in self.kit["tasks"] for k in ("input", "template")}
        self.assertEqual(self.prepare()["tasks"], 2)
        for task in self.kit["tasks"]:
            text = Path(task["prompt"]).read_text()
            self.assertIn("CARD common", text)
            self.assertIn("CARD " + task["role"], text)
            self.assertNotIn("CARD S", text)
            self.assertIn("适用题号：2、3\nCARD R", text)
            self.assertEqual(text.count("执行要求："), 1)
            self.assertTrue(text.endswith(tool.KIT_RULES.format(**task) + "\n"))
            self.assertNotIn("默认按广东", text)
        self.assertTrue(all(path.read_bytes() == old for path, old in originals.items()))
        self.assertEqual(tool.verify(self.kit_dir, self.spec)["status"], "verified")

    def test_invalid_last_task_cannot_partially_modify_prompts(self):
        bad = Path(self.kit["tasks"][-1]["prompt"])
        bad.write_text(bad.read_text() + "\n旧增补卡")
        before = {Path(t["prompt"]): Path(t["prompt"]).read_bytes() for t in self.kit["tasks"]}
        with self.assertRaisesRegex(ValueError, "尾随旧卡"):
            self.prepare()
        self.assertFalse((self.kit_dir / tool.MANIFEST).exists())
        self.assertTrue(all(path.read_bytes() == old for path, old in before.items()))

    def test_current_spec_cards_prepare_real_kit(self):
        version, cards = tool.load_cards(tool.SPEC)
        self.assertTrue(version.startswith("gd-logic-quality-"))
        self.assertEqual(set(cards), set(tool.CARD_KEYS))
        if tool.review_mode(tool.SPEC) == LOGIC_REVIEW_MODE:
            result = tool.prepare(self.kit_dir, self.risk_file, tool.SPEC)
            self.assertEqual(result["version"], version)
            self.assertEqual(tool.verify(self.kit_dir, tool.SPEC)["warnings"], [])
        else:
            with self.assertRaisesRegex(ValueError, "审核模式不一致"):
                tool.prepare(self.kit_dir, self.risk_file, tool.SPEC)

    def test_real_eight_seven_groups_intersect_whole_batch_risk_map(self):
        batch = "test_logic"
        tag = "判断推理-逻辑判断-加强题型-@strengthen-premise"
        qs = [{"external_id": f"{batch}_{i:02d}", "stem": f"第{i}题", "options": [
            {"key": key, "text": key} for key in "ABCD"], "answer": "A", "analysis": "", "tags": [tag]}
            for i in range(1, 16)]
        slots = [{"tag": tag, "count": 1, "difficulty": "mid", "brief": "冻结槽位"} for _ in qs]
        self.kit_dir = self.base / "grouped"
        self.kit = build_kit(self.kit_dir, {"module": "判断推理", "batch_id": batch, "slots": slots},
                             slots, qs, [{"claims": []} for _ in qs], qs, {}, False)
        self.risk_file.write_text(json.dumps({"M": [11], "N": [2], "S": [3], "R": [6, 14]}))
        self.prepare()
        exam = [t for t in self.kit["tasks"] if t["role"] == "examiner"]
        self.assertEqual([len(t["questions"]) for t in exam], [8, 7])
        first, second = [Path(t["prompt"]).read_text() for t in exam]
        self.assertNotIn("CARD M", first)
        self.assertIn("适用题号：6\nCARD R", first)
        self.assertIn("适用题号：11\nCARD M", second)
        self.assertIn("适用题号：14\nCARD R", second)
        self.assertNotIn("CARD N", second)
        self.assertNotIn("CARD S", second)

    def test_existing_output_and_second_prepare_rejected_verify_still_works(self):
        out = Path(self.kit["tasks"][0]["output"])
        out.write_text("{}")
        with self.assertRaisesRegex(ValueError, "已有角色输出"):
            self.prepare()
        out.unlink()
        self.prepare()
        out.write_text("{}")
        with self.assertRaisesRegex(ValueError, "已冻结"):
            self.prepare()
        self.assertEqual(tool.verify(self.kit_dir, self.spec)["status"], "verified")

    def test_tampering_detected_spec_update_only_warns(self):
        self.prepare()
        for key in ("input", "prompt"):
            path = Path(self.kit["tasks"][0][key])
            old = path.read_bytes()
            path.write_bytes(old + b" ")
            with self.assertRaisesRegex(ValueError, "冻结文件已变更"):
                tool.verify(self.kit_dir, self.spec)
            path.write_bytes(old)
        self.spec.write_text(self.spec.read_text().replace("test-r8", "test-r9"))
        self.assertTrue(tool.verify(self.kit_dir, self.spec)["warnings"])

    def test_local_redo_preserves_global_eleven_and_trims_risks(self):
        qpath = Path(self.kit["questions"])
        q = json.loads(qpath.read_text())["questions"][0]
        whole_paper = [{**q, "external_id": f"test_logic_{i:02d}"} for i in range(1, 16)]
        qpath.write_text(json.dumps({"questions": whole_paper}))
        for task in self.kit["tasks"]:
            task["questions"] = [11]
            path = Path(task["input"])
            payload = json.loads(path.read_text())
            if task["role"] == "examiner":
                payload["items"] = payload["items"][:1]
                payload["items"][0]["question"]["id"] = "test_logic_11"
                payload["batch_questions"] = [{"id": "test_logic_11", "stem": q["stem"], "tags": q["tags"]}]
            else:
                payload["questions"] = payload["questions"][:1]
                payload["questions"][0]["id"] = "test_logic_11"
            path.write_text(json.dumps(payload))
            path = Path(task["template"])
            template = json.loads(path.read_text())
            if task["role"] == "checker":
                template["usage"] = {"11": template["usage"]["1"]}
            else:
                template["questions"] = template["questions"][:1]
                template["questions"][0]["id"] = "test_logic_11"
            path.write_text(json.dumps(template))
        (self.kit_dir / "kit.json").write_text(json.dumps(self.kit))
        self.risk_file.write_text(json.dumps({"M": [11, 16], "N": [2], "S": [3], "R": [6, 14]}))
        with self.assertRaisesRegex(ValueError, "不属于本kit整卷题稿"):
            self.prepare()
        self.risk_file.write_text(json.dumps({"M": [1, 11], "N": [2], "S": [3], "R": [6, 14]}))
        self.prepare()
        for task in self.kit["tasks"]:
            text = Path(task["prompt"]).read_text()
            self.assertIn("适用题号：11\nCARD M", text)
            self.assertNotIn("CARD N", text)
            self.assertNotIn("CARD R", text)
        self.assertEqual(json.loads(Path(self.kit["tasks"][-1]["template"]).read_text())["questions"][0]["id"], "test_logic_11")

    def test_mode_mismatch_and_missing_role_rejected_without_writes(self):
        kit_path = self.kit_dir / "kit.json"
        before = {Path(t["prompt"]): Path(t["prompt"]).read_bytes() for t in self.kit["tasks"]}
        self.kit.pop("review_mode")
        kit_path.write_text(json.dumps(self.kit))
        with self.assertRaisesRegex(ValueError, "旧三审kit不得改为两审"):
            self.prepare()
        self.assertFalse((self.kit_dir / tool.MANIFEST).exists())
        self.assertTrue(all(p.read_bytes() == old for p, old in before.items()))
        self.kit["review_mode"] = LOGIC_REVIEW_MODE
        self.kit["tasks"] = self.kit["tasks"][:1]
        kit_path.write_text(json.dumps(self.kit))
        with self.assertRaisesRegex(ValueError, "覆盖相同题号"):
            self.prepare()

    def test_claim_omission_and_blind_extra_context_rejected(self):
        task = self.kit["tasks"][-1]
        path = Path(task["template"])
        original = path.read_bytes()
        data = json.loads(original)
        data["questions"][0]["usage_checks"] = []
        path.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "保留全部原句"):
            self.prepare()
        path.write_bytes(original)
        blind = Path(self.kit["tasks"][0]["input"])
        data = json.loads(blind.read_text())
        data["answer_hint"] = "A"
        blind.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "只能含题号"):
            self.prepare()

    def test_legacy_frozen_manifest_verifies_without_migration(self):
        # Frozen manifests are verified against their original files, independent of current role defaults.
        self.prepare()
        path = self.kit_dir / tool.MANIFEST
        manifest = json.loads(path.read_text())
        manifest.pop("review_mode")
        manifest["version"] = "test-r7"
        path.write_text(json.dumps(manifest))
        before = {p: p.read_bytes() for p in self.kit_dir.iterdir()}
        self.assertTrue(tool.verify(self.kit_dir, self.spec)["warnings"])
        self.assertTrue(all(p.read_bytes() == old for p, old in before.items()))
        with self.assertRaisesRegex(ValueError, "已冻结"):
            self.prepare()

    def test_paths_and_global_ids_rejected_before_writes(self):
        task = self.kit["tasks"][0]
        path = Path(task["template"])
        template = json.loads(path.read_text())
        template["questions"][0]["id"] = "test_logic_99"
        path.write_text(json.dumps(template))
        with self.assertRaisesRegex(ValueError, "ID不一致|题号不一致"):
            self.prepare()
        self.assertFalse((self.kit_dir / tool.MANIFEST).exists())
        self.kit["tasks"][-1]["input"] = task["input"]
        (self.kit_dir / "kit.json").write_text(json.dumps(self.kit))
        template["questions"][0]["id"] = "test_logic_01"
        path.write_text(json.dumps(template))
        with self.assertRaisesRegex(ValueError, "别名或重复"):
            self.prepare()


if __name__ == "__main__":
    unittest.main()
