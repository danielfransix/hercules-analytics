import unittest
from hercules_analytics.reports import _max_drawdown


def deal(at, net):
    return {"at": at, "data": {"profit": net, "commission": "0", "swap": "0", "fee": "0"}}


class DrawdownTest(unittest.TestCase):
    def test_peak_to_trough_of_booked_balance(self):
        deals = [deal("2026-01-01T00:00:00Z", "100"), deal("2026-01-02T00:00:00Z", "-60"), deal("2026-01-03T00:00:00Z", "10")]
        # balance 1000 -> 1100 -> 1040 -> 1050; worst fall is 60 from a 1100 peak
        self.assertEqual(float(_max_drawdown(deals, "1050", None, None)), 60 / 1100)

    def test_unknown_without_balance(self):
        self.assertIsNone(_max_drawdown([deal("2026-01-01T00:00:00Z", "1")], None, None, None))
