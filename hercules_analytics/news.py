"""Replayable, account-scoped market news checks against an explicit local catalog."""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from . import reports
from .storage import Conflict


_KIND = "tradeNews"
_SOURCE = "localCatalog"
_MAX_MINUTES = 24 * 60
_MAX_FILE_BYTES = 4 * 1024 * 1024
_MAX_ARTICLES = 5_000
_RESULT_LIMIT = 100
_INTERRUPTED_AFTER = timedelta(minutes=1)


def _utc(value):
    if not isinstance(value, str) or not value:
        raise ValueError("An aware timestamp is required.")
    stamp = datetime.fromisoformat(value)
    if stamp.utcoffset() is None:
        raise ValueError("An aware timestamp is required.")
    return stamp.astimezone(timezone.utc)


def _iso(stamp):
    return stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _minutes(value):
    if type(value) is not int or not 0 <= value <= _MAX_MINUTES:
        raise ValueError("Choose a whole number of minutes between zero and 1,440.")
    return value


def _text(value, limit):
    if not isinstance(value, str) or len(value) > limit or not value.strip() or not value.isprintable():
        raise ValueError("Invalid catalog text.")
    return value.strip()


def _source_url(value):
    url = _text(value, 2048)
    if any(letter.isspace() for letter in url) or chr(92) in url:
        raise ValueError("Invalid source link.")
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username is not None or parsed.password is not None:
        raise ValueError("Source links must use HTTPS without credentials.")
    if parsed.port not in {None, 443}:
        raise ValueError("Source links must use the default HTTPS port.")
    return url, parsed.hostname


def _article(data, symbol):
    if not isinstance(data, dict) or not isinstance(data.get("symbols"), list):
        raise ValueError("Expected an article with explicit broker symbols.")
    symbols = [_text(item, 128).casefold() for item in data["symbols"]]
    if symbol.casefold() not in symbols:
        return None
    occurred = _utc(data["occurredAt"]) if data.get("occurredAt") else None
    published = _utc(data["publishedAt"]) if data.get("publishedAt") else None
    matched = occurred or published
    if matched is None:
        raise ValueError("Expected an occurrence or publication timestamp.")
    url, host = _source_url(data.get("url"))
    return matched, {
        "title": _text(data.get("title"), 400),
        "url": url,
        "source": _text(data.get("source", host), 120),
        "occurredAt": _iso(occurred) if occurred else None,
        "publishedAt": _iso(published) if published else None,
        "matchedAt": _iso(matched),
        "matchedBy": "occurrence" if occurred else "publication",
    }


class LocalCatalog:
    """Read one app-configured JSON catalog. The server never fetches article links."""

    def __init__(self, path):
        self.path = Path(path)

    def search(self, request, now):
        if not self.path.is_absolute() or (os.name == "nt" and self.path.drive.startswith(chr(92) * 2)):
            raise ValueError("Select an existing local article catalog.")
        path = self.path.resolve(strict=True)
        if os.name == "nt" and path.drive.startswith(chr(92) * 2):
            raise ValueError("The article catalog must be on a local drive.")
        if not path.is_file():
            raise ValueError("Select an existing local article catalog.")
        with path.open("rb") as source:
            raw = source.read(_MAX_FILE_BYTES + 1)
        if len(raw) > _MAX_FILE_BYTES:
            raise ValueError("The article catalog is too large.")
        data = json.loads(raw)
        if not isinstance(data, dict) or data.get("schemaVersion") != 1:
            raise ValueError("Unsupported article catalog schema.")
        articles, coverage = data.get("articles"), data.get("coverage")
        if not isinstance(articles, list) or len(articles) > _MAX_ARTICLES or not isinstance(coverage, dict):
            raise ValueError("Invalid article catalog.")
        coverage_start, coverage_end = _utc(coverage.get("from")), _utc(coverage.get("to"))
        if coverage_start >= coverage_end:
            raise ValueError("Invalid catalog coverage.")
        start, end = _utc(request["from"]), _utc(request["to"])
        overlap_start, overlap_end = max(coverage_start, start), min(coverage_end, end, now)
        has_coverage = overlap_start < overlap_end

        results = {}
        invalid = False
        if has_coverage:
            for data in articles:
                try:
                    candidate = _article(data, request["symbol"])
                    if candidate is None:
                        continue
                    matched, details = candidate
                    if overlap_start <= matched < overlap_end:
                        results[(details["url"], matched)] = details
                except ValueError:
                    invalid = True

        ordered = sorted(results.values(), key=lambda row: (row["matchedAt"], row["url"]), reverse=True)
        result = {
            "articles": ordered[:_RESULT_LIMIT],
            "searchedThrough": _iso(overlap_end) if has_coverage else None,
            "coveredFrom": _iso(overlap_start) if has_coverage else None,
            "coveredTo": _iso(overlap_end) if has_coverage else None,
        }
        complete = has_coverage and overlap_start == start and overlap_end == end and not invalid and len(ordered) <= _RESULT_LIMIT
        return result, complete


def _request(storage, account_id, payload):
    kind, record_id = payload.get("kind"), payload.get("recordId")
    if (
        kind not in ("positions", "orders") or not isinstance(record_id, str)
        or not 1 <= len(record_id) <= 20 or not record_id.isascii()
        or not record_id.isdecimal() or record_id[0] == "0"
    ):
        raise ValueError("Choose a valid order or closed position.")
    if kind == "positions":
        position = next(
            (row for row in reports.positions(storage, account_id) if row["positionId"] == record_id),
            None,
        )
        if position is None:
            raise KeyError("Position not found.")
        anchor, symbol = position.get("closedAt"), position.get("symbol")
    else:
        order = storage.get_record(account_id, "orders", record_id)
        if order is None:
            if storage.get_record(account_id, "liveOrders", record_id) is None:
                raise KeyError("Order not found.")
            raise ValueError("News checks require a recorded terminal event.")
        anchor, symbol = order["at"], order["data"].get("symbol")
    anchor = _utc(anchor)
    symbol = _text(symbol, 128)
    before, after = _minutes(payload.get("beforeMinutes", 30)), _minutes(payload.get("afterMinutes", 30))
    if before + after == 0:
        raise ValueError("Choose a positive news window.")
    return {
        "source": _SOURCE, "symbol": symbol, "anchor": _iso(anchor),
        "beforeMinutes": before, "afterMinutes": after,
        "from": _iso(anchor - timedelta(minutes=before)), "to": _iso(anchor + timedelta(minutes=after)),
    }


def _job(storage, account_id, job_id):
    job = storage.get_job(account_id, job_id)
    if job["kind"] != _KIND:
        raise KeyError("News check not found.")
    return job


def _interrupted(job, now):
    return job["status"] == "running" and now - _utc(job["updatedAt"]) > _INTERRUPTED_AFTER


def _run(storage, account_id, job, provider, now):
    try:
        active = storage.update_job(
            account_id, job["jobId"], expected_revision=job["revision"],
            status="running", result=job["result"],
        )
    except Conflict:
        return _job(storage, account_id, job["jobId"])
    if provider is None:
        status, result, reason = "failed", job["result"], "sourceNotConfigured"
    else:
        try:
            result, complete = provider.search(active["request"], now)
            status, reason = ("completed", None) if complete else ("partial", "coverageIncomplete")
        except (OSError, ValueError, OverflowError, RecursionError):
            status, result, reason = "failed", job["result"], "sourceUnavailable"
    return storage.update_job(
        account_id, active["jobId"], expected_revision=active["revision"],
        status=status, result=result, reason_code=reason,
    )


def dispatch(storage, account, action, tail, method, payload, *, allow_catalog=True, provider=None, now=None):
    if action != "news":
        return None
    account_id = account["accountId"]
    now = now if now is not None else datetime.now(timezone.utc)
    if len(tail) == 1 and method == "GET":
        job = _job(storage, account_id, tail[0])
        if _interrupted(job, now):
            return 200, {**job, "status": "failed", "reasonCode": "interrupted"}
        return 200, job
    retry = len(tail) == 2 and tail[1] == "retry"
    if method != "POST" or (tail and not retry):
        return 404, {"error": "News route not found."}
    if retry:
        job = _job(storage, account_id, tail[0])
        if job["status"] == "running" and not _interrupted(job, now):
            return 200, job
    else:
        request = _request(storage, account_id, payload)
        key = json.dumps(request, sort_keys=True, separators=(",", ":"))
        job = storage.create_job(account_id, _KIND, key, request)
        if job["status"] != "queued":
            if _interrupted(job, now):
                return 200, {**job, "status": "failed", "reasonCode": "interrupted"}
            return 200, job
    if provider is None and allow_catalog and (catalog := os.environ.get("HERCULES_ANALYTICS_NEWS_CATALOG")):
        provider = LocalCatalog(catalog)
    return 200, _run(storage, account_id, job, provider, now)
