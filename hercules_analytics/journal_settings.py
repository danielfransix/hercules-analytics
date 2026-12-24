"""Account-scoped journal and settings routes for the standalone workspace."""

from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
import json
import re
from uuid import uuid4
from zoneinfo import ZoneInfo


_PREFERENCES = {
    "theme": "system", "refreshSeconds": 0, "startingBalance": None,
    "color": None, "accountType": "unknown",
}
_CLOCK = re.compile(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]")
_DEFAULT_SESSIONS = (
    {"id": "fx-1-sydney", "name": "Sydney", "timezone": "Australia/Sydney", "start": "08:00", "end": "17:00"},
    {"id": "fx-2-tokyo", "name": "Tokyo", "timezone": "Asia/Tokyo", "start": "09:00", "end": "18:00"},
    {"id": "fx-3-london", "name": "London", "timezone": "Europe/London", "start": "08:00", "end": "17:00"},
    {"id": "fx-4-new-york", "name": "New York", "timezone": "America/New_York", "start": "08:00", "end": "17:00"},
)


def _revision(body, name="revision"):
    value = body.get(name)
    if type(value) is not int or value < 0:
        raise ValueError("A valid revision is required.")
    return value


def _entry(kind, key, zone):
    if kind in {"trade", "position"}:
        if not re.fullmatch(r"[1-9][0-9]{0,19}", key) or int(key) >= 2**64:
            raise ValueError("A stable position ID is required.")
        return "position", key
    calendar, marker, explicit_zone = key.partition("@")
    zone = ZoneInfo(explicit_zone if marker else zone).key
    if kind == "day" and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", calendar):
        date.fromisoformat(calendar)
    elif kind == "week" and re.fullmatch(r"[0-9]{4}-W[0-9]{2}", calendar):
        date.fromisocalendar(int(calendar[:4]), int(calendar[-2:]), 1)
    elif kind == "month" and re.fullmatch(r"[0-9]{4}-[0-9]{2}", calendar):
        date.fromisoformat(calendar + "-01")
    else:
        raise ValueError("Choose a valid journal period.")
    return kind, f"{calendar}@{zone}"


def _text(value, limit, *, optional=False):
    if optional and value is None:
        return None
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError("Text is missing or too long.")
    return value


def _document(value):
    if isinstance(value, dict):
        if value.keys() - {"markdown", "mood", "ruleAdherence", "rating", "tags"}:
            raise ValueError("Unsupported journal field.")
        result = {"markdown": _text(value.get("markdown", ""), 20_000)}
        for key in ("mood", "ruleAdherence"):
            if key in value:
                result[key] = _text(value[key], 64, optional=True)
        if "rating" in value:
            rating = value["rating"]
            if rating is not None and (type(rating) is not int or not 1 <= rating <= 5):
                raise ValueError("Rating must be between one and five.")
            result["rating"] = rating
        if "tags" in value:
            tags = value["tags"]
            if not isinstance(tags, list) or len(tags) > 20:
                raise ValueError("Use at most 20 tags.")
            result["tags"] = [_text(tag, 64) for tag in tags]
        return json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    return _text(value, 20_000, optional=True)


def _notes(storage, account, tail, method, body):
    account_id = account["accountId"]
    if not tail:
        return (200, {"notes": storage.notes(account_id)}) if method == "GET" else None
    is_draft = method == "PUT" and tail[-1] == "draft"
    entry = tail[1:-1] if is_draft else tail[1:]
    kind, key = _entry(tail[0], "/".join(entry), account["reportingZone"])
    if method == "GET":
        return 200, storage.get_note(account_id, kind, key)
    if method == "PUT":
        if "content" not in body:
            raise ValueError("Supply note content or null to clear it.")
        save = storage.save_draft if is_draft else storage.save_note
        return 200, save(
            account_id, kind, key, _document(body["content"]),
            expected_revision=_revision(body), expected_draft_revision=_revision(body, "draftRevision"),
        )
    return None


def _replace(storage, account, source, records, revision):
    return storage.ingest_batch(
        account["accountId"], source,
        [{"id": row["id"], "at": None, "data": row} for row in records],
        expected_revision=revision, expected_account_revision=account["revision"],
        as_of=datetime.now(timezone.utc).isoformat(), snapshot=True,
    )


def _preferences(storage, account):
    account_id = account["accountId"]
    state = storage.sync_state(account_id, "preferences")
    record = storage.get_record(account_id, "preferences", "account")
    current = dict(record["data"]) if record else {}
    current.pop("id", None)
    return {**_PREFERENCES, **current}, state["revision"]


def _balance(value):
    text = _text(value, 40, optional=True)
    if text in {None, ""}:
        return None
    try:
        balance = Decimal(text)
    except InvalidOperation as error:
        raise ValueError("Enter a valid starting balance.") from error
    if not balance.is_finite() or balance < 0 or balance.adjusted() > 17 or balance.as_tuple().exponent < -12:
        raise ValueError("Enter a valid nonnegative starting balance.")
    return format(balance, "f")


def _update_preferences(current, body):
    if body.keys() - (_PREFERENCES.keys() | {"revision"}):
        raise ValueError("Unsupported account preference.")
    updated = {**current, **{key: body[key] for key in _PREFERENCES if key in body}}
    if updated["theme"] not in ("system", "light", "dark"):
        raise ValueError("Choose a supported theme.")
    refresh = updated["refreshSeconds"]
    if type(refresh) is not int or not (refresh == 0 or 15 <= refresh <= 3600):
        raise ValueError("Choose Off or a refresh interval between 15 and 3,600 seconds.")
    if updated["accountType"] not in ("unknown", "demo", "live"):
        raise ValueError("Choose a supported account type.")
    color = updated["color"]
    if color is not None and (not isinstance(color, str) or not re.fullmatch(r"#[A-Fa-f0-9]{6}", color)):
        raise ValueError("Choose a valid account color.")
    updated["startingBalance"] = _balance(updated["startingBalance"])
    return updated


def _settings(storage, account, tail, method, body):
    if tail == ["profile"] and method == "PATCH":
        if body.keys() - {"revision", "label", "reportingZone"}:
            raise ValueError("Unsupported account profile field.")
        label, zone = body.get("label"), body.get("reportingZone")
        if label is not None and not _text(label, 100).strip():
            raise ValueError("Enter an account nickname.")
        if zone is not None:
            ZoneInfo(_text(zone, 100))
        return 200, {"account": storage.save_account(
            account["server"], account["login"], account["currency"],
            label=label.strip() if label is not None else None,
            reporting_zone=zone, expected_revision=_revision(body),
        )}
    if tail or method not in {"GET", "PATCH"}:
        return None
    current, revision = _preferences(storage, account)
    if method == "PATCH":
        current = _update_preferences(current, body)
        state = _replace(storage, account, "preferences", [{"id": "account", **current}], _revision(body))
        revision = state["revision"]
    return 200, {"account": account, "preferences": current, "revision": revision}


def _session(row):
    if not isinstance(row, dict):
        raise ValueError("Invalid session.")
    session_id = row.get("id") or uuid4().hex
    if not isinstance(session_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", session_id):
        raise ValueError("Choose a stable session identifier.")
    start, end = row.get("start"), row.get("end")
    if not all(isinstance(boundary, str) and _CLOCK.fullmatch(boundary) for boundary in (start, end)) or start == end:
        raise ValueError("Enter distinct session boundaries in HH:MM.")
    zone = ZoneInfo(_text(row.get("timezone"), 100)).key
    name = _text(row.get("name") or row.get("label") or session_id, 100).strip()
    if not name:
        raise ValueError("Enter a session name.")
    return {"id": session_id, "name": name, "timezone": zone, "start": start, "end": end}


def effective_sessions(source, records):
    # Revision zero means the account has never saved a session list.
    return [row["data"] for row in records] if source["revision"] else [dict(row) for row in _DEFAULT_SESSIONS]


def _sessions(storage, account, method, body):
    if method == "GET":
        source = storage.sync_state(account["accountId"], "sessions")
        records = storage.records(account["accountId"], "sessions")
        rows = [_session(row) for row in effective_sessions(source, records)]
    elif method in {"PUT", "PATCH"}:
        rows = body.get("sessions")
        if not isinstance(rows, list) or len(rows) > 32:
            raise ValueError("Supply up to 32 trading sessions.")
        rows = [_session(row) for row in rows]
        source = _replace(storage, account, "sessions", rows, _revision(body))
    else:
        return None
    return 200, {"sessions": sorted(rows, key=lambda row: row["id"]), "revision": source["revision"]}


def dispatch(storage, account, action, tail, method, payload, *, allow_reactivate=False):
    body = payload or {}
    if action == "notes":
        return _notes(storage, account, tail, method, body)
    if action == "settings":
        return _settings(storage, account, tail, method, body)
    if action == "sessions" and not tail:
        return _sessions(storage, account, method, body)
    return None
