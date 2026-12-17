"""仅使用合成标签的试验统计测试。"""

import unittest

from plane_compare import compare


def item(number, batch, step, refs):
    return {
        "id": str(number),
        "batch": batch,
        "family": "属性",
        "step": step,
        "layout": "类比",
        "sources": refs,
    }


class SimilarityTest(unittest.TestCase):
    def test_counts_per_pair_and_source(self):
        result = compare(
            [
                item(1, "甲", "接触", ["p", "p", "q"]),
                item(2, "甲", "接触", ["p"]),
                item(3, "乙", "接触", ["q"]),
                item(4, "乙", "对称", ["p"]),
            ]
        )
        self.assertEqual(result["sources"], {"p": ["1", "2", "4"], "q": ["1", "3"]})
        self.assertEqual(result["common"], ["p", "q"])
        self.assertEqual(result["step"]["all"], {"same": 3, "pairs": 6, "rate": 0.5})
        self.assertEqual(result["step"]["within"]["same"], 1)
        self.assertEqual(result["step"]["across"], {"same": 2, "pairs": 4, "rate": 0.5})
        self.assertEqual(result["family"]["same_mix"], [["甲", "乙"]])
        self.assertEqual(result["step"]["same_mix"], [])
        self.assertEqual(result["step"]["repeated_items"], 3)
        self.assertEqual(result["step"]["beyond_first"], 2)

    def test_not_adjacent_across_batches(self):
        stats = compare([item(1, "甲", "计数", ["a"]), item(2, "乙", "计数", ["b"])])
        self.assertEqual(
            stats["step"]["adjacent"], {"same": 0, "pairs": 0, "rate": None}
        )
        self.assertEqual(stats["step"]["across"]["rate"], 1)
        self.assertEqual(stats["common"], [])

    def test_missing_or_duplicated(self):
        obj = item(1, "甲", "计数", ["a"])
        for rows in (
            [],
            [obj, obj],
            [dict(obj, sources=[])],
            [dict(obj, layout=" ")],
            [dict(obj, sources=[" "])],
        ):
            with self.assertRaises(ValueError):
                compare(rows)


if __name__ == "__main__":
    unittest.main()
