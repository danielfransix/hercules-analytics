from decimal import Decimal
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase

from hercules_analytics.__main__ import make_server
from hercules_analytics.api import AnalyticsApi
from hercules_analytics.ingestion import import_fixture
from hercules_analytics.storage import Storage


class FixtureWorkflowTest(TestCase):
    def test_scoped_review_note_and_runs(self):
        root = Path(__file__).resolve().parents[1]
        with TemporaryDirectory() as directory:
            target = Path(directory)
            (target / "index.html").write_text("shell", encoding="utf-8")
            storage = Storage(target / "analytics.sqlite3")
            top, other = import_fixture(storage, root / "fixtures" / "mt5-hercules-v1.json")
            with make_server(target, 0, api=AnalyticsApi(storage, fixture=True)) as server:
                thread = Thread(target=server.serve_forever)
                thread.start()
                try:
                    self.exercise(server.server_port, top, other)
                finally:
                    server.shutdown()
                    thread.join()

    def exercise(self, port, top, other):
        host = f"127.0.0.1:{port}"
        connection = HTTPConnection("127.0.0.1", port, timeout=5)
        token = None

        def request(method, path, body=None, expected=200):
            headers = {}
            if body is not None:
                headers = {
                    "Origin": "http://" + host,
                    "X-Local-Session": token,
                    "Content-Type": "application/json",
                }
            connection.request(method, path, json.dumps(body) if body is not None else None, headers)
            response = connection.getresponse()
            raw = response.read()
            self.assertEqual(response.status, expected, raw)
            return json.loads(raw)

        account = f'/api/accounts/{top["accountId"]}'
        separate = f'/api/accounts/{other["accountId"]}'
        try:
            token = request("GET", "/api/session")["token"]
            summary = request("GET", account + "/overview")
            self.assertEqual(summary["realizedNet"], "94.75")
            cohorts = request("GET", account + "/loss-cohorts")
            loss = cohorts["previouslyInProfit"][0]
            activity = request("GET", account + "/activity?cohort=previouslyInProfit")
            self.assertEqual([row["positionId"] for row in activity["rows"]], [loss])
            position = account + "/positions/" + loss
            self.assertEqual(request("GET", position)["netRealized"], "-101.00")
            quote = request("GET", position + "/quotes?afterMinutes=30")
            self.assertEqual(Decimal(quote["observedPeak"]), Decimal("99.50"))
            self.assertIsNone(quote["timeInProfitSeconds"])
            self.assertEqual(quote["coverage"], "partial")
            request("GET", separate + "/positions/" + loss, expected=404)

            entry = account + "/notes/position/" + loss
            draft = request("PUT", entry + "/draft", {"content": {"markdown": "Reconciled"}, "revision": 0, "draftRevision": 0})
            saved = request("PUT", entry, {"content": {"markdown": "Reconciled"}, "revision": draft["revision"], "draftRevision": draft["draftRevision"]})
            self.assertEqual(json.loads(saved["content"])["markdown"], "Reconciled")
            self.assertIsNone(request("GET", separate + "/notes/position/" + loss)["content"])

            runs = request("GET", account + "/runs")
            self.assertTrue(runs["connected"])
            run_id = runs["rows"][0]["runId"]
            detail = request("GET", account + "/runs/" + run_id)
            self.assertTrue(any(link["available"] for link in detail["brokerLinks"]))
            self.assertEqual(detail["configStatus"], "unavailable")
            self.assertFalse(request("GET", separate + "/runs")["connected"])
            request("POST", account + "/runs/source", {"path": "execution.sqlite3"}, expected=409)
            request("POST", account + "/runs/refresh", {}, expected=409)

            news_request = {"kind": "positions", "recordId": loss, "beforeMinutes": 15, "afterMinutes": 60}
            first_news = request("POST", account + "/news", news_request)
            second_news = request("POST", account + "/news", news_request)
            self.assertEqual(first_news["jobId"], second_news["jobId"])
            news = request("GET", account + "/news/" + first_news["jobId"])
            self.assertEqual(news["status"], "failed")
            self.assertEqual(news["reasonCode"], "sourceNotConfigured")
        finally:
            connection.close()
