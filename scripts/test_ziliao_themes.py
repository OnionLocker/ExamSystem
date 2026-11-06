#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""资料分析主题池：120 个单层级主题、老骨架过滤与名称近似去重。"""

import itertools
import random
import unittest

from ziliao_agent_paper import OLD_SKELETON, THEME_POOL
from ziliao_blueprint import THEME_SIMILARITY_LIMIT, pick_themes, theme_similarity


class ThemePoolTest(unittest.TestCase):
    def test_pool_is_flat_unique_and_large_enough(self):
        self.assertEqual(len(THEME_POOL), 120)
        self.assertEqual(len(set(THEME_POOL)), 120)
        self.assertTrue(all(isinstance(theme, str) and theme.strip() for theme in THEME_POOL))

    def test_pool_does_not_use_old_skeleton_words(self):
        hits = [(theme, word) for theme in THEME_POOL for word in OLD_SKELETON if word in theme]
        self.assertEqual(hits, [])

    def test_selected_themes_are_distinct_and_not_near_duplicates(self):
        for seed in range(30):
            chosen = pick_themes(THEME_POOL, set(), random.Random(seed))
            self.assertEqual(len(chosen), 4)
            self.assertEqual(len(set(chosen)), 4)
            for left, right in itertools.combinations(chosen, 2):
                self.assertLess(theme_similarity(left, right), THEME_SIMILARITY_LIMIT,
                                f"seed={seed}: {left} / {right}")

    def test_recent_exact_and_near_duplicate_themes_are_avoided(self):
        recent = {
            "农产品质量安全监测合格率",
            "产品质量监督抽查合格率",
            "地区生产总值与产业结构",
            "海洋生产总值与海洋产业",
        }
        for seed in range(20):
            chosen = pick_themes(THEME_POOL, recent, random.Random(seed))
            self.assertEqual(len(chosen), 4)
            self.assertTrue(set(chosen).isdisjoint(recent))
            for theme in chosen:
                self.assertTrue(all(theme_similarity(theme, old) < THEME_SIMILARITY_LIMIT for old in recent))

    def test_near_duplicate_candidates_do_not_fill_one_paper(self):
        pool = (
            "农业农村经济与主要农产品产量",
            "农业农村经济与主要农产品产量统计",
            "文化和旅游消费与接待游客",
            "港口货物与集装箱吞吐量",
            "研发投入与专利授权",
        )
        chosen = pick_themes(pool, set(), random.Random(1))
        self.assertEqual(len(chosen), 4)
        self.assertFalse(
            "农业农村经济与主要农产品产量" in chosen
            and "农业农村经济与主要农产品产量统计" in chosen
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
