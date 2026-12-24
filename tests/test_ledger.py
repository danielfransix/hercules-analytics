from contextlib import closing
import json
from hashlib import sha256
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from hercules_analytics import ledger
from hercules_analytics.ledger import dispatch
from hercules_analytics.storage import Storage


STAMP = "2026-01-13T18:00:00Z"
DEAL = "9007199254740993"


class LedgerTest(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.storage = Storage(self.root / "analytics.sqlite3")
        self.account = self.storage.save_account("Test Server", "564", "USD")
        self.other = self.storage.save_account("Other Server", "564", "USD")
        digest = sha256(b'["Test Server",564]').hexdigest()
        self.source = self.root / "hercules" / "accounts" / digest / "execution.sqlite3"
        self.source.parent.mkdir(parents=True)

    def create_ledger(self, filename=None, *, create_events=True):
        filename = filename or self.source
        db = sqlite3.connect(filename)
        try:
            if create_events:
                db.execute("CREATE TABLE events(sequence INTEGER PRIMARY KEY, kind TEXT, data TEXT, created TEXT)")
                db.execute("INSERT INTO events VALUES(1, 'cycle_completed', ?, ?)", (json.dumps({
                    "success": True,
                    "symbol_results": {"XAUUSD": {"success": True, "new_positions": [{
                        "status": "filled", "deal": int(DEAL), "retcode": 10009,
                        "request": {"password": "never-export-this", "position": 876},
                        "broker_result": {"deal": int(DEAL)},
                    }], "market_analysis": "never-export-this"}},
                }), STAMP))
            else:
                db.execute("CREATE TABLE unrelated(data TEXT)")
            db.commit()
        finally:
            db.close()

    def route(self, method="GET", tail=(), payload=None, account=None, query=None):
        return dispatch(self.storage, account or self.account, "runs", list(tail), method, payload, query or {})

    def test_live_poll_does_not_write_during_a_source_change(self):
        self.create_ledger()
        status, result = self.route("POST", ["source"], {"path": str(self.source)})
        self.assertEqual(status, 200)
        with ledger._SOURCE_WRITE_LOCK, patch.object(ledger, "_refresh") as refresh:
            status, pending = self.route("POST", ["refresh"], {"live": True})
        self.assertEqual((status, pending["state"]["revision"]), (200, result["state"]["revision"]))
        refresh.assert_not_called()

    def append_events(self, *events):
        with closing(sqlite3.connect(self.source)) as db, db:
            db.executemany("INSERT INTO events(kind, data, created) VALUES (?, ?, ?)", (
                (kind, json.dumps(payload), at) for kind, payload, at in events
            ))

    def test_live_run_keeps_one_link_and_timed_evidence_as_progress_arrives(self):
        self.create_ledger()
        token = "f" * 32
        progress = {"run_id": token, "symbol": "XAUUSD"}
        config = {"version": "a" * 64, "values": {"MAX_TOKENS": 100}}
        self.append_events(("cycle_started", {**progress, "symbols": ["XAUUSD"], "config_snapshot": config}, STAMP))
        with patch.object(ledger, "_now", return_value="2026-01-13T18:00:01Z"):
            self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
            [started] = self.route(query={"status": ["running"]})[1]["rows"]
            run_id = started["runId"]
            self.assertTrue(run_id.endswith(token))
            self.assertEqual(started["startedAt"], "2026-01-13T18:00:00.000Z")
            self.assertEqual(started["eventCount"], 1)

        self.append_events(
            ("decision_validated", {**progress, "decision": "never-export-this"}, "2026-01-13T18:00:02Z"),
            ("broker_response", {**progress, "run_id": "c" * 32}, "2026-01-13T18:00:03Z"),
            ("cycle_heartbeat", progress, "2026-01-13T18:00:15Z"),
        )
        with patch.object(ledger, "_now", return_value="2026-01-13T18:00:16Z"):
            updated = self.route("POST", ["refresh"], {"live": True})[1]["state"]
            idle = self.route("POST", ["refresh"], {"live": True})[1]["state"]
            self.assertEqual(updated["revision"], idle["revision"])
            detail = self.route(tail=[run_id])[1]
            self.assertTrue(detail["tracking"])
            self.assertEqual(detail["counts"]["proposals"], 1)
            self.assertEqual(detail["counts"]["responses"], 0)
            self.assertEqual(detail["lastActivityAt"], "2026-01-13T18:00:15.000Z")
            self.assertEqual([event["kind"] for event in detail["timeline"]], ["cycle_started", "decision_validated"])
            self.assertEqual(detail["timeline"][-1]["sequence"], 3)
            self.assertNotIn("never-export-this", json.dumps(detail))

        self.append_events(("cycle_completed", {**progress, "success": True, "config_snapshot": config}, "2026-01-13T18:00:20Z"))
        with patch.object(ledger, "_now", return_value="2026-01-13T18:00:21Z"):
            self.assertEqual(self.route("POST", ["refresh"], {"live": True})[0], 200)
        detail = self.route(tail=[run_id])[1]
        self.assertFalse(detail["tracking"])
        self.assertEqual(detail["status"], "completed")
        self.assertEqual(detail["startedAt"], started["startedAt"])
        self.assertEqual(detail["recordedAt"], "2026-01-13T18:00:20.000Z")
        self.assertEqual(detail["counts"]["proposals"], 1)
        self.assertEqual(detail["configSnapshot"], config["values"])
        self.assertEqual(detail["timeline"][-1]["kind"], "cycle_completed")
        self.assertEqual(len(self.route()[1]["rows"]), 2)

    def test_live_refresh_marks_missing_heartbeats_and_explicit_interruptions(self):
        self.create_ledger()
        first, second = {"run_id": "a" * 32}, {"run_id": "b" * 32}
        self.append_events(("cycle_started", first, STAMP))
        with patch.object(ledger, "_now", return_value="2026-01-13T18:00:01Z"):
            self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
        self.append_events(("cycle_heartbeat", first, "2026-01-13T18:00:15Z"))
        with patch.object(ledger, "_now", return_value="2026-01-13T18:01:44Z"):
            running = self.route("POST", ["refresh"], {"live": True})[1]["state"]
            self.assertEqual(len(self.route(query={"status": ["running"]})[1]["rows"]), 1)
        with patch.object(ledger, "_now", return_value="2026-01-13T18:01:45Z"):
            expired = self.route("POST", ["refresh"], {"live": True})[1]["state"]
            self.assertGreater(expired["revision"], running["revision"])
            self.assertEqual(self.route("POST", ["refresh"], {"live": True})[1]["state"]["revision"], expired["revision"])
            [timed_out] = self.route(query={"status": ["interrupted"]})[1]["rows"]
            self.assertTrue(self.route(tail=[timed_out["runId"]])[1]["tracking"])
        self.append_events(
            ("cycle_started", second, "2026-01-13T18:02:00Z"),
            ("cycle_interrupted", second, "2026-01-13T18:02:01Z"),
        )
        with patch.object(ledger, "_now", return_value="2026-01-13T18:02:02Z"), patch.object(ledger, "_MAX_ROWS", 1):
            self.assertEqual(self.route("POST", ["refresh"], {"live": True})[0], 200)
        interrupted = self.route(query={"status": ["interrupted"]})[1]["rows"]
        self.assertEqual(len(interrupted), 2)
        self.assertTrue(all(not self.route(tail=[run["runId"]])[1]["tracking"] for run in interrupted))
        self.assertEqual(len(self.route(query={"status": ["running"]})[1]["rows"]), 0)

    def test_a_folder_leads_to_the_ledger_of_the_account(self):
        self.create_ledger()
        folder = self.root / "tool"
        folder.mkdir()
        (folder / ".env").write_text(f"HERCULES_STATE_ROOT={self.root / 'hercules'}\n")
        status, _ = self.route("POST", ["source"], {"path": str(folder)})
        self.assertEqual(status, 200)
        self.assertEqual(self.route()[1]["connected"], True)
        self.assertEqual(self.route("POST", ["source"], {"path": str(folder)}, account=self.other), (422, {"error": "ledgerNotFound"}))

    def test_lists_the_ledgers_found_for_the_account_and_remembers_connected_folders(self):
        self.create_ledger()
        self.assertEqual(self.route(tail=["sources"])[1]["candidates"], [])
        self.route("POST", ["source"], {"path": str(self.source)})
        [found] = self.route(tail=["sources"])[1]["candidates"]
        self.assertEqual((found["path"], found["runCount"], found["current"]), (str(self.source.resolve()), 1, True))

    def test_reads_spaced_symbols_large_cycles_and_per_cycle_event_counts(self):
        self.create_ledger(create_events=False)
        symbol = "Volatility 10 (1s) Index.0"
        cycle = {"success": True, "symbol_results": {symbol: {"success": True, "market_analysis": "x" * 100_000}}}
        with closing(sqlite3.connect(self.source)) as db, db:
            db.execute("CREATE TABLE events(sequence INTEGER PRIMARY KEY, kind TEXT, data TEXT, created TEXT)")
            db.executemany("INSERT INTO events VALUES(?, ?, ?, ?)", [
                (1, "decision_validated", "{}", STAMP), (2, "broker_response", "{}", STAMP), (3, "broker_response", "{}", STAMP),
                (4, "cycle_completed", json.dumps(cycle), STAMP)])
        self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
        [run] = self.route()[1]["rows"]
        self.assertEqual((run["symbols"], run["counts"]["proposals"], run["counts"]["responses"]), ([symbol], 1, 2))

    def test_refresh_backfills_legacy_inference_without_changing_run_ids(self):
        self.create_ledger()
        with closing(sqlite3.connect(self.source)) as db, db:
            db.executemany("INSERT INTO events VALUES(?, ?, ?, ?)", [
                (2, "inference_started", '{"provider":"antigravity","model":"gemini-4-neon"}', STAMP),
                (3, "inference_started", '{"provider":"antigravity","model":"gemini-4-neon"}', STAMP),
                (4, "inference_started", '{"provider":"codex","model":"gpt-6.2-sol"}', STAMP),
                (5, "inference_started", '{"provider":"codex","model":[]}', STAMP),
                (6, "cycle_completed", '{"success":true}', STAMP),
                (7, "inference_started", '{"provider":"codex","model":"future/model"}', STAMP),
            ])
        account_id = self.account["accountId"]
        source_id = ledger._source_id(self.source.resolve())
        cached_id = f"{source_id}-6"
        self.storage.ingest_batch(account_id, "runsSource", [{
            "id": "config", "data": {"path": str(self.source), "sourceId": source_id},
        }], expected_revision=0, expected_account_revision=self.account["revision"], as_of=STAMP)
        self.storage.ingest_batch(account_id, "runs", [{
            "id": cached_id, "at": STAMP, "data": {"runId": cached_id, "sourceId": source_id},
        }], expected_revision=0, expected_account_revision=self.account["revision"], as_of=STAMP,
            cursor=f"{source_id}:7:0")

        self.assertEqual(self.route("POST", ["refresh"], {})[0], 200)
        detail = self.route(tail=[cached_id])[1]
        self.assertEqual(detail["configStatus"], "partial")
        self.assertEqual(detail["inferenceModels"], [
            {"provider": "antigravity", "model": "gemini-4-neon"}, {"provider": "codex", "model": "gpt-6.2-sol"},
        ])
        self.assertIsNone(detail["configSnapshot"])
        self.assertIsNone(detail["configChanges"])
        self.assertEqual(self.route(tail=[f"{source_id}-1"])[1]["inferenceModels"], [])

        with closing(sqlite3.connect(self.source)) as db, db:
            db.execute("INSERT INTO events VALUES(8, 'cycle_completed', ?, ?)", ('{"success":true}', STAMP))
        with patch.object(ledger, "_record", wraps=ledger._record) as parse:
            self.assertEqual(self.route("POST", ["refresh"], {})[0], 200)
            self.assertEqual(parse.call_count, 1)
        self.assertEqual(self.route(tail=[f"{source_id}-8"])[1]["inferenceModels"], [
            {"provider": "codex", "model": "future/model"},
        ])

    def test_snapshot_changes_compare_adjacent_cycles_across_refreshes(self):
        self.create_ledger()
        first = {"MAX_TOKENS": 100, "OLD_SETTING": None, "RISK": {"XAUUSD": 1}}
        second = {"MAX_TOKENS": 200, "NEW_SETTING": None, "RISK": {"XAUUSD": 1}}

        def add_cycle(sequence, values, version):
            data = {"success": True, "config_snapshot": {"version": version, "values": values}}
            with closing(sqlite3.connect(self.source)) as db, db:
                db.execute("INSERT INTO events VALUES(?, 'cycle_completed', ?, ?)", (sequence, json.dumps(data), STAMP))

        add_cycle(2, first, "a" * 64)
        self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
        source_id = self.route()[1]["rows"][0]["sourceId"]

        def detail(sequence):
            return self.route(tail=[f"{source_id}-{sequence}"])[1]

        self.assertIsNone(detail(2)["configChanges"])
        add_cycle(3, second, "b" * 64)
        add_cycle(4, second, "b" * 64)
        add_cycle(5, {"PROVIDERS": {"generic": {"apiKey": "never-export-this"}}}, "c" * 64)
        add_cycle(6, second, "b" * 64)
        with patch.object(ledger, "_MAX_ROWS", 1):
            self.assertEqual(self.route("POST", ["refresh"], {})[0], 200)
        changed = detail(3)
        self.assertEqual(changed["configVersion"], "b" * 64)
        self.assertEqual(changed["configStatus"], "recorded")
        self.assertEqual(changed["configSnapshot"], second)
        self.assertEqual(changed["configChanges"], {
            "MAX_TOKENS": {"before": 100, "after": 200}, "OLD_SETTING": {"before": None}, "NEW_SETTING": {"after": None},
        })
        self.assertEqual(detail(4)["configChanges"], {})
        self.assertIsNone(detail(5)["configSnapshot"])
        self.assertNotIn("never-export-this", json.dumps(self.storage.records(account_id=self.account["accountId"], source="runs")))
        self.assertIsNone(detail(6)["configChanges"])
        self.assertNotIn("configSnapshot", self.route()[1]["rows"][0])

    def test_never_accepts_an_account_from_another_ledger(self):
        self.create_ledger()
        before = self.source.read_bytes()
        status, response = self.route("POST", ["source"], {"path": str(self.source)}, account=self.other)
        self.assertEqual((status, response), (422, {"error": "ledgerAccountMismatch"}))
        self.assertEqual(self.source.read_bytes(), before)
        self.assertFalse(self.route(account=self.other)[1]["connected"])

    def test_read_only_details_are_sanitized_and_links_are_scoped(self):
        self.create_ledger()
        self.storage.ingest_batch(self.other["accountId"], "deals", [{"id": DEAL, "at": STAMP, "data": {}}],
                                  expected_revision=0, expected_account_revision=self.other["revision"], as_of=STAMP)
        before = self.source.read_bytes()
        self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
        status, listing = self.route()
        self.assertEqual(status, 200)
        self.assertTrue(listing["connected"])
        run = listing["rows"][0]
        self.assertEqual(run["brokerLinks"], [{"kind": "deal", "ticket": DEAL}])
        self.assertFalse(self.route(tail=[run["runId"]])[1]["brokerLinks"][0]["available"])
        self.assertEqual(self.route(query={"from": ["2026-01-14"], "tz": ["UTC"]})[1]["rows"], [])
        self.storage.ingest_batch(self.account["accountId"], "deals", [{"id": DEAL, "at": STAMP, "data": {}}],
                                  expected_revision=0, expected_account_revision=self.account["revision"], as_of=STAMP)
        status, detail = self.route(tail=[run["runId"]])
        self.assertEqual(status, 200)
        self.assertEqual(detail["configStatus"], "unavailable")
        self.assertEqual(detail["brokerLinks"], [{"kind": "deal", "ticket": DEAL, "available": True}])
        event = detail["timeline"][0]
        self.assertEqual(event["retcode"], 10009)
        self.assertEqual(event["brokerLinks"], detail["brokerLinks"])
        self.assertNotIn("request", event)
        self.assertNotIn("never-export-this", json.dumps(detail))
        self.assertEqual(self.source.read_bytes(), before)

    def test_replacement_preserves_cached_evidence_and_detach_hides_it(self):
        self.create_ledger()
        self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
        old_run = self.route()[1]["rows"][0]["runId"]
        replacement = self.source.with_suffix(".new")
        self.create_ledger(replacement)
        replacement.replace(self.source)
        self.assertEqual(self.route("POST", ["refresh"], {}), (422, {"error": "ledgerReplaced"}))
        listing = self.route()[1]
        self.assertEqual(listing["state"]["status"], "stale")
        self.assertEqual(listing["rows"][0]["runId"], old_run)
        self.assertEqual(self.route("DELETE", ["source"], {})[0], 200)
        self.assertEqual(self.route()[1]["state"]["status"], "notConnected")
        self.assertEqual(self.route(tail=[old_run])[0], 404)

    def test_import_backfills_beyond_old_limits_and_refreshes_only_new_sequences(self):
        self.create_ledger()
        with closing(sqlite3.connect(self.source)) as db, db:
            db.executemany("INSERT INTO events VALUES(?, 'cycle_completed', ?, ?)", [
                (index, '{"success": true}', STAMP) for index in range(20_000, 20_104)
            ])
            db.execute("INSERT INTO events VALUES(20050 + 1000, 'order_prepared', '{}', ?)", (STAMP,))
        status, result = self.route("POST", ["source"], {"path": str(self.source)})
        self.assertEqual((status, result["state"]["status"]), (200, "available"))
        rows = self.storage.records(self.account["accountId"], "runs")
        ids = {row["id"].rsplit("-", 1)[-1] for row in rows}
        self.assertEqual(ids, {"1", *(str(index) for index in range(20_000, 20_104))})

        with closing(sqlite3.connect(self.source)) as db, db:
            db.execute("INSERT INTO events VALUES(21051, 'cycle_completed', ?, ?)", ('{"success": false}', STAMP))
        with patch.object(ledger, "_record", wraps=ledger._record) as parse:
            status, result = self.route("POST", ["refresh"], {})
            self.assertEqual((status, result["state"]["status"]), (200, "available"))
            self.assertEqual(parse.call_count, 1)
        self.assertEqual(len(self.storage.records(self.account["accountId"], "runs")), 106)

    def test_invalid_ledger_row_keeps_coverage_partial_across_refreshes(self):
        self.create_ledger()
        with closing(sqlite3.connect(self.source)) as db, db:
            db.execute("INSERT INTO events VALUES(2, 'cycle_completed', ?, ?)", ("x" * 65537, STAMP))
        status, result = self.route("POST", ["source"], {"path": str(self.source)})
        self.assertEqual((status, result["state"]["status"]), (200, "partial"))
        self.assertEqual(len(self.storage.records(self.account["accountId"], "runs")), 1)
        status, result = self.route("POST", ["refresh"], {})
        self.assertEqual((status, result["state"]["status"]), (200, "partial"))

    def test_interrupted_refresh_resumes_after_last_published_batch(self):
        self.create_ledger()
        self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
        with closing(sqlite3.connect(self.source)) as db, db:
            db.executemany("INSERT INTO events VALUES(?, 'cycle_completed', ?, ?)", [
                (index, '{"success": true}', STAMP) for index in range(2, 106)
            ])
        read = ledger._read

        def interrupt(*args):
            with closing(read(*args)) as batches:
                yield next(batches)
                raise ledger.LedgerUnavailable("ledgerBusy")

        with patch.object(ledger, "_read", side_effect=interrupt):
            self.assertEqual(self.route("POST", ["refresh"], {}), (422, {"error": "ledgerBusy"}))
        self.assertEqual(len(self.storage.records(self.account["accountId"], "runs")), 101)
        with patch.object(ledger, "_record", wraps=ledger._record) as parse:
            status, result = self.route("POST", ["refresh"], {})
            self.assertEqual((status, result["state"]["status"]), (200, "available"))
            self.assertEqual(parse.call_count, 4)
        self.assertEqual(len(self.storage.records(self.account["accountId"], "runs")), 105)

    def test_foreign_schema_is_rejected_and_optional_fixture_remains_usable(self):
        self.create_ledger(create_events=False)
        self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)}),
                         (422, {"error": "ledgerSchemaUnsupported"}))
        self.storage.ingest_batch(self.account["accountId"], "runs", [{
            "id": "demo", "at": STAMP, "data": {
                "runId": "demo", "sourceId": "fixture", "recordedAt": STAMP, "status": "completed",
            },
        }], expected_revision=0, expected_account_revision=self.account["revision"], as_of=STAMP)
        self.assertTrue(self.route()[1]["connected"])
        self.assertEqual(self.route(tail=["demo"])[0], 200)

    def test_filters_use_structured_run_evidence_without_exporting_messages(self):
        self.create_ledger()
        extra = [
            {
                "success": False,
                "errors": ["misleading broker rejection prose"],
                "error_details": [
                    {"error_type": "connection_error", "message": "never-export-this"},
                    {"error_type": {"unexpected": "value"}},
                ],
            },
            {
                "success": True,
                "errors": [],
                "symbols_skipped": ["GBPUSD"],
                "symbol_results": {
                    "GBPUSD": {"success": True, "skipped": "outside_configured_periods"},
                    "EURUSD": {
                        "success": True,
                        "policy_rejections": [{"reason": "never-export-this"}],
                    },
                },
            },
            {
                "success": False,
                "errors": ["never-export-this"],
                "symbol_results": {
                    "EURUSD": {
                        "success": False,
                        "error_details": [{"error_type": "market_data_unavailable", "message": "never-export-this"}],
                    },
                    "XAUUSD": {
                        "success": False,
                        "new_positions": [
                            {"status": "rejected"},
                            {"status": "placed", "order": 9124},
                        ],
                    },
                },
            },
        ]
        with closing(sqlite3.connect(self.source)) as db, db:
            db.executemany("INSERT INTO events VALUES(?, 'cycle_completed', ?, ?)", [
                (index, json.dumps(run), STAMP) for index, run in enumerate(extra, 2)
            ])
        self.assertEqual(self.route("POST", ["source"], {"path": str(self.source)})[0], 200)
        rows = {row["runId"].rsplit("-", 1)[-1]: row for row in self.route()[1]["rows"]}
        self.assertEqual(rows["1"]["errorTypes"], [])
        self.assertIsNone(rows["1"]["counts"]["errors"])
        self.assertIsNone(rows["1"]["counts"]["skipped"])
        self.assertEqual(rows["2"]["errorTypes"], ["connectionError"])
        self.assertEqual(rows["3"]["errorTypes"], ["policyRejection"])
        self.assertEqual(rows["3"]["counts"]["skipped"], 1)
        self.assertEqual(rows["4"]["errorTypes"], ["brokerRejection", "dataUnavailable"])
        self.assertNotIn("never-export-this", json.dumps(rows))
        for name, value, expected in (
            ("outcome", "orderSent", ["4"]), ("outcome", "skipped", ["3"]),
            ("outcome", "policyRejected", ["3"]), ("outcome", "error", ["4", "2"]),
            ("errorType", "policyRejection", ["3"]), ("errorType", "connectionError", ["2"]),
            ("errorType", "brokerRejection", ["4"]), ("errorType", "dataUnavailable", ["4"]),
        ):
            with self.subTest(name=name, value=value):
                status, result = self.route(query={name: [value]})
                self.assertEqual(status, 200)
                self.assertEqual([row["runId"].rsplit("-", 1)[-1] for row in result["rows"]], expected)
        self.assertEqual(self.route(query={"outcome": ["invented"]}), (400, {"error": "invalidRunFilter"}))

    def test_combined_filters_fill_pages_past_nonmatching_rows_without_duplicates(self):
        records = []
        for index in range(166):
            run_id = f"run-{index:03d}"
            records.append({
                "id": run_id, "at": STAMP, "data": {
                    "runId": run_id, "sourceId": "fixture", "status": "failed",
                    "symbols": ["XAUUSD"], "counts": {"errors": 1},
                    "errorTypes": ["connectionError"] if index < 55 else [],
                },
            })
        records[55]["data"]["counts"]["rejected"] = 1
        self.storage.ingest_batch(self.account["accountId"], "runs", records, as_of=STAMP,
                                  expected_revision=0, expected_account_revision=self.account["revision"])
        query = {"status": ["failed"], "q": ["xau"], "outcome": ["error"], "errorType": ["connectionError"]}
        status, first = self.route(query=query)
        self.assertEqual(status, 200)
        self.assertEqual([row["runId"] for row in first["rows"]], [f"run-{index:03d}" for index in reversed(range(5, 55))])
        self.assertEqual(first["nextBefore"], "run-005")
        status, second = self.route(query={**query, "before": [first["nextBefore"]]})
        self.assertEqual(status, 200)
        self.assertEqual([row["runId"] for row in second["rows"]], [f"run-{index:03d}" for index in reversed(range(5))])
        self.assertIsNone(second["nextBefore"])
        self.assertEqual(self.route(query={"outcome": ["policyRejected"]})[1]["rows"], [])
