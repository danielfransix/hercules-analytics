"""Coordinate bounded, read-only MT5 sync into the standalone account catalog."""

import asyncio
from concurrent.futures import Future
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import sys
from threading import Event, Lock

from .broker_time import BrokerClock
from .mt5_worker import install_roots
from .process_runtime import run_child
from .storage import Conflict, Storage

HISTORY = ("deals", "orders")
LIVE = ("livePositions", "liveOrders")
WINDOW = timedelta(days=30)
OVERLAP = timedelta(days=1)
TICK_WINDOW = timedelta(hours=1)
BACKFILL_WINDOW = timedelta(hours=6)  # fewer worker launches per symbol; windowTooLarge still halves it
MIN_WINDOW = timedelta(seconds=1)
MIN_TIMEOUT_WINDOW = timedelta(minutes=2)
WORKER_TIMEOUT = 20
# One MT5 terminal answers its readers one at a time, so many parallel readers just queue up and time out.
BACKFILL_WORKERS = int(os.environ.get("HERCULES_ANALYTICS_BACKFILL_WORKERS", "2"))
_REASON = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,63}\Z")


def _instant(value: str) -> datetime:
    stamp = datetime.fromisoformat(value)
    if stamp.utcoffset() is None:
        raise ValueError("A time zone is required for history bounds.")
    return stamp.astimezone(timezone.utc)


def _iso(stamp: datetime) -> str:
    return stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _now() -> str:
    return _iso(datetime.now(timezone.utc))


def _window(start: datetime, end: datetime) -> dict:
    return {"from": _iso(start), "to": _iso(end)}


def _merge(windows: list[dict]) -> list[dict]:
    merged = []
    for window in sorted(windows, key=lambda item: (item["from"], item["to"])):
        if merged and window["from"] <= merged[-1]["to"]:
            merged[-1]["to"] = max(merged[-1]["to"], window["to"])
        else:
            merged.append({"from": window["from"], "to": window["to"]})
    return merged


def _uncovered(start: datetime, end: datetime, coverage: list[dict]) -> list[dict]:
    result = []
    cursor = start
    for span in _merge(coverage):
        left, right = _instant(span["from"]), _instant(span["to"])
        if right <= cursor or left >= end:
            continue
        if cursor < left:
            result.append(_window(cursor, left))
        cursor = max(cursor, right)
    if cursor < end:
        result.append(_window(cursor, end))
    return result


def _history_windows(start: datetime, end: datetime, coverage: list[dict], gaps: list[dict]):
    missing = _uncovered(start, end, coverage)
    # Re-read a short tail to capture late broker corrections without revisiting the full history.
    retry = [
        _window(max(start, left), min(end, right))
        for gap in gaps
        for left, right in [(_instant(gap["from"]), _instant(gap["to"]))]
        if left < end and start < right
    ]
    pending = _merge([*missing, *retry, _window(max(start, end - OVERLAP), end)])
    for span in pending:
        yield _instant(span["from"]), _instant(span["to"])


def _failure(reason: str) -> dict:
    return {"status": "unavailable", "records": [], "reasonCode": reason}


class SyncCoordinator:
    def __init__(self, storage: Storage, terminal_root: Path, *, read=None):
        self.storage = storage
        self.terminal_root = terminal_root.resolve()
        self._read = read if read is not None else self._worker
        self._lock = Lock()
        self._active = {}
        self.pause_backfill = Event()  # set while a user-facing sync needs the account
        self.backfills = {}  # account id -> {"running", "total", "done"} for the quote backfill

    async def _worker(self, request: dict) -> dict:
        code, stdout, _ = await run_child(
            (sys.executable, "-m", "hercules_analytics.mt5_worker", json.dumps([str(root) for root in (self.terminal_root, *install_roots())])),
            data=json.dumps(request, allow_nan=False).encode(),
            cwd=Path(__file__).resolve().parents[1],
            timeout=WORKER_TIMEOUT,
        )
        if code:
            return _failure("workerFailed")
        return json.loads(stdout)

    async def _request(self, account: dict, source: str, password: str | None, **bounds) -> dict:
        if not account["terminalPath"]:
            return _failure("terminalNotConfigured")
        request = {
            key: account[key] for key in ("server", "login", "terminalPath", "clockPolicy")
        }
        request.update(source=source, **bounds)
        if password:
            request["password"] = password
        try:
            result = await self._read(request)
        except TimeoutError:
            return _failure("workerTimeout")
        except (OSError, ValueError):
            return _failure("workerFailed")
        if not isinstance(result, dict) or result.get("status") not in {
            "available", "partial", "unavailable"
        }:
            return _failure("invalidWorkerResponse")
        reason = result.get("reasonCode")
        if reason is not None and (not isinstance(reason, str) or not _REASON.fullmatch(reason)):
            return _failure("invalidWorkerResponse")
        if reason and password and password in reason:
            return _failure("invalidWorkerResponse")
        if result["status"] == "unavailable":
            return _failure(reason or "sourceUnavailable")

        verified = result.get("account")
        if not isinstance(verified, dict) or (
            verified.get("server"), verified.get("login")
        ) != (account["server"], account["login"]):
            return _failure("accountMismatch")
        if not isinstance(verified.get("currency"), str) or not verified["currency"].strip():
            return _failure("invalidWorkerResponse")
        if "currency" in account and account["currency"] != verified["currency"]:
            return _failure("currencyMismatch")
        if not isinstance(result.get("records"), list):
            return _failure("invalidWorkerResponse")
        try:
            result["asOf"] = _iso(_instant(result["asOf"]))
        except (KeyError, TypeError, ValueError):
            return _failure("invalidWorkerResponse")
        return result

    async def detect_account(self, terminal_path: str) -> dict:
        try:
            result = await self._read({"source": "detect", "terminalPath": terminal_path})
        except TimeoutError:
            return _failure("workerTimeout")
        except (OSError, ValueError):
            return _failure("workerFailed")
        account = result.get("account") if isinstance(result, dict) else None
        reason = result.get("reasonCode") if isinstance(result, dict) else None
        if isinstance(result, dict) and result.get("status") == "unavailable":
            return _failure(reason if isinstance(reason, str) and _REASON.fullmatch(reason) else "sourceUnavailable")
        if not isinstance(account, dict) or not all(isinstance(account.get(key), str) for key in ("server", "login", "name", "currency")):
            return _failure("invalidWorkerResponse")
        account = {**account, "tradeAllowed": account.get("tradeAllowed") is True}
        return {"status": "available", "account": account}

    async def _terminal_request(self, request: dict) -> dict:
        try:
            result = await self._read(request)
        except TimeoutError:
            return _failure("workerTimeout")
        except (OSError, ValueError):
            return _failure("workerFailed")
        if not isinstance(result, dict) or result.get("status") not in {"available", "unavailable"}:
            return _failure("invalidWorkerResponse")
        reason = result.get("reasonCode")
        if result["status"] == "unavailable":
            return _failure(reason if isinstance(reason, str) and _REASON.fullmatch(reason) else "sourceUnavailable")
        return result

    async def list_symbols(self, terminal_path: str) -> dict:
        result = await self._terminal_request({"source": "symbols", "terminalPath": terminal_path})
        if result["status"] != "available":
            return result
        found = result.get("symbols")
        if not isinstance(found, list) or len(found) > 5000 or not all(
            isinstance(item, dict) and isinstance(item.get("name"), str) and isinstance(item.get("description"), str)
            for item in found
        ):
            return _failure("invalidWorkerResponse")
        return {"status": "available", "symbols": [{"name": item["name"], "description": item["description"]} for item in found]}

    async def broker_time(self, terminal_path: str, symbol: str) -> dict:
        result = await self._terminal_request({"source": "brokerTime", "terminalPath": terminal_path, "symbol": symbol})
        if result["status"] != "available":
            return result
        policy, offset = result.get("clockPolicy"), result.get("offsetSeconds")
        try:
            BrokerClock(policy)
        except (ValueError, TypeError, KeyError):
            return _failure("invalidWorkerResponse")
        if type(offset) is not int or not isinstance(result.get("symbol"), str):
            return _failure("invalidWorkerResponse")
        return {"status": "available", "symbol": result["symbol"], "clockPolicy": policy, "offsetSeconds": offset}

    async def verify_connection(
        self, server: str, login: str, terminal_path: str, clock_policy: dict, *,
        password: str | None = None,
    ) -> dict:
        return await self._request(
            {
                "server": server,
                "login": login,
                "terminalPath": terminal_path,
                "clockPolicy": clock_policy,
            },
            "account",
            password,
        )

    async def refresh(
        self, account_id: str, start: str, end: str, *, password: str | None = None
    ) -> dict:
        begin, finish = _instant(start), _instant(end)
        if finish <= begin:
            raise ValueError("Select a positive history range.")
        return await self._coalesce(
            account_id, ("refresh", begin, finish),
            lambda: self._refresh(account_id, begin, finish, password),
        )

    def backfill_active(self, account_id: str) -> bool:
        with self._lock:
            active = self._active.get(account_id)
            return bool(active and active[0] == ("backfill",))

    async def _coalesce(self, account_id: str, selector: tuple, action):
        with self._lock:
            active = self._active.get(account_id)
            if active:
                if active[0] != selector:
                    raise Conflict("A different sync is already running for this account.")
                future = active[1]
            else:
                future = Future()
                self._active[account_id] = (selector, future)
        if active:
            return await asyncio.shield(asyncio.wrap_future(future))
        try:
            result = await action()
        except asyncio.CancelledError:
            future.cancel()
            raise
        except Exception as error:
            future.set_exception(error)
            raise
        else:
            future.set_result(result)
            return result
        finally:
            with self._lock:
                del self._active[account_id]

    def _publish(
        self, account: dict, source: str, previous: dict, response: dict, *,
        window: tuple | None = None, snapshot: bool = False,
    ) -> dict:
        account_id = account["accountId"]
        guard = {
            "expected_revision": previous["revision"],
            "expected_account_revision": account["revision"],
        }
        status = response["status"]
        if status == "unavailable" or (snapshot and status == "partial"):
            reason = response.get("reasonCode") or "partialSnapshot"
            return self.storage.fail_sync(
                account_id, source, **guard, reason_code=reason,
                disconnected=reason == "terminalNotConfigured",
            )
        coverage, gaps, cursor = previous["coveredRanges"], previous["gaps"], previous["cursor"]
        if window:
            left, right = window
            span = _window(left, right)
            if status == "available" or (source.startswith("ticks:") and response.get("reasonCode") == "tickCoverageUnknown"):
                # A completed native tick read records the window queried, with its partial status intact.
                coverage = _merge([*coverage, span])
                gaps = [piece for gap in gaps for piece in _uncovered(
                    _instant(gap["from"]), _instant(gap["to"]), [span],
                )]
                cursor = max(cursor or span["to"], span["to"])
            else:
                gaps = _merge([*gaps, span])

        return self.storage.ingest_batch(
            account_id, source, response["records"], **guard, as_of=response["asOf"],
            status="partial" if gaps else status, covered_ranges=coverage, gaps=gaps,
            cursor=cursor, snapshot=snapshot, reason_code=response.get("reasonCode"),
        )

    async def _read_windows(self, account, source, password, windows, size, **fields):
        ceiling, streak, slow = size, 0, False
        for window in windows:
            if window is None:
                yield None, await self._request(account, source, password, **fields)
                continue
            left, end = window
            while left < end:
                right = left + min(size, end - left)
                response = await self._request(account, source, password, **fields, **_window(left, right))
                reason = response.get("reasonCode")
                # A busy source can be too large or too slow for one read. Halve the window and keep going
                # with the smaller size, instead of leaving the whole window unread.
                if (reason == "windowTooLarge" and right - left > MIN_WINDOW) or (reason == "workerTimeout" and right - left > MIN_TIMEOUT_WINDOW):
                    size, streak, slow = (right - left) / 2, 0, slow or reason == "workerTimeout"
                    continue
                yield (left, right), response
                left = right
                # After a slow stretch, win the window size back once reads are succeeding again.
                streak = streak + 1 if response["status"] != "unavailable" else 0
                if slow and streak >= 4 and size < ceiling:
                    size, streak = min(ceiling, size * 2), 0

    async def _refresh(self, account_id: str, begin: datetime, finish: datetime, password) -> dict:
        account = self.storage.get_account(account_id)
        result = {}
        newest = None
        for source in (*LIVE, *HISTORY):
            previous = self.storage.sync_state(account_id, source)
            windows = [None] if source in LIVE else _history_windows(
                begin, finish, previous["coveredRanges"], previous["gaps"],
            )
            async for window, response in self._read_windows(account, source, password, windows, WINDOW):
                previous = self._publish(
                    account, source, previous, response, window=window, snapshot=source in LIVE,
                )
                if response["status"] == "unavailable":
                    break
                if newest is None or response["asOf"] >= newest["asOf"]:
                    newest = response
            result[source] = previous
        if "deals" in result and result["deals"]["revision"]:
            result["instruments"] = await self._refresh_instruments(account, password)
        snapshot = self.storage.sync_state(account_id, "accountSnapshot")
        if newest:
            snapshot = self._publish(
                account, "accountSnapshot", snapshot, {
                    "status": "available", "asOf": newest["asOf"],
                    "records": [{"id": account_id, "at": newest["asOf"], "data": newest["account"]}],
                }, snapshot=True,
            )
        elif snapshot["asOf"]:
            snapshot = self._publish(account, "accountSnapshot", snapshot, _failure("refreshFailed"))
        result["accountSnapshot"] = snapshot
        return result

    async def _refresh_instruments(self, account: dict, password) -> dict:
        """Store valuation metadata for traded symbols that have none yet; a failure never fails the sync."""
        account_id = account["accountId"]
        previous = self.storage.sync_state(account_id, "instruments")
        known = {row["id"] for row in self.storage.records(account_id, "instruments")} if previous["revision"] else set()
        traded = {row["data"].get("symbol") for source in ("deals", "livePositions")
                  for row in self.storage.records(account_id, source)}
        missing = sorted(symbol for symbol in traded if isinstance(symbol, str) and symbol and len(symbol) <= 64 and symbol not in known)
        for start in range(0, len(missing), 200):
            response = await self._request(account, "instruments", password, symbols=missing[start:start + 200])
            if response["status"] == "unavailable":
                break
            previous = self._publish(account, "instruments", previous, response)
        return previous

    async def refresh_ticks(
        self, account_id: str, symbol: str, start: str, end: str, *,
        password: str | None = None, force: bool = False,
    ) -> dict:
        begin, finish = _instant(start), _instant(end)
        if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 64:
            raise ValueError("Select a broker symbol for quote history.")
        if finish <= begin:
            raise ValueError("Select a positive quote window.")

        async def fetch():
            account = self.storage.get_account(account_id)
            source = f"ticks:{symbol}"
            previous = self.storage.sync_state(account_id, source)
            windows = [(begin, finish)] if force else (
                (_instant(span["from"]), _instant(span["to"]))
                for span in _uncovered(begin, finish, previous["coveredRanges"])
            )
            async for window, response in self._read_windows(account, "ticks", password, windows, TICK_WINDOW, symbol=symbol):
                previous = self._publish(account, source, previous, response, window=window)
                if response["status"] == "unavailable":
                    break
            return previous

        return await self._coalesce(account_id, ("ticks", symbol, begin, finish, force), fetch)

    async def backfill_ticks(
        self, account_id: str, wanted: dict, *, password: str | None = None, concurrency: int = BACKFILL_WORKERS,
    ) -> dict:
        """Read the missing tick history for many symbols at once.

        `wanted` maps a symbol to merged (start, end) windows. Symbols are read in parallel, windows
        inside one symbol in order, and windows that are already covered are skipped.
        """
        async def fetch():
            account = self.storage.get_account(account_id)
            gate = asyncio.Semaphore(concurrency)
            progress = self.backfills[account_id] = {"running": True, "total": len(wanted), "done": 0}

            async def one(symbol, spans):
                async with gate:
                    source = f"ticks:{symbol}"
                    previous = self.storage.sync_state(account_id, source)
                    windows = [
                        (_instant(gap["from"]), _instant(gap["to"]))
                        for begin, finish in spans for gap in _uncovered(begin, finish, previous["coveredRanges"])
                    ]
                    async for window, response in self._read_windows(
                        account, "ticks", password, windows, BACKFILL_WINDOW, symbol=symbol,
                    ):
                        previous = self._publish(account, source, previous, response, window=window)
                        if response["status"] == "unavailable" or self.pause_backfill.is_set():
                            break
                    progress["done"] += 1
                    return previous

            try:
                states = await asyncio.gather(*(one(symbol, spans) for symbol, spans in wanted.items()), return_exceptions=True)
            finally:
                progress["running"] = False
            return {symbol: state for symbol, state in zip(wanted, states) if not isinstance(state, BaseException)}

        return await self._coalesce(account_id, ("backfill",), fetch)


def _fixture_rows(source: list[dict], id_field: str, time_field: str | None) -> list[dict]:
    rows = []
    for record in source:
        raw_time = record.get(time_field) if time_field else None
        if time_field and time_field.endswith("_msc"):
            raw_time = _iso(
                datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=int(raw_time))
            ) if raw_time and int(raw_time) > 0 else None
        rows.append({"id": str(record[id_field]), "at": raw_time, "data": record})
    return rows


def import_fixture(storage: Storage, path: Path) -> list[dict]:
    """Populate an empty, temporary catalog from the explicitly labeled demo pack."""
    if storage.list_accounts():
        raise Conflict("Use an empty, isolated catalog for the demo fixture.")
    with path.open(encoding="utf-8-sig") as source:
        fixture = json.load(source)
    if fixture.get("schemaVersion") != 1 or fixture.get("provenance", {}).get("kind") != "synthetic":
        raise ValueError("Only schema version 1 synthetic demo packs can be imported here.")

    settings = fixture["settings"]
    stamp = settings["snapshotAsOf"]
    accounts = []
    for example in fixture["accounts"]:
        identity = example["account"]
        currency = identity.get("currency", settings["currency"])
        span = example.get("range", settings["range"])
        instruments = example.get("instruments")
        if instruments is None:
            instruments = [settings["instrument"]]
        account = storage.save_account(
            identity["server"], identity["login"], currency, label=identity.get("label"),
            reporting_zone=settings["reportingTimezone"], clock_policy=settings["brokerTimePolicy"],
        )
        account_id = account["accountId"]
        sources = (
            ("deals", example["deals"], "ticket", "time_msc", False),
            ("orders", [order for order in example["orders"] if int(order["time_done_msc"])], "ticket", "time_done_msc", False),
            ("livePositions", example["openPositions"], "identifier", "time_msc", True),
            ("liveOrders", [order for order in example["orders"] if not int(order["time_done_msc"])], "ticket", "time_setup_msc", True),
            ("quotes", example["quoteSegments"], "positionId", "from", False),
            ("sessions", settings["sessions"], "id", None, True),
            ("instruments", instruments, "symbol", None, True),
        )
        guard = {"expected_revision": 0, "expected_account_revision": account["revision"]}
        for name, items, id_field, time_field, snapshot in sources:
            storage.ingest_batch(
                account_id, name, _fixture_rows(items, id_field, time_field), **guard, as_of=stamp,
                covered_ranges=[span] if name in HISTORY else (), snapshot=snapshot,
            )

        runs = example["herculesRuns"]
        if runs["status"] == "available":
            events = [{**run, "sourceId": runs["sourceId"]} for run in runs["records"]]
            storage.ingest_batch(
                account_id, "runs", _fixture_rows(events, "runId", "recordedAt"), **guard, as_of=stamp,
            )
        else:
            storage.fail_sync(account_id, "runs", **guard, reason_code="sourceNotConfigured", disconnected=True)

        snapshots = example.get("accountSnapshots", [])
        summary = fixture.get("cases", {}).get("dailySummary")
        if not snapshots and summary and summary["account"] == identity:
            snapshots = [{"at": stamp, "balance": summary["endingBalance"]}]
        for revision, snapshot in enumerate(snapshots):
            storage.ingest_batch(
                account_id, "accountSnapshot", [{
                    "id": account_id, "at": snapshot["at"], "data": {
                        **{key: value for key, value in snapshot.items() if key != "at"},
                        "server": identity["server"], "login": identity["login"],
                        "currency": currency,
                    },
                }], expected_revision=revision, expected_account_revision=account["revision"],
                as_of=snapshot["at"], snapshot=True,
            )
        for note in example.get("journalNotes", []):
            storage.save_note(
                account_id, note["kind"], note["key"], json.dumps(note["content"]), expected_revision=0,
            )
        accounts.append(account)
    return accounts
