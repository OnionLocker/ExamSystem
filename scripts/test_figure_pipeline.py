#!/usr/bin/env python3
"""程序出图题：出题→落盘→签收据→闸门复核整条链，以及 quiz_lite 转发。只用临时目录和临时库，不入正式题库。"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import figure_quiz  # noqa: E402
import quiz_lite  # noqa: E402
from generation_gate import verify  # noqa: E402


def args_for(**kw):
    base = dict(module="", tag=None, count=None, blueprint=None, batch_id="t", difficulty=None, rounds=3,
                output_dir=None, db=None, no_import=True, plan_only=False)
    base.update(kw)
    return argparse.Namespace(**base)


class FigurePipelineTest(unittest.TestCase):
    def invoke(self, *flags):
        out = io.StringIO()
        argv = ["quiz_lite.py", "--batch-id", "20261216_test_figure_cli",
                "--db", str(self.tmp / "cli.db"), "--output-dir", str(self.tmp / "cli"), *flags]
        with patch.dict(os.environ, {"QUIZ_LITE_ALLOW_MODEL": "0"}), patch.object(sys, "argv", argv), \
                patch.object(quiz_lite, "call", side_effect=AssertionError("不可调用模型")) as model, \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            try:
                code = quiz_lite.main()
            except SystemExit as exc:
                code = exc.code
            model.assert_not_called()
        return code, out.getvalue()

    def test_shared_entry_generates_and_verifies_without_model(self):
        blueprint = {"slots": [{"tag": "判断推理-图形推理-黑白块类", "count": 1}]}
        code, output = self.invoke("--module", "判断推理", "--blueprint", json.dumps(blueprint), "--no-import")
        self.assertEqual(code, 0, output)
        result = json.loads(output)
        self.assertEqual(result["pipeline"], "figure_quiz")
        self.assertEqual(result["imported"], 0)
        self.assertTrue(verify(Path(result["batch_dir"]))["ok"])

    def test_unavailable_requests_never_generate_or_downgrade(self):
        tag = "判断推理-图形推理-空间类-三视图"
        for flags, error in [
            (["--tag", tag, "--variant", "最少方块"], "不能兑现"),
            (["--tag", tag + "-双色反推"], "请用真题"),
            (["--tag", tag, "--dsh-check", "ignored.json"], "不能混用"),
            (["--tag", "科学推理-电学-串并联"], "科学推理仅使用真题"),
            (["--module", "科学推理", "--plan-only"], "科学推理仅使用真题"),
            (["--tag", "判断推理-逻辑判断-翻译推理"], "外部模型出题已停用"),
            (["--blueprint", json.dumps([{"tag": tag, "count": 1, "kaofa_variant": "new"}])], "额外考法"),
            (["--blueprint", json.dumps([{"tag": tag, "count": 1}]), "--difficulty", "hard"], "hard 已停用"),
            (["--blueprint", json.dumps([{"tag": tag, "count": 1}, {"tag": "数量关系", "count": 1}])], "分两批"),
        ]:
            with self.subTest(flags=flags):
                code, output = self.invoke(*flags)
                self.assertNotEqual(code, 0)
                self.assertIn(error, output)

    def test_plan_all_families_and_keep_global_tier(self):
        blueprint = [{"tag": figure_quiz.FIGURE_ROOT, "count": 12}]
        code, output = self.invoke("--blueprint", json.dumps(blueprint), "--difficulty", "easy", "--plan-only")
        self.assertEqual(code, 0, output)
        slots = json.loads(output)["slots"]
        self.assertEqual({s["family"] for s in slots}, {f["family"] for f in figure_quiz.list_families()})
        self.assertTrue(all(s["difficulty"] == "easy" for s in slots))

    def test_routing_keeps_original_blueprint_and_requires_matching_total(self):
        path = self.tmp / "fig.json"
        slot = {"tag": "判断推理-图形推理-位置规律", "count": 1}
        path.write_text(json.dumps({"slots": [slot]}), encoding="utf-8")
        args = args_for(blueprint="@" + str(path))
        self.assertTrue(figure_quiz.is_figure_request(args))
        path.write_text(json.dumps({"slots": [slot], "count": 2}), encoding="utf-8")
        self.assertEqual(figure_quiz.plan(args)[1][0]["family"], "position")
        with self.assertRaisesRegex(ValueError, "总题量"):
            figure_quiz.plan(args_for(blueprint="@" + str(path)))

    def test_default_and_auto_plans_use_mid(self):
        for tier in (None, 'auto', 'mid'):
            _, slots = figure_quiz.plan(args_for(tag='判断推理-图形推理-空间类', count=4, difficulty=tier))
            self.assertTrue(all(s['difficulty'] == 'mid' for s in slots))

    def test_hard_is_rejected_for_explicit_and_blueprint_requests(self):
        tag = "判断推理-图形推理-空间类-六面体"
        for args in (args_for(tag=tag, count=1, difficulty="hard"),
                     args_for(blueprint=json.dumps({"slots": [{"tag": tag, "count": 1, "difficulty": "hard"}]}))):
            with self.subTest(args=args):
                with self.assertRaisesRegex(ValueError, "hard 已停用"):
                    figure_quiz.plan(args)

    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="figure-pipeline-"))
        cls.db = cls.tmp / "exam.db"
        env = patch.dict(os.environ, {"EXAM_DB": str(cls.db)})
        env.start()
        cls.addClassCleanup(env.stop)
        args = args_for(tag="判断推理-图形推理-空间类", count=4, batch_id="20261015_test_空间_01",
                        output_dir=cls.tmp / "out", db=cls.db)
        code = figure_quiz.run(args)
        assert code == 0, "figure_quiz 应能出题并通过闸门"
        assert not cls.db.exists(), "预览不应创建目标数据库"
        # 单独跑入库复核时，使用已登记四级定义的隔离目标库。
        _, slots = figure_quiz.plan(args)
        figure_quiz.register_tags(slots, cls.db)
        cls.batch = next((cls.tmp / "out").glob("*/20261015_test_空间_01"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def copy(self, name):
        dest = self.tmp / name
        shutil.copytree(self.batch, dest)
        return dest

    def test_signed_batch_verifies(self):
        result = verify(self.batch)
        self.assertTrue(result["ok"])
        self.assertEqual(result["question_count"], 4)
        questions = json.loads((self.batch / "questions.json").read_text(encoding="utf-8"))
        manifest = json.loads((self.batch / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["generation"]["pipeline"], "figure_quiz")
        self.assertEqual(manifest["generation"]["difficulty_policy"], "gd-figure-two-tier-v1")
        self.assertTrue(all(q["figure"]["family"] for q in questions))
        self.assertTrue(all(q["explanation"] for q in questions))
        self.assertEqual({q["tags"][0] for q in questions} >= {"判断推理-图形推理-空间类-六面体"}, True)

    def test_changed_answer_is_rejected(self):
        dest = self.copy("tamper-answer")
        questions = json.loads((dest / "questions.json").read_text(encoding="utf-8"))
        questions[0]["answer"] = "A" if questions[0]["answer"] != "A" else "B"
        (dest / "questions.json").write_text(json.dumps(questions, ensure_ascii=False), encoding="utf-8")
        with self.assertRaises(ValueError):
            verify(dest)

    def test_changed_image_is_rejected(self):
        dest = self.copy("tamper-image")
        image = sorted((dest / "images").glob("*-options.png"))[0]
        data = bytearray(image.read_bytes())
        data[-20] ^= 0xFF
        image.write_bytes(bytes(data))
        with self.assertRaises(ValueError):
            verify(dest)

    def test_resigned_wrong_answer_still_fails_judge(self):
        """连收据一起重签也不行：闸门会让判题器重新读图判一遍。"""
        dest = self.copy("tamper-resign")
        questions = json.loads((dest / "questions.json").read_text(encoding="utf-8"))
        questions[1]["answer"] = "A" if questions[1]["answer"] != "A" else "B"
        (dest / "questions.json").write_text(json.dumps(questions, ensure_ascii=False, indent=2), encoding="utf-8")
        with self.assertRaises(RuntimeError):
            figure_quiz.sign(dest, "20261015_test_空间_01", questions, [])

    def test_routing(self):
        self.assertTrue(figure_quiz.is_figure_request(args_for(tag="判断推理-图形推理-空间类-六面体", count=3)))
        self.assertTrue(figure_quiz.is_figure_request(args_for(tag="判断推理-图形推理", count=3)))
        self.assertFalse(figure_quiz.is_figure_request(args_for(tag="判断推理-逻辑判断-翻译推理", count=3)))
        self.assertFalse(figure_quiz.is_figure_request(args_for(module="判断推理", tag=None)))
        mixed = json.dumps({"slots": [{"tag": "判断推理-图形推理-黑白块类", "count": 1},
                                      {"tag": "判断推理-逻辑判断-翻译推理", "count": 1}]}, ensure_ascii=False)
        with self.assertRaises(ValueError):
            figure_quiz.is_figure_request(args_for(blueprint=mixed))

    def test_plan_spreads_parent_scope(self):
        module, slots = figure_quiz.plan(args_for(tag="判断推理-图形推理-空间类", count=6))
        self.assertEqual(module, "判断推理")
        self.assertEqual(sum(s["count"] for s in slots), 6)
        self.assertGreaterEqual(len({s["family"] for s in slots}), 3)
        with self.assertRaises(ValueError):
            figure_quiz.plan(args_for(tag="判断推理-图形推理-不存在的题型", count=2))


if __name__ == "__main__":
    unittest.main()
