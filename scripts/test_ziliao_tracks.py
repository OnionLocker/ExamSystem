#!/usr/bin/env python3
"""Offline gates for 资料分析轨 A/B quotas, labels, and realism checks."""
from __future__ import annotations

import copy
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from contextlib import redirect_stdout
from types import SimpleNamespace
from unittest.mock import patch

import ziliao_tracks as tracks
from kaodian_taxonomy import ZILIAO_MIX, ZILIAO_QI


class BriefSourceTest(unittest.TestCase):
    def catalog(self):
        import kaofa_variants as kv
        return kv.load_catalog(Path(tracks.__file__).resolve().parents[1] /
                               'hermes-skills/quiz-pipeline/references/kaofa-variants.json')

    def test_relation_mix_preserves_historical_identity_and_input(self):
        old = "多步计算：至少两句需两步及以上计算（如先反推基期再求比重、先求平均数再比较）；不能推出的那句须由计算得出，不能是“材料未提及”。"
        current = tracks.JUDGE_MIX_TEXT['multi-step']
        self.assertIn('关联关系判断', current)
        self.assertIn('有效短解', current)
        self.assertNotIn('至少两句需两步', current)
        for text in (old, current):
            frozen = {'judge_mix': text}
            self.assertEqual(tracks.judge_mix_id(frozen), 'multi-step')
            self.assertEqual(frozen, {'judge_mix': text})

    def assert_flexible_rules(self, slots):
        rules = tracks.GD_DESIGN_RULES + tracks.track_framework_rules('gd')
        rules += ''.join(str(slot['brief']) + tracks.track_question_rules('gd', slot, i)
                         for i, slot in enumerate(slots, 1))
        for old in ('须有误用A*r', '比重差须有直接相减', '公式互不相同',
                    '干扰项含', '干扰项写出现期', '至少两项来自此列',
                    '至少两句需两步', '两句一步估算比较，一句两步计算', '难档：两到三步'):
            self.assertNotIn(old, rules)
        self.assertIn('计算型数值错项须对应一条可复现的错误算法', rules)
        self.assertIn('文字、图形及定性错项给具体材料或关系依据', rules)
        self.assertIn('答案唯一', rules)

    def test_actual_blueprint_and_author_plan_use_new_source_briefs(self):
        import kaofa_variants as kv
        import ziliao_blueprint as blueprint
        import ziliao_dsh_paper as paper
        catalog = self.catalog()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            build = blueprint.build_blueprint
            def isolated_build(**kwargs):
                return build(**kwargs, catalog=catalog, ledger=root / 'absent-ledger.jsonl')
            with patch('sqlite3.connect', side_effect=AssertionError('No database access in brief tests')), \
                    patch.object(blueprint, 'imported_dirs', return_value=[]), \
                    patch.object(blueprint, 'build_blueprint', side_effect=isolated_build), \
                    redirect_stdout(io.StringIO()):
                args = SimpleNamespace(out=tmp, batch_id='brief-source-regression', difficulty='mid',
                                       db=str(root / 'unused.db'))
                self.assertEqual(paper.command_plan(args), 0)
            batch = root / args.batch_id
            actual = paper.read_json(batch / 'paper-blueprint.json')
            plans = [paper.read_json(batch / f'M0{i}-plan.json') for i in range(1, 5)]
            author_slots = [slot for plan in plans for slot in plan['slots']]
            self.assert_flexible_rules(author_slots)
            self.assertEqual([slot['kind'] for slot in author_slots], [slot['kind'] for slot in actual['slots']])
            self.assertEqual([slot.get('kaofa_variant') for slot in author_slots],
                             [slot.get('kaofa_variant') for slot in actual['slots']])
            for source, author in zip(actual['slots'], author_slots):
                self.assertEqual(author['brief'], source['brief'])
                self.assertNotIn('answer_key', author)

    def test_named_variants_reach_author_plan_without_conflicting_base_brief(self):
        import kaofa_variants as kv
        import ziliao_blueprint as blueprint
        import ziliao_dsh_paper as paper
        slots = tracks.gd_slots_20()
        choices = {2: 'delta-from-rate', 10: 'annual-rate', 13: 'same-period-two-shares'}
        for index, variant in choices.items():
            slots[index]['kaofa_variant'] = variant
        before = copy.deepcopy(slots)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch('sqlite3.connect', side_effect=AssertionError('No database access in brief tests')):
                assigned = kv.assign_ziliao_variants(slots, seed='source-brief', catalog=self.catalog(),
                                                     ledger=root / 'absent-ledger.jsonl')
                built = {'slots': assigned, 'material_types': ['text', 'table', 'years', 'two_series'], 'recent_themes': []}
                args = SimpleNamespace(out=tmp, batch_id='named-variants', difficulty='mid', db=str(root / 'unused.db'))
                with patch.object(blueprint, 'build_blueprint', return_value=built), \
                        patch.object(blueprint, 'format_blueprint', return_value='test blueprint'), \
                        redirect_stdout(io.StringIO()):
                    self.assertEqual(paper.command_plan(args), 0)
            author = [slot for i in range(1, 5)
                      for slot in paper.read_json(root / args.batch_id / f'M0{i}-plan.json')['slots']]
            self.assertEqual(slots, before)
            self.assert_flexible_rules(author)
            for index, variant in choices.items():
                self.assertEqual(author[index]['kaofa_variant'], variant)
                self.assertEqual(author[index]['kind'], before[index]['kind'])
                self.assertEqual(author[index]['brief'], assigned[index]['brief'])
            same_period = author[13]
            self.assertIn('比重比较/变化：按具体变式', same_period['brief'])
            self.assertIn('同一时期两组口径', same_period['brief'])
            self.assertNotIn('比上年上升/下降', same_period['brief'])
            self.assertEqual(same_period['kaofa_need'], '两组各自的部分与整体')


class QuotaTest(unittest.TestCase):
    def test_truth_mix_follows_question_and_keeps_historical_identity(self):
        old = "正误混合：四句都依据图表与正文数据核算，正确的有2–3句，覆盖趋势判断、增长量或年均比较；不得用“缺数据无法比较”。"
        current = tracks.JUDGE_MIX_TEXT["truth-mix"]
        self.assertIn("选正确/属实须恰一真", current)
        self.assertIn("选错误/不准确须恰一假", current)
        self.assertNotIn("正确的有2–3句", current)
        for text in (old, current):
            self.assertEqual(tracks.judge_mix_id({"judge_mix": text}), "truth-mix")
        # 实际蓝图引用新版规则，而不是只改了常量展示。
        slot = tracks.judge_slot_fields(2)
        self.assertIn(current, slot["brief"])

    def test_rotating_papers_allow_text_and_apply_chart_priority(self):
        import random
        chart_counts = []
        for boost in (1, 3):
            charts, most_detail = 0, 0
            for seed in range(60):
                _types, slots = tracks.gd_rotating_paper('mid', random.Random(seed),
                    kind_boost={tracks.KIND_TEXT_READING: 3, tracks.KIND_DETAIL: 3,
                                tracks.KIND_CHART_MATCH: boost})
                tracks.validate_gd_quota(slots)
                details = sum(s['family'] == tracks.FAMILY_DETAIL for s in slots)
                most_detail = max(details, most_detail)
                self.assertLessEqual(details, tracks.DETAIL_MAX)
                self.assertIn(sum(s['kind'] == tracks.KIND_JUDGE for s in slots), (3, 4, 6))
                for start in range(0, 20, 5):
                    self.assertLessEqual(sum(s['family'] == tracks.FAMILY_DETAIL for s in slots[start:start+5]), 2)
                charts += sum(s['kind'] == tracks.KIND_CHART_MATCH for s in slots)
            self.assertGreaterEqual(most_detail, 2)
            chart_counts.append(charts)
        self.assertGreater(chart_counts[1], chart_counts[0])

    def test_gd_20_matches_yuekao_mix(self):
        slots = tracks.gd_slots_20()
        self.assertEqual(len(slots), 20)
        tracks.validate_gd_quota(slots)
        counts = tracks.family_counts(slots)
        self.assertLessEqual(counts["detail"], 1)
        self.assertEqual(counts["judge"], 4)
        self.assertEqual([s["family"] for s in slots[4::5]], ["judge"] * 4)
        kinds = [s["kind"] for s in slots]
        self.assertEqual(set(kinds), set(tracks.REQUIRED_KINDS))
        self.assertTrue(all(kinds.count(k) <= 3 for k in set(kinds) if k != tracks.KIND_JUDGE))
        self.assertEqual(len({s["judge_mix"] for s in slots[4::5]}), 4)

    def test_kind_quota_rejects_missing_or_excess(self):
        slots = tracks.gd_slots_20()
        for index, slot in enumerate(slots):
            if slot.get("kind") in (tracks.KIND_SHARE, tracks.KIND_SHARE_CHANGE):
                slots[index] = dict(slot, kind=tracks.KIND_MULTIPLE, family=tracks.FAMILY_SHARE_ADD)
        with self.assertRaisesRegex(ValueError, "比重类"):
            tracks.validate_gd_kinds(slots)
        slots = tracks.gd_slots_20()
        for index in (12, 16, 18):
            slots[index].update(kind=tracks.KIND_RATE)
        with self.assertRaisesRegex(ValueError, "同一题型至多3题"):
            tracks.validate_gd_kinds(slots)

    def test_classic_20_is_ten_by_two(self):
        slots = tracks.classic_slots(20, 4)
        tags = [s["tag"] for s in slots]
        self.assertEqual(len(set(tags)), 10)
        self.assertTrue(all(tags.count(tag) == 2 for tag in set(tags)))
        self.assertTrue(all(s["family"] == "classic" for s in slots))

    def test_over_mix_rejected(self):
        slots = tracks.gd_slots_20()
        slots[7]["family"] = "mix_pull"
        slots[8]["family"] = "mix_pull"
        with self.assertRaisesRegex(ValueError, "混合或拉动|mix_pull"):
            tracks.validate_gd_quota(slots)

    def test_gd_20_forces_average_growth_and_qualitative_share_change(self):
        slots = tracks.gd_slots_20()
        self.assertIn("平均数增长率", slots[7]["brief"])
        qualitative = slots[18]
        self.assertEqual(qualitative["kind"], tracks.KIND_SHARE_CHANGE)
        self.assertTrue(qualitative["quick"])
        self.assertEqual(qualitative["difficulty_score"], 2)
        self.assertEqual([s["kind"] for s in slots].count(tracks.KIND_SHARE_CHANGE), 2)
        self.assertIn("总量减去已列分项", tracks.track_material_rules("gd", {"id": "M02"}))


class DifficultyBlueprintTest(unittest.TestCase):
    def test_material_then_question_overrides(self):
        tier, overrides = tracks.parse_difficulty_blueprint(
            '{"difficulty":"mid","slots":{"M03-Q4":{"difficulty":"hard","note":"贴近真题"},"M03":"easy"}}')
        self.assertEqual(tier, "mid")
        slots = tracks.apply_difficulty_overrides(tracks.gd_slots_20("mid"), overrides)
        self.assertEqual([s["difficulty"] for s in slots[10:15]], ["easy", "easy", "easy", "hard", "easy"])
        self.assertEqual(slots[13]["difficulty_score"], 4)
        self.assertEqual(slots[13]["difficulty_note"], "贴近真题")
        self.assertEqual(slots[0]["difficulty"], "mid")
        tracks.validate_gd_quota(slots)
        rules = tracks.track_question_rules("gd", slots[13], 4)
        self.assertIn("难档", rules)
        self.assertIn("贴近真题", rules)
        self.assertIn("两增速直接相减", rules)

    def test_rejects_structure_changes(self):
        bad = [
            '{"slots":{"M05":"hard"}}',
            '{"slots":{"M01-Q6":"hard"}}',
            '{"slots":{"M01":"insane"}}',
            '{"slots":{"M01":{"difficulty":"hard","kind":"mixed_growth"}}}',
            '{"difficulty":"hard","count":10}',
        ]
        for raw in bad:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                tracks.parse_difficulty_blueprint(raw)

    def test_hard_tier_raises_calculation_scores_only(self):
        mid, hard = tracks.gd_slots_20("mid"), tracks.gd_slots_20("hard")
        self.assertEqual(hard[0]["difficulty_score"], mid[0]["difficulty_score"])
        self.assertEqual(hard[18]["difficulty_score"], mid[18]["difficulty_score"])
        self.assertEqual(hard[1]["difficulty_score"], mid[1]["difficulty_score"] + 1)

    def test_resolve_defaults(self):
        gd = tracks.resolve_track_slots("gd", 20, 4, "mid")
        classic = tracks.resolve_track_slots("classic", 20, 4, "mid")
        self.assertEqual(gd[0]["family"], "detail")
        self.assertEqual(classic[0]["family"], "classic")
        self.assertEqual(tracks.default_formats("gd", 4, False), ["text", "table", "chart", "chart"])
        self.assertEqual(tracks.default_formats("classic", 4, False), ["chart", "table", "text", "chart"])


class LabelTest(unittest.TestCase):
    def test_gd_source_is_yuekao_daily(self):
        source = tracks.batch_source("gd", False, "mid", "20260927")
        self.assertEqual(source, "粤考日练-资料分析-mid-20260927")
        tracks.assert_source_label("gd", source)
        with self.assertRaisesRegex(ValueError, "综合训练"):
            tracks.assert_source_label("gd", "广东省考行测-资料分析-综合训练-mid-20260927")

    def test_classic_must_not_use_guangdong_brand(self):
        source = tracks.batch_source("classic", False, "mid", "20260927")
        self.assertTrue(source.startswith("经典计算加练-"))
        self.assertNotIn("广东省考", source)
        self.assertNotIn("综合训练", source)
        tracks.assert_source_label("classic", source)
        with self.assertRaisesRegex(ValueError, "轨B不得标成广东省考"):
            tracks.assert_source_label("classic", "广东省考行测-资料分析-综合训练-mid-20260927")


class RealismTest(unittest.TestCase):

    def test_arithmetic_first_and_second_diff(self):
        self.assertTrue(tracks.is_arithmetic_series([100, 140, 180, 220]))
        self.assertTrue(tracks.is_arithmetic_series([140, 180, 230, 290, 360, 440]))
        self.assertFalse(tracks.is_arithmetic_series([1876.4, 2011.2, 1988.7, 2210.5]))

    def test_money_bars_reject_coarse_rounding_but_not_counts(self):
        figure = {"kind": "bars", "unit": "亿元", "series": [{"values": [8940, 9610, 10250, 11820, 12580, 13950]}]}
        self.assertTrue(tracks.material_realism_errors({"figure": figure}))
        figure["unit"] = "家"
        self.assertFalse(tracks.material_realism_errors({"figure": figure}))
        figure["unit"] = "亿元"
        figure["series"][0]["values"] = [8941.3, 9618.4, 10257.8, 11826.1, 12582.9, 13953.6]
        self.assertFalse(tracks.material_realism_errors({"figure": figure}))

    def test_round_total_per_capita_allowed_for_gd(self):
        material = {
            "content": "2023年全省主要海洋产业增加值10000亿元，从业人员400万人。",
            "figure": {"kind": "none"},
        }
        self.assertEqual(tracks.material_realism_errors(material, track=tracks.TRACK_GD), [])
        errors = tracks.material_realism_errors(material, track=tracks.TRACK_CLASSIC)
        self.assertTrue(any("人均" in err for err in errors))

    def test_round_base_period_allowed_for_gd(self):
        material = {
            "content": "规模以上研发设计服务业实现营业收入2530亿元，同比增长26.5%。",
            "figure": {},
        }
        # 2530/1.265 = 2000
        self.assertEqual(tracks.material_realism_errors(material, track=tracks.TRACK_GD), [])
        self.assertTrue(any("基期" in err for err in tracks.material_realism_errors(
            material, track=tracks.TRACK_CLASSIC)))

    def test_long_text_needs_decoys(self):
        material = {"content": "G省产值12.3亿元。", "figure": {}}
        errors = tracks.material_realism_errors(material, track="gd", long_text=True)
        self.assertTrue(any("350" in err or "干扰" in err for err in errors))

    def test_clean_irregular_series_ok(self):
        body = (
            "2023年G省现代服务业增加值68412.7亿元，同比增长5.2%。"
            "数字信息服务业占现代服务业36.4%。研发设计营业收入2517.6亿元，同比增长15.3%。"
            "高技术服务业投资4561.8亿元，知识产权服务企业1247家，营收318.6亿元。"
            "承接国际服务外包286.4亿美元。此外会展业场地出租率61.8%，夜间经济指数72.4，"
            "两指标仅作背景，不进入本篇计算。"
        )
        material = {
            "content": body + "冗余说明用于凑足粤考长文篇幅。" * 20,
            "figure": {"kind": "bars", "series": [{"values": [1250.4, 1511.2, 1488.9, 1802.3, 1994.7]}]},
        }
        self.assertGreaterEqual(len(material["content"]), 350)
        self.assertFalse(tracks.material_realism_errors(material, track="gd", long_text=True))


class DifficultyAndExplainTest(unittest.TestCase):
    def test_actual_difficulty_survives_slot_stamping(self):
        q = {"difficulty": 2}
        tracks.apply_slot_difficulty(q, {"family": "judge", "difficulty_score": 4})
        self.assertEqual(q["difficulty"], 2)
        self.assertEqual(q["family"], "judge")

    def test_scores_are_graded(self):
        slots = tracks.gd_slots_20()
        scores = {slot["difficulty_score"] for slot in slots}
        self.assertGreaterEqual(len(scores), 3)
        self.assertIn(1, scores)
        self.assertIn(4, scores)
        questions = [{"difficulty": slot["difficulty_score"]} for slot in slots]
        tracks.validate_difficulty_gradient(questions, track="gd")
        with self.assertRaisesRegex(ValueError, "全员"):
            tracks.validate_difficulty_gradient([{"difficulty": 3}] * 20, track="gd")

    def test_comparison_must_list_every_year(self):
        question = {
            "external_id": "Q18",
            "stem": "2019—2023年风电同比增速最快的是",
            "family": "avg_cmp",
            "tags": ["资料分析-比较类-双线法与增量比较"],
            "explanation": "2019年28.6%，2020年27.8%，2021年26.1%，2023年22.2%，选2019。",
        }
        with self.assertRaisesRegex(ValueError, "2022"):
            tracks.validate_comparison_explanations([question])
        question["explanation"] += "2022年24.1%。"
        tracks.validate_comparison_explanations([question])

    def test_infer_judge_and_detail(self):
        self.assertEqual(tracks.infer_family_from_question({"stem": "根据资料，下列说法有误的是"}), "judge")
        self.assertEqual(tracks.infer_family_from_question({"stem": "资料未提及的是"}), "detail")
        questions = (
            [{"stem": "未提及的是"}]
            + [{"stem": "下列说法正确的是"}] * 4
            + [{"stem": "占全省的比重"}] * 5
            + [{"stem": "同比增长"}] * 4
            + [{"tags": ["资料分析-ABRX类-基期量计算与比较"]}] * 2
            + [{"tags": ["资料分析-比较类-双线法与增量比较"]}] * 2
            + [{"tags": [ZILIAO_MIX]}] * 2
        )
        tracks.validate_gd_question_mix(questions)
        tracks.validate_gd_question_mix([{"stem": "未提及的是"}] * 3 + questions[1:18])
        with self.assertRaisesRegex(ValueError, "细节查找"):
            tracks.validate_gd_question_mix([{"stem": "未提及的是"}] * 7 + questions[1:14])

    def test_chart_match_renders_option_figures(self):
        self.assertTrue(tracks.CHART_MATCH_HOOK["implemented"])
        question = {
            "external_id": "M04-Q1",
            "options": [
                {"key": "A", "figure": {"kind": "pie"}},
                {"key": "B", "text": "文字"},
            ],
        }
        called = []
        with tempfile.TemporaryDirectory() as tmp:
            ok = tracks.render_option_figures(
                question, Path(tmp), renderer=lambda fig, path: called.append((fig, path))
            )
        self.assertTrue(ok)
        self.assertEqual(called[0][0]["kind"], "pie")
        self.assertIn("images/", question["options"][0]["images"][0])


class JudgeFormTest(unittest.TestCase):
    def test_track_a_assigns_at_least_two_forms(self):
        slots = tracks.gd_slots_20()
        finals = slots[4::5]
        forms = [slot["judge_form"] for slot in finals]
        self.assertEqual(forms, ["属实", "无法推出", "计数", "能推出"])
        self.assertGreaterEqual(len(set(forms)), 2)
        self.assertEqual(
            [tracks.classify_judge_form(slot["judge_stem"]) for slot in finals],
            forms,
        )
        for slot in finals:
            self.assertIn(slot["judge_stem"], slot["brief"])
            self.assertNotIn("正确/有误", slot["brief"])

    def test_generic_correct_or_wrong_collapses_to_one_form(self):
        correct = ["根据资料，下列说法正确的是"] * 4
        wrong = ["根据资料，下列说法有误的是"] * 4
        self.assertEqual(len({tracks.classify_judge_form(stem) for stem in correct}), 1)
        self.assertEqual(len({tracks.classify_judge_form(stem) for stem in wrong}), 1)

    def test_quota_allows_repeated_true_exam_wording(self):
        slots = tracks.gd_slots_20()
        for slot in slots[4::5]:
            slot["judge_stem"] = "根据资料，下列说法正确的是"
        tracks.validate_gd_quota(slots)



    def test_question_errors_reject_generic_correct(self):
        import ziliao_parallel_runner as runner
        slot = tracks.gd_slots_20()[4]
        question = {
            "external_id": "b-M01-Q5",
            "material_id": "b-M01",
            "stem": "根据资料，下列说法正确的是",
            "options": [{"key": key, "text": key} for key in "ABCD"],
            "answer": "A",
            "tags": [slot["tag"]],
            "explanation": "",
        }
        errors = runner.question_errors(
            question, {}, {"external_id": "b-M01"}, {}, "b-M01-Q5", slot, [],
        )
        self.assertTrue(any("可以判断属实" in err or "属实" in err for err in errors))

    def test_gate_preserves_other_checks_when_wording_repeats(self):
        import generation_gate
        questions = []
        for i in range(20):
            mid = i // 5 + 1
            questions.append({
                "category": "资料分析",
                "question_type": "single",
                "external_id": f"M{mid:02d}-Q{(i % 5) + 1}",
                "material_id": f"M{mid:02d}",
                "stem": "根据资料，下列说法正确的是" if i % 5 == 4 else "2023年比重是多少",
                "options": [{"key": key, "text": key} for key in "ABCD"],
                "answer": "A",
                "difficulty": 2,
                "tags": ["资料分析-基础知识-统计术语与常考概念"],
            })
        manifest = {"generation": {"batch_constraints": {"track": "gd", "targeted_drill": False}}}
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "materials.json").write_text(json.dumps([
                {"external_id": f"M{m:02d}", "content": f"2024年G省第{m}产业增加值{1876.43 + m}亿元，同比增长{12.7 + m}%。"}
                for m in range(1, 5)
            ]), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "难度"):
                generation_gate.validate_paper_hard_rules(manifest, questions, Path(tmp))


class GeminiConfigTest(unittest.TestCase):
    def test_model_follows_router(self):
        # 模型路由改造后，资料脚本不再读 ZILIAO_GEMINI_MODEL，而是跟随 model_router 的 active profile。
        import model_router
        self.assertEqual(tracks.resolve_gemini_model(), model_router.resolve_model("ziliao"))

    def test_credentials_do_not_read_repo_dotenv(self):
        with patch.dict(os.environ, {"CLIPROXY_API_KEY": ""}, clear=False):
            os.environ.pop("CLIPROXY_API_KEY", None)
            with patch.object(tracks.Path, "home", return_value=Path("/tmp/no-such-hermes-home")):
                self.assertFalse(tracks.has_gemini_credentials())
        with patch.dict(os.environ, {"CLIPROXY_API_KEY": "secret-from-env"}):
            self.assertTrue(tracks.has_gemini_credentials())


class GateIntegrationTest(unittest.TestCase):
    def test_rating_only_failure_does_not_regenerate_question(self):
        import generation_gate as gate
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "evidence").mkdir()
            report = {"results": [{"question_id": "batch-M01-Q1", "verdict": "PASS",
                "correctness": {"verdict": "PASS"}, "quality": {"verdict": "PASS",
                    "issues": [],
                    "review": {"actual_difficulty": 2, "difficulty_reason": "一步除法"}}}]}
            (root / "evidence/system-quality.json").write_text(json.dumps(report))
            questions = [{"external_id": "batch-M01-Q1", "category": "资料分析", "difficulty": 3, "stem": "保留题面"}]
            (root / "questions.json").write_text(json.dumps(questions))
            gate.record_ziliao_difficulty(root, root / "evidence/system-quality.json")
            questions = json.loads((root / "questions.json").read_text())
            self.assertEqual(questions[0]["difficulty"], 2)
            self.assertEqual(questions[0]["stem"], "保留题面")
            evidence = json.loads((root / "evidence/system-quality.json").read_text())
            self.assertEqual(evidence["questions_sha256"], gate.digest(root / "questions.json"))

    def test_generation_gate_rejects_flat_difficulty_on_track_a(self):
        import generation_gate

        judge = [
            "根据资料，下列说法正确的是",
            "根据资料，下列说法有误的是",
            "下列说法正确的有几个",
            "不能从上述资料中推出的是",
        ]
        families = tracks.gd_slots_20()
        questions = []
        for i, slot in enumerate(families):
            mid, qn = i // 5 + 1, i % 5 + 1
            if slot["family"] == "judge":
                stem = judge[mid - 1]
            elif slot["family"] == "detail":
                stem = "资料未提及的是" if qn % 2 else "该材料主题是"
            elif slot["family"] == "mix_pull":
                stem = "混合增长率约为"
            else:
                stem = "2023年该指标占全省的比重"
            questions.append({
                "category": "资料分析",
                "question_type": "single",
                "external_id": f"M{mid:02d}-Q{qn}",
                "material_id": f"M{mid:02d}",
                "stem": stem,
                "options": [{"key": k, "text": k} for k in "ABCD"],
                "answer": "A",
                "difficulty": 3,
                "tags": [slot["tag"]],
            })
        manifest = {
            "source": "粤考日练-资料分析-mid-20260927",
            "batch_id": "20260927_hermes_ziliao_tracka",
            "generation": {"batch_constraints": {"track": "gd", "targeted_drill": False, "question_count": 20}},
        }
        long = (
            "2023年G省现代服务业增加值68412.7亿元，同比增长5.2%。数字信息服务业占36.4%，"
            "研发设计营业收入2517.6亿元，同比增长15.3%。高技术服务业投资4561.8亿元，"
            "知识产权服务企业1247家，营收318.6亿元。承接国际服务外包286.4亿美元。"
            "此外会展业场地出租率61.8%，该指标不进入本篇计算题。"
            "同期商务部门还公布了夜间经济活跃商圈指数72.4，仅作背景。"
        )
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "materials.json").write_text(json.dumps([
                {"external_id": "M01", "content": long, "figure": {"kind": "none"}},
                *[{"external_id": f"M{m:02d}",
                   "content": f"2024年G省第{m}产业实现增加值{1876.43 + m}亿元，同比增长{12.7 + m}%。"}
                  for m in range(2, 5)]
            ]), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "难度|difficulty"):
                generation_gate.validate_paper_hard_rules(manifest, questions, Path(tmp))


class RotationTest(unittest.TestCase):
    def test_rotating_papers_pass_quota_and_vary(self):
        import random
        from collections import Counter
        rng = random.Random(3)
        recent_kinds, recent_types, seen, totals = [], [], set(), Counter()
        for _ in range(40):
            types, slots = tracks.gd_rotating_paper("mid", rng, recent_kinds, recent_types)
            tracks.validate_gd_quota(slots, count=20)
            self.assertIn(types[0], ("text", "table_only"))
            self.assertTrue(any(t in tracks.TABLE_TYPES for t in types) and any(t in tracks.CHART_TYPES for t in types))
            kinds = [s["kind"] for s in slots]
            self.assertIn(sum(s["family"] == "judge" for s in slots), (3, 4, 6))
            for kind, count in Counter(k for k in kinds if k != tracks.KIND_JUDGE).items():
                self.assertLessEqual(count, tracks.kind_cap(kind) if kind in tracks.KIND_SPECS else 1)
            for index, slot in enumerate(slots):
                if slot["kind"] in tracks.KIND_SPECS:
                    self.assertIn(types[index // 5], tracks.KIND_SPECS[slot["kind"]]["types"])
            self.assertGreaterEqual(sum(s.get("option_format") in ("interval", "direction") for s in slots), 2)
            seen.add(tuple(kinds))
            totals.update(kinds)
            recent_kinds = [set(kinds)] + recent_kinds[:2]
            recent_types = [set(types)] + recent_types[:2]
        self.assertGreater(len(seen), 25)
        for kind in (tracks.KIND_COUNT, tracks.KIND_SORT, tracks.KIND_AVG_DIFF, tracks.KIND_CHART_MATCH,
                     tracks.KIND_PROJECTION, tracks.KIND_CUMULATIVE, tracks.KIND_TEXT_READING):
            self.assertGreater(totals[kind], 0, kind)
        self.assertGreater(totals[tracks.KIND_SHARE], totals[tracks.KIND_MIX])

    def test_recent_kinds_are_downweighted(self):
        import random
        from collections import Counter
        fresh, penalized = Counter(), Counter()
        for seed in range(60):
            _, slots = tracks.gd_rotating_paper("mid", random.Random(seed))
            fresh.update(s["kind"] for s in slots)
            _, slots = tracks.gd_rotating_paper("mid", random.Random(seed), [{tracks.KIND_COUNT, tracks.KIND_SORT}] * 3)
            penalized.update(s["kind"] for s in slots)
        self.assertLess(penalized[tracks.KIND_COUNT] + penalized[tracks.KIND_SORT],
                        (fresh[tracks.KIND_COUNT] + fresh[tracks.KIND_SORT]) * 0.6)

    def test_question_plan_lists_kinds_and_data_needs(self):
        import random
        types, slots = tracks.gd_rotating_paper("mid", random.Random(5))
        plan = tracks.material_question_plan(types[1], slots[5:10])
        self.assertIn("五题题型依次为", plan)
        self.assertIn(tracks.MATERIAL_TYPES[types[1]]["plan"][:10], plan)

    def test_ranged_calculation(self):
        ranges = {"A": [None, 5], "B": [5, 10], "C": [10, 15], "D": [15, None]}
        self.assertEqual(tracks.range_calculation_issues(7.3, ranges, "B", set("ABCD")), [])
        self.assertTrue(tracks.range_calculation_issues(7.3, ranges, "C", set("ABCD")))
        self.assertTrue(any("过近" in i for i in tracks.range_calculation_issues(10.1, ranges, "C", set("ABCD"))))
        # 2027 粤 Q74 临界提精度题（如 59.16% 距 60% 相对差 1.4%）：near_boundary=True 放行 ≥0.8%，<0.8% 仍拦截
        q74_ranges = {"A": [None, 60], "B": [60, 70], "C": [70, 80], "D": [80, None]}
        self.assertTrue(any("过近" in i for i in tracks.range_calculation_issues(59.16, q74_ranges, "A", set("ABCD"))))
        self.assertEqual(tracks.range_calculation_issues(59.16, q74_ranges, "A", set("ABCD"), near_boundary=True), [])
        self.assertTrue(any("过近" in i for i in tracks.range_calculation_issues(59.7, q74_ranges, "A", set("ABCD"), near_boundary=True)))
        direction = {"A": [0, 1000], "B": [1000, None], "C": [-1000, 0], "D": [None, -1000]}
        self.assertEqual(tracks.range_calculation_issues(-1320, direction, "D", set("ABCD")), [])
        self.assertTrue(tracks.range_calculation_issues(5, {"A": [0, 1]}, "A", set("ABCD")))

    def test_chart_match_checks_target_and_distinguishable_shapes(self):
        cats = ["同城", "异地", "国际", "其他"]
        good = {"answer": "B", "options": [
            {"key": "A", "text": "", "figure": {"kind": "pie", "categories": cats, "values": [36, 28, 22, 14]}},
            {"key": "B", "text": "", "figure": {"kind": "pie", "categories": cats, "values": [20, 52, 16, 12]}},
            {"key": "C", "text": "", "figure": {"kind": "pie", "categories": cats, "values": [52, 20, 16, 12]}},
            {"key": "D", "text": "", "figure": {"kind": "pie", "categories": cats, "values": [20, 40, 28, 12]}},
        ]}
        calc = {"target": ["20", "52", "16", "12"]}
        self.assertEqual(tracks.chart_match_issues(good, calc), [])
        close = json.loads(json.dumps(good))
        close["options"][3]["figure"]["values"] = [21, 51, 16, 12]
        self.assertTrue(any("无法区分" in i for i in tracks.chart_match_issues(close, calc)))
        wrong = json.loads(json.dumps(good))
        wrong["answer"] = "A"
        self.assertTrue(any("target" in i for i in tracks.chart_match_issues(wrong, calc)))
        zero = json.loads(json.dumps(good))
        zero["options"][1]["figure"]["values"] = [20, 52, 16, 0]
        self.assertTrue(any("正数" in i and "B项" in i for i in tracks.chart_match_issues(zero, calc)))
        tiny = json.loads(json.dumps(good))
        tiny["options"][0]["figure"]["values"] = [46, 30, 17, 7]
        self.assertTrue(any("扇区过小" in i and "A项" in i for i in tracks.chart_match_issues(tiny, calc)))
        _, brief = tracks.chart_match_brief("text")
        self.assertNotIn("遗漏", brief)
        self.assertIn("8%", brief)
        years = ["2021", "2022", "2023", "2024"]
        trend = {"answer": "A", "options": [
            {"key": k, "text": "", "figure": {"kind": "line", "categories": years, "values": v}}
            for k, v in zip("ABCD", ([5.5, 1.3, -3.3, 5.6], [1.3, 5.5, -3.3, 5.6], [5.5, 1.3, 3.3, 5.6], [-5.5, 1.3, -3.3, 5.6]))
        ]}
        self.assertEqual(tracks.chart_match_issues(trend, {"target": ["5.5", "1.3", "-3.3", "5.6"]}), [])

    def test_ranged_and_chart_slots_skip_exact_option_rules(self):
        from ziliao_checklist import question_style_issues
        interval = {"family": "growth", "stem": "2024年某指标同比增长", "answer": "B", "explanation": "算得7.3%，落在B区间。",
                    "options": [{"key": "A", "text": "不到5%"}, {"key": "B", "text": "在5%到10%之间"},
                                {"key": "C", "text": "在10%到15%之间"}, {"key": "D", "text": "超过15%"}]}
        slot = {"family": "growth", "kind": tracks.KIND_RATE, "option_format": "interval"}
        self.assertEqual(question_style_issues(interval, slot=slot), [])
        direction = {"family": "avg_cmp", "stem": "平均每笔金额比上年同期", "answer": "B", "explanation": "算得多1320元。",
                     "options": [{"key": "A", "text": "上升了不到1000元"}, {"key": "B", "text": "上升了1000元以上"},
                                 {"key": "C", "text": "下降了不到1000元"}, {"key": "D", "text": "下降了1000元以上"}]}
        slot = {"family": "avg_cmp", "kind": tracks.KIND_AVG_DIFF, "option_format": "direction"}
        self.assertEqual(question_style_issues(direction, slot=slot), [])
        figure_on_plain = {"family": "share_add", "options": [{"key": "A", "figure": {"kind": "pie"}}]}
        self.assertTrue(any("chart_match" in i for i in question_style_issues(figure_on_plain, slot={"kind": tracks.KIND_SHARE})))


if __name__ == "__main__":
    unittest.main()
