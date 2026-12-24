import unittest
from decimal import Decimal
from hercules_analytics.api import _open_progress


def row(**data):
    return {"data": data}


class LevelProgressTest(unittest.TestCase):
    def test_share_of_the_way_to_the_level(self):
        take = _open_progress("tp")
        self.assertEqual(take(row(price_open="100", price_current="102", tp="110")), Decimal(20))
        self.assertEqual(take(row(price_open="100", price_current="95", tp="110")), Decimal(0))
        self.assertEqual(take(row(price_open="100", price_current="120", tp="110")), Decimal(100))

    def test_unset_level_has_no_progress(self):
        self.assertIsNone(_open_progress("sl")(row(price_open="100", price_current="99", sl="0")))
