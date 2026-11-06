import json
import tempfile
import unittest
from pathlib import Path

import ziliao_dsh_paper as paper


def _slot(index: int) -> dict:
    return {"tag": "资料分析-比较类-双线法与增量比较", "count": 1, "family": "judge",
            "kind": "judge", "answer_key": "ABCD"[index % 4],
            "judge_stem": "根据资料，以下说法正确的是", "judge_form": "正确"}


def _batch(root: Path, name: str = "b") -> Path:
    batch = root / name
    batch.mkdir(parents=True)
    for m in range(1, 5):
        (batch / f"M0{m}-plan.json").write_text(json.dumps(
            {"id": f"M0{m}", "slots": [_slot(i) for i in range(5)],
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


class ZiliaoDshPaper(unittest.TestCase):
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


    def test_kit_keeps_option_figures(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fragment = root / "M02.json"
            figure = {"kind": "pie", "categories": ["甲", "乙"], "values": [3, 1]}
            fragment.write_text(json.dumps({
                "material": {"external_id": "b-M02", "content": "广东省数据。"},
                "questions": [{"external_id": "b-M02-Q1", "stem": "哪幅图", "answer": "A",
                               "explanation": "略", "options": [{"key": "A", "text": "图A", "figure": figure},
                                                                {"key": "B", "text": "图B", "figure": figure}]}],
                "calculations": {"b-M02-Q1": {"correct": "0"}}, "review": {}}, ensure_ascii=False),
                encoding="utf-8")
            paper.command_kit(type("A", (), {"fragment": str(fragment), "out": str(root / "kit")})())
            blind = json.loads((root / "kit" / "blind_input.json").read_text(encoding="utf-8"))
            self.assertEqual(blind["questions"][0]["options"][0]["figure"], figure)


if __name__ == "__main__":
    unittest.main()
