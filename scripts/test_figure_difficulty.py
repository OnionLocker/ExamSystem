#!/usr/bin/env python3
"""广东图推两档准入与结构边界；不调用模型、不写正式题库。"""
import random
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from figure_families import families
from figure_families.core import TIERS, make_item, tier_of


class FigureDifficultyTest(unittest.TestCase):
    def test_hard_is_rejected_by_public_and_family_entrypoints(self):
        for name, family in families().items():
            with self.subTest(family=name):
                with self.assertRaisesRegex(ValueError, "hard 已停用"):
                    family.generate(random.Random(0), 'hard')
                with self.assertRaisesRegex(ValueError, "hard 已停用"):
                    make_item(family, 'disabled-hard', 'hard', 'A')

    def test_default_and_auto_never_raise_difficulty(self):
        self.assertEqual(TIERS, {'easy': 2, 'mid': 3})
        for value in (None, '', 'auto'):
            for seed in range(12):
                self.assertEqual(tier_of(value, random.Random(seed)), 'mid')
        for value in ('hard', 'unknown', 4):
            with self.assertRaises(ValueError):
                tier_of(value)

    def test_supported_families_generate_two_verified_tiers(self):
        for name, family in families().items():
            for tier in ('easy', 'mid'):
                with self.subTest(family=name, tier=tier):
                    item = make_item(family, f'gd-two-tier-{name}-{tier}', tier, 'C')
                    draft = item['draft']
                    self.assertEqual(item['verdict']['correct'], ['C'])
                    self.assertEqual(draft['difficulty'], TIERS[tier])
                    self.assertTrue(item['explanation'].strip())
                    if name == 'voxel_views':
                        self.assertLessEqual(max(h for _, _, h in draft['heights']), 2 if tier == 'easy' else 3)
                        self.assertLessEqual(sum(h for _, _, h in draft['heights']), 10)
                    elif name == 'voxel_rotation':
                        self.assertLessEqual(len(draft['shape']), 6)
                    elif name == 'paper_cut':
                        self.assertEqual(len(draft['steps']), 1 if tier == 'easy' else 2)
                    elif name == 'cube_section':
                        self.assertTrue(all(mark['t'] in (0, .5, 1) for mark in draft['marks']))
                    elif name == 'bw_grid':
                        self.assertNotIn(draft['rule'], ('去异存同（同色变黑）', '黑黑得白、其余得黑'))
                    elif name == 'counting' and draft['prop'] == 'points':
                        self.assertEqual(tier, 'mid')
                        self.assertTrue(all(2 <= value <= 6 for value in draft['values']))

    def test_regular_intersection_questions_remain_available(self):
        from figure_families import counting
        with patch.dict(counting.TIERS, {'mid': ('points',)}):
            item = make_item(counting, 'gd-two-tier-counting-points', 'mid', 'A')
        self.assertEqual(item['verdict']['correct'], ['A'])
        self.assertEqual(item['draft']['prop'], 'points')
        self.assertTrue(all(2 <= value <= 6 for value in item['draft']['values']))


if __name__ == '__main__':
    unittest.main()
