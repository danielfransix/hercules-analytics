import unittest

from hercules_analytics.api import _SORT_KEYS, _sorted


class ActivitySortTest(unittest.TestCase):
    def test_missing_values_sort_last_in_both_directions(self):
        rows = [{"data": {"profit": "5"}}, {"data": {}}, {"data": {"profit": "-2"}}]
        key = _SORT_KEYS["deals"]["gross"]
        self.assertEqual([row["data"].get("profit") for row in _sorted(rows, key, False)], ["-2", "5", None])
        self.assertEqual([row["data"].get("profit") for row in _sorted(rows, key, True)], ["5", "-2", None])

    def test_numbers_sort_by_value_not_text(self):
        rows = [{"id": "9", "data": {}}, {"id": "10", "data": {}}]
        self.assertEqual([row["id"] for row in _sorted(rows, _SORT_KEYS["deals"]["id"], False)], ["9", "10"])

    def test_every_activity_tab_has_sort_keys(self):
        for tab in ("closed", "open", "orders", "pending", "deals", "daily", "monthly"):
            self.assertTrue(_SORT_KEYS[tab])


if __name__ == "__main__":
    unittest.main()
