#!/usr/bin/env python3
"""r10 三个机械入口的自测：脚手架 / 短卡替换 / 证据闸门。

跑法：python3 hermes-skills/quiz-pipeline/scripts/test_ziliao_r10.py
只用临时目录与合成数据，不碰真实批次、不调模型、不改脚本。
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
PY = sys.executable
BATCH = "20990101_dsh_ziliao_selftest_01"


def run(*args: str, cwd: Path | None = None) -> subprocess.CompletedProcess:
    return subprocess.run([PY, *args], capture_output=True, text=True, cwd=cwd)


def make_plan(index: int) -> dict:
    return {
        "id": f"M0{index}",
        "track": "gd",
        "difficulty": "mid",
        "format": ["text", "text", "table", "chart"][index - 1],
        "figure_kind": ["none", "none", "table", "line"][index - 1],
        "material_type": ["text", "text", "table", "line"][index - 1],
        "reading_profile": "text",
        "theme": f"自测题材{index}",
        "theme_key": f"自测题材{index}",
        "count": 5,
        "slots": [
            {
                "tag": "资料分析-ABRX类-增长量计算与现期推算",
                "count": 1,
                "kind_label": f"自测题型{index}-{n}",
                "kaofa_variant_name": f"自测变式{index}-{n}",
            }
            for n in range(1, 6)
        ],
    }


class ScaffoldTest(unittest.TestCase):
    def test_scaffold_creates_task_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            batch = root / BATCH
            batch.mkdir()
            for i in range(1, 5):
                (batch / f"M0{i}-plan.json").write_text(
                    json.dumps(make_plan(i), ensure_ascii=False), encoding="utf-8")
            proc = run(str(HERE / "ziliao_batch_scaffold.py"), "--batch-id", BATCH,
                       "--set-no", "3", "--total", "12", "--out", tmp)
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            for name in ["BRIEF.md", "state.json", "scaffold.json"]:
                self.assertTrue((batch / name).is_file(), name)
            for i in range(1, 5):
                self.assertTrue((batch / "prompts" / f"M0{i}-author.md").is_file())
            brief = (batch / "BRIEF.md").read_text(encoding="utf-8")
            self.assertIn("gd-ziliao-core-20261113-r10", brief)
            self.assertIn("3/12", brief)
            self.assertIn("ziliao_review_guard.py", brief)
            author = (batch / "prompts" / "M01-author.md").read_text(encoding="utf-8")
            self.assertIn("资料分析-ABRX类-增长量计算与现期推算", author)
            self.assertIn("广东-模拟", author)
            state = json.loads((batch / "state.json").read_text(encoding="utf-8"))
            self.assertEqual(state["stage"], "scaffolded")

    def test_scaffold_reports_theme_duplicates(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            for suffix in ("02", "03"):
                batch = Path(tmp) / f"20990101_dsh_ziliao_dup_{suffix}"
                batch.mkdir()
                for i in range(1, 5):
                    plan = make_plan(i)
                    plan["theme"] = plan["theme_key"] = "同一题材"
                    (batch / f"M0{i}-plan.json").write_text(
                        json.dumps(plan, ensure_ascii=False), encoding="utf-8")
            proc = run(str(HERE / "ziliao_batch_scaffold.py"), "--scan-dups",
                       "--prefix", "20990101_dsh_ziliao_dup_", "--out", tmp)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            report = json.loads(proc.stdout)
            self.assertTrue(report["duplicates"], report)


class CardsTest(unittest.TestCase):
    def test_card_replacement_keeps_dynamic_suffix(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            kit = Path(tmp) / "kit_M01"
            kit.mkdir()
            suffix = "只读本任务输入 /x/blind_input.json、模板及下列PNG；不读源码。\n"
            for role in ("blind", "examiner"):
                (kit / f"{role}.prompt.md").write_text("gd-ziliao-core-20261113-r6\n旧前缀\n" + suffix,
                                                       encoding="utf-8")
            proc = run(str(HERE / "ziliao_cards.py"), "--kit", str(kit))
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            for role in ("blind", "examiner"):
                text = (kit / f"{role}.prompt.md").read_text(encoding="utf-8")
                self.assertTrue(text.startswith("gd-ziliao-core-20261113-r10"), text[:40])
                self.assertTrue(text.endswith(suffix), text[-80:])
                self.assertEqual(text.count("只读本任务输入 "), 1)
            record = json.loads((kit / "card-replace.json").read_text(encoding="utf-8"))
            self.assertEqual(record["problems"], [])
            self.assertEqual(record["version"], "gd-ziliao-core-20261113-r10")


class GuardTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.fragment = self.root / "M01.json"
        ids = [f"{BATCH}-M01-Q{n}" for n in range(1, 6)]
        self.fragment.write_text(json.dumps({
            "material": {"external_id": f"{BATCH}-M01"},
            "questions": [{"external_id": qid, "answer": "B"} for qid in ids],
            "calculations": {},
        }, ensure_ascii=False), encoding="utf-8")
        self.ids = ids

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def write_role(self, role: str, *, good: bool = True) -> Path:
        path = self.root / f"{role}.out.json"
        if role == "blind":
            items = [{
                "id": qid,
                "answer": "B",
                "steps": ("定答：直读。" if good else "直读。") + "顺序复用：无。唯一性：仅 B 成立。",
                "actual_difficulty": "easy",
                "difficulty_reason": "仅一处取数，无运算无比较，属基础定位读数。",
            } for qid in self.ids]
            payload = {"answers": items}
        else:
            items = [{
                "id": qid,
                "verdict": "PASS",
                "actual_difficulty": "easy",
                "difficulty_reason": "一处取数即可定答，无换算、无比较、无精度取舍。",
                "analysis_check": ("单独定答：直读。顺序复用：无。四项核验：B 与原文一致。"
                                   "解析依据：等式即直读。考法实现：直接定位读数。") if good else "看着没问题。",
            } for qid in self.ids]
            payload = {"items": items}
        path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return path

    def test_role_gate_accepts_compliant_output(self) -> None:
        proc = run(str(HERE / "ziliao_review_guard.py"), "role", "--role", "examiner",
                   "--file", str(self.write_role("examiner")), "--fragment", str(self.fragment))
        self.assertEqual(proc.returncode, 0, proc.stdout)

    def test_role_gate_rejects_missing_sections(self) -> None:
        proc = run(str(HERE / "ziliao_review_guard.py"), "role", "--role", "examiner",
                   "--file", str(self.write_role("examiner", good=False)), "--fragment", str(self.fragment))
        self.assertEqual(proc.returncode, 1)
        self.assertIn("缺核心段", proc.stdout)

    def test_merge_refuses_bad_and_writes_good(self) -> None:
        bad = self.write_role("blind", good=False)
        proc = run(str(HERE / "ziliao_review_guard.py"), "merge", "--fragment", str(self.fragment),
                   "--blind", str(bad), "--examiner", str(self.write_role("examiner")))
        self.assertEqual(proc.returncode, 1)

        good_blind = self.write_role("blind")
        proc = run(str(HERE / "ziliao_review_guard.py"), "merge", "--fragment", str(self.fragment),
                   "--blind", str(good_blind), "--examiner", str(self.write_role("examiner")))
        self.assertEqual(proc.returncode, 0, proc.stdout)
        fragment = json.loads(self.fragment.read_text(encoding="utf-8"))
        self.assertEqual(len(fragment["review"]), 5)
        self.assertEqual(sorted(fragment["review"][self.ids[0]]), ["blind", "examiner"])

    def test_content_gate_flags_answer_mismatch(self) -> None:
        batch = self.root / BATCH
        batch.mkdir()
        questions = [{"external_id": qid, "answer": "B"} for qid in self.ids]
        review = {qid: {
            "blind": {"answer": "C", "steps": "定答：直读。顺序复用：无。唯一性：仅 C。",
                      "actual_difficulty": "easy",
                      "difficulty_reason": "仅一处取数，无运算无比较，属基础定位读数。"},
            "examiner": {"verdict": "PASS", "actual_difficulty": "easy",
                         "difficulty_reason": "一处取数即可定答，无换算、无比较、无精度取舍。",
                         "analysis_check": "单独定答：直读。顺序复用：无。四项核验：一致。解析依据：直读。考法实现：定位。"},
        } for qid in self.ids}
        (batch / "content.json").write_text(json.dumps({"materials": [], "questions": questions,
                                                        "calculations": {}, "review": review},
                                                       ensure_ascii=False), encoding="utf-8")
        proc = run(str(HERE / "ziliao_review_guard.py"), "content", "--dir", str(batch))
        self.assertEqual(proc.returncode, 1)
        self.assertIn("盲解答案 C 与标答 B 不一致", proc.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
