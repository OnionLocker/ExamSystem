import base64
import contextlib
import io
import json
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
from types import SimpleNamespace

import ziliao_dsh_paper as paper


def _slot(index: int) -> dict:
    return {"tag": "资料分析-比较类-双线法与增量比较", "count": 1, "family": "judge",
            "kind": "judge", "answer_key": "ABCD"[index % 4],
            "brief": f"冻结要求Q{index + 1}", "kaofa_variant_name": f"变式Q{index + 1}",
            "judge_stem": "根据资料，以下说法正确的是", "judge_form": "正确"}


def _batch(root: Path, name: str = "b") -> Path:
    batch = root / name
    batch.mkdir(parents=True)
    for m in range(1, 5):
        (batch / f"M0{m}-plan.json").write_text(json.dumps(
            {"id": f"M0{m}", "slots": [_slot(i) for i in range(5)],
             "question_plan": f"仅M0{m}的篇级要求",
             "reading_profile": "text", "material_type": "text", "format": "text"}), encoding="utf-8")
    materials, questions, calcs = [], [], {}
    for m in range(1, 5):
        mid = f"{name}-M0{m}"
        material = {"external_id": mid, "content": "广东省2023年相关数据见下图。"}
        if m == 1:
            material["figure"] = {"kind": "table", "title": "表", "unit": "个",
                                  "headers": ["地市", "2022年", "2023年"],
                                  "rows": [["广州", 1, 2], ["深圳", 2, 3], ["佛山", 3, 4], ["东莞", 4, 5]]}
        materials.append(material)
        for q in range(1, 6):
            qid = f"{mid}-Q{q}"
            questions.append({"external_id": qid, "material_id": mid, "answer": "ABCD"[q % 4],
                              "options": [{"key": "A", "text": "甲"}, {"key": "B", "text": "乙"},
                                          {"key": "C", "text": "丙"}, {"key": "D", "text": "丁"}],
                              "explanation": "A项：1+1=2，成立。", "stem": "根据资料，以下说法正确的是",
                              "tags": [_slot(q - 1)["tag"]], "family": "judge"})
            calcs[qid] = {"correct": "1"}
    (batch / "content.json").write_text(json.dumps(
        {"materials": materials, "questions": questions, "calculations": calcs, "review": {}}), encoding="utf-8")
    return batch


def _fragment(batch: Path, paper_no: int = 2, question_no: int = 1, folder: str = "papers") -> Path:
    content = paper.read_json(batch / "content.json")
    qid = f"{batch.name}-M{paper_no:02d}-Q{question_no}"
    fragment = batch / folder / f"M{paper_no:02d}.json"
    paper.write_json(fragment, {"material": content["materials"][paper_no - 1],
                               "questions": [q for q in content["questions"] if q["external_id"] == qid],
                               "calculations": {qid: content["calculations"][qid]}})
    return fragment


def _png(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB9sAAAAASUVORK5CYII="))


class ZiliaoDshPaper(unittest.TestCase):
    def test_plan_hides_answer_keys_and_preserves_requirements(self):
        slots = [dict(_slot(i), kaofa_variant=f"variant-{i}", option_format="exact",
                      kind_reason="抽样理由") for i in range(20)]
        blueprint = {"slots": slots, "material_types": ["text"] * 4, "recent_themes": []}
        with tempfile.TemporaryDirectory() as tmp:
            args = SimpleNamespace(out=tmp, batch_id="planned", difficulty="mid",
                                   db=str(Path(tmp) / "unused.db"))
            with patch("ziliao_blueprint.build_blueprint", return_value=blueprint), \
                    patch("ziliao_blueprint.format_blueprint", return_value="test blueprint"):
                self.assertEqual(paper.command_plan(args), 0)
            batch = Path(tmp) / "planned"
            self.assertEqual(paper.read_json(batch / "paper-blueprint.json")["slots"], slots)
            for index in range(4):
                plan = paper.read_json(batch / f"M0{index + 1}-plan.json")
                expected = [{k: v for k, v in slot.items() if k not in {"answer_key", "kind_reason"}}
                            for slot in slots[index * 5:(index + 1) * 5]]
                self.assertEqual(plan["slots"], expected)
                self.assertEqual(plan["reading_profile"], "text")
                self.assertTrue(all(slot["kaofa_variant_name"] in plan["question_plan"]
                                    for slot in expected))

    def test_sequential_plans_rotate_variants_and_keep_paper_quotas(self):
        from ziliao_blueprint import LEVELS, violations

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prior = []
            variants = {"independent": set(), "batch": set()}
            with patch.dict("os.environ", {"KAOFA_LEDGER": str(root / "empty-ledger")}), \
                    contextlib.redirect_stdout(io.StringIO()):
                for index in range(6):
                    for mode in variants:
                        args = SimpleNamespace(out=root / mode, batch_id=f"rotation-{index}",
                                               difficulty="mid", db=root / "unused.db",
                                               prior_plan=[path for path, _ in prior] if mode == "batch" else [])
                        self.assertEqual(paper.command_plan(args), 0)
                        directory = args.out / args.batch_id
                        path = directory / "paper-blueprint.json"
                        blueprint = paper.read_json(path)
                        self.assertEqual(blueprint["rotation_papers"], [])
                        self.assertEqual(violations(blueprint["slots"], LEVELS[len(blueprint["relaxed"])]), [])
                        self.assertEqual([len(p["slots"]) for p in paper.paper_plans(directory)], [5] * 4)
                        self.assertEqual(sorted(s["answer_key"] for s in blueprint["slots"]),
                                         sorted("ABCD" * 5))
                        variants[mode].update((s["tag"], s["kaofa_variant"])
                                              for s in blueprint["slots"] if s.get("kaofa_variant"))
                        if mode == "batch":
                            prior.append((path, path.read_bytes()))
                missing = directory / "M04-plan.json"
                expected = missing.read_bytes()
                missing.unlink()
                with patch("ziliao_blueprint.build_blueprint") as rebuild:
                    self.assertEqual(paper.command_plan(args), 0)
                rebuild.assert_not_called()
                self.assertEqual(missing.read_bytes(), expected)
            self.assertGreater(len(variants["batch"]), len(variants["independent"]))
            for path, before in prior:
                self.assertEqual(path.read_bytes(), before)

    def test_parse_qid(self):
        self.assertEqual(paper._parse_qid("b-M03-Q4"), (3, 4))
        self.assertIsNone(paper._parse_qid("b-XX"))

    def test_paper_flag_validates_only_that_paper(self):
        with tempfile.TemporaryDirectory() as tmp:
            batch = _batch(Path(tmp))
            materials, questions, _ = paper.validate_content(batch, render=False, paper="M02")
            self.assertEqual(list(materials), ["b-M02"])
            self.assertEqual(len(questions), 5)
            self.assertTrue(all(qid.startswith("b-M02-") for qid in questions))

    def test_assemble_merges_four_fragments(self):
        with tempfile.TemporaryDirectory() as tmp:
            batch = _batch(Path(tmp))
            content = json.loads((batch / "content.json").read_text(encoding="utf-8"))
            (batch / "papers").mkdir()
            for m in range(1, 5):
                mid = f"b-M0{m}"
                rows = [q for q in content["questions"] if q["material_id"] == mid]
                (batch / "papers" / f"M0{m}.json").write_text(json.dumps({
                    "material": content["materials"][m - 1], "questions": rows,
                    "calculations": {q["external_id"]: {"correct": "1"} for q in rows},
                    "review": {q["external_id"]: {"blind": {"answer": q["answer"]}, "examiner": {"verdict": "PASS"}}
                               for q in rows},
                }, ensure_ascii=False), encoding="utf-8")
            paper.command_assemble(type("A", (), {"dir": str(batch)})())
            merged = json.loads((batch / "content.json").read_text(encoding="utf-8"))
            self.assertEqual(len(merged["questions"]), 20)
            self.assertEqual(len(merged["materials"]), 4)
            self.assertEqual(len(merged["review"]), 20)
            self.assertEqual(merged["questions"][0]["external_id"], "b-M01-Q1")


    def test_kit_r6_isolates_blind_and_keeps_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            batch = _batch(Path(tmp))
            fragment = _fragment(batch)
            figure = {"kind": "pie", "categories": ["甲", "乙"], "values": [3, 1]}
            data = paper.read_json(fragment)
            data["material"]["images"] = ["images/material.png"]
            data["review"] = {"old_review_secret": "不要传给审核员"}
            for option in data["questions"][0]["options"]:
                option.update({"figure": figure, "images": [f"images/{option['key']}.png"]})
                _png(batch / option["images"][0])
            _png(batch / "images/material.png")
            paper.write_json(fragment, data)
            out = batch / "kit"
            paper.command_kit(SimpleNamespace(fragment=str(fragment), out=str(out)))
            blind = paper.read_json(out / "blind_input.json")
            examiner = paper.read_json(out / "examiner_input.json")
            self.assertEqual(blind["questions"][0]["options"][0]["figure"], figure)
            self.assertEqual(blind["material"]["images"], ["images/material.png"])
            self.assertEqual(blind["questions"][0]["options"][0]["images"], ["images/A.png"])
            self.assertEqual(set(blind), {"material", "questions"})
            self.assertEqual(set(blind["questions"][0]), {"id", "stem", "options"})
            self.assertNotIn("old_review_secret", json.dumps(examiner))
            self.assertNotIn("answer_key", json.dumps(examiner))
            self.assertEqual(examiner["plan"]["question_plan"], "仅M02的篇级要求")
            self.assertNotIn("M01", json.dumps(examiner))
            self.assertNotIn("plan", blind)
            for role in ("blind", "examiner"):
                prompt = (out / f"{role}.prompt.md").read_text()
                self.assertIn("gd-ziliao-core-20261113-r6", prompt)
                self.assertNotIn("按实际作答步数", prompt)
                self.assertNotIn("恰好一项与设问相反", prompt)
                self.assertIn("定答路径", prompt)
                self.assertIn("唯一性验算", prompt)
                self.assertIn(str(batch / "images/material.png"), prompt)
                self.assertIn(str(batch / "images/A.png"), prompt)
            self.assertEqual(set(paper.read_json(out / "blind.template.json")["answers"][0]),
                             {"id", "answer", "steps", "actual_difficulty", "difficulty_reason"})
            self.assertEqual(set(paper.read_json(out / "examiner.template.json")["items"][0]),
                             {"id", "verdict", "actual_difficulty", "difficulty_reason", "analysis_check"})

    def test_kit_subset_maps_original_question_number(self):
        with tempfile.TemporaryDirectory() as tmp:
            batch = _batch(Path(tmp))
            fragment = _fragment(batch, question_no=3, folder="review-r2")
            renamed = fragment.with_name("subset.json")
            fragment.rename(renamed)
            out = batch / "review-r2" / "kit"
            paper.command_kit(SimpleNamespace(fragment=str(renamed), out=str(out)))
            examiner = paper.read_json(out / "examiner_input.json")
            self.assertEqual(examiner["plan"]["slots"], [
                {"id": "b-M02-Q3", "brief": "冻结要求Q3", "kaofa_variant_name": "变式Q3"}])
            self.assertEqual(len(paper.read_json(out / "blind.template.json")["answers"]), 1)
            self.assertIn("本任务无PNG", (out / "blind.prompt.md").read_text())

    def test_kit_requires_plan_and_rendered_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            batch = _batch(Path(tmp))
            fragment = _fragment(batch, paper_no=1)
            out = batch / "kit"
            args = SimpleNamespace(fragment=str(fragment), out=str(out))
            with self.assertRaisesRegex(SystemExit, "已渲染PNG"):
                paper.command_kit(args)
            self.assertFalse(out.exists())
            _png(batch / "images/m01-table.png")
            paper.command_kit(args)
            blind = paper.read_json(out / "blind_input.json")
            self.assertEqual(blind["material"]["images"], ["images/m01-table.png"])
            (batch / "M01-plan.json").unlink()
            with self.assertRaisesRegex(SystemExit, "缺少本篇冻结计划 M01-plan.json"):
                paper.command_kit(args)

    def test_kit_rejects_wrong_paper_question_and_outside_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            batch = _batch(Path(tmp))
            fragment = _fragment(batch)
            args = SimpleNamespace(fragment=str(fragment), out=str(batch / "kit"))
            data = paper.read_json(fragment)
            data["questions"][0]["external_id"] = "b-M03-Q1"
            paper.write_json(fragment, data)
            with self.assertRaisesRegex(SystemExit, "题号无法映射"):
                paper.command_kit(args)
            data["questions"][0]["external_id"] = "b-M02-Q1"
            data["material"]["images"] = ["../outside.png"]
            _png(batch.parent / "outside.png")
            paper.write_json(fragment, data)
            with self.assertRaisesRegex(SystemExit, "路径不在批次内"):
                paper.command_kit(args)


if __name__ == "__main__":
    unittest.main()
