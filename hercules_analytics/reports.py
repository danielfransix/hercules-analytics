"""Reconcile broker evidence without treating missing history as a zero result."""

from collections import defaultdict
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .broker_time import BrokerClock, DataUnavailable
from .journal_settings import effective_sessions
from .storage import Conflict


ZERO = Decimal(0)
MONEY_FIELDS = ("profit", "commission", "swap", "fee")
TRADES = {0, 1}
POSITION_DEALS = TRADES | {7, 8, 9, 10, 11, 13, 14}
COMMISSIONS = {7, 8, 9, 10, 11}
CANCELED_TRADES = {13, 14}
ENTRY_KIND = {0: "in", 1: "out", 2: "inOut", 3: "outBy"}
USABLE = {"available", "partial", "stale"}
HOLDING_BANDS = (
    ("under-15m", "Under 15 min"), ("15m-to-under-1h", "15 min to under 1 h"),
    ("1h-to-4h", "1–4 h"), ("over-4h", "Over 4 h"),
)
PNL_BANDS = (
    ("under-minus-200", "Under −200"), ("minus-200-to-under-0", "−200 to under 0"),
    ("0-to-under-200", "0 to under 200"), ("200-plus", "200+"),
)
SIZE_BANDS = (
    ("under-025", "Under 0.25"), ("025-to-under-050", "0.25 to under 0.50"),
    ("050-to-under-100", "0.50 to under 1.00"), ("100-plus", "1.00+"),
)


def _decimal(value):
    try:
        result = Decimal(str(value))
        return result if result.is_finite() else None
    except InvalidOperation:
        return None


def _text(value):
    return format(value, "f") if value is not None else None


def _utc(value):
    instant = datetime.fromisoformat(value)
    if instant.utcoffset() is None:
        raise ValueError("An ISO timestamp with a timezone is required.")
    return instant.astimezone(timezone.utc)


def _iso(instant):
    return instant.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _net(data):
    fields = [_decimal(data.get(field)) for field in MONEY_FIELDS]
    return sum(fields, ZERO) if all(amount is not None for amount in fields) else None


def _positive_id(value):
    return isinstance(value, str) and value.isascii() and value.isdecimal() and int(value) > 0


def _boundary(local, zone):
    candidates = set()
    for fold in (0, 1):
        actual = local.replace(tzinfo=zone, fold=fold).astimezone(timezone.utc)
        if actual.astimezone(zone).replace(tzinfo=None) == local:
            candidates.add(actual)
    return next(iter(candidates)) if len(candidates) == 1 else None


def assign_session(opened_at, sessions):
    """Assign by first fill, choosing the latest actual opening and then the lowest ID."""
    if opened_at is None:
        return None, "Session unavailable"
    opened = _utc(opened_at)
    matching = []
    for session in sessions:
        try:
            zone = ZoneInfo(session["timezone"])
            start, end = time.fromisoformat(session["start"]), time.fromisoformat(session["end"])
            if start.tzinfo or end.tzinfo or start == end:
                raise ValueError
            local = opened.astimezone(zone).replace(tzinfo=None)
            for back in (1, 0) if end < start else (0,):
                day = local.date() - timedelta(days=back)
                local_start = datetime.combine(day, start)
                local_end = datetime.combine(day + timedelta(days=end < start), end)
                if not local_start <= local < local_end:
                    continue
                actual_start, actual_end = _boundary(local_start, zone), _boundary(local_end, zone)
                if actual_start is None or actual_end is None:
                    return None, "Session unavailable"
                if actual_start <= opened < actual_end:
                    matching.append((actual_start, session["id"], session.get("label") or session.get("name") or session["id"]))
        except (KeyError, TypeError, ValueError, ZoneInfoNotFoundError):
            return None, "Session unavailable"
    if not matching:
        return None, "Outside session"
    latest = max(candidate[0] for candidate in matching)
    _, session_id, label = min(candidate for candidate in matching if candidate[0] == latest)
    return session_id, label


def _covers(state, start, end):
    if state["status"] not in USABLE or start is None or end is None:
        return False
    if any(gap["from"] < end and start < gap["to"] for gap in state["gaps"]):
        return False
    boundary = start
    for period in sorted(state["coveredRanges"], key=lambda item: item["from"]):
        if period["from"] > boundary:
            break
        boundary = max(boundary, period["to"])
        if boundary >= end:
            return True
    return False


def _record_key(row):
    return row["at"] is None, row["at"] or "", int(row["id"]) if _positive_id(row["id"]) else 0, row["id"]


def _apply_entry(before, change, entry):
    if entry == 0 and (before == 0 or before * change > 0):
        return before + change
    if entry in {1, 3} and before * change < 0 and abs(change) <= abs(before):
        return before + change
    if entry == 2 and before * change < 0 and abs(change) > abs(before):
        return before + change
    return None


def _position(account_id, position_id, rows, live, live_state, deal_state, sessions):
    signed = total = peak_lots = ZERO
    opened = closed = side = symbol = entry_price = None
    complete = True
    costs_known = True
    events = []
    for row in sorted(rows, key=_record_key):
        data = row["data"]
        kind, booked = data.get("type"), _net(data)
        costs_known = costs_known and booked is not None and row["at"] is not None
        total += booked if booked is not None else ZERO
        if kind in TRADES:
            symbol = symbol or data.get("symbol")
            entry, volume, price = data.get("entry"), _decimal(data.get("volume")), _decimal(data.get("price"))
            valid = row["at"] is not None and volume is not None and volume > 0
            change = (-volume if kind == 1 else volume) if valid else None
            after = _apply_entry(signed, change, entry) if change is not None and complete else None
            if after is None or (opened is not None and closed is not None):
                complete = False
            else:
                if opened is None:
                    opened, side = row["at"], "buy" if after > 0 else "sell"
                if entry == 0:
                    entry_price = (
                        (entry_price * abs(signed) + price * abs(change)) / abs(after)
                        if signed and entry_price is not None and price is not None
                        else price if not signed else None
                    )
                elif entry == 2:
                    entry_price = price
                signed = after
                peak_lots = max(peak_lots, abs(signed))
                if signed == 0:
                    closed, entry_price = row["at"], None
        elif kind in CANCELED_TRADES:
            complete = False
        events.append({
            "dealId": row["id"], "at": row["at"], "entryKind": ENTRY_KIND.get(data.get("entry"), "unknown") if kind in TRADES else "adjustment",
            "orderTicket": data["order"] if _positive_id(data.get("order")) else None,
            "signedLots": _text(signed) if complete and opened else None,
            "openPrice": _text(entry_price) if complete else None,
            "bookedNet": _text(total) if costs_known else None, "raw": data,
        })
    if live and closed and closed >= (live_state["asOf"] or ""):
        live = None
    live_raw = live["data"] if live else {}
    as_of = live_state["asOf"] if live else closed or next((row["at"] for row in reversed(events) if row["at"]), None)
    lifetime_complete = complete and opened is not None and _covers(
        deal_state, opened, _iso(_utc(closed or as_of) + timedelta(milliseconds=1)) if closed or as_of else None
    )
    if live:
        state = "open"
        volume = _decimal(live_raw.get("volume"))
        if volume is None or volume <= 0 or live_raw.get("type") not in TRADES:
            live_lots = None
        else:
            live_lots = -volume if live_raw["type"] == 1 else volume
        lifetime_complete = lifetime_complete and closed is None and live_lots == signed
    else:
        state = "closed" if closed and complete else "unknown"
        live_lots = None
    session_id, session_label = assign_session(opened if complete else None, sessions)
    duration = int((_utc(closed) - _utc(opened)).total_seconds()) if state == "closed" and lifetime_complete else None
    return {
        "accountId": account_id, "positionId": position_id, "positionTicket": live_raw.get("ticket"),
        "symbol": symbol or live_raw.get("symbol"),
        "side": side, "state": state, "openedAt": opened if complete else None,
        "closedAt": closed if state == "closed" else None,
        "signedLots": _text(live_lots if live else signed if complete and opened else None),
        "netRealized": _text(total) if lifetime_complete and costs_known else None,
        "floatingPnl": _text(_decimal(live_raw.get("profit"))) if live else None,
        "durationSeconds": duration, "peakLots": _text(peak_lots) if lifetime_complete else None, "asOf": as_of,
        "sessionId": session_id, "sessionLabel": session_label, "events": events,
        "coverage": "partial" if not lifetime_complete or not costs_known else deal_state["status"],
        "raw": live_raw if live else None,
    }


def _position_rows(account_id, deals, deal_state, live_rows, live_state, sessions):
    groups = defaultdict(list)
    for row in deals:
        data = row["data"]
        position_id = data.get("position_id")
        if _positive_id(position_id) and data.get("type") in POSITION_DEALS:
            groups[position_id].append(row)
    live = {row["id"]: row for row in live_rows} if live_state["status"] in USABLE else {}
    return [
        _position(account_id, position_id, groups.get(position_id, []), live.get(position_id), live_state, deal_state, sessions)
        for position_id in sorted(groups.keys() | live.keys(), key=int)
    ]


def _evidence(storage, account_id):
    states = {source: storage.sync_state(account_id, source) for source in ("deals", "livePositions", "sessions", "accountSnapshot")}
    data = {source: storage.records(account_id, source) for source in states}
    if any(storage.sync_state(account_id, source)["revision"] != state["revision"] for source, state in states.items()):
        raise Conflict("Source data changed during the query. Try again.")
    return states, data


def positions(storage, account_id):
    storage.get_account(account_id)
    states, data = _evidence(storage, account_id)
    return _position_rows(
        account_id, data["deals"], states["deals"], data["livePositions"], states["livePositions"],
        effective_sessions(states["sessions"], data["sessions"]),
    )


def note_references(storage, account, query):
    search = query.strip().removeprefix("#").lower()
    if len(search) > 128:
        raise ValueError("Search is too long.")
    account_id = account["accountId"]
    states, rows = storage.note_reference_evidence(account_id, search, POSITION_DEALS, 24)
    live = [row for row in rows if row["source"] == "livePositions"]
    deals = [row for row in rows if row["source"] == "deals"]
    live_opened = {row["id"]: row["at"] for row in live}
    matches = []
    for position in _position_rows(account_id, deals, states["deals"], live, states["livePositions"], []):
        position_id = position["positionId"]
        opened = position["openedAt"] or (live_opened.get(position_id) if position["state"] == "open" else None)
        matches.append((position["closedAt"] or opened or position["asOf"], {
            "kind": "position",
            "id": position_id,
            "symbol": position["symbol"],
            "openedAt": opened,
            "closedAt": position["closedAt"],
            "netRealized": position["netRealized"] if position["state"] == "closed" else None,
        }))

    clock = BrokerClock(account["clockPolicy"])
    orders = {}
    for row in rows:
        if row["source"] == "orders" or (row["source"] == "liveOrders" and row["id"] not in orders):
            orders[row["id"]] = row
    for order_id, row in orders.items():
        live_order = row["source"] == "liveOrders"
        opened = row["at"] if live_order else _order_setup_stamp(row["data"], clock)
        matches.append((row["at"] or opened, {
            "kind": "order",
            "id": order_id,
            "symbol": row["data"].get("symbol"),
            "openedAt": opened,
            "closedAt": None if live_order else row["at"],
            # Broker profit is booked to a deal or position, not to an order.
            "netRealized": None,
        }))

    matches.sort(key=lambda item: (item[1]["id"] == search, item[0] or "", len(item[1]["id"]), item[1]["id"]), reverse=True)
    return [row for _, row in matches]


def _order_setup_stamp(data, clock):
    for field, scale in (("time_setup_msc", 1000), ("time_setup", 1)):
        value = data.get(field)
        if value in (None, 0, "0", ""):
            continue
        try:
            stamp = clock.decode(float(value), milliseconds=scale == 1000) / scale
            return _iso(datetime.fromtimestamp(stamp, timezone.utc))
        except (ValueError, TypeError, DataUnavailable, OSError, OverflowError):
            # Broker ambiguity must stay unknown rather than falling back to a less precise local time.
            return None
    return None


def _measure(row):
    kind = row["data"].get("type")
    if kind in TRADES | COMMISSIONS:
        return "trading"
    if kind == 2:
        return "balance"
    return "adjustment"


def _bucket_values(row, zone):
    opened, closed = _utc(row["openedAt"]).astimezone(zone), _utc(row["closedAt"]).astimezone(zone)
    return {
        "symbol": (row["symbol"] or "Unknown", row["symbol"] or "Unknown"),
        "session": (row["sessionId"] or row["sessionLabel"], row["sessionLabel"]),
        "day": (closed.date().isoformat(), closed.date().isoformat()),
        "side": (row["side"], row["side"].title()),
        "hour": (str(opened.hour), f"{opened.hour:02}:00"),
    }


def _breakdowns(closed, zone):
    groups = {name: {} for name in ("symbol", "session", "day", "side", "hour")}
    for row in closed:
        for name, (key, label) in _bucket_values(row, zone).items():
            bucket = groups[name].setdefault(key, {"key": key, "label": label, "closedCount": 0, "net": ZERO, "positionIds": [], "knownCount": 0, "wins": 0, "losses": 0})
            bucket["closedCount"] += 1
            bucket["positionIds"].append(row["positionId"])
            if row["netRealized"] is not None:
                bucket["net"] += Decimal(row["netRealized"])
                bucket["knownCount"] += 1
                bucket["wins"] += Decimal(row["netRealized"]) > 0
                bucket["losses"] += Decimal(row["netRealized"]) < 0
    for buckets in groups.values():
        for bucket in buckets.values():
            bucket["net"] = _text(bucket["net"]) if bucket["knownCount"] else None
            # Same definition as the overall figure: winners among positions with a known result.
            bucket["winRate"] = _text(Decimal(bucket["wins"]) / bucket["knownCount"]) if bucket["knownCount"] else None
    return {name: list(buckets.values()) for name, buckets in groups.items()}


def _pattern_coverage(source_status, complete_scope, known, total):
    if complete_scope and known == total:
        return "stale" if source_status == "stale" else "available"
    return "partial" if known else "unavailable"


def _buckets(bands):
    return [{"key": key, "label": label, "count": 0, "positionIds": []} for key, label in bands]


def _add_position(bucket, position_id):
    bucket["count"] += 1
    bucket["positionIds"].append(position_id)


def _pattern_point(row):
    fields = ("positionId", "symbol", "side", "openedAt", "closedAt", "netRealized", "durationSeconds", "peakLots")
    return {field: row[field] for field in fields}


def _position_patterns(closed, days, source_status, complete_scope):
    holding, pnl, size = _buckets(HOLDING_BANDS), _buckets(PNL_BANDS), _buckets(SIZE_BANDS)
    size_amounts = [ZERO] * len(size)
    for bucket in size:
        bucket["knownCount"] = 0
    known = []
    for row in closed:
        position_id = row["positionId"]
        net, lots = _decimal(row["netRealized"]), _decimal(row["peakLots"])
        if row["durationSeconds"] is not None:
            elapsed = _utc(row["closedAt"]) - _utc(row["openedAt"])
            band = sum((elapsed >= timedelta(minutes=15), elapsed >= timedelta(hours=1), elapsed > timedelta(hours=4)))
            _add_position(holding[band], position_id)
        if net is not None:
            band = sum((net >= -200, net >= 0, net >= 200))
            _add_position(pnl[band], position_id)
            known.append((net, row))
        if lots is not None and lots > 0:
            band = sum((lots >= Decimal("0.25"), lots >= Decimal("0.50"), lots >= 1))
            _add_position(size[band], position_id)
            if net is not None:
                size_amounts[band] += net
                size[band]["knownCount"] += 1
    coverage = {
        "holdingTime": _pattern_coverage(source_status, complete_scope, sum(bucket["count"] for bucket in holding), len(closed)),
        "pnl": _pattern_coverage(source_status, complete_scope, len(known), len(closed)),
        "sizeVsPnl": _pattern_coverage(source_status, complete_scope, sum(bucket["knownCount"] for bucket in size), len(closed)),
    }
    if coverage["sizeVsPnl"] == "unavailable" and any(bucket["count"] for bucket in size):
        coverage["sizeVsPnl"] = "partial"
    for bucket, amount in zip(size, size_amounts, strict=True):
        complete_empty = coverage["sizeVsPnl"] in {"available", "stale"} and not bucket["count"]
        bucket["net"] = _text(amount) if bucket["knownCount"] or complete_empty else None
    day_rows = [
        {"day": day["key"], "net": day["net"] if day["knownCount"] == day["closedCount"] else None,
         "count": day["closedCount"], "knownCount": day["knownCount"]}
        for day in sorted(days, key=lambda row: row["key"])
    ]
    known_days = [Decimal(day["net"]) for day in day_rows if day["net"] is not None]
    coverage["dailyConsistency"] = _pattern_coverage(source_status, complete_scope, len(known_days), len(day_rows))
    positive_days = sum(value > 0 for value in known_days)
    positive_day_rate = (
        _text(Decimal(positive_days) / len(known_days))
        if known_days and coverage["dailyConsistency"] in {"available", "stale"} else None
    )
    best = min(known, key=lambda entry: (-entry[0], int(entry[1]["positionId"])))[1] if known else None
    worst = min(known, key=lambda entry: (entry[0], int(entry[1]["positionId"])))[1] if known else None
    return {
        "holdingTime": holding if coverage["holdingTime"] != "unavailable" else [],
        "pnl": pnl if coverage["pnl"] != "unavailable" else [],
        "sizeVsPnl": size if coverage["sizeVsPnl"] != "unavailable" else [],
        "best": [_pattern_point(best)] if best else [], "worst": [_pattern_point(worst)] if worst else [],
        "dailyConsistency": {
            "activeDays": len(day_rows), "positiveDays": positive_days,
            "negativeDays": sum(value < 0 for value in known_days), "flatDays": sum(value == 0 for value in known_days),
            "unknownDays": len(day_rows) - len(known_days), "positiveDayRate": positive_day_rate, "days": day_rows,
        },
        "coverage": coverage,
    }


def _max_drawdown(deals, balance_now, start, end):
    """Peak-to-trough decline of the booked balance (trading and cash deals) as a fraction of the peak.

    shortcut: floating P&L of open positions is not in the curve, upgrade when equity history is stored."""
    balance_now = _decimal(balance_now)
    dated = [(row["at"], _net(row["data"])) for row in deals if row["at"]]
    if balance_now is None or not dated or any(net is None for _, net in dated):
        return None
    balance = balance_now - sum((net for at, net in dated if not start or at >= start), ZERO)
    peak, worst = balance, ZERO
    for at, net in sorted(dated, key=lambda item: item[0]):
        if (start and at < start) or (end and at >= end):
            continue
        balance += net
        peak = max(peak, balance)
        if peak > 0:
            worst = max(worst, (peak - balance) / peak)
    return _text(worst) if peak > 0 else None


def overview(storage, account_id, start=None, end=None, *, zone=None):
    account = storage.get_account(account_id)
    reporting_zone = zone or account["reportingZone"]
    try:
        calendar = ZoneInfo(reporting_zone)
    except ZoneInfoNotFoundError as error:
        raise ValueError("Unknown reporting timezone.") from error
    start, end = _iso(_utc(start)) if start else None, _iso(_utc(end)) if end else None
    if start and end and start >= end:
        raise ValueError("Report start must precede its end.")
    states, data = _evidence(storage, account_id)
    deals = data["deals"]
    source = states["deals"]
    if not start and not end and source["coveredRanges"]:
        start = min(span["from"] for span in source["coveredRanges"])
        end = max(span["to"] for span in source["coveredRanges"])
    def in_scope(at):
        return at is not None and (not start or start <= at) and (not end or at < end)
    rows = _position_rows(
        account_id, deals, source, data["livePositions"], states["livePositions"],
        effective_sessions(states["sessions"], data["sessions"]),
    )
    closed = [row for row in rows if row["state"] == "closed" and in_scope(row["closedAt"])]
    closed_net = [Decimal(row["netRealized"]) for row in closed if row["netRealized"] is not None]
    unresolved_closes = sum(
        row["state"] == "unknown" and any(
            event["entryKind"] in {"out", "outBy", "inOut"}
            and (event["at"] is None or in_scope(event["at"]))
            for event in row["events"]
        )
        for row in rows
    )
    trading = [row for row in deals if in_scope(row["at"]) and _measure(row) == "trading"]
    cash = [row for row in deals if in_scope(row["at"]) and _measure(row) != "trading"]
    running = ZERO
    series = []
    for row in sorted(trading, key=_record_key):
        net = _net(row["data"])
        if net is not None:
            running += net
            series.append({"at": row["at"], "net": _text(net), "cumulativeNet": _text(running)})
    window_covered = _covers(source, start, end)
    all_booked = len(series) == len(trading)
    complete = window_covered and all_booked
    effective = source["status"]
    if effective == "available" and not complete:
        overlaps = any(
            (not start or span["to"] > start) and (not end or span["from"] < end)
            for span in source["coveredRanges"]
        )
        effective = "partial" if overlaps or trading or closed else "unavailable"
    known_empty = complete and not trading
    win, loss = sum(net > 0 for net in closed_net), sum(net < 0 for net in closed_net)
    closed_complete = window_covered and not unresolved_closes and len(closed_net) == len(closed)
    live_known = states["livePositions"]["status"] in USABLE
    account_now = data["accountSnapshot"][0]["data"] if data["accountSnapshot"] else {}
    positive, negative = sum((net for net in closed_net if net > 0), ZERO), sum((-net for net in closed_net if net < 0), ZERO)
    breakdowns = _breakdowns(closed, calendar)
    return {
        "accountId": account_id, "currency": account["currency"], "state": effective,
        "scope": {"from": start, "to": end, "zone": reporting_zone},
        "source": {**source, "completeForScope": complete},
        "liveSource": states["livePositions"], "equity": account_now.get("equity"),
        "realizedNet": _text(running) if series or known_empty else None,
        "closedCount": len(closed) if closed or window_covered and not unresolved_closes else None,
        "closedNet": _text(sum(closed_net, ZERO)) if closed_net or window_covered and not closed and not unresolved_closes else None,
        "closedCoverage": "available" if closed_complete else "partial",
        "unresolvedCloseCount": unresolved_closes,
        "knownCount": len(closed_net), "winCount": win, "lossCount": loss,
        "flatCount": len(closed_net) - win - loss,
        "winRate": _text(Decimal(win) / len(closed_net)) if closed_net else None,
        "profitFactor": _text(positive / negative) if negative else None,
        "expectancy": _text((positive - negative) / len(closed_net)) if closed_complete and closed_net else None,
        "averageWin": _text(positive / win) if closed_complete and win else None,
        "averageLoss": _text(-negative / loss) if closed_complete and loss else None,
        "openCount": len(data["livePositions"]) if live_known else None,
        "openExposure": account_now.get("margin"), "maxDrawdown": _max_drawdown(deals, account_now.get("balance"), start, end) if complete else None,
        "cashMovements": [{"dealId": row["id"], "at": row["at"], "kind": _measure(row), "net": _text(_net(row["data"]))} for row in sorted(cash, key=_record_key)],
        "unallocatedTradingCost": _text(sum(
            (_net(row["data"]) for row in trading if row["data"].get("type") in COMMISSIONS and not _positive_id(row["data"].get("position_id")) and _net(row["data"]) is not None), ZERO
        )) if series or known_empty else None,
        "series": series, "breakdowns": breakdowns,
        "positionPatterns": _position_patterns(closed, breakdowns["day"], source["status"], window_covered and not unresolved_closes),
    }


def compare(storage, account_ids, start, end, *, zone=None):
    if len(set(account_ids)) != len(account_ids) or not 2 <= len(account_ids) <= 4:
        raise ValueError("Choose two to four distinct accounts.")
    if not start or not end:
        raise ValueError("Comparison needs one exact date range for all accounts.")
    reports = [overview(storage, account_id, start, end, zone=zone) for account_id in account_ids]
    result = []
    for report in reports:
        account_id = report["accountId"]
        normalized = None
        if report["source"]["completeForScope"] and not report["cashMovements"]:
            boundaries = (storage.snapshot_at(account_id, "accountSnapshot", boundary) for boundary in (start, end))
            opening, closing = (
                _decimal(rows[0]["data"].get("equity"))
                if rows and rows[0]["data"].get("currency") == report["currency"] else None
                for rows in boundaries
            )
            if opening is not None and opening > 0 and closing is not None:
                normalized = _text((closing - opening) / opening)
        result.append({
            "accountId": account_id, "currency": report["currency"], "scope": report["scope"],
            "source": report["source"], "realizedNet": report["realizedNet"], "normalizedReturn": normalized,
            "series": report["series"], "breakdowns": report["breakdowns"],
            "closedCount": report["closedCount"], "winRate": report["winRate"],
            "profitFactor": report["profitFactor"], "maxDrawdown": report["maxDrawdown"],
            "expectancy": report["expectancy"], "averageWin": report["averageWin"], "averageLoss": report["averageLoss"],
        })
    return result
