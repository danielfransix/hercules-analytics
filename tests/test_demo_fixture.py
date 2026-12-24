from decimal import Decimal
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from fixtures.generate_demo import make_demo
from hercules_analytics.api import AnalyticsApi
from hercules_analytics.ingestion import import_fixture
from hercules_analytics.reports import compare, overview
from hercules_analytics.storage import Storage


class DemoFixtureTest(TestCase):
    def test_varied_accounts_preserve_history_scope_and_snapshot_values(self):
        demo = make_demo()
        with TemporaryDirectory() as directory:
            root = Path(directory)
            packed = root / "demo.json"
            packed.write_text(json.dumps(demo), encoding="utf-8")
            storage = Storage(root / "catalog.sqlite3")
            accounts = import_fixture(storage, packed)
            self.assertEqual([account["currency"] for account in accounts], ["USD", "EUR", "GBP", "USD"])
            self.assertGreater(len(accounts[-1]["label"]), 45)

            for account, fixture in zip(accounts, demo["accounts"]):
                account_id = account["accountId"]
                start, end = fixture["range"]["from"], fixture["range"]["to"]
                report = overview(storage, account_id, start, end)
                self.assertGreaterEqual(report["closedCount"], 250)
                self.assertEqual(report["openCount"], 5)
                self.assertEqual(report["equity"], fixture["accountSnapshots"][-1]["equity"])
                self.assertTrue(report["source"]["completeForScope"])
                notes = storage.notes(account_id)
                self.assertEqual(len(notes), len(fixture["journalNotes"]))
                self.assertEqual(notes[0]["entryKey"], "2026-12-16@UTC")
                self.assertIn("Session review", json.loads(notes[0]["content"])["markdown"])
                self.assertEqual(sum(note["entryKind"] == "position" for note in notes), 4)

            full = demo["settings"]["range"]
            comparison = compare(storage, [row["accountId"] for row in accounts], full["from"], full["to"])
            opening, closing = (Decimal(row["equity"]) for row in demo["accounts"][0]["accountSnapshots"])
            self.assertEqual(Decimal(comparison[0]["normalizedReturn"]), (closing - opening) / opening)
            self.assertFalse(comparison[-1]["source"]["completeForScope"])
            self.assertIsNone(comparison[-1]["normalizedReturn"])

            api = AnalyticsApi(storage, fixture=True)
            atlas = f"/api/accounts/{accounts[0]['accountId']}"
            status, analysis = api("GET", atlas + "/loss-analysis", {}, None)
            self.assertEqual(status, 200)
            self.assertEqual(sum(len(ids) for ids in analysis["cohorts"].values()), 265)
            for group in ("giveback", "timeInProfit"):
                buckets = analysis[group]
                self.assertEqual(sum(len(row["positionIds"]) for row in buckets), 92)
                band = next(row for row in buckets if row["positionIds"])
                status, filtered = api("GET", atlas + "/activity", {
                    "tab": ["closed"], "cohort": [group + ":" + band["key"]], "limit": ["250"],
                }, None)
                self.assertEqual(status, 200)
                self.assertEqual(filtered["count"], len(band["positionIds"]))
                self.assertEqual({row["positionId"] for row in filtered["rows"]}, set(band["positionIds"]))
            for category in ("brokerRejection", "policyRejection", "connectionError", "dataUnavailable"):
                status, page = api("GET", atlas + "/runs", {"errorType": [category]}, None)
                self.assertEqual(status, 200)
                self.assertTrue(page["rows"])
                self.assertTrue(all(category in row["errorTypes"] for row in page["rows"]))
