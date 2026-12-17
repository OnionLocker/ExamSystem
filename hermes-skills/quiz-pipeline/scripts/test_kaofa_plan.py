"""只使用公开教研目录和隔离样例，测试机不需要原卷、数据库、模型或绘图库。"""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kaofa_plan as kp
import kaofa_sources as ks
from kaofa_probes import joins, minimum_blocks, relative_density


class CatalogTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.pdf = self.root / "试卷.pdf"
        self.pdf.write_bytes(b"fixture 1")
        self.pack = {"version": 1, "methods": [
            {"id": "ref:test", "tag": "科学推理-力学-运动图像", "name": "同秒读图", "ask": "统一时间轴"}
        ], "papers": [
            {"id": "test", "source": "gd", "year": 2026, "pdf": self.pdf.name,
             "sha256": ks.digest(self.pdf), "items": [
                 {"q": 1, "method": "ref:test", "pages": [1, 2], "note": "跨页"},
                 {"q": 2, "method": "ref:test", "pages": [2], "note": "同年同源"}
             ]}
        ]}

    def load(self, verify=False):
        (self.root / "test.json").write_text(json.dumps(self.pack), encoding="utf-8")
        return ks.load_catalog(folder=self.root, evidence_dir=self.root, verify=verify)[0]

    def test_draft_requires_review_before_use(self):
        with patch.object(ks, "scan_pdf", return_value=(2, {1: [1]})):
            self.pack = ks.draft_paper(self.pdf.name, "test", "gd", 2026, [1, 2], folder=self.root)
            self.assertEqual(self.pack["papers"][0]["items"][1]["pages"], [])
            with self.assertRaises(ValueError):
                self.load()

    def test_same_paper_or_question_cannot_vote_twice(self):
        paper = self.pack["papers"][0]
        self.pack["papers"].append(dict(paper, id="duplicate"))
        with self.assertRaisesRegex(ValueError, "重复试卷"):
            self.load()
        self.pack["papers"].pop()
        paper["items"][1]["q"] = 1
        with self.assertRaisesRegex(ValueError, "题号无效或重复"):
            self.load()

    def test_paper_integrity_and_page_bounds(self):
        with patch.object(ks, "scan_pdf", return_value=(1, {1: [1]})):
            with self.assertRaisesRegex(ValueError, "超出原卷"):
                self.load(verify=True)
        self.pdf.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "原卷已改变"):
            self.load()
        self.pack["papers"][0]["pdf"] = "../outside.pdf"
        with self.assertRaisesRegex(ValueError, "越界"):
            self.load()

    def test_no_forged_capability_or_dangling_evidence(self):
        method = self.pack["methods"][0]
        for field, val in [("route", "figure"), ("tag", "科学推理-未知"), ("id", "figure:cube_net")]:
            with self.subTest(field=field), patch.dict(method, {field: val}), self.assertRaises(ValueError):
                self.load()
        self.pack["papers"][0]["items"][0]["also"] = ["ref:missing"]
        with self.assertRaisesRegex(ValueError, "未知或重复"):
            self.load()

    def test_missing_paper_candidate_and_insufficient_evidence(self):
        self.pack["methods"][0]["candidate"] = True
        m = self.load()["ref:test"]
        self.assertEqual(kp.plan([m], count=1, year=2026, pinned=True)["missing"], 1)
        self.assertEqual(kp.source_score(m, 2026), 1)
        self.pack["methods"][0]["candidate"] = False
        self.pdf.unlink()
        m = self.load()["ref:test"]
        self.assertEqual(kp.plan([m], count=1, year=2026)["missing"], 1)

    def test_decay_capping_and_prior(self):
        m = self.load()["ref:test"]
        self.assertEqual(kp.source_score(m, 2026), 1.3333)
        self.assertLess(kp.source_score(m, 2028), kp.source_score(m, 2026))
        self.assertEqual(kp.source_score(m, 2025), 1)
        self.assertEqual(kp.plan([m], count=1, year=2025)["missing"], 1)
        first = kp.plan([m], count=1, year=2026)
        self.assertEqual(first["choices"][0]["source"]["pages"], [1, 2])
        after = kp.plan([m], count=2, year=2026, prior=first["choices"])
        self.assertEqual(after["missing"], 1)
        self.assertEqual(after["choices"][0]["source"]["q"], 2)
        with self.assertRaises(ValueError):
            kp.blueprint(first)


class PlanTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as tmp:
            cls.methods, _ = ks.load_catalog(folder=Path(tmp))

    def test_every_admitted_family_is_discoverable_without_rendering(self):
        rows = kp.select(self.methods, "图形推理")
        output = kp.plan(rows, year=2027, route="generate", count=12)
        slots = kp.blueprint(output)["slots"]
        self.assertEqual(len({s["tag"] for s in slots}), 12)
        self.assertTrue(all(set(s) == {"tag", "difficulty", "count"} for s in slots))
        self.assertEqual(kp.plan(rows, year=2027, count=1, difficulty="hard")["missing"], 1)

    def test_intersection_of_point_variant_and_route(self):
        with self.assertRaises(ValueError):
            kp.select(self.methods, "平面推理", "ref:colored-min")
        rows = kp.select(self.methods, "空间推理", "ref:colored-min")
        self.assertEqual(kp.plan(rows, count=2, year=2027, route="generate")["missing"], 2)
        rows = kp.select(self.methods, "科学推理")
        self.assertFalse(any(m.route != "reference" for m in rows))
        self.assertEqual(kp.plan(rows, count=1, year=2027, route="generate")["missing"], 1)

    def test_text_variant_lock_and_separate_material_entry(self):
        rows = kp.select(self.methods, "逻辑判断", "necessary-only-if")
        out = kp.blueprint(kp.plan(rows, count=2, year=2027))
        self.assertEqual([s["kaofa_variant"] for s in out["slots"]], ["necessary-only-if"] * 2)
        conflict = kp.plan(rows, count=1, year=2027, difficulty="hard", pinned=True)
        self.assertEqual(conflict["missing"], 1)
        for scope in ("数量关系", "言语理解"):
            self.assertTrue(kp.blueprint(kp.plan(kp.select(self.methods, scope), count=2, year=2027)))
        with self.assertRaises(ValueError):
            kp.blueprint(kp.plan(kp.select(self.methods, "资料分析"), count=1, year=2027))

    def test_compact_cooldown_and_specific_request(self):
        snapshot = kp.read_snapshot("学员快照 2026-12-01T00:00:00+08:00\n"
                                    "- 刚练过不宜主攻｜判断推理-图形推理-空间类-六面体｜掌握：待评估 同族1天")
        rows = kp.select(self.methods, "空间推理", "figure:voxel_views")
        self.assertEqual(kp.plan(rows, count=1, year=2027, snapshot=snapshot)["missing"], 1)
        self.assertEqual(kp.plan(rows, count=1, year=2027, snapshot=snapshot, pinned=True)["missing"], 0)
        with self.assertRaises(ValueError):
            kp.read_snapshot("我的自评")

    def test_compact_changes_priority_without_claiming_variant_errors(self):
        rows = kp.select(self.methods, "平面推理")
        tag = "判断推理-图形推理-位置规律"
        snap = kp.read_snapshot(f"学员快照 2026-11-10\n  - {tag}｜累计错3次｜连对0/2")
        row = kp.plan(rows, count=1, year=2027, route="generate", snapshot=snap)["choices"][0]
        self.assertEqual(row["tag"], tag)
        self.assertIn("未清知识债", row["learning"])


class ProbeTest(unittest.TestCase):
    def test_rendered_sample_and_inconsistent_data(self):
        try:
            from kaofa_preview import SAMPLE, check_png, render
        except (ImportError, OSError) as exc:
            self.skipTest(f"样张依赖未安装：{exc}")
        png = render(SAMPLE)
        self.assertEqual(check_png(png, SAMPLE)["minimum"], 9)
        with self.assertRaisesRegex(ValueError, "格色"):
            check_png(png, {**SAMPLE, "views": SAMPLE["views"][::-1]})
        with self.assertRaisesRegex(ValueError, "读数"):
            check_png(png, {**SAMPLE, "volumes": [40, 45, 68, 50]})

    def test_color_preserving_translation(self):
        self.assertTrue(joins(["GG", "W."], ["..W.", "GGGG"], [".GG.", ".WW.", "GGGG"]))
        self.assertTrue(joins(["GW.", ".G.", ".GG"], ["G.", "GW", "GG"], ["GGW.", "GWG.", "GGGG"]))
        options = [["WGG.", ".GGW", ".GG."], ["GWG", "GWG", "G.G"],
                   ["WGGW", ".GG.", ".GG."], ["G.G", "GWG", "GWG"]]
        self.assertEqual([joins(["GW", "G.", "G."], [".G", "WG", ".G"], t) for t in options],
                         [False, True, False, False])
        self.assertFalse(joins(["G"], ["W"], ["GG"]))

    def test_reverse_projections_against_independent_rays(self):
        front, left = ["..W", "WWW", "WWG"], ["W.W", "WGW", "GWW"]
        cells = minimum_blocks(front, left)
        self.assertEqual(len(cells), 11)
        def ray(coords):
            return next((cells[c] for c in coords if c in cells), ".")
        self.assertEqual(["".join(ray((x, y, z) for y in range(3)) for x in range(3))
                          for z in (2, 1, 0)], front)
        self.assertEqual(["".join(ray((x, y, z) for x in range(3)) for y in (2, 1, 0))
                          for z in (2, 1, 0)], left)

    def test_impossible_views_and_connectivity(self):
        with self.assertRaisesRegex(ValueError, "矛盾"):
            minimum_blocks(["G"], ["W"])
        with self.assertRaisesRegex(ValueError, "连通"):
            minimum_blocks(["G.G"], ["G"])
        self.assertEqual(len(minimum_blocks(["WW"], ["WW"])), 3)

    def test_measuring_cylinder(self):
        # 合成读数用来验证差量，不从回忆版示意图估毫升值。
        self.assertEqual(relative_density(40, 45, 65, 50), 2)
        self.assertEqual(relative_density(41, 46, 66, 51), 2)
        for invalid in [(40, 45, 65, 40), (40, 45, 48, 50), (40, 45, 44, 43)]:
            with self.assertRaises(ValueError):
                relative_density(*invalid)


if __name__ == "__main__":
    unittest.main()
