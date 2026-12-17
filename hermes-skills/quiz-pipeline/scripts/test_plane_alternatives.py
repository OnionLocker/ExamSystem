import unittest

from plane_alternatives import check_grid, grid_features


class ClassificationTest(unittest.TestCase):
    def test_competitor(self):
        patterns = [
            "###../..##./#####/..##./...#.",
            "...##/.####/##.##/..##./..#..",
            "#..../#.#../###../#####/...##",
            "..#../###../.####/..#.#/..###",
            "....#/#####/.##.#/.###./..#..",
            "..##./.##../.####/.##.#/##...",
        ]
        data = [
            [
                (x, y)
                for y, r in enumerate(pattern.split("/"))
                for x, c in enumerate(r)
                if c == "#"
            ]
            for pattern in patterns
        ]
        found = check_grid(data, 5)
        self.assertEqual(found["136"]["白封闭分量"]["observed"], [0, 1, 0, 1, 1, 0])
        self.assertEqual(found["126"]["白共边对数"]["observed"], [9, 9, 12, 10, 8, 9])
        self.assertEqual(found["124"]["白最长直连"]["observed"], [3, 3, 4, 3, 4, 4])
        self.assertIn("黑行全满", found["135"])
        with self.assertRaises(ValueError):
            check_grid(data[1:], 5)

    def test_grid(self):
        grid = grid_features([(0, 1), (1, 0), (1, 2), (2, 1)], 3)
        self.assertEqual(grid["白封闭分量"], 1)
        self.assertEqual(grid["黑分量"], 4)
        self.assertEqual(grid["转90度"], 1)
        with self.assertRaises(ValueError):
            grid_features([(-1, 0)], 3)
