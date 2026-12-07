#!/usr/bin/env python3
"""图形推理·空间类题型族回归：六面体、三视图、立体拼接。"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from figure_families.testing import family_suite  # noqa: E402

SpatialTest = family_suite(("cube_net", "voxel_views", "voxel_assembly"))


class StemConsistencyTest(unittest.TestCase):
    def test_assembly_rejects_changed_target_and_polarity(self):
        from figure_families import voxel_assembly
        from figure_families.core import check, make_item
        item = make_item(voxel_assembly, "stem-target-mismatch-probe-20261107", "easy", "A")
        stem = item["draft"]["stem"]
        for changed in (stem.replace("2×2×3 的长方体", "3×3×3 的正方体"), stem.replace("能与", "不能与")):
            with self.subTest(stem=changed):
                self.assertNotEqual(changed, stem)
                issues, _ = check(voxel_assembly, item["svgs"], item["pngs"], "A", changed, item["option_texts"])
                self.assertTrue(any("题干" in issue for issue in issues), issues)

    def test_views_rejects_changed_mode_and_polarity(self):
        from figure_families import voxel_views
        from figure_families.core import check, make_item
        item = make_item(voxel_views, "views-stem-mode-probe-20261107", "mid", "B")
        self.assertEqual(item["draft"]["polarity"], "any")
        stem = item["draft"]["stem"]
        for changed in (voxel_views.STEM_FRONT, stem.replace("最不可能", "最有可能")):
            with self.subTest(stem=changed):
                issues, _ = check(voxel_views, item["svgs"], item["pngs"], "B", changed, item["option_texts"])
                self.assertTrue(any("题干" in issue for issue in issues), issues)


if __name__ == "__main__":
    unittest.main()
