"""Account-scoped analytics routes for the standalone loopback server."""

from datetime import datetime, time, timedelta, timezone
from decimal import Decimal
import sqlite3
from urllib.parse import unquote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from . import journal_settings, ledger, news, quote_paths, reports
from .storage import Conflict, Storage


_HISTORY = {"closed", "orders", "deals", "daily", "monthly"}
_ACTIVITY_SOURCES = {
    "open": "livePositions", "orders": "orders", "pending": "liveOrders", "deals": "deals",
}


def _param(query, name, default=None):
    values = query.get(name, [])
    return values[-1] if values else default


def _iso(stamp):
    return stamp.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _has_connection_fields(payload):
    return isinstance(payload, dict) and all(
        isinstance(payload.get(key), str) and payload[key].strip() for key in ("server", "login", "terminalPath")
    )


def report_scope(storage, account, query):
    zone = ZoneInfo(_param(query, "tz", account["reportingZone"]))
    state = storage.sync_state(account["accountId"], "deals")
    history = state["coveredRanges"]
    now = datetime.now(zone)
    default_end = datetime.combine(now.date() + timedelta(days=1), time.min, zone)
    defaults = (
        (min(window["from"] for window in history), max(window["to"] for window in history))
        if history else (_iso(default_end - timedelta(days=30)), _iso(default_end))
    )

    def boundary(value):
        stamp = datetime.fromisoformat(value)
        return _iso(stamp if stamp.tzinfo else stamp.replace(tzinfo=zone))

    start = boundary(_param(query, "from", defaults[0]))
    end = boundary(_param(query, "to", defaults[1]))
    if start >= end:
        raise ValueError("Choose an end after the start date.")
    return start, end, zone.key


def _number(value):
    try:
        return Decimal(str(value))
    except (ArithmeticError, ValueError, TypeError):
        return None


def _ticket(row):
    return _number(row.get("id") or row.get("positionId"))


def _data(name):
    return lambda row: row["data"].get(name)


def _data_number(name):
    return lambda row: _number(row["data"].get(name))


def _data_side(row):
    return "buy" if row["data"].get("type") in {0, 2, 4, 6} else "sell"


def _open_progress(name):
    """How much of the entry-to-level distance the current price covered, 0 to 100; a level of 0 means unset."""
    def key(row):
        data = row["data"]
        level, entry, price = _number(data.get(name)), _number(data.get("price_open")), _number(data.get("price_current"))
        if not level or entry is None or price is None or level == entry:
            return None
        return min(Decimal(100), max(Decimal(0), (price - entry) / (level - entry) * 100))
    return key


# Sortable columns per activity tab. A missing value always sorts last, in either direction.
_SORT_KEYS = {
    "closed": {
        "position": lambda row: _number(row["positionId"]), "symbol": lambda row: row.get("symbol"), "side": lambda row: row.get("side"),
        "opened": lambda row: row.get("openedAt"), "closed": lambda row: row.get("closedAt"), "held": lambda row: row.get("durationSeconds"),
        "net": lambda row: _number(row.get("netRealized")),
        "slpct": lambda row: _number(row.get("slPercent")), "tppct": lambda row: _number(row.get("tpPercent")), "session": lambda row: row.get("sessionLabel"), "coverage": lambda row: row.get("coverage"),
    },
    "open": {
        "position": _ticket, "symbol": _data("symbol"), "side": _data_side, "opened": lambda row: row["at"], "lots": _data_number("volume"),
        "entry": _data_number("price_open"), "price": _data_number("price_current"), "floating": _data_number("profit"),
        "sl": _data_number("sl"), "tp": _data_number("tp"),
        "slpct": _open_progress("sl"), "tppct": _open_progress("tp"),
    },
    "orders": {
        "ticket": _ticket, "symbol": _data("symbol"), "side": _data_side, "type": _data_number("type"), "requested": _data_number("price_open"),
        "lots": _data_number("volume_initial"), "unfilled": _data_number("volume_current"), "status": _data_number("state"), "completed": lambda row: row["at"],
    },
    "deals": {
        "id": _ticket, "symbol": _data("symbol"), "side": _data_side, "execution": _data_number("entry"), "executed": lambda row: row["at"],
        "price": _data_number("price"), "lots": _data_number("volume"), "gross": _data_number("profit"),
    },
    "daily": {"period": lambda row: row["period"], "deals": lambda row: row["deals"], "net": lambda row: _number(row["net"])},
}
_SORT_KEYS["pending"] = {**_SORT_KEYS["orders"], "completed": lambda row: row["at"]}
_SORT_KEYS["monthly"] = _SORT_KEYS["daily"]


def _sorted(rows, key, descending):
    known = [(key(row), row) for row in rows]
    present = sorted((item for item in known if item[0] is not None), key=lambda item: item[0], reverse=descending)
    return [row for _, row in present] + [row for value, row in known if value is None]


class AnalyticsApi:
    def __init__(self, storage: Storage, *, fixture: bool = False, connections=None):
        self.storage = storage
        self.fixture = fixture
        self.connections = connections

    def __call__(self, method, path, query, payload):
        try:
            return self.dispatch(method, path, query, payload)
        except ZoneInfoNotFoundError:
            return 400, {"error": "Choose a valid reporting timezone."}
        except KeyError:
            return 404, {"error": "The requested account or record is unavailable."}
        except Conflict as error:
            return 409, {"error": str(error)}
        except sqlite3.IntegrityError:
            return 409, {"error": "The account changed or was deleted. Reload and try again."}
        except (ValueError, TypeError):
            return 400, {"error": "Check the requested dates, account, or fields."}

    def dispatch(self, method, path, query, payload):
        if method == "GET" and path == "/api/accounts":
            return 200, {"accounts": self.storage.list_accounts(), "fixture": self.fixture}
        if method == "GET" and path == "/api/compare":
            selected = query.get("account", [])
            if not 2 <= len(selected) <= 4:
                return 400, {"error": "Choose two to four accounts."}
            account = self.storage.get_account(selected[0])
            start, end, zone = report_scope(self.storage, account, query)
            return 200, {"rows": reports.compare(self.storage, selected, start, end, zone=zone)}
        if method == "POST" and path == "/api/terminals":
            if self.fixture or self.connections is None:
                return 409, {"error": "Terminal selection is unavailable in the fixture workspace."}
            from .mt5_worker import install_roots
            from .terminal_choices import list_terminal_choices
            return 200, list_terminal_choices(self.connections.terminal_root, install_roots())
        if method == "POST" and path == "/api/detect":
            if self.connections is None:
                return 409, {"error": "Live broker access is unavailable in the fixture workspace."}
            detected = self.connections.detect(payload)
            if detected["status"] != "available":
                return 422, {"error": detected["reasonCode"]}
            return 200, {"account": detected["account"], "clockPolicy": None, "accounts": detected["accounts"]}
        if method == "POST" and path in {"/api/symbols", "/api/broker-time"}:
            if self.connections is None:
                return 409, {"error": "Live broker access is unavailable in the fixture workspace."}
            found = self.connections.symbols(payload) if path == "/api/symbols" else self.connections.broker_time(payload)
            if found["status"] != "available":
                return 422, {"error": found["reasonCode"]}
            return 200, {key: value for key, value in found.items() if key != "status"}
        if method == "POST" and path in {"/api/verify", "/api/accounts"} and not _has_connection_fields(payload):
            return 400, {"error": "Server, login and terminal path are required."}
        if method == "POST" and path == "/api/verify":
            if self.connections is None:
                return 409, {"error": "Live broker access is unavailable in the fixture workspace."}
            verified = self.connections.verify(payload)
            if verified["status"] != "available":
                return 422, {"error": verified["reasonCode"]}
            return 200, {"account": verified["account"]}
        if method == "POST" and path == "/api/accounts":
            if self.connections is None:
                return 409, {"error": "Live broker access is unavailable in the fixture workspace."}
            account = {"server": payload["server"].strip(), "login": payload["login"].strip()}
            return self.connections.save(payload, account)
        parts = unquote(path).strip("/").split("/")
        if method == "DELETE" and len(parts) == 3 and parts[:2] == ["api", "accounts"]:
            if self.connections is None:
                return 409, {"error": "The fixture workspace cannot delete accounts."}
            account_id = self.storage.get_account(parts[2])["accountId"]
            return 200, self.connections.delete(account_id)
        if len(parts) < 4 or parts[:2] != ["api", "accounts"]:
            return 404, {"error": "API route not found"}
        account = self.storage.get_account(parts[2])
        account_id = account["accountId"]
        action = parts[3]
        special = journal_settings.dispatch(self.storage, account, action, parts[4:], method, payload, allow_reactivate=self.fixture)
        if special is not None:
            return special
        if self.fixture and action == "runs" and method != "GET":
            return 409, {"error": "The fixture workspace cannot open a live ledger."}
        run_result = ledger.dispatch(self.storage, account, action, parts[4:], method, payload, query)
        if run_result is not None:
            return run_result
        review = news.dispatch(self.storage, account, action, parts[4:], method, payload, allow_catalog=not self.fixture)
        if review is not None:
            return review
        if method == "GET" and action == "loss-cohorts" and len(parts) == 4:
            start, end, _ = report_scope(self.storage, account, query)
            return 200, quote_paths.loss_cohorts(self.storage, account_id, start, end)
        if method == "GET" and action == "loss-analysis" and len(parts) == 4:
            start, end, _ = report_scope(self.storage, account, query)
            return 200, quote_paths.loss_analysis(self.storage, account_id, start, end)
        if method == "GET" and action == "positions" and len(parts) == 6 and parts[5] == "quotes":
            return 200, quote_paths.position_path(
                self.storage, account_id, parts[4], after_minutes=int(_param(query, "afterMinutes", "60")),
            )
        if method == "POST" and action == "positions" and len(parts) == 7 and parts[5:] == ["quotes", "import"]:
            if self.connections is None:
                return 409, {"error": "Live broker access is unavailable in the fixture workspace."}
            after = (payload or {}).get("afterMinutes", 0)
            if type(after) is not int or not 0 <= after <= 1440:
                raise ValueError("Select a post-close window between 0 and 1440 minutes.")
            symbol, start, end = quote_paths.quote_window(self.storage, account_id, parts[4], after)
            attempted = quote_paths.quotes_attempted(self.storage, account_id, symbol, start, end)
            force = (payload or {}).get("force", False)
            if type(force) is not bool:
                raise ValueError("Force must be a boolean.")
            if attempted and not force:
                state = self.storage.sync_state(account_id, f"ticks:{symbol}")
            else:
                state = self.connections.refresh_ticks(account_id, symbol, _iso(start), _iso(end), force=force)
            return 200, {"symbol": symbol, "from": _iso(start), "to": _iso(end), "attempted": attempted,
                         "windowRead": quote_paths.quotes_attempted(self.storage, account_id, symbol, start, end), "state": state}
        if method == "GET" and action == "quote-backfill" and len(parts) == 4:
            return 200, self.connections.backfill_status(account_id) if self.connections else {"running": False, "total": 0, "done": 0}
        if action == "refresh" and method == "POST":
            if self.connections is None:
                return 409, {"error": "Live broker access is unavailable in the fixture workspace."}
            start, end, _ = report_scope(self.storage, account, query)
            if "to" not in query:
                # The report default stops where the last import did; a refresh has to reach the present.
                end = datetime.now(timezone.utc).isoformat()
            return 200, self.connections.refresh(account_id, start, end)
        if method != "GET":
            return 404, {"error": "API route not found"}
        if action == "note-references" and len(parts) == 4:
            return 200, {"rows": reports.note_references(self.storage, account, _param(query, "q", ""))}
        if action == "status":
            sources = ("deals", "orders", "livePositions", "liveOrders", "accountSnapshot", "runs")
            return 200, {source: self.storage.sync_state(account_id, source) for source in sources}
        if action in {"overview", "activity"}:
            scope = report_scope(self.storage, account, query)
            if action == "overview":
                start, end, zone = scope
                report = reports.overview(self.storage, account_id, start, end, zone=zone)
                span = datetime.fromisoformat(end) - datetime.fromisoformat(start)
                previous = _iso(datetime.fromisoformat(start) - span)
                covered_start = min((item["from"] for item in report["source"]["coveredRanges"]), default=start)
                if report["source"]["completeForScope"] and covered_start <= previous:
                    prior = reports.overview(self.storage, account_id, previous, start, zone=zone)
                    report["priorRealizedNet"] = prior["realizedNet"] if prior["source"]["completeForScope"] else None
                points = [point for key in ("best", "worst") for point in report["positionPatterns"].get(key, [])]
                if points:
                    wanted = {point["positionId"] for point in points}
                    full = [row for row in reports.positions(self.storage, account_id) if row["positionId"] in wanted]
                    for row in self._with_level_progress(account_id, full):
                        for point in points:
                            if point["positionId"] == row["positionId"]:
                                point["slPercent"], point["tpPercent"] = row["slPercent"], row["tpPercent"]
                return 200, report
            return 200, self.activity(account_id, query, scope)
        if len(parts) == 5 and action in {"positions", "orders", "deals"}:
            row = self.detail(account_id, action, parts[4])
            if row is not None:
                return 200, row
            return 404, {"error": "This record is unavailable for the selected account."}
        return 404, {"error": "API route not found"}

    def _with_level_progress(self, account_id, rows):
        """Closed rows gain how far toward the stop and take profit the price got, as the position page's
        "% of the way" measure (100 when the level was reached)."""
        paths = quote_paths._loss_paths(self.storage, self.storage.get_account(account_id), rows)
        return [{**{key: value for key, value in row.items() if key != "events"},
                 "slPercent": paths[row["positionId"]].get("stopLossPercent"),
                 "tpPercent": paths[row["positionId"]].get("takeProfitPercent")} for row in rows]

    def activity(self, account_id, query, scope):
        start, end, zone = scope
        tab = _param(query, "tab", "closed")
        limit = min(250, max(1, int(_param(query, "limit", "20"))))
        if tab == "closed":
            source = "deals"
            rows = [
                row for row in reports.positions(self.storage, account_id)
                if row.get("closedAt") and start <= _iso(datetime.fromisoformat(row["closedAt"])) < end
            ]
            filters = {"symbol": "symbol", "side": "side", "session": "sessionId"}
            for key, field in filters.items():
                value = _param(query, key)
                if value:
                    rows = [row for row in rows if (row.get(field) or (row.get("sessionLabel") if key == "session" else None)) == value]
            cohort = _param(query, "cohort")
            if cohort:
                distribution, _, band = cohort.partition(":")
                if distribution in {"giveback", "timeInProfit"} and band:
                    analysis = quote_paths.loss_analysis(self.storage, account_id, start, end)
                    ids = {
                        position_id for bucket in analysis[distribution] if bucket["key"] == band
                        for position_id in bucket["positionIds"]
                    }
                else:
                    ids = set(quote_paths.loss_cohorts(self.storage, account_id, start, end).get(cohort, []))
                rows = [row for row in rows if row["positionId"] in ids]
            result = _param(query, "result")
            if result in {"win", "loss", "flat"}:
                outcome = {"win": 1, "loss": -1, "flat": 0}[result]
                matching = []
                for row in rows:
                    known = row.get("netRealized")
                    if known is not None:
                        net = Decimal(known)
                        if (net > 0) - (net < 0) == outcome:
                            matching.append(row)
                rows = matching
            day = _param(query, "day")
            if day:
                rows = [row for row in rows if datetime.fromisoformat(row["closedAt"]).astimezone(ZoneInfo(zone)).date().isoformat() == day]
            hour = _param(query, "hour")
            if hour is not None:
                rows = [row for row in rows if row.get("openedAt") and datetime.fromisoformat(row["openedAt"]).astimezone(ZoneInfo(zone)).hour == int(hour)]
        elif tab in {"daily", "monthly"}:
            source = "deals"
            rows = self._periods(account_id, scope, tab)
        elif tab in _ACTIVITY_SOURCES:
            source = _ACTIVITY_SOURCES[tab]
            bounds = {"start": start, "end": end} if tab in _HISTORY else {}
            rows = self.storage.records(account_id, source, **bounds)
            side_filter = _param(query, "side")
            if side_filter and tab != "deals":
                buys = {0, 2, 4, 6}
                sells = {1, 3, 5, 7}
                types = buys if side_filter in {"buy", "long"} else sells
                rows = [row for row in rows if row["data"].get("type") in types]
            status = _param(query, "status")
            if status:
                by_name = {"started": 0, "placed": 1, "canceled": 2, "partial": 3, "filled": 4, "rejected": 5, "expired": 6}
                expected = by_name.get(status)
                if expected is not None:
                    rows = [row for row in rows if row["data"].get("state") == expected]
            symbol = _param(query, "symbol")
            if symbol:
                rows = [row for row in rows if row["data"].get("symbol") == symbol]
        else:
            raise ValueError("Unknown activity tab")
        if tab == "closed":
            rows.sort(key=lambda row: (row["closedAt"], int(row["positionId"])), reverse=True)
            rows = self._with_level_progress(account_id, rows)
        search = _param(query, "q", "").casefold().strip()
        if search:
            rows = [
                row for row in rows
                if search in str(row.get("positionId") or row.get("id") or row.get("period")).casefold()
                or search in str(row.get("symbol") or row.get("data", {}).get("symbol", "")).casefold()
            ]
        offset = max(0, int(_param(query, "offset", "0")))
        sort = _param(query, "sort")
        if sort == "oldest":
            rows.reverse()
        elif sort in _SORT_KEYS.get(tab, {}):
            rows = _sorted(rows, _SORT_KEYS[tab][sort], _param(query, "dir") == "desc")
        if _param(query, "ids"):
            # Every record that matches the filters, for "select all", with no paging.
            return {"ids": [str(row.get("positionId") or row.get("id") or row.get("period")) for row in rows], "count": len(rows)}
        return {
            "rows": rows[offset:offset + limit],
            "count": len(rows),
            "nextOffset": offset + limit if offset + limit < len(rows) else None,
            "state": self.storage.sync_state(account_id, source),
            "scope": {"from": start, "to": end, "timezone": zone, "tab": tab},
        }

    def _periods(self, account_id, scope, tab):
        start, end, zone = scope
        totals = {}
        zone_info = ZoneInfo(zone)
        for row in self.storage.records(account_id, "deals", start=start, end=end):
            deal = row["data"]
            if deal.get("type") not in {0, 1}:
                continue
            period = datetime.fromisoformat(row["at"]).astimezone(zone_info).date().isoformat()
            if tab == "monthly":
                period = period[:7]
            totals.setdefault(period, [Decimal(0), 0])
            totals[period][0] += sum(Decimal(deal[key]) for key in ("profit", "commission", "swap", "fee") if deal.get(key) is not None)
            totals[period][1] += 1
        return [{"period": key, "net": str(value[0]), "deals": value[1]} for key, value in sorted(totals.items(), reverse=True)]

    def detail(self, account_id, action, record_id):
        if action == "positions":
            position = next((item for item in reports.positions(self.storage, account_id) if item["positionId"] == record_id), None)
            if position is None:
                return None
            linked_orders = {
                event["orderTicket"] for event in position["events"] if event.get("orderTicket")
            }
            position["related"] = [
                {"kind": "orders", "id": order_id}
                for order_id in sorted(linked_orders)
                if self.storage.get_record(account_id, "orders", order_id) or self.storage.get_record(account_id, "liveOrders", order_id)
            ]
            return position
        row = self.storage.get_record(account_id, action, record_id)
        if row is None and action == "orders":
            row = self.storage.get_record(account_id, "liveOrders", record_id)
        if row is None:
            return None
        row["related"] = []
        data = row["data"]
        if action == "deals":
            order_id = str(data.get("order", "0"))
            if self.storage.get_record(account_id, "orders", order_id) or self.storage.get_record(account_id, "liveOrders", order_id):
                row["related"].append({"kind": "orders", "id": order_id})
            position_id = str(data.get("position_id", "0"))
            if position_id != "0" and any(item["positionId"] == position_id for item in reports.positions(self.storage, account_id)):
                row["related"].append({"kind": "positions", "id": position_id})
        if action == "orders":
            row["events"] = sorted(
                (deal for deal in self.storage.records(account_id, "deals") if str(deal["data"].get("order")) == record_id),
                key=lambda deal: (deal["at"] or "", int(deal["id"])),
            )
            row["related"] = [{"kind": "deals", "id": event["id"]} for event in row["events"]]
        return row
