"""Read the Hercules account ledger without granting it write access."""

from contextlib import closing
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import sqlite3
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

_SOURCE_ID_VERSION = 3  # Keep connected sources and run links stable across parser updates.
_CURSOR_VERSION = "5"
_PAGE = 50
_MAX_ROWS = 100
_MAX_PAYLOAD = 512 * 1024  # real cycles with dozens of symbols run to ~170 KB
_LIVE_PAYLOAD = 64 * 1024
_LIVE_TIMELINE = 64
_HEARTBEAT_GRACE = timedelta(seconds=90)
_SOURCE_WRITE_LOCK = Lock()
_RUN_ID = re.compile(r"[0-9a-f]{32}\Z")
_TRACKED_EVENT = {"inference_started", "decision_validated", "broker_response", "symbol_completed"}
_TICKET = re.compile(r"[1-9][0-9]{0,19}\Z")
_SYMBOL = re.compile(r"[A-Za-z0-9._#+() -]{1,64}\Z")  # brokers name symbols like "Volatility 10 (1s) Index.0"
_CONFIG_VERSION = re.compile(r"[0-9a-f]{64}\Z")
_INFERENCE_NAME = re.compile(r"[A-Za-z0-9._/@:+-]{1,200}\Z")
_SURROGATE = re.compile(r"[\ud800-\udfff]")
_CREDENTIAL = re.compile(r"PASSWORD|PASSWD|APIKEY|PRIVATEKEY|ACCESSKEY|SIGNINGKEY|CREDENTIAL|SECRET|WEBHOOK|AUTHORIZATION|COOKIE")
_ATTEMPT_STATUS = {"placed", "filled", "partial", "rejected", "policy_rejected", "uncertain", "accepted", "confirmed", "execution_error", "skipped", "kept", "modified", "cancelled", "already_absent"}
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
    return roots + _known_roots()


def _known_roots():
    roots = [Path(os.environ["HERCULES_STATE_ROOT"])] if os.environ.get("HERCULES_STATE_ROOT") else []
    return roots + [Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "Hercules"]


def _candidates(account, remembered):
    """Every ledger of this account in the places Hercules writes to, with enough to tell instances apart."""
    owner, found = _owner(account), {}
    for root in [*_known_roots(), *(Path(item) for item in remembered)]:
        try:
            path = (root / "accounts" / owner / "execution.sqlite3").resolve(strict=True)
        except (OSError, RuntimeError):
            continue
        if path in found or not path.is_file():
            continue
        runs, last = None, None
        try:
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.15)) as db:
                runs, last = db.execute("SELECT COUNT(*), MAX(created) FROM events WHERE kind = 'cycle_completed'").fetchone()
        except sqlite3.Error:
            pass  # still listed: an unreadable ledger is better shown than hidden
        found[path] = {"path": str(path), "root": str(path.parent.parent.parent), "runCount": runs, "lastRunAt": _time(last) if last else None}
    return list(found.values())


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
    return sha256(repr((_SOURCE_ID_VERSION, str(path), identity.st_dev, identity.st_ino)).encode()).hexdigest()[:24]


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


def _object_list(value, limit=64):
    return [item for item in value[:limit] if isinstance(item, dict)] if isinstance(value, list) else []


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


def _json_object(value):
    try:
        data = json.loads(value or "")
    except (TypeError, ValueError, RecursionError):
        return None
    return data if isinstance(data, dict) else None


def _safe_config(value, depth=0):
    if depth > 20 or isinstance(value, float) and not math.isfinite(value):
        return False
    if isinstance(value, str):
        if value.lower().startswith(("https://", "http://")):
            try:
                endpoint = urlsplit(value)
            except ValueError:
                return False
            if endpoint.username is not None or endpoint.query or endpoint.fragment:
                return False
        return _SURROGATE.search(value) is None
    if isinstance(value, dict):
        for key, nested in value.items():
            name = re.sub(r"[^A-Z0-9]", "", key.upper())
            token_setting = name.endswith(("MAXTOKENS", "BUDGETTOKENS")) and (nested is None or type(nested) is int)
            if _SURROGATE.search(key) or _CREDENTIAL.search(name) or ("TOKEN" in name and not token_setting):
                return False
            if not _safe_config(nested, depth + 1):
                return False
    if isinstance(value, list):
        return all(_safe_config(nested, depth + 1) for nested in value)
    return True


def _config_snapshot(data):
    snapshot = data.get("config_snapshot")
    if isinstance(snapshot, dict):
        version, values = snapshot.get("version"), snapshot.get("values")
        if (isinstance(version, str) and _CONFIG_VERSION.fullmatch(version)
                and isinstance(values, dict) and values and _safe_config(values)):
            return version, values
    return None, None


def _config_changes(before, after):
    if before is None or after is None:
        return None
    return {
        key: {**({"before": before[key]} if key in before else {}),
              **({"after": after[key]} if key in after else {})}
        for key in sorted(before.keys() | after.keys())
        if key not in before or key not in after
        or json.dumps(before[key], sort_keys=True) != json.dumps(after[key], sort_keys=True)
    }


def _inference_models(db, previous, sequence):
    found = {}
    for (payload,) in db.execute(
        """SELECT data FROM events WHERE sequence > ? AND sequence < ?
           AND kind = 'inference_started' AND length(CAST(data AS BLOB)) <= 4096
           ORDER BY sequence""", (previous, sequence),
    ):
        event = _json_object(payload)
        if event is None:
            continue
        provider, model = event.get("provider"), event.get("model")
        if all(isinstance(value, str) and _INFERENCE_NAME.fullmatch(value) for value in (provider, model)):
            found[provider, model] = {"provider": provider, "model": model}
    return list(found.values())


def _cycle_data(row):
    at = _time(row["created"]) if row else None
    if not at:
        return None, None
    data = _json_object(row["data"])
    return at, data if data and type(data.get("success")) is bool else None


def _previous_config(db, sequence):
    row = db.execute(
        """SELECT CASE WHEN length(created) <= 100 THEN created END AS created,
                  CASE WHEN length(CAST(data AS BLOB)) <= ? THEN data END AS data
           FROM events WHERE sequence = ?""", (_MAX_PAYLOAD, sequence),
    ).fetchone()
    _, data = _cycle_data(row)
    return _config_snapshot(data or {})


def _record(row, source_id, events=None):
    at, data = _cycle_data(row)
    if data is None:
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
    if events is not None:
        counts["proposals"], counts["responses"] = events.get("decision_validated", 0), events.get("broker_response", 0)
    counts["orders"] = sum(kind == "order" for kind, _ in links)
    counts["skipped"] = len(skipped) + skipped_actions if recorded_skips or skipped or skipped_actions else None
    run_id = f"{source_id}-{row['sequence']}"
    version, snapshot = _config_snapshot(data)
    return {"id": run_id, "at": at, "data": {
        "runId": run_id, "sourceId": source_id, "recordedAt": at, "status": status,
        "symbols": valid_symbols, "counts": counts, "errorTypes": sorted(error_types), "brokerLinks": list(links.values()),
        "configVersion": version, "configSnapshot": snapshot, "timeline": timeline,
    }}


def _run_token(data):
    value = data.get("run_id")
    return value if isinstance(value, str) and _RUN_ID.fullmatch(value) else None


def _start_run(source_id, token, at, data):
    run_id = f"{source_id}-{token}"
    symbols = data.get("symbols")
    version, snapshot = _config_snapshot(data)
    return {"id": run_id, "at": at, "data": {
        "runId": run_id, "sourceId": source_id, "startedAt": at, "recordedAt": at,
        "lastActivityAt": at, "status": "running",
        "symbols": list(dict.fromkeys(symbol for symbol in symbols[:100]
                                      if isinstance(symbol, str) and _SYMBOL.fullmatch(symbol)))
                   if isinstance(symbols, list) else [],
        "counts": {"orders": 0, "proposals": 0, "responses": 0, "rejected": None, "skipped": None, "errors": None},
        "brokerLinks": [], "timeline": [], "configVersion": version, "configSnapshot": snapshot,
        "configChanges": None, "inferenceModels": [],
    }}


def _live_event(run, row, at, payload):
    kind = row["kind"]
    run["lastActivityAt"] = max(at, run["lastActivityAt"])
    if kind == "cycle_heartbeat":
        return
    event = {"at": at, "kind": kind, "sequence": row["sequence"]}
    symbol = payload.get("symbol")
    if isinstance(symbol, str) and _SYMBOL.fullmatch(symbol):
        event["symbol"] = symbol
    if kind == "symbol_completed":
        status = payload.get("status")
        if status in ("completed", "failed", "skipped"):
            event["status"] = status
        elif type(payload.get("success")) is bool:
            event["status"] = "completed" if payload["success"] else "failed"
    elif kind == "decision_validated":
        run["counts"]["proposals"] += 1
    elif kind == "inference_started":
        provider, model = payload.get("provider"), payload.get("model")
        if all(isinstance(value, str) and _INFERENCE_NAME.fullmatch(value) for value in (provider, model)):
            pair = {"provider": provider, "model": model}
            if len(run["inferenceModels"]) < _LIVE_TIMELINE and pair not in run["inferenceModels"]:
                run["inferenceModels"].append(pair)
    elif kind == "broker_response":
        run["counts"]["responses"] += 1
        broker = payload.get("broker_result")
        if isinstance(broker, dict):
            retcode = broker.get("retcode")
            if type(retcode) is int and 0 <= retcode <= 2**31 - 1:
                event["retcode"] = retcode
            if payload.get("operation") == "order_send":
                links = [{"kind": kind, "ticket": ticket} for kind in ("order", "deal")
                         if (ticket := _ticket(broker.get(kind)))]
                event["brokerLinks"] = links
                for link in links:
                    if len(run["brokerLinks"]) < _LIVE_TIMELINE and link not in run["brokerLinks"]:
                        run["brokerLinks"].append(link)
                        run["counts"]["orders"] += int(link["kind"] == "order")
    # Keep the start marker and the latest evidence within the catalog's display bound.
    if len(run["timeline"]) == _LIVE_TIMELINE:
        del run["timeline"][1]
    run["timeline"].append(event)


def _read(path, source_id, after, active=None, previous=None):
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
            if previous is None:
                previous = db.execute("SELECT MAX(sequence) FROM events WHERE kind = 'cycle_completed' AND sequence <= ?", (after,)).fetchone()[0] or 0
            prior_version, prior_values = None, None
            load_prior = previous > 0
            while True:
                deadline = monotonic() + 0.45
                rows = db.execute(
                    """SELECT sequence, kind, CASE WHEN length(created) <= 100 THEN created END AS created,
                              CASE WHEN kind IN ('cycle_started', 'cycle_completed')
                                        AND length(CAST(data AS BLOB)) <= ? THEN data
                                   WHEN kind IN ('cycle_heartbeat', 'cycle_interrupted', 'inference_started',
                                                 'decision_validated', 'broker_response', 'symbol_completed')
                                        AND length(CAST(data AS BLOB)) <= ? THEN data END AS data
                       FROM events WHERE sequence > ? AND sequence <= ?
                       ORDER BY sequence LIMIT ?""",
                    (_MAX_PAYLOAD, _LIVE_PAYLOAD, after, high, _MAX_ROWS),
                ).fetchall()
                records = {}
                invalid = False
                for row in rows:
                    kind = row["kind"]
                    if kind not in _TRACKED_EVENT and kind not in ("cycle_started", "cycle_heartbeat", "cycle_interrupted", "cycle_completed"):
                        continue
                    payload = _json_object(row["data"]) or {}
                    token = _run_token(payload)
                    at = _time(row["created"])
                    active_id = active["id"] if active else None
                    matching = bool(token and f"{source_id}-{token}" == active_id)

                    if kind != "cycle_completed":
                        if kind == "cycle_started" and token and at and not matching:
                            if active and active["data"]["status"] == "running":
                                active["data"]["status"] = "interrupted"
                                records[active_id] = active
                            active = _start_run(source_id, token, at, payload)
                            snapshot = active["data"]["configSnapshot"]
                            if snapshot is not None and load_prior:
                                prior_version, prior_values = _previous_config(db, previous)
                                load_prior = False
                            active["data"]["configChanges"] = _config_changes(prior_values, snapshot)
                            matching = True
                        if matching and at and active:
                            run = active["data"]
                            _live_event(run, row, at, payload)
                            run["status"] = "interrupted" if kind == "cycle_interrupted" else "running"
                            records[active["id"]] = active
                            if kind == "cycle_interrupted":
                                active = None
                        continue

                    # Legacy cycles have no run ID and own the events since the last completion.
                    events = ({"decision_validated": active["data"]["counts"]["proposals"],
                               "broker_response": active["data"]["counts"]["responses"]} if matching else dict(db.execute(
                        "SELECT kind, COUNT(*) FROM events WHERE sequence > ? AND sequence < ? GROUP BY kind",
                        (previous, row["sequence"]))))
                    if record := _record(row, source_id, events):
                        run = record["data"]
                        if token:
                            record["id"] = run["runId"] = f"{source_id}-{token}"
                        if matching:
                            live = active["data"]
                            _live_event(live, row, at, payload)
                            record["at"] = live["startedAt"]
                            run["startedAt"] = live["startedAt"]
                            run["lastActivityAt"] = live["lastActivityAt"]
                            run["timeline"] = [*live["timeline"], *run["timeline"]]
                            run["inferenceModels"] = live["inferenceModels"]
                            if not run["configVersion"]:
                                run["configVersion"], run["configSnapshot"] = live["configVersion"], live["configSnapshot"]
                            active = None
                        version, values = run["configVersion"], run["configSnapshot"]
                        if values is not None and load_prior:
                            prior_version, prior_values = _previous_config(db, previous)
                        run["configChanges"] = ({} if version and version == prior_version and values == prior_values
                                                else _config_changes(prior_values, values))
                        if not token and values is None and events.get("inference_started"):
                            run["inferenceModels"] = _inference_models(db, previous, row["sequence"])
                        records[record["id"]] = record
                        prior_version, prior_values = version, values
                    else:
                        prior_version, prior_values = None, None
                        invalid = True
                    previous = row["sequence"]
                    load_prior = False
                after = rows[-1]["sequence"] if rows else high
                if after >= high and active:
                    run = active["data"]
                    if (run["status"] == "running" and datetime.fromisoformat(run["lastActivityAt"])
                            <= datetime.fromisoformat(_now()) - _HEARTBEAT_GRACE):
                        run["status"] = "interrupted"
                        records[active["id"]] = active
                yield list(records.values()), after, after < high, invalid, active, previous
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


def _refresh(storage, account, config, *, mark_failure=True, live=False):
    account_id = account["accountId"]
    state = storage.sync_state(account_id, "runs")
    source_id = config["sourceId"]
    saved_source, _, saved_cursor = (state["cursor"] or "").partition(":")
    if live and saved_source and saved_source != source_id:
        # A source change publishes its runs before saving the new connection.
        return 200, {"state": state}
    sequence, invalid, cursor_version, active_token, previous = (saved_cursor.split(":") + [""] * 5)[:5]
    current = saved_source == source_id and cursor_version == _CURSOR_VERSION and sequence.isdecimal()
    after = int(sequence) if current else 0
    previous = int(previous) if current and previous.isdecimal() else None
    active = None
    if current and _RUN_ID.fullmatch(active_token):
        active = storage.get_record(account_id, "runs", f"{source_id}-{active_token}")
    incomplete = after > 0 and invalid == "1"
    guard = {"expected_account_revision": account["revision"], "expected_revision": state["revision"]}
    try:
        path = _account_path(config["path"], account)
        if _source_id(path) != source_id:
            raise LedgerUnavailable("ledgerReplaced")
        # Keep the current source's cached runs available while an older parser's cursor is replayed.
        replace = after == 0 and saved_source != source_id
        with closing(_read(path, source_id, after, active, previous)) as batches:
            for records, cursor, has_more, invalid_rows, active, previous in batches:
                if _source_id(path) != source_id:
                    raise LedgerUnavailable("ledgerReplaced")
                incomplete |= invalid_rows
                partial = has_more or incomplete
                status = "partial" if partial else "available"
                active_token = active["id"].rsplit("-", 1)[-1] if active else ""
                position = f"{source_id}:{cursor}:{int(incomplete)}:{_CURSOR_VERSION}:{active_token}:{previous}"
                if live and not records and state["cursor"] == position and state["status"] == status:
                    continue
                state = storage.ingest_batch(
                    account_id, "runs", records, as_of=_now(), status=status, cursor=position,
                    reason_code="ledgerHistoryLimited" if partial else None, snapshot=replace, **guard,
                )
                replace = False
                guard["expected_revision"] = state["revision"]
    except LedgerUnavailable as error:
        if mark_failure and (not live or state["reasonCode"] != str(error)):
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
    item = {key: data.get(key) for key in ("runId", "sourceId", "recordedAt", "startedAt", "lastActivityAt",
                                         "status", "symbols", "counts")}
    item["symbols"] = item["symbols"] or []
    item["brokerLinks"] = (_linked(storage, account_id, data.get("brokerLinks"))
                           if detail else _object_list(data.get("brokerLinks")))
    item["counts"] = item["counts"] or {"orders": sum(link["kind"] == "order" for link in item["brokerLinks"]) or None}
    _, errors = _run_signals(data)
    item["errorTypes"] = sorted(errors)
    item["configVersion"] = data.get("configVersion")
    item["configStatus"] = ("recorded" if item["configVersion"] else
                            "partial" if data.get("inferenceModels") else "unavailable")
    timeline = _object_list(data.get("timeline"), limit=_LIVE_TIMELINE + 100)
    item["eventCount"] = len(timeline)
    if detail:
        item["configSnapshot"] = data.get("configSnapshot")
        item["configChanges"] = data.get("configChanges")
        item["inferenceModels"] = data.get("inferenceModels", [])
        item["timeline"] = [{**event, "brokerLinks": _linked(storage, account_id, event.get("brokerLinks"))}
                            for event in timeline]
    return item


def _change_source(storage, account, config, tail, method, payload, *, live):
    if method == "POST" and tail == ["source"]:
        try:
            path = _account_path(payload.get("path"), account)
            roots = [*(config or {}).get("roots", []), str(path.parent.parent.parent)]
            selected = {"path": str(path), "sourceId": _source_id(path), "roots": list(dict.fromkeys(roots))[-10:]}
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
        return _refresh(storage, account, config, live=live) if config else (409, {"error": "sourceNotConfigured"})


def dispatch(storage, account, action, tail, method, payload, query):
    if action != "runs":
        return None
    account_id = account["accountId"]
    if (method, tuple(tail)) in {("POST", ("source",)), ("DELETE", ("source",)), ("POST", ("refresh",))}:
        live = tail == ["refresh"] and (payload or {}).get("live") is True
        # Read the source choice under the same lock as refresh and source replacement.
        if not _SOURCE_WRITE_LOCK.acquire(blocking=not live):
            return 200, {"state": storage.sync_state(account_id, "runs")}
        try:
            saved = storage.get_record(account_id, "runsSource", "config")
            return _change_source(storage, account, saved["data"] if saved else None, tail, method, payload, live=live)
        finally:
            _SOURCE_WRITE_LOCK.release()
    if method != "GET":
        return None
    saved = storage.get_record(account_id, "runsSource", "config")
    config = saved["data"] if saved else None
    if tail == ["sources"]:
        current = config.get("path") if config else None
        return 200, {"candidates": [{**item, "current": item["path"] == current}
                                    for item in _candidates(account, (config or {}).get("roots", []))]}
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
            data = _present(storage, account_id, row, detail=True)
            cursor_source, _, _, cursor_version, active_token, _ = ((state["cursor"] or "").split(":") + [""] * 6)[:6]
            data["tracking"] = (cursor_source == source_id and cursor_version == _CURSOR_VERSION
                                and bool(active_token) and row["id"] == f"{source_id}-{active_token}")
            return 200, data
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
