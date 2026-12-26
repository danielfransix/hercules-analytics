from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase

from hercules_analytics.api import AnalyticsApi
from hercules_analytics.ingestion import import_fixture
from hercules_analytics.storage import Storage


class AnalyticsApiTest(TestCase):
    def test_refresh_without_an_end_date_reaches_the_present(self):
        ends = []
        connections = SimpleNamespace(refresh=lambda account_id, start, end: ends.append(end) or {})
        with TemporaryDirectory() as directory:
            storage = Storage(Path(directory) / "analytics.sqlite3")
            account = storage.save_account("Broker-A", "1", "USD")
            storage.ingest_batch(
                account["accountId"], "deals", [], expected_revision=0,
                expected_account_revision=account["revision"], as_of="2026-01-02T00:00:00Z",
                covered_ranges=[{"from": "2026-01-01T00:00:00Z", "to": "2026-01-02T00:00:00Z"}],
            )
            api = AnalyticsApi(storage, connections=connections)
            path = f'/api/accounts/{account["accountId"]}/refresh'
            before = datetime.now(timezone.utc)
            self.assertEqual(api("POST", path, {}, {})[0], 200)
            self.assertGreaterEqual(datetime.fromisoformat(ends[-1]), before)
            api("POST", path, {"to": ["2026-01-05T00:00:00Z"]}, {})
            self.assertEqual(datetime.fromisoformat(ends[-1]), datetime.fromisoformat("2026-01-05T00:00:00Z"))

    def test_fixture_reports_and_account_scoped_detail(self):
        with TemporaryDirectory() as directory:
            storage = Storage(Path(directory) / "analytics.sqlite3")
            root = Path(__file__).resolve().parents[1]
            first, second = import_fixture(storage, root / "fixtures" / "mt5-hercules-v1.json")
            api = AnalyticsApi(storage, fixture=True)
            first_path = f'/api/accounts/{first["accountId"]}'
            second_path = f'/api/accounts/{second["accountId"]}'

            status, summary = api("GET", f"{first_path}/overview", {}, None)
            self.assertEqual(status, 200)
            self.assertEqual(summary["closedCount"], 2)
            self.assertEqual(summary["realizedNet"], "94.75")
            self.assertEqual(summary["expectancy"], "47.375")
            self.assertEqual(summary["averageWin"], "195.75")
            self.assertEqual(summary["averageLoss"], "-101.00")
            # One winner and one loser: each group's win rate is its share of winners.
            sides = summary["breakdowns"]["symbol"]
            self.assertEqual(sum(float(row["winRate"]) * row["knownCount"] for row in sides), 1)
            self.assertEqual((sum(row["wins"] for row in sides), sum(row["losses"] for row in sides)), (1, 1))
            start = summary["scope"]["from"]
            end = summary["scope"]["to"]
            status, comparison = api("GET", "/api/compare", {
                "account": [first["accountId"], second["accountId"]], "from": [start], "to": [end],
            }, None)
            self.assertEqual(status, 200)
            self.assertEqual(comparison["rows"][0]["series"], summary["series"])
            self.assertEqual(comparison["rows"][0]["breakdowns"], summary["breakdowns"])
            status, page = api("GET", f"{first_path}/activity", {"limit": ["1"]}, None)
            self.assertEqual(status, 200)
            self.assertEqual(page["count"], 2)
            self.assertEqual(page["nextOffset"], 1)
            self.assertEqual(len(page["rows"]), 1)

            result_id = page["rows"][0]["positionId"]
            status, detail = api("GET", f"{first_path}/positions/{result_id}", {}, None)
            self.assertEqual((status, detail["positionId"]), (200, result_id))
            self.assertEqual(api("GET", f"{second_path}/positions/{result_id}", {}, None)[0], 404)
            self.assertEqual(api("POST", f"{first_path}/refresh", {}, {})[0], 409)
            self.assertEqual(api("POST", "/api/terminals", {}, {})[0], 409)

    def test_comparison_requires_boundary_equity_and_no_cash_flows(self):
        with TemporaryDirectory() as directory:
            storage = Storage(Path(directory) / "analytics.sqlite3")
            first = storage.save_account("Broker-A", "1", "USD")
            second = storage.save_account("Broker-B", "1", "USD")
            start, end = "2026-01-13T00:00:00Z", "2026-01-14T00:00:00Z"
            for account in (first, second):
                account_id = account["accountId"]
                cash = [{"id": "1", "at": start, "data": {"type": 2, "profit": "500"}}] if account == first else []
                storage.ingest_batch(
                    account_id, "deals", cash, expected_revision=0,
                    expected_account_revision=account["revision"], as_of=end,
                    covered_ranges=[{"from": start, "to": end}],
                )
                for stamp, equity in ((start, "10000"), (end, "10500")):
                    source = storage.sync_state(account_id, "accountSnapshot")
                    storage.ingest_batch(
                        account_id, "accountSnapshot",
                        [{"id": account_id, "at": stamp, "data": {"equity": equity, "currency": "USD"}}],
                        expected_revision=source["revision"],
                        expected_account_revision=account["revision"], as_of=stamp, snapshot=True,
                    )
            status, data = AnalyticsApi(storage, fixture=True)(
                "GET", "/api/compare",
                {"account": [first["accountId"], second["accountId"]], "from": [start], "to": [end]},
                None,
            )
            self.assertEqual(status, 200)
            self.assertIsNone(data["rows"][0]["normalizedReturn"])
            self.assertEqual(data["rows"][1]["normalizedReturn"], "0.05")

    def test_activity_drill_down_and_order_without_fills(self):
        with TemporaryDirectory() as directory:
            storage = Storage(Path(directory) / "analytics.sqlite3")
            root = Path(__file__).resolve().parents[1]
            first, _ = import_fixture(storage, root / "fixtures" / "mt5-hercules-v1.json")
            api = AnalyticsApi(storage, fixture=True)
            path = f'/api/accounts/{first["accountId"]}'
            status, loss = api("GET", f"{path}/activity", {"result": ["loss"]}, None)
            self.assertEqual((status, loss["count"]), (200, 1))
            self.assertEqual(loss["rows"][0]["netRealized"], "-101.00")
            status, order = api("GET", f"{path}/orders/9007199254742009", {}, None)
            self.assertEqual(status, 200)
            self.assertEqual(order["events"], [])
            status, deal = api("GET", f"{path}/deals/9007199254743001", {}, None)
            self.assertEqual(status, 200)
            self.assertEqual(deal["related"][0]["kind"], "orders")
            self.assertEqual(deal["related"][1]["kind"], "positions")

    def test_note_references_find_account_positions_and_orders_with_real_evidence(self):
        with TemporaryDirectory() as directory:
            storage = Storage(Path(directory) / "analytics.sqlite3")
            root = Path(__file__).resolve().parents[1]
            account, other = import_fixture(storage, root / "fixtures" / "mt5-hercules-v1.json")
            api = AnalyticsApi(storage, fixture=True)
            path = f'/api/accounts/{account["accountId"]}/note-references'
            query = {"q": ["XAUusd"], "from": ["1999-01-01"], "to": ["1999-01-02"]}
            status, result = api("GET", path, query, None)
            self.assertEqual(status, 200)
            rows = {row["id"]: row for row in result["rows"]}
            self.assertEqual(rows["9007199254741002"], {
                "kind": "position", "id": "9007199254741002", "symbol": "XAUUSD.synthetic",
                "openedAt": "2026-01-13T14:00:00.105Z", "closedAt": "2026-01-13T15:00:00.106Z",
                "netRealized": "-101.00",
            })
            self.assertEqual(rows["9007199254741003"]["openedAt"], "2026-01-13T23:00:00.107Z")
            self.assertIsNone(rows["9007199254741003"]["closedAt"])
            self.assertIsNone(rows["9007199254741003"]["netRealized"])
            self.assertEqual(rows["9007199254742009"]["openedAt"], "2026-01-13T11:00:00.100Z")
            self.assertEqual(rows["9007199254742009"]["closedAt"], "2026-01-13T11:15:00.101Z")
            self.assertIsNone(rows["9007199254742009"]["netRealized"])
            self.assertIsNone(rows["9007199254742008"]["closedAt"])
            self.assertEqual(api("GET", path, {"q": ["#2009"]}, None), (200, {"rows": [rows["9007199254742009"]]}))
            self.assertEqual(
                api("GET", f'/api/accounts/{other["accountId"]}/note-references', {"q": ["9007199254742009"]}, None),
                (200, {"rows": []}),
            )

    def test_note_references_limits_results_and_normalizes_order_setup(self):
        with TemporaryDirectory() as directory:
            storage = Storage(Path(directory) / "analytics.sqlite3")
            account = storage.save_account("Broker-A", "1", "USD", clock_policy={
                "basis": "WALL_TIME", "timezone": "UTC", "wall_shift_seconds": 3600,
            })
            account_id = account["accountId"]
            closed = "2026-01-13T09:00:00.000Z"
            native_setup = int(datetime.fromisoformat("2026-01-13T09:30:00+00:00").timestamp() * 1000)
            orders = [
                {"id": str(100 + number), "at": closed, "data": {"symbol": "EURUSD", "time_setup_msc": str(native_setup)}}
                for number in range(30)
            ]
            storage.ingest_batch(
                account_id, "orders", orders, expected_revision=0,
                expected_account_revision=account["revision"], as_of=closed,
            )
            api = AnalyticsApi(storage, fixture=True)
            path = f"/api/accounts/{account_id}/note-references"
            self.assertEqual(len(api("GET", path, {}, None)[1]["rows"]), 24)
            status, result = api("GET", path, {"q": ["100"]}, None)
            self.assertEqual((status, result["rows"][0]), (200, {
                "kind": "order", "id": "100", "symbol": "EURUSD", "openedAt": "2026-01-13T08:30:00.000Z",
                "closedAt": closed, "netRealized": None,
            }))
            self.assertEqual(api("GET", path, {"q": ["x" * 129]}, None)[0], 400)


class DeleteAccountTest(TestCase):
    def test_delete_removes_the_account_and_its_secret(self):
        import tempfile
        from pathlib import Path
        from hercules_analytics.api import AnalyticsApi
        from hercules_analytics.connections import Connections
        from hercules_analytics.storage import Storage
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            storage = Storage(root / "analytics.sqlite3")
            connections = Connections(storage, root)
            account = storage.save_account("Demo", "42", "USD")
            api = AnalyticsApi(storage, connections=connections)
            path = f"/api/accounts/{account['accountId']}"
            self.assertEqual(api.dispatch("DELETE", path, {}, {})[0], 200)
            self.assertEqual(storage.list_accounts(), [])
            with self.assertRaises(KeyError):
                api.dispatch("GET", path + "/overview", {}, None)


class PasswordFreeConnectionTest(TestCase):
    def test_signed_in_terminal_connects_and_refreshes_without_a_password(self):
        import asyncio
        from hercules_analytics.connections import Connections
        seen = []

        async def read(request):
            seen.append(request.get("password"))
            return {"status": "available", "records": [], "reasonCode": None,
                    "asOf": "2026-01-01T00:00:00Z", "account": {"server": "Demo", "login": "42", "currency": "USD"}}

        # The background import can still hold the database when Windows tries to delete it.
        with TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            root = Path(folder)
            storage = Storage(root / "analytics.sqlite3")
            connections = Connections(storage, root)
            connections.sync._read = read
            payload = {"server": "Demo", "login": "42", "terminalPath": str(root / "t" / "terminal64.exe"),
                       "clockPolicy": {"basis": "UTC"}, "remember": True}
            status, body = connections.save(payload, {"server": "Demo", "login": "42"})
            self.assertEqual(status, 201)
            self.assertIsNone(storage.get_credential_ref(body["account"]["accountId"]))
            connections.refresh(body["account"]["accountId"], "2026-01-01T00:00:00+00:00", "2026-01-02T00:00:00+00:00")
            self.assertEqual(seen, [None] + [None] * (len(seen) - 1))


class BrokerTimeRoutesTest(TestCase):
    def test_symbols_and_broker_time_routes_validate_worker_answers(self):
        from hercules_analytics.connections import Connections
        answers = {
            "symbols": {"status": "available", "reasonCode": None, "records": [], "symbols": [{"name": "EURUSD", "description": "Euro"}]},
            "brokerTime": {"status": "available", "reasonCode": None, "records": [], "symbol": "EURUSD",
                           "clockPolicy": {"basis": "WALL_TIME", "timezone": "UTC", "wall_shift_seconds": 7200}, "offsetSeconds": 7200},
        }
        seen = []

        async def read(request):
            seen.append(request)
            return answers[request["source"]]

        with TemporaryDirectory() as folder:
            root = Path(folder)
            storage = Storage(root / "analytics.sqlite3")
            connections = Connections(storage, root)
            connections.sync._read = read
            api = AnalyticsApi(storage, connections=connections).dispatch
            terminal = {"terminalPath": str(root / "t" / "terminal64.exe")}
            self.assertEqual(api("POST", "/api/symbols", {}, terminal), (200, {"symbols": [{"name": "EURUSD", "description": "Euro"}]}))
            status, body = api("POST", "/api/broker-time", {}, {**terminal, "symbol": " EURUSD "})
            self.assertEqual((status, body["symbol"], body["offsetSeconds"], body["clockPolicy"]["wall_shift_seconds"]), (200, "EURUSD", 7200, 7200))
            self.assertEqual(seen[-1]["symbol"], "EURUSD")
            answers["brokerTime"] = {"status": "unavailable", "reasonCode": "symbolNotTicking", "records": []}
            self.assertEqual(api("POST", "/api/broker-time", {}, {**terminal, "symbol": "EURUSD"}), (422, {"error": "symbolNotTicking"}))
            answers["symbols"] = {"status": "available", "records": [], "symbols": [{"name": 5}]}
            self.assertEqual(api("POST", "/api/symbols", {}, terminal), (422, {"error": "invalidWorkerResponse"}))
            with self.assertRaises(ValueError):
                api("POST", "/api/broker-time", {}, terminal)
            fixture = AnalyticsApi(Storage(root / "x.sqlite3"), fixture=True).dispatch
            self.assertEqual(fixture("POST", "/api/symbols", {}, terminal)[0], 409)
