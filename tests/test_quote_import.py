from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from hercules_analytics import quote_paths, reports
from hercules_analytics.api import AnalyticsApi
from hercules_analytics.ingestion import import_fixture
from hercules_analytics.storage import Storage


class FakeConnections:
    def __init__(self):
        self.calls = []

    def refresh_ticks(self, account_id, symbol, start, end, *, force=False):
        self.calls.append((symbol, start, end, force))
        return {"status": "partial", "reasonCode": "tickCoverageUnknown"}


class QuoteImportTest(TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.storage = Storage(Path(folder.name) / "analytics.sqlite3")
        root = Path(__file__).resolve().parents[1]
        self.account = import_fixture(self.storage, root / "fixtures" / "mt5-hercules-v1.json")[0]["accountId"]
        self.position = next(row for row in reports.positions(self.storage, self.account) if row["closedAt"] and row["symbol"])

    def test_window_is_the_hold_plus_a_minute_either_side(self):
        symbol, start, end = quote_paths.quote_window(self.storage, self.account, self.position["positionId"])
        opened = datetime.fromisoformat(self.position["openedAt"])
        closed = datetime.fromisoformat(self.position["closedAt"])
        self.assertEqual((symbol, start, end), (self.position["symbol"], opened - timedelta(minutes=1), closed + timedelta(minutes=1)))

    def test_a_hold_over_a_day_keeps_its_full_window(self):
        opened = datetime.fromisoformat(self.position["openedAt"])
        closed = opened + timedelta(hours=39)
        position = {**self.position, "closedAt": closed.isoformat()}
        with patch.object(reports, "positions", return_value=[position]):
            _, start, end = quote_paths.quote_window(self.storage, self.account, self.position["positionId"])
        self.assertEqual((start, end), (opened - timedelta(minutes=1), closed + timedelta(minutes=1)))

    def test_route_imports_once_then_skips_until_forced(self):
        fake = FakeConnections()
        api = AnalyticsApi(self.storage, connections=fake)
        path = f'/api/accounts/{self.account}/positions/{self.position["positionId"]}/quotes/import'
        symbol, start, end = quote_paths.quote_window(self.storage, self.account, self.position["positionId"])
        self.assertEqual(api("POST", path, {}, {})[1]["attempted"], False)
        self.assertEqual(len(fake.calls), 1)
        middle = start + (end - start) / 2
        def span(left, right):
            return {"from": left.isoformat(), "to": right.isoformat()}

        # Successful batches cover adjacent parts. A gap from an earlier failed attempt must not count.
        self.storage.ingest_batch(self.account, f"ticks:{symbol}", [], expected_revision=self.storage.sync_state(self.account, f"ticks:{symbol}")["revision"],
                                  expected_account_revision=self.storage.get_account(self.account)["revision"], as_of=end.isoformat(), status="partial",
                                  covered_ranges=[span(start, middle)], gaps=[span(middle, end)],
                                  cursor=None, snapshot=False, reason_code="tickCoverageUnknown")
        self.assertFalse(api("POST", path, {}, {})[1]["windowRead"])
        self.storage.ingest_batch(self.account, f"ticks:{symbol}", [], expected_revision=self.storage.sync_state(self.account, f"ticks:{symbol}")["revision"],
                                  expected_account_revision=self.storage.get_account(self.account)["revision"], as_of=end.isoformat(), status="partial",
                                  covered_ranges=[span(start, middle), span(middle, end)], gaps=[], cursor=None, snapshot=False, reason_code="tickCoverageUnknown")
        result = api("POST", path, {}, {})[1]
        self.assertTrue(result["attempted"])
        self.assertTrue(result["windowRead"])
        self.assertEqual(len(fake.calls), 2)
        api("POST", path, {}, {"force": True})
        self.assertEqual(len(fake.calls), 3)
        self.assertTrue(fake.calls[-1][-1])

    def test_fixture_workspace_cannot_import(self):
        api = AnalyticsApi(self.storage, fixture=True)
        path = f'/api/accounts/{self.account}/positions/{self.position["positionId"]}/quotes/import'
        self.assertEqual(api("POST", path, {}, {})[0], 409)
