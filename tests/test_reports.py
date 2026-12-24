import json
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest

from hercules_analytics.ingestion import import_fixture
from hercules_analytics.reports import assign_session, compare, overview, positions
from hercules_analytics.storage import Storage


FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"
DAY = {"from": "2026-01-13T00:00:00.000Z", "to": "2026-01-14T00:00:00.000Z"}


def deal(ticket, position_id, at, *, side=0, entry=0, volume="1", profit="0", commission="0"):
    return {"id": ticket, "at": at, "data": {
        "ticket": ticket, "position_id": position_id, "type": side, "entry": entry,
        "volume": volume, "symbol": "EURUSD", "price": "1.14",
        "profit": profit, "commission": commission, "swap": "0", "fee": "0",
    }}


class ReportTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.storage = Storage(Path(directory) / "reports.sqlite3")

    def publish(self, account, source, rows, *, as_of=DAY["to"], **kwargs):
        return self.storage.ingest_batch(
            account["accountId"], source, rows,
            expected_revision=self.storage.sync_state(account["accountId"], source)["revision"],
            expected_account_revision=account["revision"], as_of=as_of, **kwargs
        )

    def test_imported_golden_preserves_booked_and_closed_totals(self):
        first, second = import_fixture(self.storage, FIXTURES / "mt5-hercules-v1.json")
        report = overview(self.storage, first["accountId"], DAY["from"], DAY["to"])
        self.assertEqual(report["realizedNet"], "94.75")
        self.assertEqual(report["closedNet"], "94.75")
        self.assertEqual((report["closedCount"], report["openCount"], report["winRate"]), (2, 1, "0.5"))
        self.assertEqual([row["net"] for row in report["cashMovements"]], ["500.00", "-50.00"])
        self.assertEqual([row["key"] for row in report["breakdowns"]["session"]], ["20-london", "30-new-york"])
        self.assertTrue(report["source"]["completeForScope"])
        self.assertNotIn("tradingScore", report)
        self.assertGreater(float(report["maxDrawdown"]), 0)
        self.assertEqual(report["series"][-1]["cumulativeNet"], "94.75")
        patterns = report["positionPatterns"]
        self.assertEqual([row["count"] for row in patterns["holdingTime"]], [0, 0, 2, 0])
        self.assertEqual([row["count"] for row in patterns["pnl"]], [0, 1, 1, 0])
        self.assertEqual([row["net"] for row in patterns["sizeVsPnl"]], ["0", "0", "-101.00", "195.75"])
        self.assertEqual(
            (patterns["best"][0]["positionId"], patterns["best"][0]["peakLots"], patterns["worst"][0]["positionId"]),
            ("9007199254741001", "1.00", "9007199254741002"),
        )
        self.assertEqual(patterns["dailyConsistency"], {
            "activeDays": 1, "positiveDays": 1, "negativeDays": 0, "flatDays": 0, "unknownDays": 0,
            "positiveDayRate": "1",
            "days": [{"day": "2026-01-13", "net": "94.75", "count": 2, "knownCount": 2}],
        })
        self.assertEqual(overview(self.storage, second["accountId"])["realizedNet"], "0")
        first_cutoff = "2026-01-13T09:30:00.000Z"
        before_close = overview(self.storage, first["accountId"], DAY["from"], first_cutoff)
        self.assertEqual(before_close["realizedNet"], "398.50")
        self.assertEqual(before_close["closedCount"], 0)
        self.assertEqual(before_close["openCount"], 1)
        each = compare(self.storage, [first["accountId"], second["accountId"]], DAY["from"], DAY["to"])
        self.assertEqual([row["realizedNet"] for row in each], ["94.75", "0"])
        self.assertEqual([row["normalizedReturn"] for row in each], [None, None])

    def test_position_pattern_boundaries_and_evidence(self):
        account = self.storage.save_account("Verified", "103", "USD")
        cases = [
            ("1", "10:14:59.999", "0.24", "-200.01"),
            ("2", "10:15:00.000", "0.25", "-200"),
            ("3", "11:00:00.000", "0.50", "0"),
            ("4", "14:00:00.000", "1.00", "200"),
            ("5", "14:00:00.001", "2.00", "1"),
        ]
        rows = [
            row for position_id, closed, lots, net in cases for row in (
                deal(position_id + "0", position_id, "2026-01-13T10:00:00.000Z", volume=lots),
                deal(position_id + "1", position_id, f"2026-01-13T{closed}Z", side=1, entry=1, volume=lots, profit=net),
            )
        ]
        self.publish(account, "deals", rows, covered_ranges=[DAY])
        result = overview(self.storage, account["accountId"])["positionPatterns"]
        self.assertEqual([item["positionIds"] for item in result["holdingTime"]], [["1"], ["2"], ["3", "4"], ["5"]])
        self.assertEqual([item["positionIds"] for item in result["pnl"]], [["1"], ["2"], ["3", "5"], ["4"]])
        self.assertEqual([item["count"] for item in result["sizeVsPnl"]], [1, 1, 1, 2])
        self.assertEqual([item["net"] for item in result["sizeVsPnl"]], ["-200.01", "-200", "0", "201"])
        self.assertEqual((result["best"][0]["positionId"], result["worst"][0]["positionId"]), ("4", "1"))

        rows[-1]["data"]["commission"] = None
        self.publish(account, "deals", [rows[-1]], covered_ranges=[DAY])
        result = overview(self.storage, account["accountId"])["positionPatterns"]
        self.assertEqual(result["coverage"], {
            "holdingTime": "available", "pnl": "partial", "sizeVsPnl": "partial", "dailyConsistency": "unavailable",
        })
        self.assertEqual((result["sizeVsPnl"][-1]["count"], result["sizeVsPnl"][-1]["knownCount"]), (2, 1))
        self.assertEqual(result["dailyConsistency"]["unknownDays"], 1)
        self.assertIsNone(result["dailyConsistency"]["positiveDayRate"])

    def test_reports_use_default_sessions_until_a_list_is_saved(self):
        account = self.storage.save_account("Verified", "103", "USD")
        account_id = account["accountId"]
        self.publish(account, "deals", [
            deal("1", "10", "2026-01-13T07:30:00Z"),
            deal("2", "10", "2026-01-13T09:30:00Z", entry=1, side=1, profit="3"),
            deal("3", "11", "2026-07-14T07:30:00Z"),
            deal("4", "11", "2026-07-14T09:30:00Z", entry=1, side=1, profit="3"),
        ], as_of="2026-07-15T00:00:00Z", covered_ranges=[
            { "from": DAY["from"], "to": "2026-07-15T00:00:00Z" },
        ])
        self.assertEqual([row["sessionLabel"] for row in positions(self.storage, account_id)], ["Tokyo", "London"])
        self.assertEqual(
            {row["label"] for row in overview(self.storage, account_id)["breakdowns"]["session"]},
            {"Tokyo", "London"},
        )
        self.publish(account, "sessions", [], snapshot=True)
        self.assertEqual([row["sessionLabel"] for row in positions(self.storage, account_id)], ["Outside session"] * 2)

    def test_netting_reversal_reconciles_one_stable_lifecycle(self):
        fixture = json.loads((FIXTURES / "mt5-netting-reversal-v1.json").read_text())
        witness = json.loads((FIXTURES / "mt5-hercules-v1.json").read_text())
        identity = fixture["account"]
        account = self.storage.save_account(identity["server"], identity["login"], identity["currency"])
        self.publish(account, "deals", [
            {"id": row["ticket"], "at": datetime.fromtimestamp(int(row["time_msc"]) / 1000, timezone.utc).isoformat(), "data": row}
            for row in fixture["deals"]
        ], covered_ranges=[DAY])
        self.publish(account, "sessions", [
            {"id": row["id"], "data": row} for row in witness["settings"]["sessions"]
        ], snapshot=True)
        row, = positions(self.storage, account["accountId"])
        expected = fixture["expected"]
        self.assertEqual(row["positionId"], expected["stablePositionId"])
        self.assertEqual(row["netRealized"], expected["netRealized"])
        self.assertEqual(row["openedAt"], expected["openedAt"])
        self.assertEqual(row["closedAt"], expected["flatClose"]["closedAt"])
        self.assertEqual(row["state"], "closed")
        self.assertEqual(row["side"], "buy")
        self.assertEqual(row["sessionId"], expected["sessionId"])
        self.assertEqual(row["events"][1]["signedLots"], expected["reversal"]["signedAfter"])
        self.assertEqual(row["events"][1]["openPrice"], "110.00")

    def test_close_by_uses_each_position_own_booking(self):
        account = self.storage.save_account("Verified", "101", "USD")
        opened, closed = "2026-01-13T11:00:00Z", "2026-01-13T12:00:00Z"
        self.publish(account, "deals", [
            deal("10", "1", opened), deal("2", "2", opened, side=1),
            deal("20", "1", closed, side=1, entry=3, profit="19", commission="-1"),
            deal("3", "2", closed, entry=3),
        ], covered_ranges=[DAY])
        result = positions(self.storage, account["accountId"])
        self.assertEqual([(row["state"], row["netRealized"]) for row in result], [("closed", "18"), ("closed", "0")])
        report = overview(self.storage, account["accountId"])
        self.assertEqual((report["closedCount"], report["flatCount"], report["closedNet"]), (2, 1, "18"))
        self.assertEqual(report["realizedNet"], "18")

    def test_opening_missing_and_partial_scope_do_not_claim_zero(self):
        account = self.storage.save_account("Verified", "102", "USD")
        before = overview(self.storage, account["accountId"], DAY["from"], DAY["to"])
        self.assertIsNone(before["realizedNet"])
        self.assertIsNone(before["closedCount"])
        self.assertEqual(set(before["positionPatterns"]["coverage"].values()), {"unavailable"})
        close_at = "2026-01-13T12:05:00.123Z"
        self.publish(account, "deals", [deal("1", "1", close_at, side=1, entry=1, profit="8")], covered_ranges=[DAY])
        row, = positions(self.storage, account["accountId"])
        self.assertEqual(row["state"], "unknown")
        self.assertIsNone(row["netRealized"])
        self.assertIsNone(row["openedAt"])
        report = overview(self.storage, account["accountId"], "2026-01-12T00:00:00Z", DAY["to"])
        self.assertEqual(report["state"], "partial")
        self.assertFalse(report["source"]["completeForScope"])
        self.assertEqual(report["realizedNet"], "8")

    def test_session_overlap_tie_overnight_and_dst_unknown(self):
        utc = {"timezone": "UTC"}
        sessions = [
            {"id": "b", "start": "08:00", "end": "10:00", **utc},
            {"id": "a", "start": "08:00", "end": "10:00", **utc},
            {"id": "earlier", "start": "07:00", "end": "10:00", **utc},
            {"id": "night", "start": "22:00", "end": "02:00", **utc},
        ]
        self.assertEqual(assign_session("2026-01-13T08:00:00Z", sessions)[0], "a")
        self.assertEqual(assign_session("2026-01-13T10:00:00Z", sessions), (None, "Outside session"))
        self.assertEqual(assign_session("2026-01-13T01:59:59Z", sessions)[0], "night")
        fold = [{"id": "fold", "start": "01:30", "end": "03:00", "timezone": "America/New_York"}]
        self.assertEqual(assign_session("2026-11-01T06:45:00Z", fold), (None, "Session unavailable"))

    def test_stale_live_row_does_not_override_confirmed_later_close(self):
        account = self.storage.save_account("Verified", "105", "USD")
        live_at = "2026-01-13T11:30:00.000Z"
        self.publish(account, "livePositions", [{"id": "4", "at": live_at, "data": {
            "identifier": "4", "ticket": "5", "type": 0, "volume": "1", "profit": "11",
        }}], as_of=live_at, snapshot=True)
        self.publish(account, "deals", [
            deal("7", "4", "2026-01-13T11:00:00Z"),
            deal("8", "4", "2026-01-13T12:00:00Z", side=1, entry=1, profit="12"),
        ], covered_ranges=[DAY])
        row, = positions(self.storage, account["accountId"])
        self.assertEqual(row["state"], "closed")
        self.assertEqual(row["netRealized"], "12")
