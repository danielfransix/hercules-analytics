import asyncio
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from hercules_analytics.ingestion import SyncCoordinator, import_fixture
from hercules_analytics.storage import Conflict, Storage

JAN = "2026-01-01T00:00:00.000Z"
JUL = "2026-07-01T00:00:00.000Z"
AS_OF = "2026-07-05T00:00:00.000Z"
DEMO = Path(__file__).resolve().parents[1] / "fixtures" / "mt5-hercules-v1.json"


class IngestionTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.storage = Storage(self.root / "analytics.db")

    def account(self):
        return self.storage.save_account(
            "Demo", "42", "USD", terminal_path=str(self.root / "terminal64.exe")
        )["accountId"]

    @staticmethod
    def response(request, *, source=None, records=()):
        return {
            "status": "available", "records": list(records), "asOf": AS_OF,
            "account": {"server": source or request["server"], "login": request["login"], "currency": "USD"},
        }

    async def test_bounded_history_with_overlap_and_legitimate_empty(self):
        seen = []

        async def reader(request):
            if request["source"] in {"deals", "orders"}:
                seen.append(request)
            return self.response(request)

        account_id = self.account()
        sync = SyncCoordinator(self.storage, self.root, read=reader)
        result = await sync.refresh(account_id, JAN, JUL)
        self.assertEqual(result["deals"]["status"], "available")
        self.assertEqual(self.storage.records(account_id, "deals"), [])
        self.assertEqual(result["deals"]["coveredRanges"], [{"from": JAN, "to": JUL}])
        self.assertGreater(len(seen), 2)
        for request in seen:
            begin = datetime.fromisoformat(request["from"])
            finish = datetime.fromisoformat(request["to"])
            self.assertLessEqual((finish - begin).days, 30)
        seen.clear()
        await sync.refresh(account_id, JAN, JUL)
        self.assertEqual(len(seen), 2)
        self.assertTrue(all(request["from"] == "2026-06-30T00:00:00.000Z" for request in seen))

    async def test_refresh_imports_instruments_only_for_traded_symbols_missing_one(self):
        asked = []

        async def reader(request):
            if request["source"] == "deals" and request["from"] < "2026-02":
                row = {"id": "1", "at": "2026-01-05T00:00:00.000Z", "data": {"symbol": "EURUSD"}}
                return self.response(request, records=[row])
            if request["source"] == "instruments":
                asked.append(request["symbols"])
                data = {"symbol": "EURUSD", "contractSize": "100000", "currency": "USD", "valuationModel": "linear"}
                return self.response(request, records=[{"id": "EURUSD", "at": None, "data": data}])
            return self.response(request)

        account_id = self.account()
        sync = SyncCoordinator(self.storage, self.root, read=reader)
        result = await sync.refresh(account_id, JAN, JUL)
        self.assertEqual(asked, [["EURUSD"]])
        self.assertEqual(result["instruments"]["status"], "available")
        self.assertEqual(self.storage.get_record(account_id, "instruments", "EURUSD")["data"]["contractSize"], "100000")
        await sync.refresh(account_id, JAN, JUL)
        self.assertEqual(asked, [["EURUSD"]])

    async def test_instrument_failure_does_not_fail_the_sync(self):
        async def reader(request):
            if request["source"] == "deals" and request["from"] < "2026-02":
                return self.response(request, records=[{"id": "1", "at": "2026-01-05T00:00:00.000Z", "data": {"symbol": "EURUSD"}}])
            if request["source"] == "instruments":
                return {"status": "unavailable", "records": [], "reasonCode": "nativeReadFailed", "asOf": AS_OF}
            return self.response(request)

        account_id = self.account()
        result = await SyncCoordinator(self.storage, self.root, read=reader).refresh(account_id, JAN, JUL)
        self.assertEqual(result["deals"]["status"], "available")
        self.assertNotIn("instruments", result and {k for k, v in result.items() if v.get("status") == "available"})

    async def test_window_limit_bisects_and_reassembles_coverage(self):
        seen = []

        async def reader(request):
            if request["source"] == "deals":
                seen.append(request)
                if len(seen) == 1:
                    return {"status": "unavailable", "reasonCode": "windowTooLarge"}
            return self.response(request)

        account_id = self.account()
        end = "2026-01-05T00:00:00.000Z"
        result = await SyncCoordinator(self.storage, self.root, read=reader).refresh(
            account_id, JAN, end,
        )
        self.assertEqual(len(seen), 3)
        self.assertEqual(seen[1]["to"], seen[2]["from"])
        self.assertEqual(result["deals"]["coveredRanges"], [{"from": JAN, "to": end}])

    async def test_history_continues_past_the_old_total_day_and_batch_caps(self):
        account_id = self.account()
        end = "2026-01-04T00:00:00.000Z"
        calls = []

        async def reader(request):
            if request["source"] == "deals":
                calls.append(request)
            return self.response(request)

        start = "2023-01-01T00:00:00.000Z"
        result = await SyncCoordinator(self.storage, self.root, read=reader).refresh(account_id, start, end)
        self.assertGreater(len(calls), 32)
        self.assertEqual(result["deals"]["coveredRanges"], [{"from": start, "to": end}])
        self.assertEqual(result["orders"]["coveredRanges"], [{"from": start, "to": end}])

    async def test_mismatch_and_timeout_keep_last_good_facts(self):
        faulty = False
        row = {"id": "9007199254743001", "at": JAN, "data": {"profit": "100.00"}}

        async def reader(request):
            if faulty and request["source"] == "livePositions":
                raise TimeoutError
            if faulty and request["source"] == "deals":
                return self.response(request, source="Different", records=[row])
            return self.response(
                request, records=[row] if request["source"] in {"deals", "livePositions"} else [],
            )

        account_id = self.account()
        sync = SyncCoordinator(self.storage, self.root, read=reader)
        first = await sync.refresh(account_id, JAN, JUL)
        faulty = True
        second = await sync.refresh(account_id, JAN, JUL)
        self.assertEqual(second["deals"]["reasonCode"], "accountMismatch")
        self.assertEqual(second["deals"]["status"], "stale")
        self.assertEqual(second["deals"]["cursor"], first["deals"]["cursor"])
        self.assertEqual(second["livePositions"]["reasonCode"], "workerTimeout")
        self.assertEqual(self.storage.records(account_id, "deals"), [row])
        self.assertEqual(self.storage.records(account_id, "livePositions"), [row])

    async def test_concurrent_same_request_is_coalesced(self):
        calls = []
        entered = asyncio.Event()
        release = asyncio.Event()

        async def reader(request):
            calls.append(request["source"])
            entered.set()
            await release.wait()
            return self.response(request)

        account_id = self.account()
        sync = SyncCoordinator(self.storage, self.root, read=reader)
        end = "2026-01-02T00:00:00.000Z"
        first = asyncio.create_task(sync.refresh(account_id, JAN, end))
        await entered.wait()
        second = asyncio.create_task(sync.refresh(account_id, JAN, end))
        await asyncio.sleep(0)
        release.set()
        self.assertEqual(await first, await second)
        self.assertEqual(calls, ["livePositions", "liveOrders", "deals", "orders"])

    async def test_account_change_during_refresh_does_not_publish(self):
        account_id = self.account()

        async def reader(request):
            account = self.storage.get_account(account_id)
            self.storage.save_account(account["server"], account["login"], account["currency"], label="Renamed")
            return self.response(request)

        sync = SyncCoordinator(self.storage, self.root, read=reader)
        with self.assertRaises(Conflict):
            await sync.refresh(account_id, JAN, JUL)
        self.assertEqual(self.storage.sync_state(account_id, "livePositions")["revision"], 0)

    async def test_ticks_stay_symbol_scoped_and_partial(self):
        async def reader(request):
            result = self.response(request)
            return {**result, "status": "partial", "reasonCode": "tickCoverageUnknown"}

        account_id = self.account()
        sync = SyncCoordinator(self.storage, self.root, read=reader)
        end = "2026-01-02T00:00:00.000Z"
        result = await sync.refresh_ticks(account_id, "EURUSD", JAN, end)
        self.assertEqual(result["source"], "ticks:EURUSD")
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["coveredRanges"], [{"from": JAN, "to": end}])
        self.assertEqual(result["gaps"], [])

    async def test_ticks_split_a_long_window_and_halve_a_slow_one_without_refetching_saved_batches(self):
        account_id = self.account()
        end = "2026-01-02T15:00:00.000Z"
        stopped_at = "2026-01-01T01:00:00.000Z"
        stop_once = True
        successful = []

        async def reader(request):
            nonlocal stop_once
            start, finish = request["from"], request["to"]
            if datetime.fromisoformat(finish) - datetime.fromisoformat(start) > timedelta(minutes=30):
                return {"status": "unavailable", "reasonCode": "windowTooLarge"}
            if start == stopped_at and stop_once:
                stop_once = False
                raise TimeoutError
            successful.append((start, finish))
            row = {"id": start, "at": start, "data": {"bid": "1", "ask": "2"}}
            return {**self.response(request, records=[row]), "status": "partial", "reasonCode": "tickCoverageUnknown"}

        sync = SyncCoordinator(self.storage, self.root, read=reader)
        # The slow window is halved and read in two pieces, so one timeout no longer stops the long read.
        result = await sync.refresh_ticks(account_id, "EURUSD", JAN, end)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["coveredRanges"], [{"from": JAN, "to": end}])
        self.assertEqual(result["gaps"], [])
        self.assertEqual(len(successful), 80)
        self.assertIn(timedelta(minutes=15), {datetime.fromisoformat(right) - datetime.fromisoformat(left) for left, right in successful})
        again = await sync.refresh_ticks(account_id, "EURUSD", JAN, end)
        self.assertEqual(again["coveredRanges"], [{"from": JAN, "to": end}])
        self.assertEqual(len(successful), 80)  # nothing already saved is read again
        self.assertTrue(all(left[1] == right[0] for left, right in zip(successful, successful[1:])))

    def test_demo_uses_separate_scope_and_keeps_quotes_runs_and_sessions(self):
        left, right = import_fixture(self.storage, DEMO)
        lhs, rhs = left["accountId"], right["accountId"]
        self.assertEqual(left["login"], right["login"])
        self.assertNotEqual(lhs, rhs)
        self.assertEqual(self.storage.sync_state(rhs, "runs")["status"], "notConnected")
        self.assertEqual(self.storage.sync_state(rhs, "deals")["status"], "available")
        self.assertEqual(self.storage.records(rhs, "deals"), [])
        self.assertEqual(len(self.storage.records(lhs, "livePositions")), 1)
        self.assertEqual(len(self.storage.records(lhs, "liveOrders")), 1)
        self.assertTrue(self.storage.records(lhs, "sessions"))
        self.assertTrue(self.storage.records(lhs, "instruments"))
        self.assertTrue(self.storage.records(lhs, "quotes"))
        self.assertTrue(self.storage.records(lhs, "runs"))
        with self.assertRaises(Conflict):
            import_fixture(self.storage, DEMO)


if __name__ == "__main__":
    unittest.main()
