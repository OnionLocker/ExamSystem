#!/usr/bin/env python3
"""申论：引文核对、要点表核对、分值配平、真题导入格式、采点算分。不调模型，只用临时库。"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import shenlun_common  # noqa: E402
import shenlun_grade  # noqa: E402
import shenlun_quiz  # noqa: E402
from shenlun_common import check_rubric, connect, contains, load_paper, save_paper, word_count  # noqa: E402

MATERIALS = [{"id": "M1", "title": "材料1", "paragraphs": [
    {"id": "M1-1", "text": "某镇建立“周末夜话”制度，镇干部每周到村里听取群众意见，当场能办的当场办。"},
    {"id": "M1-2", "text": "该镇还整合闲置农房发展民宿，村集体年收入从不足十万元增加到六十万元。"},
]}]


def question(points, expression=1, score=5):
    return {"no": 1, "qtype": "归纳概括", "prompt": "根据给定资料1，概括某镇的主要做法。（5分）不超过150字。",
            "requirements": {"score": score, "words_max": 150, "material_ids": ["M1"]},
            "rubric": {"kind": "points", "points": points, "expression_score": expression, "format_points": []},
            "reference_answer": "建立周末夜话制度听取民意；整合闲置农房发展民宿。"}


GOOD = [
    {"id": "P1", "text": "建立周末夜话制度，干部下村听取民意", "score": 2,
     "evidence": [{"para": "M1-1", "quote": "建立“周末夜话”制度"}]},
    {"id": "P2", "text": "整合闲置农房发展民宿，壮大集体经济", "score": 2,
     "evidence": [{"para": "M1-2", "quote": "整合闲置农房发展民宿"}]},
]


class TextTest(unittest.TestCase):
    def test_contains_ignores_spaces_and_punctuation(self):
        self.assertTrue(contains("一、建立周末夜话制度，听取意见。", "建立“周末夜话”制度"))
        self.assertFalse(contains("一、建立周末夜话制度", "建立周末议事制度"))
        self.assertFalse(contains("建立周末夜话制度", "制度"))  # 太短的引文不算

    def test_word_count_counts_punctuation_not_spaces(self):
        self.assertEqual(word_count("一、做法。\n 二、成效"), 9)


class RubricTest(unittest.TestCase):
    def test_good_rubric_passes(self):
        self.assertEqual(check_rubric(question(GOOD), MATERIALS), [])

    def test_fake_quote_and_bad_scores_are_caught(self):
        bad = [dict(GOOD[0], evidence=[{"para": "M1-1", "quote": "建立村民议事会制度"}]),
               dict(GOOD[1], score=2.3, text="整合闲置农房发展民宿壮大集体经济，并且推动乡村旅游、文化振兴和生态保护协同发展，形成区域品牌")]
        issues = "；".join(check_rubric(question(bad, expression=0), MATERIALS))
        self.assertIn("不是 M1-1 的原文", issues)
        self.assertIn("以 0.5 分为步长", issues)
        self.assertIn("要点太长", issues)

    def test_expression_score_is_capped(self):
        q = question(GOOD, expression=6, score=10)
        self.assertTrue(any("表述分" in i for i in check_rubric(q, MATERIALS)))

    def test_out_of_scope_paragraph_is_caught(self):
        q = question(GOOD)
        q["requirements"]["material_ids"] = ["M2"]
        self.assertTrue(any("不在本题指定材料" in i for i in check_rubric(q, MATERIALS)))

    def test_expression_score_is_balanced_by_program(self):
        raw = [{"no": 1, "prompt": "设问" * 20, "rubric": {"kind": "points", "points": GOOD, "format_points": []},
                "reference_answer": "x"}]
        out = shenlun_quiz.normalize_questions(raw, [{"qtype": "归纳概括", "score": 5, "words_max": 150}], MATERIALS, None)
        self.assertEqual(out[0]["rubric"]["expression_score"], 1.0)

    def test_grouped_points_are_allowed_without_weakening_score_checks(self):
        grouped = [dict(GOOD[0], score=4), dict(GOOD[1], score=4)]
        self.assertEqual(check_rubric(question(grouped, expression=2, score=10), MATERIALS), [])
        for value in (0, -1, 2.3, 11, float("nan"), float("inf")):
            with self.subTest(value=value):
                points = [dict(GOOD[0], score=value), GOOD[1]]
                self.assertTrue(any("要点分值" in s for s in check_rubric(question(points), MATERIALS)))


class SubmitReviewTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.path = self.root / "paper-spec.json"
        q = question(GOOD)
        self.data = {"id": "submit-review-test", "kind": "drill", "title": "审核留档测试",
                     "materials": MATERIALS, "questions": [{**q, **q["requirements"]}, {**q, **q["requirements"]}]}
        self.write_package()

    def write_json(self, name, doc):
        (self.root / name).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")

    def write_package(self):
        self.write_json(self.path.name, self.data)
        self.paper = shenlun_quiz.normalize_import(self.data)
        digest = shenlun_quiz.submission_fingerprint(self.data)
        blind, answers, examiner, reviews = [], [], [], []
        for q in self.paper["questions"]:
            q["requirements"] = {k: q[k] for k in ("score", "words_min", "words_max", "material_ids")}
            public = {"no": q["no"], "prompt": q["prompt"], "requirements": q["requirements"],
                      "materials": self.paper["materials"]}
            blind.append(public)
            answers.append({"no": q["no"], "answer": q["reference_answer"]})
            examiner.append({**public, "rubric": q["rubric"], "answer": q["reference_answer"]})
            reviews.append({"no": q["no"], "verdict": "PASS", "issues": [], "missing_points": [],
                            "reason": "本题能在限字内筛选并归并两类独立动作，未限定唯一表述。",
                            "checks": [{"id": p["id"], "basis": "直接信息", "reason": "引文明确交代该主体的动作及对象。"}
                                       for p in q["rubric"]["points"]]})
        for name, key, items in (("blind-input.json", "questions", blind), ("blind-answers.json", "answers", answers),
                                 ("examiner-input.json", "questions", examiner), ("examiner-out.json", "questions", reviews)):
            doc = {"paper_sha256": digest, key: items}
            if name == "examiner-out.json":
                doc.update(verdict="PASS", unresolved_issues=[], materials=[
                    {"id": "M1", "contribution": "分别提供基层听取民意和闲置资源利用两类动作。"}])
            self.write_json(name, doc)
        (self.root / "rubric-audit.md").write_text(f"paper_sha256: {digest}\n\n两项动作均在指定材料内，未发现独立漏点。\n")

    def test_missing_artifact_rejects_before_any_database_access(self):
        (self.root / "blind-input.json").unlink()
        with mock.patch.object(shenlun_quiz, "connect") as db, \
                mock.patch.object(shenlun_quiz, "recent_question_prompts") as recent:
            result = shenlun_quiz.cmd_submit("@" + str(self.path))
        self.assertEqual(result["status"], "error")
        self.assertIn("blind-input.json", result["error"])
        self.assertEqual(result["paper_sha256"], shenlun_quiz.submission_fingerprint(self.data))
        db.assert_not_called()
        recent.assert_not_called()

    def test_every_material_question_rubric_or_answer_change_invalidates_review(self):
        for key in ("material", "prompt", "rubric", "answer"):
            changed = json.loads(json.dumps(self.data))
            if key == "material":
                changed["materials"][0]["paragraphs"][0]["text"] += "新事实。"
            else:
                field = {"prompt": "prompt", "rubric": "rubric", "answer": "reference_answer"}[key]
                changed["questions"][0][field] = "修订内容"
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "当前稿件不符"):
                shenlun_quiz.submission_review(self.path, changed, self.paper)

    def test_incomplete_or_unresolved_review_cannot_pass(self):
        for change in (lambda d: d.update(unresolved_issues=["补贴兑现慢未覆盖"]),
                       lambda d: d["questions"].pop(),
                       lambda d: d["questions"].append(d["questions"][0]),
                       lambda d: d["materials"].clear(),
                       lambda d: d["questions"][0].update(verdict="REJECT"),
                       lambda d: d["questions"][0].update(missing_points=["遗漏措施"]),
                       lambda d: d["questions"][0]["checks"].pop(),
                       lambda d: d["questions"][0]["checks"][0].update(basis="模型觉得可以")):
            self.write_package()
            doc = json.loads((self.root / "examiner-out.json").read_text())
            change(doc)
            self.write_json("examiner-out.json", doc)
            with self.assertRaises(ValueError):
                shenlun_quiz.submission_review(self.path, self.data, self.paper)

    def test_invalid_json_blind_leak_wrong_scope_and_answer_mismatch_are_rejected(self):
        for name, change in (("blind-input.json", lambda d: d["questions"][0].update(rubric={})),
                             ("blind-input.json", lambda d: d["questions"][0].update(materials=[])),
                             ("examiner-input.json", lambda d: d["questions"][0].update(rubric={})),
                             ("blind-answers.json", lambda d: d["answers"][0].update(answer="另写的范文"))):
            self.write_package()
            doc = json.loads((self.root / name).read_text())
            change(doc)
            self.write_json(name, doc)
            with self.subTest(name=name), self.assertRaises(ValueError):
                shenlun_quiz.submission_review(self.path, self.data, self.paper)
        for body in ("{", "[]", "null", ""):
            (self.root / "blind-input.json").write_text(body)
            with self.subTest(body=body), self.assertRaises(ValueError):
                shenlun_quiz.submission_review(self.path, self.data, self.paper)

    def test_reviewed_submission_archives_evidence_without_paragraph_or_number_quotas(self):
        self.data["materials"][0]["paragraphs"][0]["text"] += "字" * 400
        self.write_package()
        with mock.patch.object(shenlun_quiz, "BATCH_DIR", self.root / "batches"), \
                mock.patch.object(shenlun_quiz, "recent_question_prompts", return_value=[]), \
                mock.patch.object(shenlun_quiz, "call") as model:
            result = shenlun_quiz.cmd_submit("@" + str(self.path), self.root / "test.db")
        self.assertEqual(result["status"], "success", result)
        model.assert_not_called()
        archived = json.loads((Path(result["batch_dir"]) / "review-package.json").read_text())
        self.assertEqual(len(archived), 5)
        self.assertEqual(archived["examiner-out.json"], (self.root / "examiner-out.json").read_text())

    def test_reusing_paper_id_preserves_original_questions_and_attempts(self):
        db = self.root / "test.db"
        with mock.patch.object(shenlun_quiz, "BATCH_DIR", self.root / "batches"), \
                mock.patch.object(shenlun_quiz, "recent_question_prompts", return_value=[]):
            self.assertEqual(shenlun_quiz.cmd_submit("@" + str(self.path), db)["status"], "success")
            conn = connect(db)
            self.addCleanup(conn.close)
            conn.execute("INSERT INTO shenlun_attempts (question_id,answer_text) VALUES (?,?)",
                         (self.data["id"] + "-q1", "原始作答必须保留"))
            conn.commit()
            result = shenlun_quiz.cmd_submit("@" + str(self.path), db)
        self.assertEqual(result["status"], "error")
        self.assertIn("新 id", result["error"])
        self.assertEqual(conn.execute("SELECT answer_text FROM shenlun_attempts").fetchone()[0], "原始作答必须保留")
        self.assertEqual(len(load_paper(conn, self.data["id"])["questions"]), 2)


class GenerationTest(unittest.TestCase):
    def setUp(self):
        self.q = question(GOOD)
        self.layout = [{"qtype": "归纳概括", "score": 5, "words_max": 150, "material_ids": ["M1"]}]
        self.raw = {**self.q, **self.q["requirements"]}
        self.trial = {"questions": [{"no": 1, "answer": self.q["reference_answer"],
                                     "evidence": GOOD[0]["evidence"], "issues": []}]}
        self.review = {"questions": [{"no": 1, "verdict": "PASS", "issues": [], "missing_points": []}]}

    def run_pipeline(self, trial=None, review=None):
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(shenlun_quiz, "call", side_effect=[{"questions": [self.raw]},
                                  self.trial if trial is None else trial,
                                  self.review if review is None else review]) as model:
            result = shenlun_quiz.write_and_review(MATERIALS, self.layout, Path(directory), rounds=0,
                                                   hints="命题蓝图保密标记")
            return result, model.call_args_list

    def test_trial_is_blind_and_reviewer_receives_it(self):
        (questions, history), calls = self.run_pipeline()
        context = calls[1].args[1]
        self.assertNotIn("rubric", context)
        self.assertNotIn("reference_answer", context)
        self.assertNotIn("命题蓝图保密标记", context)
        self.assertIn(self.q["prompt"], context)
        self.assertIn(self.trial["questions"][0]["answer"], calls[2].args[1])
        self.assertEqual(history[0]["blind_answers"], self.trial["questions"])
        self.assertEqual(questions[0]["rubric"], self.q["rubric"])

    def test_missing_or_unverifiable_trial_cannot_pass(self):
        for trial in ({"questions": []}, {"questions": [{"no": 1, "answer": "", "evidence": []}]},
                      {"questions": [{"no": 1, "answer": "有答案", "evidence": [
                          {"para": "M1-1", "quote": "编造不存在的材料内容"}]}]}):
            with self.subTest(trial=trial), self.assertRaisesRegex(RuntimeError, "独立试答"):
                self.run_pipeline(trial=trial)

    def test_blind_quote_can_relocate_only_to_unique_in_scope_verbatim_match(self):
        trial = json.loads(json.dumps(self.trial))
        quote = trial["questions"][0]["evidence"][0]["quote"]
        trial["questions"][0]["evidence"][0]["para"] = "M9-9"
        (_, history), _ = self.run_pipeline(trial=trial)
        self.assertEqual(history[0]["blind_evidence_relocations"], [
            {"no": 1, "from": "M9-9", "to": "M1-1", "quote": quote}])
        self.assertEqual(history[0]["blind_answers"][0]["evidence"][0]["quote"], quote)

    def test_long_reference_evidence_is_shortened_only_after_verbatim_source_check(self):
        materials = json.loads(json.dumps(MATERIALS))
        materials[0]["paragraphs"][0]["text"] += "通过制度化机制及时回应群众诉求，持续提升基层治理效能。"
        quote = materials[0]["paragraphs"][0]["text"]
        self.assertGreater(word_count(quote), 40)
        for valid in (True, False):
            trial = json.loads(json.dumps(self.trial))
            trial["questions"][0]["evidence"][0]["quote"] = quote if valid else quote + "并不存在的额外事实"
            with self.subTest(valid=valid), tempfile.TemporaryDirectory() as directory, mock.patch.object(
                    shenlun_quiz, "call", return_value=trial) as model:
                if valid:
                    result = shenlun_quiz.blind_solve(materials, [self.q], Path(directory))
                    ev = result["questions"][0]["evidence"][0]
                    self.assertLessEqual(word_count(ev["quote"]), 40)
                    self.assertIn(ev["quote"], quote)
                    self.assertEqual(result["questions"][0]["answer"], self.q["reference_answer"])
                    self.assertEqual(result["evidence_shortenings"][0]["from"], quote)
                else:
                    with self.assertRaisesRegex(RuntimeError, "独立试答引文无效"):
                        shenlun_quiz.blind_solve(materials, [self.q], Path(directory))
                self.assertEqual(model.call_count, 1)

    def test_ambiguous_or_out_of_scope_quote_cannot_be_relocated(self):
        duplicate = json.loads(json.dumps(MATERIALS))
        duplicate[0]["paragraphs"].append({"id": "M1-3", "text": MATERIALS[0]["paragraphs"][0]["text"]})
        outside = [{"id": "M2", "title": "材料2", "paragraphs": [
            {"id": "M2-1", "text": MATERIALS[0]["paragraphs"][0]["text"]}]}]
        for materials in (duplicate, outside):
            trial = json.loads(json.dumps(self.trial))
            trial["questions"][0]["evidence"][0]["para"] = "M9-9"
            with self.subTest(materials=materials), tempfile.TemporaryDirectory() as directory, \
                    mock.patch.object(shenlun_quiz, "call", return_value=trial), \
                    self.assertRaisesRegex((RuntimeError, ValueError), "独立试答引文无效|不存在的材料"):
                shenlun_quiz.blind_solve(materials, [self.q], Path(directory))

    def test_reject_without_reason_and_pass_with_missing_points_do_not_pass(self):
        for verdict in ({"no": 1, "verdict": "REJECT"},
                        {"no": 1, "verdict": "PASS", "missing_points": ["漏掉群众参与"]}):
            with self.subTest(verdict=verdict), self.assertRaisesRegex(RuntimeError, "仍有题目不合格"):
                self.run_pipeline(review={"questions": [verdict]})

    def test_rewrite_keeps_passed_question_and_runs_another_blind_trial(self):
        second = {**self.raw, "no": 2}
        trial = {"questions": [self.trial["questions"][0], {**self.trial["questions"][0], "no": 2}]}
        first_review = {"questions": [self.review["questions"][0],
                                     {"no": 2, "verdict": "REJECT", "issues": ["归类需要调整"]}]}
        final_review = {"questions": [self.review["questions"][0], {**self.review["questions"][0], "no": 2}]}
        responses = [{"questions": [self.raw, second]}, self.trial, {"questions": [trial["questions"][1]]}, first_review,
                     {"questions": [second]}, {"questions": [trial["questions"][1]]}, final_review]
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(shenlun_quiz, "call", side_effect=responses) as model:
            questions, history = shenlun_quiz.write_and_review(
                MATERIALS, self.layout * 2, Path(directory), rounds=1)
        self.assertEqual(questions[0]["rubric"], self.q["rubric"])
        self.assertEqual([q["no"] for q in questions], [1, 2])
        self.assertEqual(len(history), 2)
        self.assertEqual(history[1]["rejected"], [])
        self.assertIn("只重写这些题号：2", model.call_args_list[4].args[1])
        self.assertTrue(model.call_args_list[5].args[0].startswith(shenlun_quiz.BLIND_SOLVER))
        self.assertEqual(model.call_count, 7)

    def test_all_reference_limits_are_strict_and_essay_requires_full_text(self):
        q = json.loads(json.dumps(self.q))
        q["reference_answer"] = "字" * 151
        self.assertTrue(any("超过 150 字" in s for s in shenlun_quiz.program_issues(q, MATERIALS)))
        q.update(qtype="文章写作", rubric={"kind": "essay", "theme": "乡村发展"},
                 reference_answer="【文章提纲】发展乡村产业，完善基层治理。")
        q["requirements"].update(words_min=800, words_max=1000, score=50)
        self.assertIn("少于 800 字", "；".join(shenlun_quiz.program_issues(q, MATERIALS)))
        self.assertIn("仍为提纲", "；".join(shenlun_quiz.program_issues(q, MATERIALS)))
        for length, valid in [(799, False), (800, True), (1000, True), (1001, False)]:
            q["reference_answer"] = "字" * length
            self.assertEqual(not shenlun_quiz.program_issues(q, MATERIALS), valid)
        q["reference_answer"] = "【文章提纲】" + "字" * 850
        self.assertIn("仍为提纲", "；".join(shenlun_quiz.program_issues(q, MATERIALS)))


    def test_only_oversized_reference_is_compressed_without_other_answers_or_rubric(self):
        second = {**self.raw, "no": 2, "reference_answer": "字" * 151}
        trial = {"questions": [{**self.trial["questions"][0], "no": 2, "answer": "字" * 151}]}
        review = {"questions": [self.review["questions"][0], {**self.review["questions"][0], "no": 2}]}
        compressed = {"answers": [{"no": 2, "reference_answer": self.q["reference_answer"],
                                   "rubric": {}, "prompt": "不得采用这些修改"}]}
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[{"questions": [self.raw, second]}, self.trial, trial, compressed, review]) as model:
            questions, history = shenlun_quiz.write_and_review(MATERIALS, self.layout * 2, Path(directory), rounds=1)
            saved = json.loads((Path(directory) / "questions-latest.json").read_text())
        self.assertEqual(questions[0]["reference_answer"], self.q["reference_answer"])
        self.assertEqual(questions[0]["rubric"], self.q["rubric"])
        self.assertEqual(questions[0]["prompt"], self.q["prompt"])
        self.assertEqual(questions[1]["rubric"], self.q["rubric"])
        self.assertEqual(questions[1]["prompt"], self.q["prompt"])
        self.assertEqual(saved, questions)
        self.assertEqual(history[0]["stage"], "reference_answer_length")
        self.assertTrue(model.call_args_list[2].args[0].startswith(shenlun_quiz.BLIND_SOLVER))
        editor = model.call_args_list[3].args[1]
        self.assertNotIn('"rubric"', editor)
        self.assertEqual(json.loads(editor.split("本题修订：\n")[1])["question"]["no"], 2)
        self.assertEqual(json.loads(editor.split("本题修订：\n")[1])["previous_words"], 151)
        self.assertEqual(len(model.call_args_list), 5)

    def test_saved_questions_resume_without_regenerating_the_question(self):
        saved = {**self.q, "reference_answer": "字" * 151}
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[self.trial, self.review]) as model:
            questions, _ = shenlun_quiz.write_and_review(
                MATERIALS, self.layout, Path(directory), rounds=1, initial_questions=[saved])
        self.assertEqual(len(model.call_args_list), 2)
        self.assertTrue(model.call_args_list[0].args[0].startswith(shenlun_quiz.BLIND_SOLVER))
        self.assertNotIn("字" * 151, model.call_args_list[0].args[1])
        self.assertEqual(questions[0]["rubric"], saved["rubric"])
        self.assertEqual(saved["reference_answer"], "字" * 151)

    def test_still_oversized_reference_stops_without_review_or_truncation(self):
        raw = {**self.raw, "reference_answer": "字" * 151}
        trial = {"questions": [{**self.trial["questions"][0], "answer": "字" * 151}]}
        compressed = {"answers": [{"no": 1, "reference_answer": "字" * 151}]}
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[{"questions": [raw]}, trial, compressed]) as model:
            with self.assertRaisesRegex(RuntimeError, "超过 150 字"):
                shenlun_quiz.write_and_review(MATERIALS, self.layout, Path(directory), rounds=1)
            saved = json.loads((Path(directory) / "questions-latest.json").read_text())
            history = json.loads((Path(directory) / "question-reviews.json").read_text())
        self.assertEqual(len(model.call_args_list), 3)
        self.assertEqual(saved[0]["reference_answer"], "字" * 151)
        self.assertEqual(len(history), 2)

    def test_compressed_reference_requires_complete_unique_answers(self):
        raw = {**self.raw, "reference_answer": "字" * 151}
        trial = {"questions": [{**self.trial["questions"][0], "answer": "字" * 151}]}
        for answers in (None, [], [{"no": 2, "reference_answer": "答案"}],
                        [{"no": 1, "reference_answer": ""}],
                        [{"no": 1, "reference_answer": "答案"}, {"no": 1, "reference_answer": "重复"}]):
            with self.subTest(answers=answers), tempfile.TemporaryDirectory() as directory, mock.patch.object(
                    shenlun_quiz, "call", side_effect=[{"questions": [raw]}, trial, {"answers": answers}]):
                with self.assertRaisesRegex(RuntimeError, "参考答案修订返回"):
                    shenlun_quiz.write_and_review(MATERIALS, self.layout, Path(directory), rounds=1)

    def test_shorter_reference_still_requires_semantic_review(self):
        raw = {**self.raw, "reference_answer": "字" * 151}
        trial = {"questions": [{**self.trial["questions"][0], "answer": "字" * 151}]}
        compressed = {"answers": [{"no": 1, "reference_answer": "只写了周末夜话"}]}
        review = {"questions": [{"no": 1, "verdict": "REJECT", "issues": [], "missing_points": ["漏写具体措施"]}]}
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[{"questions": [raw]}, trial, compressed, review]):
            with self.assertRaisesRegex(RuntimeError, "漏掉要点"):
                shenlun_quiz.write_and_review(MATERIALS, self.layout, Path(directory), rounds=1)

    def test_reference_compaction_does_not_retry_upstream_error(self):
        raw = {**self.raw, "reference_answer": "字" * 151}
        trial = {"questions": [{**self.trial["questions"][0], "answer": "字" * 151}]}
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[{"questions": [raw]}, trial, RuntimeError("上游失败")]) as model:
            with self.assertRaisesRegex(RuntimeError, "上游失败"):
                shenlun_quiz.write_and_review(MATERIALS, self.layout, Path(directory), rounds=1)
        self.assertEqual(model.call_count, 3)


    def test_three_reference_requests_have_separate_scopes_methods_and_full_answers(self):
        extra = {"id": "M2", "title": "材料2", "paragraphs": [
            {"id": "M2-1", "text": "第二份独占材料开展农业技术培训，解决农民不会使用智能设备问题。"}]}
        materials = [*MATERIALS, extra]
        q2 = {**self.q, "no": 2, "qtype": "提出对策", "prompt": "第二题独占设问，请针对技术培训问题提出对策。",
              "requirements": {"score": 30, "words_max": 300, "material_ids": ["M2"]}}
        q3 = {**self.q, "no": 3, "qtype": "文章写作", "prompt": "第三题独占设问，请论述农业发展与乡村振兴。",
              "requirements": {"score": 50, "words_min": 800, "words_max": 1000, "material_ids": ["M1"]}}
        responses = [self.trial, {"questions": [{"no": 2, "answer": "问题：设备使用能力不足。对策：开展技术培训。",
                     "evidence": [{"para": "M2-1", "quote": "开展农业技术培训"}]}]},
                     {"questions": [{"no": 3, "answer": "乡村发展\n" + "完整论证。" * 175,
                                     "evidence": GOOD[0]["evidence"]}]}]
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=responses) as model:
            result = shenlun_quiz.blind_solve(materials, [self.q, q2, q3], Path(directory))
        self.assertEqual(model.call_count, 3)
        first, second, third = [c.args[1] for c in model.call_args_list]
        self.assertNotIn("第二份独占材料", first)
        self.assertNotIn(q2["prompt"], first)
        self.assertNotIn("周末夜话", second)
        self.assertNotIn(q3["prompt"], second)
        self.assertIn("第二份独占材料", third)
        self.assertIn("周末夜话", third)
        for call, q in zip(model.call_args_list, [self.q, q2, q3]):
            self.assertIn(shenlun_common.methodology_for(q["qtype"]), call.args[0])
            public = json.loads(call.args[1].split("本题：\n")[1])
            self.assertEqual(set(public), {"no", "qtype", "prompt", "requirements"})
            self.assertEqual(public["no"], q["no"])
            self.assertNotIn('"rubric"', call.args[1])
            self.assertNotIn('"reference_answer"', call.args[1])
        self.assertIn('"words_min":800', third.replace(" ", ""))
        self.assertGreaterEqual(word_count(result["questions"][2]["answer"]), 800)

    def test_partial_failure_checkpoints_completed_answer_and_resume_does_not_repeat_it(self):
        second = {**self.q, "no": 2}
        trial2 = {"questions": [{**self.trial["questions"][0], "no": 2}]}
        review = {"questions": [self.review["questions"][0], {**self.review["questions"][0], "no": 2}]}
        with tempfile.TemporaryDirectory() as directory:
            audit = Path(directory)
            with mock.patch.object(shenlun_quiz, "call", side_effect=[self.trial, RuntimeError("上游失败")]) as model:
                with self.assertRaisesRegex(RuntimeError, "上游失败"):
                    shenlun_quiz.write_and_review(MATERIALS, self.layout * 2, audit,
                                                  initial_questions=[self.q, second], rounds=0)
                self.assertEqual(model.call_count, 2)
            self.assertTrue((audit / "reference-q1.json").exists())
            self.assertFalse((audit / "reference-q2.json").exists())
            with mock.patch.object(shenlun_quiz, "call", side_effect=[trial2, review]) as resumed:
                questions, _ = shenlun_quiz.write_and_review(MATERIALS, self.layout * 2, audit,
                                                            initial_questions=[self.q, second], rounds=0)
            self.assertEqual(resumed.call_count, 2)
            self.assertIn('"no":2', resumed.call_args_list[0].args[1].replace(" ", ""))
            self.assertEqual(questions[0]["reference_answer"], self.trial["questions"][0]["answer"])

    def test_material_change_invalidates_reference_cache(self):
        changed = json.loads(json.dumps(MATERIALS))
        changed[0]["paragraphs"][1]["text"] += "新增数字乡村服务。"
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[self.trial, self.trial]) as model:
            audit = Path(directory)
            shenlun_quiz.blind_solve(MATERIALS, [self.q], audit)
            shenlun_quiz.blind_solve(MATERIALS, [self.q], audit)
            self.assertEqual(model.call_count, 1)
            shenlun_quiz.blind_solve(changed, [self.q], audit)
            self.assertEqual(model.call_count, 2)

    def test_reference_only_rejection_keeps_question_and_rubric(self):
        rejected = {"questions": [{"no": 1, "verdict": "REJECT", "rewrite": "reference",
                                   "issues": ["参考答案要写清具体动作"], "missing_points": []}]}
        revised = "建立周末夜话制度，干部下村听取民意；整合闲置农房发展民宿。"
        responses = [{"questions": [self.raw]}, self.trial, rejected,
                     {"answers": [{"no": 1, "reference_answer": revised}]}, self.review]
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=responses) as model:
            questions, _ = shenlun_quiz.write_and_review(MATERIALS, self.layout, Path(directory), rounds=1)
        self.assertEqual(model.call_count, 5)
        self.assertEqual(questions[0]["prompt"], self.q["prompt"])
        self.assertEqual(questions[0]["rubric"], self.q["rubric"])
        self.assertEqual(questions[0]["reference_answer"], revised)
        self.assertNotIn('"rubric"', model.call_args_list[3].args[1])

    def test_countermeasure_revision_has_explicit_character_budget_and_reduction(self):
        q = {**self.q, "qtype": "提出对策", "reference_answer": "字" * 314,
             "requirements": {"score": 30, "words_max": 300, "material_ids": ["M1"]}}
        fixed = {"answers": [{"no": 1, "reference_answer": "问题：缺少协商。对策：建立协商制度。"}]}
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[self.trial, fixed]) as model:
            audit = Path(directory)
            shenlun_quiz.blind_solve(MATERIALS, [q], audit)
            shenlun_quiz.revise_reference(MATERIALS, q, audit, ["超过300字"])
        request = json.loads(model.call_args.args[1].split("本题修订：\n")[1])
        self.assertEqual((request["previous_words"], request["target_words"], request["required_reduction"]), (314, 276, 38))
        self.assertEqual(request["question"]["requirements"]["words_max"], 300)

    def test_essay_outline_is_expanded_to_full_text_before_review(self):
        essay = {**self.raw, "qtype": "文章写作", "score": 50, "words_min": 800, "words_max": 1000,
                 "rubric": {"kind": "essay", "theme": "乡村发展"}}
        layout = [{"qtype": "文章写作", "score": 50, "words_min": 800, "words_max": 1000}]
        trial = {"questions": [{**self.trial["questions"][0], "answer": "【文章提纲】发展乡村产业。"}]}
        full = "产业振兴助力乡村发展\n" + "具体事实支持观点，需要解释内在联系。" * 48
        self.assertTrue(800 <= word_count(full) <= 1000)
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(shenlun_quiz, "call", side_effect=[
                {"questions": [essay]}, trial, {"answers": [{"no": 1, "reference_answer": full}]}, self.review]) as model:
            questions, _ = shenlun_quiz.write_and_review(MATERIALS, layout, Path(directory), rounds=1)
        self.assertEqual(questions[0]["reference_answer"], full)
        self.assertIn(json.dumps(full, ensure_ascii=False), model.call_args_list[-1].args[1])
        self.assertIn('"target_words":900', model.call_args_list[2].args[1].replace(" ", ""))
        self.assertEqual(shenlun_quiz.reference_issues(questions[0]), [])

    def test_blueprint_material_scope_cannot_be_overridden_by_author(self):
        other = {"id": "M2", "title": "材料2", "paragraphs": [{"id": "M2-1", "text": "其他材料"}]}
        raw = {**self.raw, "material_ids": ["M2"], "words_max": 900, "score": 100}
        out = shenlun_quiz.normalize_questions([raw], self.layout, [*MATERIALS, other], None)
        self.assertEqual(out[0]["requirements"]["material_ids"], ["M1"])
        self.assertEqual(out[0]["requirements"]["words_max"], 150)
        self.assertEqual(out[0]["requirements"]["score"], 5)
        with self.assertRaisesRegex(RuntimeError, "改变了指定题型"):
            shenlun_quiz.normalize_questions([{**raw, "qtype": "文章写作"}], self.layout, MATERIALS, None)
        with self.assertRaisesRegex(ValueError, "不存在的材料"):
            shenlun_quiz.normalize_questions([raw], [{**self.layout[0], "material_ids": ["M9"]}], MATERIALS, None)


class MaterialTest(unittest.TestCase):
    def setUp(self):
        self.plan = {"theme": "基层治理", "materials": [
            {"no": 1, "chars": 400, "contribution": "群众议事", "source_ids": ["case-a"]},
            {"no": 2, "chars": 400, "contribution": "生态保护", "source_ids": []}],
            "questions": [{"no": 1, "qtype": "归纳概括", "material": 1}],
            "sources": [{"id": "case-a", "paragraphs": ["来源甲原文"]},
                        {"id": "case-b", "paragraphs": ["来源乙原文"]}]}
        self.materials = json.loads(json.dumps(MATERIALS)) + [
            {"id": "M2", "title": "材料2", "paragraphs": [{"id": "M2-1", "text": "沿河村民参与日常巡护，记录并反馈水质变化。"}]}]
        self.issue = {"material_ids": ["M1"], "reason": "归纳提示过于明显", "evidence": GOOD[0]["evidence"],
                      "rewrite_instruction": "保留事实，按议事过程组织，分散同类信息"}

    def test_writer_receives_whole_plan_but_only_selected_sources(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", return_value={"paragraphs": ["议事过程。" * 80]}) as model:
            out = shenlun_quiz.write_material(self.plan["materials"][0], self.plan, Path(directory))
        context = model.call_args.args[1]
        self.assertIn("生态保护", context)
        self.assertIn("来源甲原文", context)
        self.assertNotIn("来源乙原文", context)
        self.assertEqual(out["source_ids"], ["case-a"])

    def test_writer_revises_overlong_material_instead_of_relaxing_limit(self):
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", side_effect=[{"paragraphs": ["字" * 600]},
                                                   {"paragraphs": ["字" * 400]}]) as model:
            out = shenlun_quiz.write_material(self.plan["materials"][0], self.plan, Path(directory))
        self.assertEqual(len(out["paragraphs"][0]), 400)
        self.assertEqual(model.call_count, 2)
        self.assertIn("上一稿 600 字", model.call_args.args[1])

    def test_measured_paper_length_overrides_reviewers_pass(self):
        materials = [{"id": f"M{i}", "title": f"材料{i}", "paragraphs": [
            {"id": f"M{i}-1", "text": "字" * 1200}]} for i in range(1, 9)]
        with tempfile.TemporaryDirectory() as directory, mock.patch.object(
                shenlun_quiz, "call", return_value={"verdict": "PASS", "issues": []}) as judge:
            with self.assertRaisesRegex(RuntimeError, "实测9600字"):
                shenlun_quiz.review_materials(materials, {"drill": False}, Path(directory))
            self.assertIn('"总字数": 9600', judge.call_args.args[1])
            accepted, _ = shenlun_quiz.review_materials(materials, {"drill": True}, Path(directory))
            self.assertEqual(accepted, materials)

    def test_plan_rejects_unknown_sources_and_invalid_material_numbers(self):
        for change in ({"source_ids": ["not-provided"]}, {"no": 2}):
            plan = json.loads(json.dumps(self.plan))
            plan["materials"][0].update(change)
            with self.subTest(change=change), tempfile.TemporaryDirectory() as directory, \
                    mock.patch.object(shenlun_quiz, "call", return_value=plan), \
                    self.assertRaisesRegex(RuntimeError, "命题蓝图不合格"):
                shenlun_quiz.plan_paper("县镇卷", [{"qtype": "归纳概括"}], True, [], Path(directory), self.plan["sources"])

    def test_only_flagged_material_is_rewritten_then_whole_paper_reviewed(self):
        reviews = [{"verdict": "PASS", "issues": [self.issue]}, {"verdict": "PASS", "issues": []}]
        unchanged = json.loads(json.dumps(self.materials[1]))
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(shenlun_quiz, "call", side_effect=reviews) as judge, \
                mock.patch.object(shenlun_quiz, "write_material", return_value={"paragraphs": ["改写后的议事过程。"]}) as writer:
            materials, history = shenlun_quiz.review_materials(self.materials, self.plan, Path(directory), rounds=1)
            self.assertTrue((Path(directory) / "materials-round-2.json").exists())
        self.assertEqual(materials[1], unchanged)
        self.assertEqual(materials[0]["paragraphs"][0]["id"], "M1-1")
        writer.assert_called_once()
        self.assertEqual(writer.call_args.args[0]["revision_feedback"], [self.issue])
        self.assertIn("改写后的议事过程", judge.call_args_list[1].args[1])
        self.assertIn(unchanged["paragraphs"][0]["text"], judge.call_args_list[1].args[1])
        self.assertEqual(len(history), 2)

    def test_invalid_material_review_never_triggers_rewrite(self):
        bad_quote = {**self.issue, "evidence": [{"para": "M1-1", "quote": "原文中没有这句内容"}]}
        wrong_scope = {**self.issue, "material_ids": ["M2"]}
        for review in ({"verdict": "PASS"}, {"verdict": "REJECT", "issues": []},
                       {"verdict": "REJECT", "issues": [bad_quote]},
                       {"verdict": "REJECT", "issues": [wrong_scope]}):
            with self.subTest(review=review), tempfile.TemporaryDirectory() as directory, \
                    mock.patch.object(shenlun_quiz, "call", return_value=review), \
                    mock.patch.object(shenlun_quiz, "write_material") as writer:
                with self.assertRaisesRegex(RuntimeError, "材料审核"):
                    shenlun_quiz.review_materials(self.materials, self.plan, Path(directory))
                writer.assert_not_called()

    def test_rejected_material_blocks_question_generation_and_import(self):
        with tempfile.TemporaryDirectory() as directory:
            args = SimpleNamespace(batch_id="material_boundary_test", db=Path(directory) / "test.db",
                                   paper="县镇卷", types=None, theme="基层治理", sources=None,
                                   rounds=0, no_import=False)
            with mock.patch.object(shenlun_quiz, "batch_dir", return_value=Path(directory)), \
                    mock.patch.object(shenlun_quiz, "plan_paper", return_value=self.plan), \
                    mock.patch.object(shenlun_quiz, "build_materials", return_value=self.materials), \
                    mock.patch.object(shenlun_quiz, "call", return_value={"verdict": "REJECT", "issues": [self.issue]}), \
                    mock.patch.object(shenlun_quiz, "write_and_review") as questions, \
                    mock.patch.object(shenlun_quiz, "save_paper") as save:
                with self.assertRaisesRegex(RuntimeError, "材料仍不合格"):
                    shenlun_quiz.cmd_generate(args)
                questions.assert_not_called()
                save.assert_not_called()

    def test_unknown_source_stops_before_database_or_model_call(self):
        args = SimpleNamespace(batch_id="unknown_source_test", sources="missing")
        with mock.patch.object(shenlun_quiz, "all_sources", return_value={}), \
                mock.patch.object(shenlun_quiz, "connect") as database, \
                mock.patch.object(shenlun_quiz, "call") as model:
            with self.assertRaisesRegex(ValueError, "未登记的材料来源"):
                shenlun_quiz.cmd_generate(args)
            database.assert_not_called()
            model.assert_not_called()

    def test_material_review_does_not_retry_upstream_error(self):
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(shenlun_quiz, "call", side_effect=RuntimeError("模型调用失败，未自动重试")) as model:
            with self.assertRaisesRegex(RuntimeError, "模型调用失败"):
                shenlun_quiz.review_materials(self.materials, self.plan, Path(directory))
            model.assert_called_once()


class ThemePoolTest(unittest.TestCase):
    def setUp(self):
        self.pool = json.loads(shenlun_quiz.THEME_POOL_FILE.read_text())
        self.today = shenlun_quiz.dt.date.fromisoformat(self.pool["as_of"])

    def test_two_complete_rounds_change_angles_and_ignore_unimported_papers(self):
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(shenlun_quiz, "BATCH_DIR", Path(directory)), \
                mock.patch.object(shenlun_quiz, "local_today", return_value=self.today):
            n = len(self.pool["themes"])
            selections = []
            for i in range(2 * n):
                choice = shenlun_quiz.select_theme()
                selections.append(choice)
                self.assertEqual(choice["round"], i // n + 1)
                if i >= n:
                    self.assertEqual(choice["previous_cases"][0]["theme"], "旧案例")
                for imported in (False, True):
                    path = Path(directory) / "2026-11-02" / f"{i:02}-{imported}" / "paper.json"
                    shenlun_quiz.policy_sources.atomic_json(path, {"meta": {
                        "imported": imported, "theme_pool": choice,
                        "plan": {"theme": "旧案例", "materials": [{"contribution": "旧矛盾"}]}}})
            for offset in (0, n):
                self.assertEqual(len({s["id"] for s in selections[offset:offset + n]}), n)
            first = {s["id"]: s["angle"] for s in selections[:n]}
            self.assertTrue(all(s["angle"] != first[s["id"]] for s in selections[n:]))

    def test_expired_pool_stops_and_all_registered_sources_predate_cutoff(self):
        after_exam = shenlun_quiz.dt.date.fromisoformat(self.pool["exam_date"]) + shenlun_quiz.dt.timedelta(days=1)
        with mock.patch.object(shenlun_quiz, "local_today", return_value=after_exam):
            with self.assertRaisesRegex(ValueError, "不在适用日期"):
                shenlun_quiz.select_theme()
        registry = shenlun_quiz.all_sources()
        for theme in self.pool["themes"]:
            for ident in theme["source_ids"]:
                with self.subTest(source=ident):
                    self.assertTrue(registry[ident]["paragraphs"])
                    self.assertLessEqual(registry[ident]["published_at"], self.pool["as_of"])

    def test_generation_overrides_and_import_completion_boundary(self):
        chosen = {**self.pool["themes"][0], "exam_year": 2027, "as_of": "2026-11-02",
                  "angle": "本次切口", "round": 1, "previous_cases": []}
        source = {"id": "chosen-source", "published_at": "2026-10-01", "paragraphs": ["核验原文"]}
        plan = {"theme": "主题", "materials": [{"no": 1}], "questions": [{"no": 1, "material": 1}]}
        for mode in ("explicit", "source_override", "no_import", "save_failure", "success"):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as directory:
                args = SimpleNamespace(batch_id="theme_pool_test", db=Path(directory) / "test.db", paper="县镇卷",
                                       types="归纳概括", theme="用户主题" if mode == "explicit" else None,
                                       sources="chosen-source" if mode == "source_override" else None,
                                       rounds=0, no_import=mode == "no_import")
                registry = {s: {**source, "id": s} for s in chosen["source_ids"]}
                registry[source["id"]] = source
                with mock.patch.object(shenlun_quiz, "select_theme", return_value=chosen) as select, \
                        mock.patch.object(shenlun_quiz, "all_sources", return_value=registry), \
                        mock.patch.object(shenlun_quiz, "batch_dir", return_value=Path(directory)), \
                        mock.patch.object(shenlun_quiz, "plan_paper", return_value=plan) as planner, \
                        mock.patch.object(shenlun_quiz, "build_materials", return_value=MATERIALS), \
                        mock.patch.object(shenlun_quiz, "review_materials", return_value=(MATERIALS, [])), \
                        mock.patch.object(shenlun_quiz, "write_and_review", return_value=([question(GOOD)], [])), \
                        mock.patch.object(shenlun_quiz, "save_paper", side_effect=RuntimeError("保存失败")
                                          if mode == "save_failure" else None) as save:
                    if mode == "save_failure":
                        with self.assertRaisesRegex(RuntimeError, "保存失败"):
                            shenlun_quiz.cmd_generate(args)
                    else:
                        result = shenlun_quiz.cmd_generate(args)
                        self.assertEqual(result["imported"], mode != "no_import")
                    meta = json.loads((Path(directory) / "paper.json").read_text())["meta"]
                    self.assertEqual(meta.get("imported", False), mode not in ("no_import", "save_failure"))
                    if mode == "explicit":
                        select.assert_not_called()
                        self.assertEqual(planner.call_args.args[3], ["用户主题"])
                    elif mode == "source_override":
                        self.assertEqual(planner.call_args.kwargs["sources"], [source])
                    else:
                        self.assertEqual([s["id"] for s in planner.call_args.kwargs["sources"]], chosen["source_ids"])
                    if mode == "no_import":
                        save.assert_not_called()

    def test_planner_receives_previous_cases_and_current_angle(self):
        context = {"angle": "本次切口", "previous_cases": [{"theme": "旧案例"}]}
        plan = {"materials": [{"no": 1, "chars": 400}], "questions": [{"no": 1, "material": 1}]}
        with mock.patch.object(shenlun_quiz, "call", return_value=plan) as model:
            shenlun_quiz.plan_paper("县镇卷", [{"qtype": "归纳概括"}], True, [], Path("unused"), theme_context=context)
            self.assertIn("本次切口", model.call_args.args[1])
            self.assertIn("旧案例", model.call_args.args[1])

    def test_invalid_pool_sources_stop_before_model_and_database(self):
        args = SimpleNamespace(batch_id="pool_source_test", paper="县镇卷", types=None, theme=None, sources=None)
        choice = {"title": "测试主题", "angle": "测试切口", "source_ids": ["policy"], "as_of": "2026-11-02"}
        for registry in ({}, {"policy": {"paragraphs": []}},
                         {"policy": {"paragraphs": ["原文"], "published_at": "2026-11-03"}}):
            with self.subTest(registry=registry), \
                    mock.patch.object(shenlun_quiz, "select_theme", return_value=choice), \
                    mock.patch.object(shenlun_quiz, "all_sources", return_value=registry), \
                    mock.patch.object(shenlun_quiz, "connect") as database, \
                    mock.patch.object(shenlun_quiz, "call") as model:
                with self.assertRaisesRegex(ValueError, "主题池"):
                    shenlun_quiz.cmd_generate(args)
                database.assert_not_called()
                model.assert_not_called()


class ImportTest(unittest.TestCase):
    def test_paragraph_strings_become_numbered_materials(self):
        paper = shenlun_quiz.normalize_import({
            "title": "2025年广东省考申论（县级卷）",
            "materials": [{"paragraphs": ["第一段原文内容。", "  第二段原文内容。 "]}],
            "questions": [{"qtype": "归纳概括", "prompt": "概括做法。", "score": 10, "words_max": 200}]})
        self.assertEqual([p["id"] for p in paper["materials"][0]["paragraphs"]], ["M1-1", "M1-2"])
        self.assertEqual(paper["materials"][0]["paragraphs"][1]["text"], "第二段原文内容。")
        with self.assertRaises(ValueError):
            shenlun_quiz.normalize_import({"title": "x", "materials": [{"paragraphs": ["a"]}],
                                           "questions": [{"qtype": "申发论述", "prompt": "p", "score": 1}]})

    def test_given_rubric_with_outline_gets_independent_full_reference(self):
        full = "产业振兴助力乡村发展\n" + "具体事实支持观点，需要解释内在联系。" * 48
        spec = {"id": "import-full-reference", "title": "导入补全文测试", "materials": MATERIALS,
                "questions": [{"qtype": "文章写作", "prompt": "请结合给定材料，围绕乡村振兴与产业发展撰写议论文。",
                               "score": 50, "words_min": 800, "words_max": 1000,
                               "rubric": {"kind": "essay", "theme": "产业发展带动乡村振兴"},
                               "reference_answer": "【文章提纲】产业发展。"}]}
        trial = {"questions": [{"no": 1, "answer": full, "evidence": GOOD[0]["evidence"]}]}
        review = {"questions": [{"no": 1, "verdict": "PASS", "issues": [], "missing_points": []}]}
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(shenlun_quiz, "BATCH_DIR", Path(directory) / "batches"), \
                mock.patch.object(shenlun_quiz, "call", side_effect=[trial, review]) as model:
            db = Path(directory) / "exam.db"
            result = shenlun_quiz.cmd_import(json.dumps(spec, ensure_ascii=False), db=db, rounds=0)
            conn = connect(db)
            try:
                saved = load_paper(conn, result["paper_id"])
            finally:
                conn.close()
        self.assertEqual(saved["questions"][0]["reference_answer"], full)
        self.assertEqual(result["rubric_built"], 0)
        self.assertEqual(model.call_count, 2)
        self.assertNotIn('"rubric"', model.call_args_list[0].args[1])
        self.assertNotIn("【文章提纲】产业发展", model.call_args_list[0].args[1])

    def test_import_keeps_existing_complete_reference_without_model_call(self):
        q = question(GOOD)
        spec = {"id": "import-given-reference", "title": "保留完整答案测试", "materials": MATERIALS,
                "questions": [{**q, **q["requirements"]}]}
        with tempfile.TemporaryDirectory() as directory, \
                mock.patch.object(shenlun_quiz, "BATCH_DIR", Path(directory) / "batches"), \
                mock.patch.object(shenlun_quiz, "call") as model:
            result = shenlun_quiz.cmd_import(json.dumps(spec, ensure_ascii=False), db=Path(directory) / "exam.db")
        self.assertEqual(result["status"], "success")
        model.assert_not_called()


class GradeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "exam.db"
        conn = connect(self.db)
        save_paper(conn, {"id": "t-paper", "title": "测试卷", "kind": "ai", "materials": MATERIALS,
                          "questions": [question(GOOD)]})
        self.answer = "一、建立周末夜话制度，镇干部每周下村听意见。二、加强领导，压实责任。"
        conn.execute("INSERT INTO shenlun_submissions (paper_id, time_spent_sec) VALUES ('t-paper', 600)")
        conn.execute("INSERT INTO shenlun_attempts (question_id, answer_text, status, submission_id)"
                     " VALUES ('t-paper-q1', ?, 'submitted', 1)", (self.answer,))
        conn.commit()
        self.conn = conn
        self.review_dir = Path(self.tmp.name) / "reviews"
        self.patch = mock.patch.object(shenlun_grade, "REVIEW_DIR", self.review_dir)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        self.conn.close()
        self.tmp.cleanup()

    def fake_passes(self, second_p1="hit"):
        first = {"points": [{"id": "P1", "verdict": "hit", "answer_quote": "建立周末夜话制度，镇干部每周下村听意见"},
                            {"id": "P2", "verdict": "hit", "answer_quote": "整合闲置农房发展民宿"}],
                 "expression": {"level": "A"}, "comment": "ok"}
        second = {"points": [{"id": "P1", "verdict": second_p1, "answer_quote": "建立周末夜话制度，镇干部每周下村听意见"},
                             {"id": "P2", "verdict": "miss", "answer_quote": ""}],
                  "expression": {"level": "B"}}
        return iter([first, second])

    def run_grade(self, passes, params=None):
        std = (shenlun_common.load_standard()[0], {**shenlun_common.DEFAULT_PARAMS, **(params or {})})
        with mock.patch.object(shenlun_grade, "call", side_effect=lambda *a, **k: next(passes)), \
                mock.patch.object(shenlun_grade, "load_standard", return_value=std), \
                mock.patch.object(shenlun_grade, "ROOT", Path(self.tmp.name)):
            out = shenlun_grade.grade_submission(self.conn, 1)
        row = self.conn.execute("SELECT * FROM shenlun_attempts WHERE id=1").fetchone()
        return out, row, json.loads(row["grading"])

    def test_invented_quote_does_not_score_and_lower_pass_wins(self):
        out, row, g = self.run_grade(self.fake_passes())
        p1, p2 = g["points"]
        self.assertEqual((p1["verdict"], p1["earned"], p1["disputed"]), ("hit", 2.0, False))
        # 第一遍声称命中 P2，但引的句子答案里没有 → 按未命中；两遍都算 0
        self.assertEqual((p2["verdict"], p2["earned"]), ("miss", 0.0))
        self.assertEqual(g["expression"]["earned"], 0.5)  # A 与 B 取低
        self.assertEqual(row["score"], 2.5)
        sub = self.conn.execute("SELECT * FROM shenlun_submissions WHERE id=1").fetchone()
        self.assertEqual((sub["status"], sub["score"], sub["max_score"]), ("graded", 2.5, 5.0))
        report = Path(out["report_path"]).read_text(encoding="utf-8")
        self.assertIn("合计 2.5/5 分", report)
        self.assertIn("P2 整合闲置农房", report)

    def test_disagreement_follows_standard_params(self):
        _, _, g = self.run_grade(self.fake_passes(second_p1="partial"))
        self.assertTrue(g["points"][0]["disputed"])
        self.assertEqual(g["points"][0]["earned"], 1.0)
        _, _, g = self.run_grade(self.fake_passes(second_p1="partial"), {"dispute_policy": "higher", "partial_ratio": 0.5})
        self.assertEqual(g["points"][0]["earned"], 2.0)

    def test_seal_needs_grading_and_comment_file(self):
        comment = Path(self.tmp.name) / "点评.md"
        comment.write_text("### 第1题 · 归纳概括\n" + "点评内容" * 20, encoding="utf-8")
        with self.assertRaises(ValueError):
            shenlun_grade.seal(self.conn, 1, str(comment))
        self.run_grade(self.fake_passes())
        shenlun_grade.seal(self.conn, 1, str(comment))
        self.assertEqual(self.conn.execute("SELECT status FROM shenlun_submissions WHERE id=1").fetchone()[0], "reviewed")

    def test_paper_round_trip(self):
        paper = load_paper(self.conn, "t-paper")
        self.assertEqual(paper["questions"][0]["rubric"]["points"][0]["id"], "P1")

    def test_both_point_passes_receive_method_requirements_but_no_reference_or_outside_material(self):
        paper = load_paper(self.conn, "t-paper")
        paper["materials"].append({"id": "M2", "title": "其他材料", "paragraphs": [
            {"id": "M2-1", "text": "评分范围之外的独占信息"}]})
        q = paper["questions"][0]
        q["reference_answer"] = "参考答案绝不可倒灌评分请求"
        with mock.patch.object(shenlun_grade, "call", side_effect=list(self.fake_passes())) as model:
            shenlun_grade.grade_points(q, paper, shenlun_grade.Answer([], self.answer),
                                      Path(self.tmp.name), shenlun_common.DEFAULT_PARAMS)
        self.assertEqual(model.call_count, 2)
        for call in model.call_args_list:
            self.assertIn(shenlun_common.methodology_for("归纳概括"), call.args[0])
            text = call.args[1][0]["text"]
            self.assertIn("作答要求", text)
            self.assertIn("words_max", text)
            self.assertIn(self.answer, text)
            self.assertNotIn(q["reference_answer"], text)
            self.assertNotIn("评分范围之外的独占信息", text)

    def test_essay_passes_receive_all_materials_and_essay_method(self):
        paper = load_paper(self.conn, "t-paper")
        paper["materials"].append({"id": "M2", "title": "材料2", "paragraphs": [
            {"id": "M2-1", "text": "作文需要的另一份独占材料"}]})
        q = paper["questions"][0]
        q.update(qtype="文章写作", reference_answer="评分不读取这篇参考范文",
                 rubric={"theme": "乡村振兴", "must_cover": [{"id": "T1", "text": "产业振兴"}]})
        q["requirements"].update(score=50, words_min=800, words_max=1000)
        judged = {"dimensions": [{"name": name, "level": "二类", "reason": "补出事实与观点的中间解释"}
                                  for name in shenlun_common.ESSAY_DIMENSIONS], "off_topic": False}
        with mock.patch.object(shenlun_grade, "call", side_effect=[judged, judged]) as model:
            shenlun_grade.grade_essay(q, paper, shenlun_grade.Answer([], self.answer),
                                     Path(self.tmp.name), shenlun_common.DEFAULT_PARAMS)
        self.assertEqual(model.call_count, 2)
        for call in model.call_args_list:
            self.assertIn(shenlun_common.methodology_for("文章写作"), call.args[0])
            text = call.args[1][0]["text"]
            self.assertIn("作文需要的另一份独占材料", text)
            self.assertIn("words_min", text)
            self.assertNotIn(q["reference_answer"], text)

    def test_report_keeps_materials_requirements_and_method_diagnosis(self):
        passes = list(self.fake_passes())
        for result in passes:
            result["points"][0]["reason"] = "保留了听取民意的动作，归类合理；压缩时继续保留对象。"
        out, _, _ = self.run_grade(iter(passes))
        report = Path(out["report_path"]).read_text()
        self.assertIn("## 给定材料", report)
        self.assertIn(MATERIALS[0]["paragraphs"][0]["text"], report)
        self.assertIn("作答要求", report)
        self.assertIn("shenlun-methodology.md", report)
        self.assertIn("保留了听取民意的动作", report)

    def test_derived_rubric_scores_renders_and_reuses_validated_points(self):
        for legacy in (False, True):
            with self.subTest(legacy=legacy):
                self.conn.execute("UPDATE shenlun_questions SET rubric=? WHERE id='t-paper-q1'",
                                  (json.dumps({"expression_score": 1}),))
                self.conn.commit()
                points = json.loads(json.dumps(GOOD))
                if legacy:
                    for point in points:
                        point["evidence"] = point["evidence"][0]["quote"]
                out, _, grading = self.run_grade(iter([{"points": points}, *self.fake_passes()]))
                self.assertEqual(grading["earned"], 2.5)
                rubric = load_paper(self.conn, "t-paper")["questions"][0]["rubric"]
                self.assertEqual(rubric["source"], "generic")
                self.assertEqual(rubric["points"][0]["evidence"], GOOD[0]["evidence"])
                report = Path(out["report_path"]).read_text(encoding="utf-8")
                self.assertIn('M1-1「建立“周末夜话”制度」', report)
                self.assertIn("合计 2.5/5 分", report)
                # 再评同题只需两遍判定，不重新抽点。
                _, _, again = self.run_grade(self.fake_passes())
                self.assertEqual(again["earned"], 2.5)

    def test_cached_legacy_evidence_is_verified_before_grading(self):
        for valid in (True, False):
            with self.subTest(valid=valid):
                q = question(json.loads(json.dumps(GOOD)))
                for point in q["rubric"]["points"]:
                    point["evidence"] = point["evidence"][0]["quote"] if valid else "材料里没有的村民议事会"
                self.conn.execute("UPDATE shenlun_questions SET rubric=? WHERE id='t-paper-q1'",
                                  (json.dumps(q["rubric"], ensure_ascii=False),))
                self.conn.commit()
                if valid:
                    out, _, grading = self.run_grade(self.fake_passes())
                    self.assertEqual(grading["earned"], 2.5)
                    self.assertIn('M1-1「建立“周末夜话”制度」', Path(out["report_path"]).read_text())
                else:
                    with self.assertRaisesRegex(RuntimeError, "材料依据"):
                        self.run_grade(iter([]))

    def test_invalid_derived_evidence_is_not_saved_or_scored(self):
        extra = {"id": "M2", "title": "材料2", "paragraphs": [
            {"id": "M2-1", "text": "另一镇设立创业基金帮助返乡青年就业创业。"}]}
        self.conn.execute("UPDATE shenlun_papers SET materials=? WHERE id='t-paper'",
                          (json.dumps([*MATERIALS, extra], ensure_ascii=False),))
        self.conn.commit()
        invalid = [
            "材料里没有的村民议事会",
            [{"para": "M1-2", "quote": GOOD[0]["evidence"][0]["quote"]}],
            [{"para": "M9-1", "quote": GOOD[0]["evidence"][0]["quote"]}],
            [{"para": "M2-1", "quote": "设立创业基金帮助返乡青年就业创业"}],
            [{"para": "M1-1", "quote": None}],
            {"para": "M1-1", "quote": GOOD[0]["evidence"][0]["quote"]},
            [],
        ]
        for evidence in invalid:
            with self.subTest(evidence=evidence):
                self.conn.execute("UPDATE shenlun_questions SET rubric='{}' WHERE id='t-paper-q1'")
                self.conn.commit()
                points = json.loads(json.dumps(GOOD))
                points[0]["evidence"] = evidence
                with self.assertRaisesRegex(RuntimeError, "材料依据"):
                    self.run_grade(iter([{"points": points}]))
                self.assertEqual(load_paper(self.conn, "t-paper")["questions"][0]["rubric"], {})
                row = self.conn.execute("SELECT status, score FROM shenlun_attempts WHERE id=1").fetchone()
                self.assertEqual((row["status"], row["score"]), ("failed", None))
                self.assertFalse((self.review_dir / "submission-1.md").exists())

    def test_derive_uses_current_standard_for_each_shenlun_two_question_type(self):
        for slot in shenlun_common.LAYOUTS["县镇卷"]:
            with self.subTest(qtype=slot["qtype"]):
                q = {**question(GOOD), "id": "t-paper-q1", "qtype": slot["qtype"], "rubric": {}}
                q["requirements"] = {**q["requirements"], **slot}
                result = ({"theme": "乡村发展", "must_cover": [{"id": "T1", "text": "发展乡村产业"}]}
                          if q["qtype"] == "文章写作" else {"points": json.loads(json.dumps(GOOD))})
                with mock.patch.object(shenlun_grade, "call", return_value=result) as model:
                    shenlun_grade.derive_rubric(self.conn, {"materials": MATERIALS}, q, Path(self.tmp.name))
                prompt = model.call_args.args[1]
                self.assertIn(shenlun_common.standard_for(q["qtype"]), prompt)
                self.assertIn(shenlun_common.methodology_for(q["qtype"]), prompt)
                self.assertIn(f"题目分值：{slot['score']}.0 分", prompt)
                self.assertNotIn("归纳概括 6-8 条", prompt)
                if q["qtype"] == "文章写作":
                    self.assertIn("不硬定分论点数量", prompt)

    def test_derived_essay_uses_fifty_point_scale_and_writes_report(self):
        requirements = {**shenlun_common.LAYOUTS["县镇卷"][-1]}
        self.conn.execute("UPDATE shenlun_questions SET qtype='文章写作', requirements=?, rubric='{}'"
                          " WHERE id='t-paper-q1'", (json.dumps(requirements),))
        self.conn.commit()
        derived = {"theme": "发展乡村产业", "must_cover": [{"id": "T1", "text": "发展民宿壮大集体经济"}]}
        judged = {"dimensions": [{"name": name, "level": "二类", "reason": "扣题并有展开",
                                  "quote": "建立周末夜话制度，镇干部每周下村听意见"}
                                 for name in shenlun_common.ESSAY_DIMENSIONS],
                  "off_topic": False, "must_cover_hit": ["T1"]}
        out, row, grading = self.run_grade(iter([derived, judged, judged]))
        self.assertEqual((grading["kind"], grading["level"], row["max_score"]), ("essay", "二类文", 50))
        self.assertEqual(out["failed"], [])
        report = Path(out["report_path"]).read_text(encoding="utf-8")
        self.assertIn("/50 分", report)
        self.assertIn("少于 800 字的要求", report)


class StandardTest(unittest.TestCase):
    def test_standard_file_has_every_section_and_valid_params(self):
        sections, params = shenlun_common.load_standard()
        for name in ("评分参数", "通用", *shenlun_common.QTYPES, "点评要求"):
            self.assertIn(name, sections)
        self.assertEqual(len(params["essay_levels"]), 4)
        self.assertIn("【提出对策】", shenlun_common.standard_for("提出对策"))

    def test_methods_select_current_question_type_and_fail_closed_if_missing(self):
        for qtype, title in [("归纳概括", "第一题：归纳概括"), ("提出对策", "第二题：梳理问题并提出对策"),
                             ("文章写作", "第三题：议论文")]:
            method = shenlun_common.methodology_for(qtype)
            self.assertIn(f"【{title}】", method)
            self.assertIn("【三类题共用的压缩顺序】", method)
            self.assertEqual(sum(f"【{s}】" in method for s in ["第一题：归纳概括", "第二题：梳理问题并提出对策", "第三题：议论文"]), 1)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "missing-method.md"
            path.write_text("# 方法尚未准备\n")
            with mock.patch.object(shenlun_common, "METHODOLOGY", path), self.assertRaisesRegex(ValueError, "缺少"):
                shenlun_common.methodology_for("归纳概括")


if __name__ == "__main__":
    unittest.main()
