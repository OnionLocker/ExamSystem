#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""题材多样性与重复拦截回归：逐题元数据、整批配额、成对语义、组题豁免、两条入库链路。"""

import copy
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import date
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import quiz_lite
import theme_diversity as td
from generation_gate import digest, verify


TAG = "数量关系-数学运算-最值问题"
OPTIONS = [
    {"key": "A", "text": "25本"},
    {"key": "B", "text": "26本"},
    {"key": "C", "text": "27本"},
    {"key": "D", "text": "28本"},
]
ANALYSIS = "设第三名为 X，其余按底牌取极限，列式 3X + 24 ≤ 100，解得 X ≤ 25.33，问最多向下取整得 25，故选 A。"


def theme(domain, scene, core, *, structure="因果", seed="custom", actors=None, custom=True):
    return {
        "domain": domain,
        "scene": scene,
        "actors": actors or ["某单位", "居民"],
        "core_issue": core,
        "argument_structure": structure,
        "seed_id": seed,
        "custom": custom,
    }


def q(qid, tag=TAG, meta=None, *, material_id=None, stem=None, category="数量关系"):
    row = {
        "external_id": qid,
        "category": category,
        "tags": [tag],
        "stem": stem or f"某单位将 {90 + int(qid.rsplit('_', 1)[-1])} 本业务用书分给若干科室，各科室所得互不相同，问第三名最多分得多少本？",
        "options": copy.deepcopy(OPTIONS),
        "answer": "A",
        "analysis": ANALYSIS,
        "question_type": "single",
        "difficulty": 3,
        "theme_meta": meta or theme("民生服务", f"社区服务窗口第{qid}次排班", f"服务供给与居民需求错位{qid}"),
    }
    if material_id:
        row["material_id"] = material_id
    return row


def semantic_all_pass(items, pairs):
    return {
        "model": "test-model",
        "items_checked": len(items),
        "pairs_checked": len(pairs),
        "items": {item["question_id"]: {"ok": True, "reason": "元数据具体", "dimensions": []} for item in items},
        "pairs": {pair["key"]: {"ok": True, "reason": "场景与核心问题不同", "dimensions": []} for pair in pairs},
        "ok": True,
    }


def semantic_pair_conflict(items, pairs, target=None):
    result = semantic_all_pass(items, pairs)
    target = target or (pairs[0]["key"] if pairs else None)
    if target:
        result["pairs"][target] = {
            "ok": False,
            "reason": "两题都在讲同一具体助餐场景和同一补贴依赖矛盾",
            "dimensions": ["scene", "core_issue"],
        }
        result["ok"] = False
    return result


class SeedLibrary(unittest.TestCase):
    def test_quantity_writer_repairs_metadata_without_restoring_background(self):
        run = {"module": "数量关系", "batch_id": "metadata-repair",
               "theme_plan": [{"index": 1, "domain": "人口与家庭", "seed_id": "kindergarten",
                               "scene": "出生人口下降，幼儿园合并后教师分流"}]}
        original = copy.deepcopy(run)
        with patch.object(quiz_lite, 'run_canon_card', return_value='排列组合'):
            prompt = quiz_lite.writer_prompt(run, [{"index": 1, "tag": TAG, "difficulty": "mid",
                "上一轮被退回的原因": ["scene中存在题面未提到的出生人口下降背景"]}], [])
        self.assertIn("应修正元数据，不向题干补入蓝图背景", prompt)
        self.assertIn("core_issue写实际数学关系或所求", prompt)
        self.assertIn("不为贴合种子叙事恢复已删背景", prompt)
        self.assertIn("历史禁复用和整批查重", prompt)
        self.assertEqual(run, original)

    def test_seed_library_is_open_and_large_enough(self):
        data = td.load_seeds()
        counts = {}
        for scene in data["scenes"]:
            counts[scene["domain"]] = counts.get(scene["domain"], 0) + 1
        self.assertGreaterEqual(len(data["scenes"]), 1800)
        self.assertGreaterEqual(len(data["domains"]), 120)
        self.assertEqual(len(data["scenes"]), len({row["scene"] for row in data["scenes"]}))
        self.assertTrue(all(count >= 10 for count in counts.values()), counts)
        self.assertEqual(data["policy"], "open")
        self.assertIn("医疗", td.TOPIC_ALIASES)

    def test_verbal_and_reasoning_plans_use_unique_domains_and_stable_seed(self):
        for module, tag, seed in (
            ("判断推理", "判断推理-逻辑判断-加强题型", "daily-20261029-panduan"),
            ("言语理解与表达", "言语理解与表达-片段阅读-中心理解题", "daily-20261029-yanyu"),
        ):
            slots = [{"tag": tag, "count": 15}]
            first = td.build_plan(module, slots, seed=seed)
            again = td.build_plan(module, slots, seed=seed)
            changed = td.build_plan(module, slots, seed=seed + "-next")
            domains = [row["domain"] for row in first["plan"]]
            self.assertEqual(len(domains), len(set(domains)))
            self.assertEqual(first["plan"], again["plan"])
            self.assertNotEqual([row["seed_id"] for row in first["plan"]],
                                [row["seed_id"] for row in changed["plan"]])
            self.assertEqual(first["quota"]["max_per_domain"], 1)

    def test_standard_reasoning_batch_fails_if_domain_library_is_too_small(self):
        small_seeds = {
            "policy": "open",
            "domains": ["领域甲", "领域乙"],
            "scenes": [
                {"id": f"{domain}-{index}", "domain": domain, "scene": f"{domain}场景{index}",
                 "actors": ["单位"], "core_issue": f"{domain}问题{index}"}
                for domain in ("领域甲", "领域乙") for index in range(1, 6)
            ],
        }
        with self.assertRaisesRegex(ValueError, "只有 2 个可用大领域"):
            td.build_plan("判断推理", [{"tag": "判断推理-逻辑判断-加强题型", "count": 3}],
                          seed="too-many", seeds=small_seeds)

    def test_new_domain_with_one_scene_is_hot_loaded(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "seeds.json"
            path.write_text(json.dumps({
                "policy": "open",
                "domains": ["新增领域"],
                "scenes": [{"id": "new-one", "domain": "新增领域", "scene": "新增领域具体场景",
                            "actors": ["单位"], "core_issue": "新增领域具体问题"}],
            }, ensure_ascii=False), encoding="utf-8")
            loaded = td.load_seeds(path)
            plan = td.build_plan("判断推理", [{"tag": "判断推理-逻辑判断-加强题型", "count": 1}],
                                 seed="hot-plug", seeds=loaded)
        self.assertEqual(plan["plan"][0]["domain"], "新增领域")

    def test_quantity_plan_keeps_existing_domain_cap(self):
        plan = td.build_plan("数量关系", [{"tag": TAG, "count": 10}], seed="quantity")
        counts = {}
        for row in plan["plan"]:
            counts[row["domain"]] = counts.get(row["domain"], 0) + 1
        self.assertLessEqual(max(counts.values()), 3)

    def test_daily_judgment_timer_plan_entry_uses_batch_seed(self):
        from daily_paper_scheduler import blueprint_of

        with tempfile.TemporaryDirectory() as temp:
            # 蓝图里的标签要靠本地知识目录库解析；check.mjs 会把 EXAM_KNOWLEDGE_DB 指到空库，
            # 这里显式指回仓库目录库，没有目录库时跳过，不让环境差异装成流程缺陷。
            catalog = Path(__file__).resolve().parents[1] / "data" / "knowledge-content.db"
            if not catalog.exists():
                self.skipTest("需要本地知识目录库 data/knowledge-content.db")
            with patch.dict(os.environ, {"EXAM_KNOWLEDGE_DB": str(catalog)}):
                for module, slug in (("判断推理", "panduan"), ("言语理解与表达", "yanyu")):
                    batch_id = f"daily-20261029-{slug}-theme-test"
                    args = [
                        "quiz_lite.py", "--module", module, "--batch-id", batch_id,
                        "--blueprint", blueprint_of(module), "--plan-only",
                        "--db", str(Path(temp) / "empty.db"), "--output-dir", temp,
                    ]
                    output = io.StringIO()
                    with patch.object(sys, "argv", args), redirect_stdout(output):
                        self.assertEqual(quiz_lite.main(), 0)
                    payload = json.loads(output.getvalue())
                    domains = [row["domain"] for row in payload["theme_plan"]]
                    self.assertEqual(payload["count"], 15, module)
                    self.assertEqual(len(domains), 15, module)
                    self.assertEqual(len(set(domains)), 15, module)

    def test_register_domains_follow_verbal_family_shares_and_stay_out_of_quantity(self):
        seeds = td.load_seeds()
        gov = set(seeds["domain_modules"])
        slots = ([{"tag": "言语理解与表达-逻辑填空-成语实词综合", "count": 5}]
                 + [{"tag": "言语理解与表达-片段阅读-中心理解题", "count": 4}]
                 + [{"tag": "言语理解与表达-语句表达-语句排序题", "count": 6}])
        fills = gov_total = 0
        for k in range(20):
            plan = td.build_plan("言语理解与表达", slots, seed=f"register-{k}")["plan"]
            self.assertEqual(len({row["domain"] for row in plan}), 15)
            fills += sum(row["domain"] in gov for row in plan[:5])
            gov_total += sum(row["domain"] in gov for row in plan)
            for row in plan:
                self.assertEqual(bool(row.get("register")), row["domain"] in gov)
        self.assertEqual(fills, 80)
        self.assertTrue(80 + 30 <= gov_total <= 80 + 40 + 36)
        quantity = td.build_plan("数量关系", [{"tag": TAG, "count": 20}], seed="register")["plan"]
        self.assertFalse(any(row["domain"] in gov for row in quantity))

    def test_exhausted_register_pool_falls_back_to_ordinary_domains(self):
        seeds = td.load_seeds()
        gov = set(seeds["domain_modules"])
        rules = td.load_rules()
        rules["used_scenes"] = [{"domain": s["domain"], "scene": s["scene"], "seed_id": s["id"]}
                                for s in seeds["scenes"] if s["domain"] in gov]
        plan = td.build_plan("言语理解与表达", [{"tag": "言语理解与表达-逻辑填空-成语实词综合", "count": 5}],
                             seed="empty", rules=rules, seeds=seeds)["plan"]
        self.assertEqual(len(plan), 5)
        self.assertFalse(any(row["domain"] in gov for row in plan))

    def test_logic_research_contexts_only_go_to_argument_families_at_gd_share(self):
        from quiz_reasoning import logic_context_seeds
        seeds = logic_context_seeds()
        gov = set(td.load_seeds()["domain_modules"])
        slots = ([{"tag": "判断推理-逻辑判断-加强题型", "count": 4}, {"tag": "判断推理-逻辑判断-原因解释", "count": 3},
                  {"tag": "判断推理-逻辑判断-削弱题型", "count": 1}, {"tag": "判断推理-逻辑判断-论证结构", "count": 3},
                  {"tag": "判断推理-逻辑判断-翻译推理", "count": 2}, {"tag": "判断推理-逻辑判断-组合排列-单题", "count": 2}])
        research = 0
        for k in range(20):
            plan = td.build_plan("判断推理", slots, seed=f"mix-{k}", seeds=seeds)["plan"]
            self.assertEqual(len({row["domain"] for row in plan}), 15)
            self.assertFalse(any(row["domain"] in gov for row in plan))
            for row in plan:
                if row["seed_id"].startswith("research-"):
                    research += 1
                    self.assertLessEqual(row["index"], 8)
        self.assertTrue(20 * 1 <= research <= 20 * 3)

    def test_recommended_quotas(self):
        self.assertEqual(td.quota_for(5)["required_distinct_scenes"], 4)
        self.assertEqual(td.quota_for(5)["max_per_domain"], 2)
        self.assertEqual(td.quota_for(10)["required_distinct_scenes"], 7)
        self.assertEqual(td.quota_for(10)["max_per_domain"], 3)
        self.assertEqual(td.quota_for(20)["required_distinct_scenes"], 12)
        self.assertEqual(td.quota_for(20)["max_per_domain"], 4)


class VerbalHistory(unittest.TestCase):
    def setUp(self):
        self.seeds = {"policy": "open", "domains": ["甲", "乙", "丙"], "scenes": [
            {"id": f"{domain}-{i}", "domain": domain, "scene": f"{domain}领域具体场景{i}",
             "actors": ["参与者"], "core_issue": f"{domain}问题{i}"}
            for domain in ("甲", "乙", "丙") for i in (1, 2)
        ]}
        self.old = {**self.seeds["scenes"][0], "seed_id": "甲-1"}
        self.rules = {**td.load_rules(), "used_scenes": [self.old]}
        self.slots = [{"tag": "言语理解与表达-片段阅读-中心理解题", "count": 3}]

    def audit_file(self, root, batch="old", module="言语理解与表达", ok=True):
        path = root / batch / "theme-audit.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"module": module, "batch_id": batch, "ok": ok, "items": [self.old]}
        path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        return path, payload

    def test_effective_day_and_history_backfill(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.audit_file(root)
            self.audit_file(root, "current")
            self.audit_file(root, "failed", ok=False)
            self.audit_file(root, "reasoning", module="判断推理")
            self.audit_file(root / ".dsh-staging", "staged")
            self.assertEqual(td.history_rules("言语理解与表达", "new", date(2026, 11, 3), [root]), {})
            rules = td.history_rules("言语理解与表达", "current", date(2026, 11, 4), [root, root])
            self.assertEqual(len(rules["used_scenes"]), 1)
            self.assertEqual(rules["scene_no_reuse_from"], "2026-11-04")
            self.assertEqual(len(td.history_rules("判断推理", "new", date(2026, 11, 4), [root])["used_scenes"]), 1)
            future = td.history_rules("言语理解与表达", "daily-20261104-yanyu-new", date(2026, 11, 3), [root])
            self.assertEqual(len(future["used_scenes"]), 1)

    def test_successful_usage_survives_artifact_deletion(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            path, audit = self.audit_file(root)
            td.record_theme_scenes(audit, root)
            path.unlink()
            rules = td.history_rules("言语理解与表达", "new", date(2026, 11, 4), [root])
            self.assertTrue(td.scene_used(self.old, rules["used_scenes"]))
            self.assertEqual(td.history_rules("言语理解与表达", "old", date(2026, 11, 4), [root])["used_scenes"], [])

    def test_used_pair_excluded_but_other_scenes_in_domain_remain(self):
        for seed in range(20):
            plan = td.build_plan("言语理解与表达", self.slots, seed=str(seed), rules=self.rules, seeds=self.seeds)
            self.assertEqual({row["domain"] for row in plan["plan"]}, {"甲", "乙", "丙"})
            self.assertNotIn("甲-1", [row["seed_id"] for row in plan["plan"]])
            self.assertIn("甲-2", [row["seed_id"] for row in plan["plan"]])
        # 同一批规则对象不改变数量关系原有的候选池。
        judgment = td.build_plan("数量关系", self.slots, seed="same", rules=self.rules, seeds=self.seeds)
        normal = td.build_plan("数量关系", self.slots, seed="same", seeds=self.seeds)
        self.assertEqual(judgment["plan"], normal["plan"])

    def test_exhausted_pool_fails_without_recycling_or_custom_fallback(self):
        rules = {**self.rules, "used_scenes": [{**s, "seed_id": s["id"]} for s in self.seeds["scenes"] if s["domain"] == "甲"]}
        with self.assertRaisesRegex(ValueError, "不足 3 题"):
            td.build_plan("言语理解与表达", self.slots, rules=rules, seeds=self.seeds)
        with self.assertRaisesRegex(ValueError, "不足 3 题"):
            td.build_plan("言语理解与表达", self.slots, topic="甲", rules=rules, seeds=self.seeds)
        with self.assertRaisesRegex(ValueError, "不能退回历史"):
            td.reassign_entry(plan=[{"index": 1, "domain": "甲", "seed_id": "甲-1"}], questions=[],
                              index=1, module="言语理解与表达", topic="甲", rules=rules, seeds=self.seeds)

    def test_replacement_and_custom_metadata_cannot_reuse_old_scene(self):
        replacement = td.reassign_entry(plan=[{"index": 1, "domain": "甲"}], questions=[], index=1,
                                        module="言语理解与表达", topic="甲", rules=self.rules, seeds=self.seeds)
        self.assertEqual(replacement["seed_id"], "甲-2")
        meta = theme("甲", " 甲领域，具体场景1。 ", "新的论点", seed="custom")
        self.assertTrue(any("历史已用" in issue for issue in td.theme_issues("言语理解与表达", meta, None, self.rules)))
        meta = theme("甲", "换了措辞的旧场景", "新的论点", seed="甲-1", custom=False)
        self.assertTrue(any("历史已用" in issue for issue in td.theme_issues("言语理解与表达", meta, None, self.rules)))
        meta = theme("甲", "真正新出现的具体场景", "新的论点")
        self.assertEqual(td.theme_issues("言语理解与表达", meta, None, self.rules), [])

    def test_corrupt_history_fails_instead_of_reusing_scenes(self):
        with tempfile.TemporaryDirectory() as temp:
            path, _ = self.audit_file(Path(temp))
            path.write_text("broken", encoding="utf-8")
            with self.assertRaises(json.JSONDecodeError):
                td.history_rules("言语理解与表达", "new", date(2026, 11, 4), [Path(temp)])

    def test_final_audit_rejects_historical_scene_even_if_custom(self):
        meta = theme("甲", self.old["scene"], "换了设问但场景相同", seed="custom")
        row = q("new_01", tag=self.slots[0]["tag"], meta=meta, category="言语理解与表达")
        audit = td.audit_batch(module="言语理解与表达", batch_id="new", questions=[row],
                               rules=self.rules, semantic_fn=semantic_all_pass)
        self.assertFalse(audit["ok"])
        self.assertEqual(audit["reject_indices"], [1])
        self.assertIn("历史已用", str(audit["violations"]))

    def test_logic_and_verbal_share_history_and_logic_identity_cannot_be_removed(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            _, audit = self.audit_file(root, module="判断推理")
            td.record_theme_scenes(audit, root)
            rules = td.history_rules("言语理解与表达", "new", date(2026, 11, 4), [root])
            self.assertTrue(td.scene_used(self.old, rules['used_scenes']))
        plan = {"domain": "甲", "seed_id": "research-pmid-123"}
        meta = theme("甲", "自行设定的实验情境", "核心逻辑关系", seed="custom")
        self.assertTrue(any("编号必须沿用" in s for s in td.theme_issues("判断推理", meta, plan)))

    def test_cli_plan_only_filters_history_without_consuming_new_scenes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            args = ["quiz_lite.py", "--module", "言语理解与表达", "--tag", self.slots[0]["tag"],
                    "--count", "3", "--batch-id", "verbal-history-preview", "--plan-only",
                    "--db", str(root / "empty.db"), "--output-dir", temp]
            def preview():
                output = io.StringIO()
                with patch.object(sys, "argv", args), patch.object(quiz_lite, "local_today", return_value=date(2026, 11, 4)), redirect_stdout(output):
                    self.assertEqual(quiz_lite.main(), 0)
                return json.loads(output.getvalue())
            first = preview()["theme_plan"]
            path, audit = self.audit_file(root)
            audit["items"] = first
            path.write_text(json.dumps(audit, ensure_ascii=False), encoding="utf-8")
            second = preview()["theme_plan"]
            self.assertTrue(all(not td.scene_used(row, first) for row in second))
            self.assertEqual(second, preview()["theme_plan"])
            self.assertFalse((root / "manual-theme-diversity" / "used-theme-scenes.jsonl").exists())


class PairAudit(unittest.TestCase):
    def test_verbal_and_reasoning_reject_any_repeated_domain(self):
        questions = [
            q("b_01", meta=theme("医疗卫生", "县医院药房增加晚间取药窗口", "服务时段与患者下班时间匹配"),
              category="判断推理"),
            q("b_02", meta=theme("医疗卫生", "乡镇卫生院设置慢病复诊预约专窗", "预约安排与基层医疗资源配置"),
              category="判断推理"),
        ]
        audit = td.audit_batch(
            module="判断推理", batch_id="b", questions=questions,
            semantic_fn=semantic_all_pass, model_label="test-model",
        )
        self.assertFalse(audit["ok"])
        self.assertEqual(audit["quota"]["max_per_domain"], 1)
        self.assertEqual(audit["reject_indices"], [2])

    def test_different_kaofa_and_wording_same_scene_core_rejects_later(self):
        first = q(
            "b_01", tag="言语理解与表达-片段阅读-中心理解题",
            meta=theme("养老服务", "社区老年助餐点因补贴退坡把两荤一素改成只有素菜", "补贴依赖导致助餐服务不可持续"),
            category="言语理解与表达",
        )
        second = q(
            "b_02", tag="言语理解与表达-片段阅读-细节判断题",
            meta=theme("养老服务", "社区长者饭堂在补贴减少后缩水成只供素菜", "财政补贴退出使助餐服务难以为继"),
            category="言语理解与表达",
        )
        audit = td.audit_batch(
            module="言语理解与表达", batch_id="b", questions=[first, second],
            semantic_fn=semantic_pair_conflict, model_label="test-model",
        )
        self.assertFalse(audit["ok"])
        self.assertEqual(audit["reject_indices"], [2])
        pair = audit["pairs"][0]
        self.assertTrue(pair["same_domain"])
        self.assertTrue(pair["conflict"])
        self.assertIn("scene", pair["dimensions"])
        self.assertEqual(audit["violations"][0]["action"], "reject_later")

    def test_same_broad_domain_different_scene_and_core_passes(self):
        first = q("b_01", meta=theme("医疗卫生", "县域医共体统一采购后乡镇卫生院常用药减少", "统一采购与基层用药需求错位"))
        second = q("b_02", meta=theme("医疗卫生", "家庭医生签约居民只在免费体检时联系医生", "签约数量与实质服务脱节"))
        audit = td.audit_batch(
            module="数量关系", batch_id="b", questions=[first, second],
            semantic_fn=semantic_all_pass, model_label="test-model",
        )
        self.assertTrue(audit["ok"], audit)
        self.assertFalse(audit["pairs"][0]["conflict"])

    def test_shared_material_group_is_not_independent_repeat(self):
        first = q("b_01", meta=theme("医疗卫生", "同一份社区筛查材料中的两问", "筛查结果解读"), material_id="m1")
        second = q("b_02", meta=theme("医疗卫生", "同一份社区筛查材料中的两问", "筛查结果解读"), material_id="m1")
        audit = td.audit_batch(
            module="数量关系", batch_id="b", questions=[first, second],
            semantic_fn=semantic_all_pass, model_label="test-model",
        )
        self.assertEqual(audit["pairs"], [])
        self.assertTrue(audit["ok"], audit)
        self.assertEqual(audit["quota"]["independent_units"], 1)

    def test_ten_medical_questions_without_topic_fail_quota(self):
        questions = [
            q(f"b_{index:02d}", meta=theme("医疗卫生", f"医院门诊大厅排队场景第{index}个具体事件", f"排队时间与就诊秩序问题{index}"))
            for index in range(1, 11)
        ]
        audit = td.audit_batch(
            module="数量关系", batch_id="b", questions=questions,
            semantic_fn=semantic_all_pass, model_label="test-model",
        )
        self.assertFalse(audit["ok"])
        self.assertFalse(audit["quota"]["ok"])
        self.assertEqual(audit["quota"]["actual_max_per_domain"], 10)
        self.assertTrue(audit["reject_indices"])

    def test_dedicated_topic_relaxes_domain_but_not_scene_repeat(self):
        plan = td.build_plan("数量关系", [{"tag": TAG, "count": 10}], topic="医疗")
        self.assertTrue(plan["dedicated"])
        self.assertTrue(all(entry["domain"] == "医疗卫生" for entry in plan["plan"]))
        self.assertEqual(len({entry["seed_id"] for entry in plan["plan"]}), 10)
        questions = [
            q(f"b_{entry['index']:02d}", meta=theme(
                entry["domain"], entry["scene"], entry["core_issue"],
                seed=entry["seed_id"], custom=False,
            ))
            for entry in plan["plan"]
        ]
        # 最后两题换皮成同一具体场景与同一核心矛盾，仍须只拦后出现题。
        questions[-1]["theme_meta"] = copy.deepcopy(questions[-2]["theme_meta"])
        audit = td.audit_batch(
            module="数量关系", batch_id="b", questions=questions, plan=plan["plan"],
            topic="医疗", dedicated=True, semantic_fn=semantic_all_pass, model_label="test-model",
        )
        self.assertFalse(audit["quota"]["dedicated"] is False)
        self.assertTrue(audit["quota"]["ok"], audit["quota"])
        self.assertIn(10, audit["reject_indices"])
        self.assertEqual([row for row in audit["reject_indices"] if row == 10], [10])

    def test_ten_dedicated_medical_distinct_scenes_pass(self):
        plan = td.build_plan("数量关系", [{"tag": TAG, "count": 10}], topic="医疗")
        questions = [
            q(f"b_{entry['index']:02d}", meta=theme(
                entry["domain"], entry["scene"], entry["core_issue"],
                seed=entry["seed_id"], custom=False,
            ))
            for entry in plan["plan"]
        ]
        audit = td.audit_batch(
            module="数量关系", batch_id="b", questions=questions, plan=plan["plan"],
            topic="医疗", dedicated=True, semantic_fn=semantic_all_pass, model_label="test-model",
        )
        self.assertTrue(audit["ok"], audit)
        self.assertEqual(audit["quota"]["actual_max_per_domain"], 10)

    def test_semantic_model_must_cover_every_pair(self):
        first = q("b_01")
        second = q("b_02")
        def incomplete(items, pairs):
            result = semantic_all_pass(items, pairs)
            result["pairs"].pop(pairs[0]["key"])
            result["pairs_checked"] = 0
            return result
        audit = td.audit_batch(
            module="数量关系", batch_id="b", questions=[first, second],
            semantic_fn=incomplete, model_label="test-model",
        )
        self.assertFalse(audit["ok"])
        self.assertFalse(audit["semantic_ok"])

    def test_custom_scene_is_accepted_and_recorded(self):
        ledger = Path(self._testMethodName + ".jsonl")
        self.addCleanup(lambda: ledger.unlink(missing_ok=True))
        questions = [
            q("b_01", meta=theme("医疗卫生", "县医院把术后随访交给社区护士，但社区没有患者手术记录", "术后照护衔接与信息共享")),
            q("b_02", meta=theme("医疗卫生", "乡镇卫生院把医保结算窗口合并后，老人排错队", "窗口整合与老年患者办事指引")),
        ]
        audit = td.audit_batch(
            module="数量关系", batch_id="b", questions=questions,
            semantic_fn=semantic_all_pass, model_label="test-model",
        )
        self.assertTrue(audit["ok"], audit)
        count = td.record_custom_scenes(audit, ledger, batch_id="b")
        self.assertEqual(count, 2)
        rows = [json.loads(line) for line in ledger.read_text(encoding="utf-8").splitlines()]
        self.assertEqual({row["domain"] for row in rows}, {"医疗卫生"})
        self.assertTrue(all(row["batch_id"] == "b" for row in rows))

    def test_semantic_auditor_covers_every_item_and_pair(self):
        questions = [
            q("b_01", meta=theme("医疗卫生", "县医院把术后随访交给社区护士但缺手术记录", "术后照护信息共享")),
            q("b_02", meta=theme("教育", "课后托管到五点半但家长六点才下班", "服务时间与下班时间错位")),
        ]
        items = td._items_from_questions("数量关系", questions, None, td.load_rules())
        pairs = td.independent_pairs(items)
        calls = []

        def caller(system, prompt, temperature, timeout, *, schema=None):
            calls.append(system)
            self.assertTrue(schema["required"])
            return {key: "PASS 测试依据" for key in schema["required"]}

        result = td.semantic_audit(items, pairs, caller, rules=td.load_rules(), model_label="fake-model")
        self.assertTrue(result["ok"])
        self.assertEqual(result["items_checked"], 2)
        self.assertEqual(result["pairs_checked"], 1)
        self.assertEqual(len(calls), 2, "一次逐题审核 + 一次全部题对审核")

    def test_writer_theme_block_only_carries_group_history_and_one_line_per_other_question(self):
        plan = [{"index": 1, "seed_id": "a1", "domain": "医疗卫生", "scene": "县医院随访缺记录", "core_issue": "信息共享"},
                {"index": 2, "seed_id": "b1", "domain": "教育", "scene": "课后托管时间错位", "core_issue": "时间错位"}]
        used = [{"batch_id": "old", "module": "言语理解与表达", "domain": "医疗卫生", "scene": "社区药房缺药", "seed_id": "x"},
                {"batch_id": "old", "module": "言语理解与表达", "domain": "教育", "scene": "校车路线过长", "seed_id": "y"}]
        run = {"module": "判断推理", "theme_plan": plan, "theme_rules": {"used_scenes": used}}
        block = td.theme_prompt_block(run, [1])
        self.assertIn("第2题 教育：课后托管时间错位", block)
        self.assertNotIn("县医院随访缺记录", block, "本组题的完整蓝图已在 items 中")
        self.assertIn("医疗卫生：社区药房缺药", block)
        self.assertNotIn("校车路线过长", block, "只列本组领域的历史场景")
        self.assertNotIn("batch_id", block)

    def test_dsh_check_and_import_share_the_persisted_theme_audit(self):
        import quiz_lite
        questions = [
            q("b_01", meta=theme("医疗卫生", "县医院把术后随访交给社区护士但缺手术记录", "术后照护信息共享")),
            q("b_02", meta=theme("教育", "课后托管到五点半但家长六点才下班", "服务时间与下班时间错位")),
        ]
        items = td._items_from_questions("数量关系", questions, None, td.load_rules())
        pairs = td.independent_pairs(items)
        asked = []

        def caller(system, prompt, temperature, timeout, *, schema=None):
            asked.append(system)
            return {key: "PASS 测试依据" for key in schema["required"]}

        with tempfile.TemporaryDirectory() as tmp, patch.object(quiz_lite, "THEME_CACHE_DIR", Path(tmp)), \
                patch.object(quiz_lite, "call", caller), patch.dict(quiz_lite.THEME_SEMANTIC_CACHE, clear=True):
            run = {"batch_id": "dsh_cache_01", "theme_rules": td.load_rules()}
            quiz_lite.PERSIST_THEME_CACHE.add("dsh_cache_01")
            self.addCleanup(quiz_lite.PERSIST_THEME_CACHE.discard, "dsh_cache_01")
            self.assertTrue(quiz_lite.theme_semantic_audit(items, pairs, run)["ok"])
            self.assertEqual(len(asked), 2)
            quiz_lite.THEME_SEMANTIC_CACHE.clear()  # --dsh-import 是新进程
            self.assertTrue(quiz_lite.theme_semantic_audit(items, pairs, run)["ok"])
            self.assertEqual(len(asked), 2, "入库沿用预检的题材复核，不再调用模型")

    def test_semantic_audit_rechecks_only_changed_items_and_their_pairs(self):
        questions = [
            q("b_01", meta=theme("医疗卫生", "县医院把术后随访交给社区护士但缺手术记录", "术后照护信息共享")),
            q("b_02", meta=theme("教育", "课后托管到五点半但家长六点才下班", "服务时间与下班时间错位")),
            q("b_03", meta=theme("交通", "公交站台迁移后老人换乘距离变长", "站点调整与出行便利")),
        ]
        asked = []

        def caller(system, prompt, temperature, timeout, *, schema=None):
            asked.append(sorted(schema["required"]))
            return {key: "PASS 测试依据" for key in schema["required"]}

        cache = {}
        items = td._items_from_questions("数量关系", questions, None, td.load_rules())
        td.semantic_audit(items, td.independent_pairs(items), caller, rules=td.load_rules(), cache=cache)
        self.assertEqual(asked, [["q1", "q2", "q3"], ["p0", "p1", "p2"]])
        asked.clear()
        questions[2] = q("b_03", meta=theme("住房", "老旧小区加装电梯低层住户反对", "加装电梯利益协调"))
        items = td._items_from_questions("数量关系", questions, None, td.load_rules())
        result = td.semantic_audit(items, td.independent_pairs(items), caller, rules=td.load_rules(), cache=cache)
        self.assertTrue(result["ok"])
        self.assertEqual((result["items_checked"], result["pairs_checked"]), (3, 3))
        self.assertEqual(asked, [["q3"], ["p0", "p1"]], "只审改动的第3题及其两个题对")


class GenerationLoop(unittest.TestCase):
    def setUp(self):
        # Theme-audit fixtures use fixed reviewer letters.
        balance = patch('quiz_verbal.balance_answer_letters', return_value=0)
        balance.start()
        self.addCleanup(balance.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.run = {
            "module": "数量关系", "batch_id": "theme_loop", "planned_count": 2,
            "difficulty": "mid",
            "slots": [{"tag": TAG, "count": 2, "difficulty": "mid"}],
            "kaofa_canon": {TAG: "最值问题：按题意求最大或最小。"},
        }
        plan = td.build_plan("数量关系", self.run["slots"])
        self.run.update({
            "theme_plan": plan["plan"],
            "theme_quota": plan["quota"],
            "theme_topic": None,
            "theme_dedicated": False,
        })
        self.audit_calls = 0

    def fake_semantic(self, items, pairs, run):
        self.audit_calls += 1
        if self.audit_calls == 1:
            return semantic_pair_conflict(items, pairs)
        return semantic_all_pass(items, pairs)

    def writer(self, theme_entry, index, number):
        if index == 1:
            stem = f"某单位将 {number} 本业务用书分给若干科室，各科室所得互不相同，问第三名最多分得多少本？"
        else:
            stem = f"某社区把 {number} 份慰问品分给 6 个网格，各网格数量互不相同，问数量第三多的网格最多分到多少份？"
        return {
            "index": index,
            "stem": stem,
            "options": copy.deepcopy(OPTIONS),
            "answer": "A",
            "analysis": ANALYSIS,
            "theme_meta": theme(
                theme_entry["domain"], f"第{index}题独立场景：{theme_entry['scene']}" if theme_entry.get("scene") else f"第{index}题独立社区服务排班",
                f"第{index}题独立核心问题：服务供给与需求错位",
                seed=theme_entry["seed_id"], custom=False,
            ),
        }

    def test_replacement_keeps_kaofa_difficulty_and_is_reviewed_again(self):
        from quiz_quantity import BLIND, EXAMINER

        state = {"writer": 0, "review": 0, "prompts": [], "schemas": []}

        def call(system, prompt, temperature, timeout, *, schema=None):
            if system == quiz_lite.WRITER_SYSTEM:
                state["writer"] += 1
                state["prompts"].append(prompt)
                state["schemas"].append(schema)
                if state["writer"] == 1:
                    return {"questions": [
                        self.writer(self.run["theme_plan"][0], 1, 90),
                        self.writer(self.run["theme_plan"][1], 2, 91),
                    ]}
                return {"questions": [self.writer(self.run["theme_plan"][1], 2, 92)]}
            if system == BLIND:
                state["review"] += 1
                rows = []
                for qid in ("theme_loop_01", "theme_loop_02"):
                    rows.append({
                        "id": qid, "answer": "A", "steps": "3X+24<=100，取整 25",
                        "actual_difficulty": "mid", "difficulty_reason": "需一次取整与边界核对",
                        "also_valid": [], "unsolvable": False,
                    })
                if state["review"] > 1:
                    rows = [row for row in rows if row["id"] == "theme_loop_02"]
                return {"questions": rows}
            if system == EXAMINER:
                rows = []
                ids = ["theme_loop_01", "theme_loop_02"] if state["review"] == 1 else ["theme_loop_02"]
                for qid in ids:
                    rows.append({
                        "id": qid, "verdict": "PASS", "actual_difficulty": "mid",
                        "difficulty_reason": "一次取整加边界核对",
                        "analysis_check": "3X+24<=100，X<=25.33，向下取整 25",
                        "necessity_checks": [], "difficulty_ok": True,
                        "kaodian_ok": True, "style_ok": True, "analysis_ok": True,
                        "brief_ok": True,
                        "variant_match": {"ok": True, "reason": "按最值问题求解"},
                        "issues": [],
                    })
                return {"questions": rows}
            raise AssertionError(system[:40])
        with patch.object(quiz_lite, "call", call), \
                patch.object(quiz_lite, "theme_semantic_audit", self.fake_semantic):
            questions, results, log = quiz_lite.build_batch(self.run, 2, "test")
        self.assertEqual(len(questions), 2)
        self.assertEqual(self.audit_calls, 2, "第一轮冲突后第二轮必须重审题材")
        self.assertEqual(questions[0]["tags"], [TAG])
        self.assertEqual(questions[1]["tags"], [TAG])
        self.assertEqual(set(results), {"theme_loop_01", "theme_loop_02"})
        self.assertTrue(any("题材" in str(item) or "场景" in str(item) for item in log[0]["rejected"]))
        self.assertEqual(self.run["theme_plan"][1]["index"], 2)
        decisions = self.run.get("theme_decisions") or []
        self.assertEqual(decisions[0]["action"], "rejected_and_replaced")
        self.assertEqual(set(decisions[0]["dimensions"]), {"scene", "core_issue"})
        self.assertTrue(any("题材多样性与重复拦截" in prompt and '"seed_id"' in prompt for prompt in state["prompts"]))
        schema = state["schemas"][0]
        self.assertIn("theme_meta", schema["properties"]["questions"]["items"]["required"])

    def test_gate_requires_complete_theme_audit_and_rejects_missing_file(self):
        from quiz_quantity import BLIND, EXAMINER

        def call(system, prompt, temperature, timeout, *, schema=None):
            if system == quiz_lite.WRITER_SYSTEM:
                return {"questions": [
                    self.writer(self.run["theme_plan"][0], 1, 90),
                    self.writer(self.run["theme_plan"][1], 2, 91),
                ]}
            if system == BLIND:
                return {"questions": [
                    {"id": "theme_loop_01", "answer": "A", "steps": "3X+24<=100，取整 25", "actual_difficulty": "mid",
                     "difficulty_reason": "一次取整", "also_valid": [], "unsolvable": False},
                    {"id": "theme_loop_02", "answer": "A", "steps": "3X+24<=100，取整 25", "actual_difficulty": "mid",
                     "difficulty_reason": "一次取整", "also_valid": [], "unsolvable": False},
                ]}
            if system == EXAMINER:
                return {"questions": [
                    {"id": qid, "verdict": "PASS", "actual_difficulty": "mid", "difficulty_reason": "一次取整",
                     "analysis_check": "3X+24<=100，X<=25.33，取整 25", "necessity_checks": [],
                     "difficulty_ok": True, "kaodian_ok": True, "style_ok": True, "analysis_ok": True,
                     "brief_ok": True, "variant_match": {"ok": True, "reason": "最值"},
                     "issues": []}
                    for qid in ("theme_loop_01", "theme_loop_02")
                ]}
            raise AssertionError(system[:40])

        with patch.object(quiz_lite, "call", call), \
                patch.object(quiz_lite, "theme_semantic_audit", lambda items, pairs, run: semantic_all_pass(items, pairs)):
            questions, results, log = quiz_lite.build_batch(self.run, 1, "test")
        quiz_lite.write_batch(self.run, self.directory, questions, "test")
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)["ok"])
        audit_path = self.directory / "theme-audit.json"
        audit = json.loads(audit_path.read_text())
        audit["pairs"] = []
        audit_path.write_text(json.dumps(audit, ensure_ascii=False))
        quiz_lite.sign(self.directory, self.run, results, log)
        with self.assertRaisesRegex(ValueError, "未覆盖全部独立题对"):
            verify(self.directory)
        audit_path.unlink()
        quiz_lite.sign(self.directory, self.run, results, log)
        with self.assertRaisesRegex(ValueError, "主题审计证据缺失"):
            verify(self.directory)


class DshPath(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.run = {
            "module": "数量关系", "batch_id": "dsh_theme", "planned_count": 2,
            "difficulty": "mid",
            "slots": [{"tag": TAG, "count": 2, "difficulty": "mid"}],
            "kaofa_canon": {TAG: "最值问题：按题意求最大或最小。"},
        }
        plan = td.build_plan("数量关系", self.run["slots"])
        self.run.update({
            "theme_plan": plan["plan"], "theme_quota": plan["quota"],
            "theme_topic": None, "theme_dedicated": False, "history": {},
        })

    def payload(self):
        entries = self.run["theme_plan"]
        questions = [
            {
                "stem": "某单位将 90 本业务用书分给若干科室，各科室所得互不相同，问第三名最多分得多少本？",
                "options": copy.deepcopy(OPTIONS), "answer": "A", "analysis": ANALYSIS,
                "question_type": "single",
                "theme_meta": theme(
                    entries[0]["domain"], entries[0]["scene"], entries[0]["core_issue"],
                    seed=entries[0]["seed_id"], custom=False,
                ),
            },
            {
                "stem": "某社区把 91 份慰问品分给 6 个网格，各网格数量互不相同，问数量第三多的网格最多分到多少份？",
                "options": copy.deepcopy(OPTIONS), "answer": "A", "analysis": ANALYSIS,
                "question_type": "single",
                "theme_meta": theme(
                    entries[1]["domain"], entries[1]["scene"], entries[1]["core_issue"],
                    seed=entries[1]["seed_id"], custom=False,
                ),
            },
        ]
        blind = {
            str(index + 1): {
                "answer": "A", "steps": "3X+24<=100，取整 25", "also_valid": [],
                "unsolvable": False, "actual_difficulty": "mid", "difficulty_reason": "一次取整",
            } for index in range(2)
        }
        examiner = {
            str(index + 1): {
                "verdict": "PASS", "actual_difficulty": "mid", "difficulty_reason": "一次取整",
                "analysis_check": "3X+24<=100，X<=25.33，取整 25", "necessity_checks": [],
                "difficulty_ok": True, "kaodian_ok": True, "style_ok": True,
                "analysis_ok": True, "brief_ok": True,
                "variant_match": {"ok": True, "reason": "按最值问题求解"}, "issues": [],
            } for index in range(2)
        }
        return {"module": "数量关系", "auditor": "dsh-subagent", "questions": questions,
                "review": {"blind": blind, "examiner": examiner}}

    def test_dsh_check_and_import_apply_same_pair_rule(self):
        review_path = self.directory / "review.json"
        review_path.write_text(json.dumps(self.payload(), ensure_ascii=False), encoding="utf-8")
        # DSH 路径只做程序题材核对，语义撞题在 DSH 侧自证，不再据此退回。
        with patch.object(quiz_lite, "theme_semantic_audit",
                          lambda items, pairs, run: semantic_pair_conflict(items, pairs)):
            quiz_lite.build_dsh_review(self.run, review_path, "test")
        with patch.object(quiz_lite, "theme_semantic_audit",
                          lambda items, pairs, run: semantic_all_pass(items, pairs)):
            questions, results, log = quiz_lite.build_dsh_review(self.run, review_path, "test")
        self.assertEqual(len(questions), 2)
        self.assertTrue(self.run["theme_audit"]["ok"])
        self.assertEqual(len(results), 2)
        # DSH 的预检/导入与 Hermes 共用同一份写批、签收和闸门。
        quiz_lite.write_batch(self.run, self.directory, questions, "test")
        quiz_lite.sign(self.directory, self.run, results, log)
        self.assertTrue(verify(self.directory)["ok"])

    def test_dsh_missing_theme_meta_is_rejected(self):
        payload = self.payload()
        payload["questions"][0].pop("theme_meta")
        review_path = self.directory / "review.json"
        review_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        with patch.object(quiz_lite, "theme_semantic_audit",
                          lambda items, pairs, run: semantic_all_pass(items, pairs)):
            with self.assertRaisesRegex(RuntimeError, "theme_meta"):
                quiz_lite.build_dsh_review(self.run, review_path, "test")


if __name__ == "__main__":
    unittest.main(verbosity=2)
