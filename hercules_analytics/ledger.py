"""Read the Hercules account ledger without granting it write access."""

from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
from time import monotonic
from zoneinfo import ZoneInfo

_PAGE = 50
_MAX_ROWS = 100
_MAX_PAYLOAD = 64 * 1024
_TICKET = re.compile(r"[1-9][0-9]{0,19}\Z")
_SYMBOL = re.compile(r"[A-Za-z0-9._#+-]{1,32}\Z")
_ATTEMPT_STATUS = {"placed", "filled", "partial", "rejected", "policy_rejected", "uncertain", "accepted", "confirmed", "execution_error", "skipped"}
_ERROR_CODE_TYPES = {
    "broker_rejected": "brokerRejection",
    "mt5_reject": "brokerRejection",
    "connection_error": "connectionError",
    "market_data_unavailable": "dataUnavailable",
}
_ERROR_TYPES = frozenset(_ERROR_CODE_TYPES.values()) | {"policyRejection"}
_OUTCOMES = {"orderSent", "skipped", "policyRejected", "error"}


class LedgerUnavailable(Exception):
    """A display-safe ledger source error."""


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _owner(account):
    key = json.dumps([account["server"], int(account["login"])], ensure_ascii=True, separators=(",", ":"))
    return sha256(key.encode()).hexdigest()


_STATE_ROOT = re.compile(r"""^\s*(?:export\s+)?HERCULES_STATE_ROOT\s*=\s*['"]?([^'"\r\n#]+?)['"]?\s*$""", re.M)


def _state_roots(folder):
    """Where Hercules keeps its state: the chosen folder, a HERCULES_STATE_ROOT it configures, then the platform default."""
    roots = [folder]
    for name in (".env", "mt5/traders/hercules-async/.env"):
        try:
            found = _STATE_ROOT.search((folder / name).read_text(encoding="utf-8", errors="ignore"))
        except OSError:
            continue
        if found:
            roots.append(Path(found.group(1)))
    if os.environ.get("HERCULES_STATE_ROOT"):
        roots.append(Path(os.environ["HERCULES_STATE_ROOT"]))
    roots.append(Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "Hercules")
    return roots


def _account_path(value, account):
    """The account's ledger file, given the file itself or the Hercules folder that leads to it."""
    if not isinstance(value, str) or not value or len(value) > 2048:
        raise LedgerUnavailable("invalidLedgerPath")
    path = Path(value)
    if not path.is_absolute():
        raise LedgerUnavailable("invalidLedgerPath")
    try:
        path = path.resolve(strict=True)
    except (OSError, RuntimeError) as error:
        raise LedgerUnavailable("ledgerUnavailable") from error
    owner = _owner(account)
    if path.is_dir():
        for root in _state_roots(path):
            candidate = root / "accounts" / owner / "execution.sqlite3"
            if candidate.is_file():
                return candidate.resolve()
        raise LedgerUnavailable("ledgerNotFound")
    if (
        path.name != "execution.sqlite3"
        or path.parent.name != owner
        or path.parent.parent.name != "accounts"
    ):
        raise LedgerUnavailable("ledgerAccountMismatch")
    if not path.is_file():
        raise LedgerUnavailable("ledgerUnavailable")
    return path


def _source_id(path):
    try:
        identity = path.stat()
    except OSError as error:
        raise LedgerUnavailable("ledgerUnavailable") from error
    return sha256(repr((str(path), identity.st_dev, identity.st_ino)).encode()).hexdigest()[:24]


def _time(value):
    try:
        stamp = datetime.fromisoformat(value)
        if stamp.utcoffset() is not None:
            return stamp.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    except (TypeError, ValueError, OverflowError):
        pass
    return None


def _ticket(value):
    text = str(value) if type(value) in (int, str) else ""
    if _TICKET.fullmatch(text) and int(text) <= 2**64 - 1:
        return text
    return None


def _object_list(value):
    return [item for item in value[:64] if isinstance(item, dict)] if isinstance(value, list) else []


def _recorded_error_types(details):
    return {
        _ERROR_CODE_TYPES[code]
        for item in _object_list(details)
        if isinstance(code := item.get("error_type"), str) and code in _ERROR_CODE_TYPES
    }


def _positive_count(data, name):
    counts = data.get("counts")
    value = counts.get(name) if isinstance(counts, dict) else None
    return type(value) is int and value > 0


def _run_signals(data):
    recorded = data.get("errorTypes")
    errors = {
        name for name in recorded if isinstance(name, str) and name in _ERROR_TYPES
    } if isinstance(recorded, list) else set()
    events = _object_list(data.get("timeline"))
    if any(event.get("status") == "policy_rejected" or event.get("kind") == "policy_rejection" for event in events):
        errors.add("policyRejection")
    if any(event.get("status") == "rejected" for event in events):
        errors.add("brokerRejection")
    outcomes = set()
    if _positive_count(data, "orders") or any(link.get("kind") == "order" for link in _object_list(data.get("brokerLinks"))):
        outcomes.add("orderSent")
    if _positive_count(data, "skipped") or any(event.get("status") == "skipped" for event in events):
        outcomes.add("skipped")
    if "policyRejection" in errors:
        outcomes.add("policyRejected")
    if _positive_count(data, "errors") or errors - {"policyRejection"} or any(
        event.get("status") == "execution_error" for event in events
    ):
        outcomes.add("error")
    return outcomes, errors


def _record(row, source_id):
    at = _time(row["created"])
    try:
        data = json.loads(row["data"] or "")
    except (ValueError, RecursionError):
        return None
    if not at or not isinstance(data, dict) or type(data.get("success")) is not bool:
        return None
    symbols = data.get("symbol_results")
    symbols = symbols if isinstance(symbols, dict) else {}
    status = "completed" if data["success"] else "failed"
    links, timeline = {}, []
    errors = data.get("errors")
    error_types = _recorded_error_types(data.get("error_details"))
    skipped_symbols = data.get("symbols_skipped")
    recorded_skips = isinstance(skipped_symbols, list)
    skipped = {symbol for symbol in skipped_symbols if isinstance(symbol, str) and _SYMBOL.fullmatch(symbol)} if recorded_skips else set()
    skipped_actions = 0
    counts = {"orders": 0, "rejected": 0, "errors": min(1000, len(errors)) if isinstance(errors, list) else None}
    valid_symbols = []
    for symbol, symbol_result in list(symbols.items())[:100]:
        if not _SYMBOL.fullmatch(symbol) or not isinstance(symbol_result, dict):
            continue
        valid_symbols.append(symbol)
        error_types.update(_recorded_error_types(symbol_result.get("error_details")))
        if symbol_result.get("skipped"):
            skipped.add(symbol)
        policy_rejections = _object_list(symbol_result.get("policy_rejections"))
        counts["rejected"] += len(policy_rejections)
        if policy_rejections:
            error_types.add("policyRejection")
        for group in ("new_positions", "managed_positions", "pending_orders"):
            for outcome in _object_list(symbol_result.get(group)):
                state = outcome.get("status")
                if not isinstance(state, str) or state not in _ATTEMPT_STATUS:
                    continue
                event_links = []
                broker_result = outcome.get("broker_result")
                broker_result = broker_result if isinstance(broker_result, dict) else {}
                # A requested order or current position ticket alone is not an execution record.
                for kind in ("order", "deal"):
                    ticket = _ticket(outcome.get(kind)) or _ticket(broker_result.get(kind))
                    if ticket:
                        link = {"kind": kind, "ticket": ticket}
                        event_links.append(link)
                        links[kind, ticket] = link
                counts["rejected"] += int(state == "rejected")
                if state == "policy_rejected":
                    error_types.add("policyRejection")
                if state == "rejected":
                    error_types.add("brokerRejection")
                if state == "skipped" and symbol not in skipped:
                    skipped_actions += 1
                if len(timeline) < 100:
                    event = {"at": at, "kind": group, "symbol": symbol, "status": state,
                             "brokerLinks": event_links, "timeBasis": "cycleRecordedAt"}
                    retcode = outcome.get("retcode", broker_result.get("retcode"))
                    if type(retcode) is int and 0 <= retcode <= 2**31 - 1:
                        event["retcode"] = retcode
                    timeline.append(event)
        if not any(event["symbol"] == symbol for event in timeline) and len(timeline) < 100:
            symbol_status = "skipped" if symbol_result.get("skipped") else (
                "completed" if symbol_result.get("success") is True else "failed"
            )
            timeline.append({"at": at, "kind": "symbol", "symbol": symbol, "status": symbol_status,
                             "timeBasis": "cycleRecordedAt"})
    counts["orders"] = sum(kind == "order" for kind, _ in links)
    counts["skipped"] = len(skipped) + skipped_actions if recorded_skips or skipped or skipped_actions else None
    run_id = f"{source_id}-{row['sequence']}"
    return {"id": run_id, "at": at, "data": {
        "runId": run_id, "sourceId": source_id, "recordedAt": at, "status": status,
        "symbols": valid_symbols, "counts": counts, "errorTypes": sorted(error_types), "brokerLinks": list(links.values()),
        "configVersion": None, "configStatus": "unavailable", "timeline": timeline,
    }}


def _read(path, source_id, after):
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.15)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("PRAGMA query_only=ON")
            deadline = monotonic() + 0.45
            db.set_progress_handler(lambda: int(monotonic() >= deadline), 1000)
            tables = db.execute("PRAGMA table_list('events')").fetchall()
            columns = {row["name"]: row for row in db.execute("PRAGMA table_info('events')")}
            primary_key = [row["name"] for row in columns.values() if row["pk"]]
            if (not any(row["schema"] == "main" and row["type"] == "table" for row in tables)
                    or not {"kind", "created", "data"} <= columns.keys()
                    or primary_key != ["sequence"] or columns["sequence"]["type"].upper() != "INTEGER"):
                raise LedgerUnavailable("ledgerSchemaUnsupported")
            db.execute("BEGIN")
            high = db.execute("SELECT MAX(sequence) FROM events").fetchone()[0] or 0
            if high < after:
                raise LedgerUnavailable("ledgerReplaced")
            while True:
                deadline = monotonic() + 0.45
                rows = db.execute(
                    """SELECT sequence, kind = 'cycle_completed' AS is_cycle,
                              CASE WHEN kind = 'cycle_completed' AND length(created) <= 100 THEN created END AS created,
                              CASE WHEN kind = 'cycle_completed' AND length(CAST(data AS BLOB)) <= ? THEN data END AS data
                       FROM events WHERE sequence > ? AND sequence <= ?
                       ORDER BY sequence LIMIT ?""",
                    (_MAX_PAYLOAD, after, high, _MAX_ROWS),
                ).fetchall()
                cycles = [row for row in rows if row["is_cycle"]]
                records = [record for row in cycles if (record := _record(row, source_id))]
                after = rows[-1]["sequence"] if rows else high
                yield records, after, after < high, len(records) < len(cycles)
                if after >= high:
                    break
    except sqlite3.OperationalError as error:
        if getattr(error, "sqlite_errorcode", 0) in {sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED, sqlite3.SQLITE_INTERRUPT}:
            raise LedgerUnavailable("ledgerBusy") from error
        raise LedgerUnavailable("ledgerUnavailable") from error
    except (sqlite3.DatabaseError, OSError) as error:
        raise LedgerUnavailable("ledgerUnavailable") from error


def _guard(storage, account, source):
    return {"expected_revision": storage.sync_state(account["accountId"], source)["revision"],
            "expected_account_revision": account["revision"]}


def _write_source(storage, account, config):
    storage.ingest_batch(account["accountId"], "runsSource", [{"id": "config", "data": config}],
                         as_of=_now(), **_guard(storage, account, "runsSource"))


def _refresh(storage, account, config, *, mark_failure=True):
    account_id = account["accountId"]
    state = storage.sync_state(account_id, "runs")
    source_id = config["sourceId"]
    saved_source, _, saved_cursor = (state["cursor"] or "").partition(":")
    sequence, _, invalid = saved_cursor.partition(":")
    after = int(sequence) if saved_source == source_id and sequence.isdecimal() else 0
    incomplete = after > 0 and invalid == "1"
    guard = {"expected_account_revision": account["revision"], "expected_revision": state["revision"]}
    try:
        path = _account_path(config["path"], account)
        if _source_id(path) != source_id:
            raise LedgerUnavailable("ledgerReplaced")
        with closing(_read(path, source_id, after)) as batches:
            for records, cursor, has_more, invalid_rows in batches:
                if _source_id(path) != source_id:
                    raise LedgerUnavailable("ledgerReplaced")
                incomplete |= invalid_rows
                partial = has_more or incomplete
                state = storage.ingest_batch(
                    account_id, "runs", records, as_of=_now(), status="partial" if partial else "available",
                    cursor=f"{source_id}:{cursor}:{int(incomplete)}",
                    reason_code="ledgerHistoryLimited" if partial else None, **guard,
                )
                guard["expected_revision"] = state["revision"]
    except LedgerUnavailable as error:
        if mark_failure:
            storage.fail_sync(account_id, "runs", reason_code=str(error), **guard)
        return 422, {"error": str(error)}
    return 200, {"state": state}


def _linked(storage, account_id, links):
    result = []
    seen = set()
    for item in _object_list(links):
        kind, ticket = item.get("kind"), _ticket(item.get("ticket"))
        if kind not in {"order", "deal", "position"} or not ticket or (kind, ticket) in seen:
            continue
        seen.add((kind, ticket))
        sources = {"order": ("orders", "liveOrders"), "deal": ("deals",),
                   "position": ("livePositions",)}
        available = any(storage.get_record(account_id, source, ticket) is not None for source in sources[kind])
        result.append({"kind": kind, "ticket": ticket, "available": available})
    return result


def _present(storage, account_id, row, *, detail):
    data = row["data"]
    item = {key: data.get(key) for key in ("runId", "sourceId", "recordedAt", "status", "symbols", "counts")}
    item["symbols"] = item["symbols"] or []
    item["brokerLinks"] = (_linked(storage, account_id, data.get("brokerLinks"))
                           if detail else _object_list(data.get("brokerLinks")))
    item["counts"] = item["counts"] or {"orders": sum(link["kind"] == "order" for link in item["brokerLinks"]) or None}
    _, errors = _run_signals(data)
    item["errorTypes"] = sorted(errors)
    item["configVersion"] = None
    item["configStatus"] = "unavailable"
    if detail:
        item["timeline"] = [{**event, "brokerLinks": _linked(storage, account_id, event.get("brokerLinks"))}
                            for event in _object_list(data.get("timeline"))]
    return item


def dispatch(storage, account, action, tail, method, payload, query):
    if action != "runs":
        return None
    account_id = account["accountId"]
    saved = storage.get_record(account_id, "runsSource", "config")
    config = saved["data"] if saved else None
    if method == "POST" and tail == ["source"]:
        try:
            path = _account_path(payload.get("path"), account)
            selected = {"path": str(path), "sourceId": _source_id(path)}
        except LedgerUnavailable as error:
            return 422, {"error": str(error)}
        status, response = _refresh(storage, account, selected, mark_failure=False)
        if status == 200:
            _write_source(storage, account, selected)
        return status, response
    if method == "DELETE" and tail == ["source"]:
        _write_source(storage, account, {})
        return 200, {"connected": False}
    if method == "POST" and tail == ["refresh"]:
        return _refresh(storage, account, config) if config else (409, {"error": "sourceNotConfigured"})
    if method != "GET":
        return None
    state = storage.sync_state(account_id, "runs")
    source_id = config.get("sourceId") if config else None
    if saved is None:
        # Only the fixture importer puts run rows in the local catalog without a source registration.
        cached = storage.records(account_id, "runs", limit=1)
        source_id = cached[0]["data"].get("sourceId") if cached else None
    if not source_id and not tail:
        state = {**state, "status": "notConnected", "asOf": None, "lastSuccessAt": None,
                 "reasonCode": "sourceNotConfigured"}
        return 200, {"rows": [], "state": state, "connected": False, "nextBefore": None}
    if len(tail) == 1:
        row = storage.get_record(account_id, "runs", tail[0])
        if row and source_id and row["data"].get("sourceId") == source_id:
            return 200, _present(storage, account_id, row, detail=True)
        return 404, {"error": "runUnavailable"}
    if tail:
        return None
    before = query.get("before", [""])[-1]
    cursor = None
    if before:
        previous = storage.get_record(account_id, "runs", before)
        if not previous or previous["data"].get("sourceId") != source_id:
            return 400, {"error": "invalidRunCursor"}
        cursor = previous["at"], previous["id"]
    needle = query.get("q", [""])[-1][:100].casefold()
    status = query.get("status", [""])[-1]
    outcome = query.get("outcome", [""])[-1]
    error_type = query.get("errorType", [""])[-1]
    if (outcome and outcome not in _OUTCOMES) or (error_type and error_type not in _ERROR_TYPES):
        return 400, {"error": "invalidRunFilter"}
    zone = ZoneInfo(query.get("tz", [account["reportingZone"]])[-1])
    bounds = {}
    for key, argument in (("from", "start"), ("to", "end")):
        value = query.get(key, [""])[-1]
        if value:
            stamp = datetime.fromisoformat(value)
            bounds[argument] = (stamp if stamp.tzinfo else stamp.replace(tzinfo=zone)).isoformat()
    rows = []
    while len(rows) <= _PAGE:
        raw = storage.records(account_id, "runs", limit=_MAX_ROWS, before=cursor, **bounds)
        for row in raw:
            data = row["data"]
            if data.get("sourceId") != source_id or (status and status != data.get("status")):
                continue
            if needle and needle not in row["id"].casefold() and not any(
                isinstance(symbol, str) and needle in symbol.casefold() for symbol in data.get("symbols") or []
            ):
                continue
            if outcome or error_type:
                outcomes, errors = _run_signals(data)
                if (outcome and outcome not in outcomes) or (error_type and error_type not in errors):
                    continue
            rows.append(row)
            if len(rows) > _PAGE:
                break
        if len(raw) < _MAX_ROWS:
            break
        cursor = raw[-1]["at"], raw[-1]["id"]
    next_before = rows[_PAGE - 1]["id"] if len(rows) > _PAGE else None
    return 200, {
        "rows": [_present(storage, account_id, row, detail=False) for row in rows[:_PAGE]],
        "state": state, "connected": True, "nextBefore": next_before,
    }
