"""审定题回归。只用临时目录，既不创建生产库也不写学情。"""

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import quiz_lite
from figure_families.audit import audit_batch
from figure_families.reviewed import examine, load_catalog, rasterize
from figure_families.reviewed.select import choose
from generation_gate import verify


class ReviewedTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = load_catalog()
        cls.first = next(r for r in cls.catalog.values() if r["scope"] == "plane")

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.out = Path(self.temp.name)
        self.db = self.out / "should-not-exist.db"

    def call(self, *flags, ok=True):
        args = [
            "quiz_lite.py",
            "--batch-id",
            "reviewed-test",
            "--db",
            str(self.db),
            "--output-dir",
            str(self.out),
            *flags,
        ]
        stream = io.StringIO()
        with (
            patch.object(sys, "argv", args),
            patch.dict(os.environ, {"QUIZ_LITE_ALLOW_MODEL": "0"}),
            contextlib.redirect_stdout(stream),
            contextlib.redirect_stderr(stream),
            patch.object(
                quiz_lite, "call", side_effect=AssertionError("禁止外部 API")
            ) as api,
        ):
            try:
                status = quiz_lite.main()
            except SystemExit as e:
                status = e.code
            api.assert_not_called()
        text = stream.getvalue()
        self.assertEqual(status == 0, ok, text)
        self.assertFalse(self.db.exists())
        return json.loads(text) if ok else text

    def test_all_graphics_solve_from_final_files(self):
        for row in self.catalog.values():
            with self.subTest(row=row["id"]):
                verdict = examine(row, row["question"], rasterize(row["question"]))
                self.assertEqual(verdict["matches"], [row["answer"]])

    def test_sign_and_mutate(self):
        qid = self.first["id"]
        opts = ["--figure-set", "plane", "--variant", qid, "--count", "1"]
        expected = self.call(*opts, "--plan-only")
        self.assertEqual(list(self.out.iterdir()), [])
        result = self.call(*opts, "--no-import")
        self.assertEqual(expected["slots"], result["slots"])
        root = Path(result["batch_dir"])
        rows = json.loads((root / "questions.json").read_text())
        self.assertTrue(verify(root)["ok"])
        self.assertEqual(rows[0]["figure"]["reviewed_id"], qid)
        self.assertFalse((root / ".figure-imported").exists())
        for field, value in [
            ("answer", "?"),
            ("explanation", "伪解析"),
            ("explanation_images", []),
            ("stem", "改动"),
        ]:
            bad = deepcopy(rows)
            bad[0][field] = value
            self.assertTrue(audit_batch(root, bad), field)
        self.assertTrue(audit_batch(root, rows + rows))
        for path in [
            root / rows[0]["stem_images"][0],
            root / rows[0]["explanation_images"][0],
            *sorted((root / "figures").glob("*.svg")),
        ]:
            saved = path.read_bytes()
            path.write_bytes(saved + b" ")
            with self.assertRaises(ValueError):
                verify(root)
            self.assertTrue(audit_batch(root, rows))
            path.write_bytes(saved)
        self.call(*opts, "--no-import", ok=False)
        self.assertTrue(verify(root)["ok"])

    def test_no_silent_fallback(self):
        invalid = [
            ["--figure-set", "plane", "--variant", "不存在的要求"],
            ["--figure-set", "plane", "--tag", "判断推理-图形推理-空间类"],
            ["--figure-set", "all", "--tag", "科学推理"],
            ["--figure-set", "all", "--count", "16"],
            ["--figure-set", "plane", "--focus", "weak"],
            ["--figure-set", "plane", "--difficulty", "hard"],
            ["--figure-set", "space", "--module", "数量关系"],
            ["--figure-set", "all", "--blueprint", "{}"],
            ["--figure-set", "plane", "--dsh-check", "dummy.json"],
            ["--figure-set", "plane", "--variant", self.first["id"], "--count", "2"],
            ["--figure-set", "plane", "--batch-id", "../escape"],
            ["--tag", "判断推理-图形推理", "--figure-prior", "unused"],
        ]
        for spec in invalid:
            with self.subTest(spec=spec):
                self.call(*spec, "--plan-only", ok=False)

    def test_exact_and_history(self):
        one = self.call("--figure-set", "plane", "--plan-only", "--count", "5")
        ids = {slot["reviewed_id"] for slot in one["slots"]}
        history = self.out / "past"
        history.mkdir()
        (history / "questions.json").write_text(
            json.dumps([{"figure": {"reviewed_id": k}} for k in ids])
        )
        two = self.call(
            "--figure-set",
            "plane",
            "--plan-only",
            "--count",
            "5",
            "--figure-prior",
            str(history),
        )
        self.assertTrue(ids.isdisjoint(q["reviewed_id"] for q in two["slots"]))
        key = one["slots"][0]["reviewed_id"]
        pinned = self.call(
            "--figure-set",
            "plane",
            "--plan-only",
            "--count",
            "1",
            "--variant",
            key,
            "--figure-prior",
            str(history),
        )
        self.assertEqual(pinned["slots"][0]["reviewed_id"], key)
        self.assertTrue(pinned["slots"][0]["seen"])

    def test_compact(self):
        path = self.out / "compact.txt"
        tag = "判断推理-图形推理-位置规律"
        path.write_text(f"学员快照 2026-01-01\n  - {tag}｜累计错2题\n")
        result = self.call(
            "--figure-set",
            "plane",
            "--figure-snapshot",
            str(path),
            "--focus",
            "weak",
            "--count",
            "2",
            "--plan-only",
        )
        self.assertEqual({s["tag"] for s in result["slots"]}, {tag})

    def test_broad_only(self):
        row = self.catalog["p07"]
        args = ["--figure-set", "plane", "--count", "1", "--plan-only"]
        self.call(*args, "--variant", row["method"], ok=False)
        result = self.call(*args, "--variant", row["id"])
        self.assertIn("数面", result["slots"][0]["practice_note"])
        tag = "判断推理-图形推理-数量规律"
        self.call(*args, "--variant", row["id"], "--tag", tag, ok=False)
        path = self.out / "weak.txt"
        path.write_text(f"学员快照 2026-01-01\n- {tag}｜累计错2题\n")
        self.call(
            *args, "--variant", row["id"], "--figure-snapshot", str(path), ok=False
        )

    def test_space_exact_evidence(self):
        result = self.call(
            "--figure-set",
            "space",
            "--count",
            "2",
            "--variant",
            "ref:double-net",
            "--plan-only",
        )
        self.assertEqual({s["method"] for s in result["slots"]}, {"双盒相贴方向"})
        for s in result["slots"]:
            self.assertGreater(s["evidence_factor"], 1)
        self.call(
            "--figure-set",
            "plane",
            "--count",
            "1",
            "--variant",
            "ref:double-net",
            "--plan-only",
            ok=False,
        )
        self.call(
            "--figure-set",
            "all",
            "--count",
            "1",
            "--variant",
            "ref:pattern-compose",
            "--plan-only",
            ok=False,
        )

    def test_cooling_and_explicit(self):
        path = self.out / "learner.txt"
        tag = "判断推理-图形推理-位置规律"
        path.write_text(f"学员快照 2026-12-16\n- 暂缓｜{tag}｜掌握：一般 同族1天\n")
        args = [
            "--figure-set",
            "plane",
            "--count",
            "1",
            "--tag",
            tag,
            "--figure-snapshot",
            str(path),
            "--plan-only",
        ]
        self.call(*args, ok=False)
        result = self.call(*args, "--variant", "r2-a2")
        self.assertEqual(result["slots"][0]["reviewed_id"], "r2-a2")

    def test_inventory_comparison(self):
        import figure_inventory

        row = dict(self.first, id="proposal")
        other = dict(row, id="proposal2", carrier="另一种表现")
        report = figure_inventory.compare([self.first], [row, other])
        self.assertEqual(report[1]["matches"]["method"], [self.first["id"], "proposal"])
        self.assertFalse(report[1]["matches"]["carrier"])
        with self.assertRaises(ValueError):
            figure_inventory.compare([self.first], [row, row])

    def test_recent_files_are_only_successful_or_explicit(self):
        from figure_families.reviewed.select import prior_items

        folder = self.out / "day" / "staged"
        folder.mkdir(parents=True)
        (folder / "questions.json").write_text(
            json.dumps([{"figure": {"reviewed_id": "r2-a1"}}])
        )
        self.assertEqual(list(prior_items(self.out, [])), [])
        (folder / ".figure-imported").write_text("1")
        self.assertEqual(list(prior_items(self.out, [folder])), ["r2-a1"])

    def test_no_answer_table_in_readers(self):
        from figure_families.reviewed import ROOT

        for file in ROOT.glob("set_*/*.py"):
            text = file.read_text()
            self.assertNotIn("QUESTIONS", text)
            self.assertNotIn("catalog.json", text)
            self.assertNotIn('["answer"]', text)

    def test_candidate_freeze_and_independent_ballots(self):
        import figure_candidates as fc
        from figure_families.reviewed import sha

        # 用一份真实已审稿和两份原盲解重放，临时题册不含该题。
        item = deepcopy(self.first)
        original = item.pop("reviews")
        bank = {k: v for k, v in self.catalog.items() if k != item["id"]}
        src = self.out / "source.json"
        folder = self.out / "ballot"

        def dump(file, value):
            file.write_text(json.dumps(value))

        dump(src, [item])
        with self.assertRaises(ValueError):
            fc.freeze(src, folder)
        with patch.object(fc, "load_catalog", side_effect=lambda: dict(bank)):
            self.assertEqual(fc.freeze(src, folder), 1)
            self.assertEqual([p.name for p in (folder / "one").iterdir()], ["001.png"])
            self.assertEqual(sha((folder / "one/001.png").read_bytes()), item["png"])
            dump(folder / "approved.json", {item["id"]: "既有审定稿回放"})

            def record(name, review, issue=""):
                dump(
                    folder / (name + ".json"),
                    {
                        "reader": review["reader"],
                        "votes": [
                            {
                                "id": "001",
                                "confidence": "高",
                                "choice": review["choice"],
                                "reason": review["reason"],
                                "issue": issue,
                            }
                        ],
                    },
                )

            record("one", original[0])
            record("two", original[0])
            dest = self.out / "proposal"
            with self.assertRaises(ValueError):
                fc.assemble(folder, dest)
            record("two", original[1], "有歧义")
            with self.assertRaises(ValueError):
                fc.assemble(folder, dest)
            record("two", original[1])
            self.assertEqual(fc.assemble(folder, dest), 1)
            reviewed = fc.load(dest / "catalog.json")[-1]
            self.assertEqual(reviewed["approval"]["reason"], "既有审定稿回放")
            self.assertEqual(reviewed["approval"]["draft_sha256"], fc.fingerprint(item))
            self.assertEqual(
                [r["confidence"] for r in reviewed["reviews"]], ["高", "高"]
            )
            self.assertEqual(
                sha((dest / "catalog.json").read_bytes()),
                (dest / "catalog.sha256").read_text().strip(),
            )
            (folder / "two/001.png").write_bytes(b"bad")
            with self.assertRaises(ValueError):
                fc.assemble(folder, self.out / "bad")

    def test_reject_unsupported_art(self):
        from figure_candidates import artwork

        for image in [
            "<script/>",
            "<image/>",
            '<g onload="test"/>',
            '<rect fill="url(file)"/>',
            '<g transform="rotate(10)"/>',
            '<g transform="translate(1,2) scale(2)"/>',
            '<circle transform="translate(1,2)"/>',
            '<g data-other="不识别的分组"/>',
        ]:
            with self.assertRaises(ValueError):
                artwork(
                    f'<svg xmlns="http://www.w3.org/2000/svg" width="900" height="430">{image}</svg>'
                )

    def test_reviewed_space_preview_without_target_db(self):
        result = self.call(
            "--figure-set", "space", "--variant", "s02", "--count", "1", "--no-import"
        )
        from figure_quiz import verify_preview

        self.assertTrue(
            verify_preview(Path(result["batch_dir"]), result["slots"])["ok"]
        )
        self.assertFalse(self.db.exists())

    def test_proof_required(self):
        row = deepcopy(self.first)
        png = rasterize(row["question"])
        row["reviews"][1] = row["reviews"][0]
        with self.assertRaises(ValueError):
            examine(row, row["question"], png)

    def test_repeat_and_target(self):
        pool = [
            dict(self.first, id=str(i), method=m)
            for i, m in enumerate(["same", "same", "other", "next"])
        ]
        result = choose(pool, 3, "test", [], {})
        self.assertEqual(len({q["method"] for q in result}), 3)
        with self.assertRaises(ValueError):
            choose(pool, 5, "test", [], {})


if __name__ == "__main__":
    unittest.main()
