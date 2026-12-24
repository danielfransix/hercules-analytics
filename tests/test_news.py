from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from hercules_analytics.ingestion import import_fixture
from hercules_analytics.news import LocalCatalog, dispatch
from hercules_analytics.storage import Storage


POSITION = "9007199254741002"
DEFAULT_WINDOW = {"kind": "positions", "recordId": POSITION}
NOW = datetime(2026, 1, 13, 17, tzinfo=timezone.utc)
FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "mt5-hercules-v1.json"


class NewsCheckTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.storage = Storage(self.root / "case.sqlite3")
        self.account, self.other = import_fixture(self.storage, FIXTURE)

    def catalog(self, articles=None, *, start="2026-01-13T14:00:00Z", end="2026-01-13T16:00:00Z"):
        path = self.root / "articles.json"
        path.write_text(json.dumps({
            "schemaVersion": 1, "coverage": {"from": start, "to": end}, "articles": articles or [],
        }), encoding="utf-8")
        return LocalCatalog(path)

    def request(self, method="POST", tail=(), payload=None, provider=None, account=None, now=NOW):
        status, response = dispatch(
            self.storage, account or self.account, "news", tail, method,
            DEFAULT_WINDOW if payload is None else payload, allow_catalog=False, provider=provider, now=now,
        )
        self.assertEqual(status, 200)
        return response

    def test_close_anchor_canonical_time_and_separate_publication(self):
        provider = self.catalog([
            {
                "title": "Release happened during hold", "symbol": "unused", "symbols": ["XAUUSD.synthetic"],
                "url": "https://news.example/releases/1", "occurredAt": "2026-01-13T14:45:00Z",
                "publishedAt": "2026-01-13T16:30:00Z",
            },
            {
                "title": "Publication known", "symbols": ["XAUUSD.synthetic"], "url": "https://news.example/articles/2",
                "publishedAt": "2026-01-13T15:05:00Z",
            },
            {
                "title": "Occurrence outside window", "symbols": ["XAUUSD.synthetic"], "url": "https://news.example/articles/3",
                "occurredAt": "2026-01-13T14:00:00Z", "publishedAt": "2026-01-13T15:00:00Z",
            },
        ])
        job = self.request(provider=provider, payload={**DEFAULT_WINDOW, "anchor": "2026-02-01T00:00:00Z"})
        self.assertEqual(job["status"], "completed")
        self.assertEqual(job["request"]["anchor"], "2026-01-13T15:00:00.106Z")
        self.assertEqual(job["request"]["from"], "2026-01-13T14:30:00.106Z")
        self.assertEqual(job["result"]["searchedThrough"], "2026-01-13T15:30:00.106Z")
        self.assertEqual(
            [(row["title"], row["matchedBy"]) for row in job["result"]["articles"]],
            [("Publication known", "publication"), ("Release happened during hold", "occurrence")],
        )
        self.assertIsNone(job["result"]["articles"][0]["occurredAt"])
        self.assertEqual(job["result"]["articles"][1]["publishedAt"], "2026-01-13T16:30:00.000Z")

    def test_get_and_repeated_post_do_not_replay_but_retry_is_explicit(self):
        provider = self.catalog()
        with patch.object(provider, "search", wraps=provider.search) as search:
            initial = self.request(provider=provider)
            tail = (initial["jobId"],)
            self.assertEqual(self.request("GET", tail, provider=provider), initial)
            self.assertEqual(self.request(provider=provider), initial)
            self.assertEqual(search.call_count, 1)
            retried = self.request(tail=(*tail, "retry"), payload={}, provider=provider)
            self.assertEqual(search.call_count, 2)
            self.assertEqual(retried["jobId"], initial["jobId"])
            self.assertGreater(retried["revision"], initial["revision"])
            with self.assertRaises(KeyError):
                self.request("GET", tail, account=self.other, provider=provider)

    def test_missing_source_can_be_retried_without_exposing_path(self):
        with patch.dict("os.environ", {"HERCULES_ANALYTICS_NEWS_CATALOG": str(self.root / "private-absent.json")}):
            first = self.request()
        self.assertEqual((first["status"], first["reasonCode"]), ("failed", "sourceNotConfigured"))
        self.assertIsNone(first["result"])
        invalid = self.request(tail=(first["jobId"], "retry"), provider=LocalCatalog(self.root / "sensitive-path.json"))
        self.assertEqual((invalid["status"], invalid["reasonCode"]), ("failed", "sourceUnavailable"))
        self.assertNotIn("sensitive-path", json.dumps(invalid))
        recovered = self.request(tail=(first["jobId"], "retry"), provider=self.catalog())
        self.assertEqual((recovered["status"], recovered["result"]["articles"]), ("completed", []))

    def test_partial_coverage_and_unsafe_links_remain_distinct_from_complete_empty(self):
        provider = self.catalog([
            {"title": "Credentials in URL", "symbols": ["XAUUSD.synthetic"], "url": "https://u:p@news.example/bad",
             "occurredAt": "2026-01-13T15:01:00Z"},
            {"title": "JavaScript URL", "symbols": ["XAUUSD.synthetic"], "url": "javascript:alert(1)",
             "publishedAt": "2026-01-13T15:02:00Z"},
        ], start="2026-01-13T14:00:00Z", end="2026-01-13T15:10:00Z")
        job = self.request(provider=provider, now=datetime(2026, 1, 13, 15, 4, tzinfo=timezone.utc))
        self.assertEqual((job["status"], job["reasonCode"]), ("partial", "coverageIncomplete"))
        self.assertEqual(job["result"]["articles"], [])
        self.assertEqual(job["result"]["searchedThrough"], "2026-01-13T15:04:00.000Z")

    def test_rejects_invalid_windows_and_cross_account_anchor(self):
        for values in ({"beforeMinutes": -1}, {"afterMinutes": 1441}, {"beforeMinutes": True},
                       {"beforeMinutes": 0, "afterMinutes": 0}, {"recordId": "01"}):
            with self.subTest(values=values), self.assertRaises(ValueError):
                self.request(payload={**DEFAULT_WINDOW, **values})
        with self.assertRaises(KeyError):
            self.request(account=self.other)

    def test_order_terminal_anchor_and_interrupted_run_do_not_start_on_navigation(self):
        order = self.storage.records(self.account["accountId"], "orders")[0]
        provider = self.catalog(start="2026-01-12T00:00:00Z", end="2026-01-14T00:00:00Z")
        job = self.request(payload={"kind": "orders", "recordId": order["id"]}, provider=provider)
        self.assertEqual(job["request"]["anchor"], order["at"])
        running = self.storage.update_job(
            self.account["accountId"], job["jobId"], expected_revision=job["revision"], status="running",
        )
        later = datetime.fromisoformat(running["updatedAt"]) + timedelta(minutes=2)
        with patch.object(provider, "search", wraps=provider.search) as search:
            snapshot = self.request("GET", (job["jobId"],), provider=provider, now=later)
            self.assertEqual((snapshot["status"], snapshot["reasonCode"]), ("failed", "interrupted"))
            self.assertEqual(search.call_count, 0)
            retried = self.request(tail=(job["jobId"], "retry"), provider=provider, now=later)
            self.assertEqual((retried["status"], search.call_count), ("completed", 1))
