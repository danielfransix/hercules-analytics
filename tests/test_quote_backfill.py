import unittest
from datetime import datetime, timezone

from hercules_analytics.quote_paths import quote_backfill_windows

NOW = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)


def position(symbol, opened, closed, state="closed"):
    return {"symbol": symbol, "openedAt": opened, "closedAt": closed, "asOf": "2026-12-24T12:00:00Z", "state": state}


class QuoteBackfillWindowsTest(unittest.TestCase):
    def test_nearby_positions_of_one_symbol_share_a_window(self):
        windows = quote_backfill_windows([
            position("EURUSD", "2026-12-22T06:00:00Z", "2026-12-22T07:00:00Z"),
            position("EURUSD", "2026-12-22T07:10:00Z", "2026-12-22T08:00:00Z"),
            position("EURUSD", "2026-12-23T06:00:00Z", "2026-12-23T07:00:00Z"),
            position("XAUUSD", "2026-12-22T06:00:00Z", "2026-12-22T07:00:00Z"),
        ], NOW)
        self.assertEqual(len(windows["EURUSD"]), 2)
        self.assertEqual(len(windows["XAUUSD"]), 1)

    def test_window_includes_the_after_close_hour_but_never_the_future(self):
        windows = quote_backfill_windows([
            position("EURUSD", "2026-12-22T06:00:00Z", "2026-12-22T07:00:00Z"),
            position("EURUSD", "2026-12-24T11:30:00Z", "2026-12-24T11:50:00Z"),
        ], NOW)
        first, second = windows["EURUSD"]
        self.assertEqual(first[1], datetime(2026, 12, 22, 8, 1, tzinfo=timezone.utc))
        self.assertEqual(second[1], datetime(2026, 12, 24, 12, 1, tzinfo=timezone.utc))

    def test_positions_without_a_symbol_or_open_time_are_skipped(self):
        self.assertEqual(quote_backfill_windows([
            position(None, "2026-12-22T06:00:00Z", "2026-12-22T07:00:00Z"),
            position("EURUSD", None, None),
        ], NOW), {})


if __name__ == "__main__":
    unittest.main()
