"""Value broker quote evidence with the executed position state at each observation."""

from bisect import bisect_left
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import hashlib
import json

from . import reports
from .storage import Conflict


_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
_MILLISECOND = timedelta(milliseconds=1)
_EMPTY_QUOTE_STATE = {"gaps": (), "status": "unavailable"}
# Bound how long an estimate may carry an observed broker quote forward.
_NATIVE_MAX_QUOTE_GAP = 60
# Adjacent hold windows can share one indexed read. Sparse or long histories
# keep separate batches to avoid loading unrelated tick history.
_BATCH_GAP = timedelta(minutes=15)
_BATCH_SPAN = timedelta(days=1)


def _ms(stamp):
    return (stamp - _EPOCH) // _MILLISECOND


def _number(value):
    try:
        amount = Decimal(str(value))
        return amount if amount.is_finite() else None
    except InvalidOperation:
        return None


def _at(value):
    try:
        stamp = datetime.fromisoformat(value)
        return stamp.astimezone(timezone.utc) if stamp.utcoffset() is not None else None
    except (TypeError, ValueError):
        return None


def _iso(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z") if value is not None else None


def _text(value):
    return format(value, "f") if value is not None else None


def _spans(rows):
    return [(start, end) for row in rows
            if (start := _at(row.get("from"))) is not None
            and (end := _at(row.get("to"))) is not None and start < end]


def _contains(spans, start, end):
    if start is None or end is None or start >= end:
        return False
    boundary = start
    for first, last in sorted(spans):
        if first > boundary:
            break
        boundary = max(boundary, last)
        if boundary >= end:
            return True
    return False


def _quotes(segment, state, records):
    gaps = _spans([*segment.get("gaps", []), *state["gaps"]])
    spans = []
    if segment.get("status") == "available":
        spans.extend(_spans([segment]))
    if state["status"] == "available":
        spans.extend(_spans(state["coveredRanges"]))
    sampled_spans = _spans(state.get("coveredRanges", [])) if state["status"] != "available" else []
    samples = {}
    for row in segment.get("ticks", ()):
        stamp = _at(row.get("at"))
        if stamp is None and segment.get("source") == "synthetic-ticks":
            try:
                stamp = _EPOCH + timedelta(milliseconds=int(row["time_msc"]))
            except (KeyError, ValueError, TypeError, OverflowError):
                continue
        if stamp is not None:
            samples.setdefault(stamp, []).append(row)
    # Broker quotes arrive as (milliseconds, order, bid, ask), oldest first, and replace any sample at the same instant.
    native = {_EPOCH + timedelta(milliseconds=t) for t, _, _, _ in records} if samples else ()
    for stamp in native:
        samples.pop(stamp, None)
    ticks = []
    for stamp, rows in sorted(samples.items()):
        for row in rows:
            bid, ask = _number(row.get("bid")), _number(row.get("ask"))
            if bid is not None and ask is not None and 0 < bid <= ask:
                ticks.append((stamp, bid, ask))
            else:
                gaps.append((stamp, stamp + _MILLISECOND))
    if records:
        epoch, millisecond = _EPOCH, timedelta(milliseconds=1)
        quotes = []
        previous, stamp = None, None
        for t, _, bid, ask in records:
            if t != previous:
                previous, stamp = t, epoch + timedelta(milliseconds=t)
            try:
                bid, ask = Decimal(bid), Decimal(ask)
            except InvalidOperation:
                gaps.append((stamp, stamp + millisecond))
                continue
            if bid.is_finite() and ask.is_finite() and 0 < bid <= ask:
                quotes.append((stamp, bid, ask))
            else:
                gaps.append((stamp, stamp + millisecond))
        if ticks:
            ticks = sorted([*ticks, *quotes], key=lambda tick: tick[0])
        else:
            ticks = quotes
    return ticks, spans, sampled_spans, gaps


def _event_state(event):
    return tuple(_number(event.get(key)) for key in ("signedLots", "openPrice", "bookedNet"))


def _mark(bid, ask, state, contract):
    lots, entry, booked = state
    if contract is None or lots is None or not lots or entry is None or booked is None:
        return None, None
    executable = bid if lots > 0 else ask
    unrealized = (executable - entry) * lots * contract
    return unrealized, booked + unrealized


def _covers(ticks, spans, gaps, start, end, max_gap, *, opening_quote=None):
    if max_gap is None or max_gap <= 0 or not _contains(spans, start, end) or not ticks:
        return False
    boundary = opening_quote if opening_quote is not None else start
    if any(first < end and boundary < last for first, last in gaps):
        return False
    times = [stamp for stamp, _, _ in ticks if start <= stamp <= end]
    if not times:
        return False
    if times[0] != start:
        if opening_quote is None or not _contains(spans, opening_quote, start):
            return False
        times.insert(0, opening_quote)
    times.append(end)
    return all(Decimal(str((right - left).total_seconds())) <= max_gap
               for left, right in zip(times, times[1:]))


def _point(stamp, bid, ask, booked, unrealized, estimated, kind):
    return {"at": _iso(stamp), "bid": _text(bid), "ask": _text(ask), "bookedNet": _text(booked),
            "unrealizedNet": _text(unrealized), "estimatedNet": _text(estimated), "kind": kind}


def _sample(points, maximum):
    if len(points) <= maximum:
        return points
    return [points[i * (len(points) - 1) // (maximum - 1)] for i in range(maximum)]


def _after_exit(ticks, spans, gaps, events, finish, minutes, contract, max_gap):
    horizon = finish + timedelta(minutes=minutes) if finish else None
    result = {
        "status": "unavailable", "reasonCode": "afterExitUnavailable", "from": _iso(finish), "to": _iso(horizon),
        "firstObservedEntryAt": None, "firstObservedBreakEvenAt": None,
        "entryStatus": "unknown", "breakEvenStatus": "unknown",
        "stopLossStatus": "unknown", "takeProfitStatus": "unknown",
        "protectionReasonCode": "historicalProtectionUnavailable", "points": [],
    }
    if finish is None or contract is None or minutes <= 0:
        return result
    for index, (stamp, event) in enumerate(events):
        if stamp == finish and _number(event.get("signedLots")) == 0:
            if index == 0:
                return result
            closing_state = _event_state(events[index - 1][1])
            break
    else:
        return result
    future = [(stamp, bid, ask) for stamp, bid, ask in ticks if finish < stamp <= horizon]
    if not future:
        result["reasonCode"] = "afterExitQuotesUnavailable"
        return result
    if _mark(future[0][1], future[0][2], closing_state, contract)[0] is None:
        result["reasonCode"] = "afterExitPositionUnavailable"
        return result
    complete = _covers(ticks, spans, gaps, finish, horizon, max_gap)
    result.update(status="complete" if complete else "partial", reasonCode=None if complete else "afterExitCoveragePartial")
    marked = []
    for stamp, bid, ask in future:
        gross, net = _mark(bid, ask, closing_state, contract)
        marked.append({"at": _iso(stamp), "bid": _text(bid), "ask": _text(ask), "net": _text(net)})
        if gross >= 0 and result["firstObservedEntryAt"] is None:
            result["firstObservedEntryAt"] = _iso(stamp)
            result["entryStatus"] = "crossed" if _covers(ticks, spans, gaps, finish, stamp, max_gap) else "observed"
        if net >= 0 and result["firstObservedBreakEvenAt"] is None:
            result["firstObservedBreakEvenAt"] = _iso(stamp)
            result["breakEvenStatus"] = "crossed" if _covers(ticks, spans, gaps, finish, stamp, max_gap) else "observed"
    result["points"] = _sample(marked, 120)
    if complete:
        for metric in ("entryStatus", "breakEvenStatus"):
            if result[metric] == "unknown":
                result[metric] = "noCrossing"
    return result


# MT5 deal reasons: 4 stop loss, 5 take profit, 6 stop out. Anything else closed by hand or by the system.
_STOPPED_OUT = {"4", "6"}


def _levels(position, ticks, started, finish, known):
    """Take profit, stop loss and entry, with the executable price that came closest to each level while open."""
    take, stop = _number(known.get("tp")) or None, _number(known.get("sl")) or None
    closing = next((event for event in reversed(position["events"]) if event.get("entryKind") == "out"), None)
    opening = next((event for event in position["events"] if event.get("entryKind") == "in"), None)
    reason = str((closing or {}).get("raw", {}).get("reason", ""))
    exit_price = _number(((closing or {}).get("raw") or {}).get("price"))
    entry_price = _number(((opening or {}).get("raw") or {}).get("price"))
    long = position["side"] == "buy"
    held = [(stamp, bid if long else ask) for stamp, bid, ask in ticks
            if started is not None and finish is not None and started <= stamp <= finish]

    def closest(level, up):
        """The tick whose executable price sat nearest the level, on the approaching side."""
        if level is None or not held:
            return None
        stamp, price = (max if up else min)(held, key=lambda tick: tick[1])
        # A level that was crossed is reached exactly.
        reached = price >= level if up else price <= level
        best = level if reached else price
        # How much of the entry-to-level distance the price covered, from 0 (no closer than entry) to 100 (reached it).
        covered = None
        if entry_price is not None and level != entry_price:
            covered = _text(min(Decimal(100), max(Decimal(0), (best - entry_price) / (level - entry_price) * 100)).quantize(Decimal("0.1")))
        return {"price": _text(best), "at": _iso(stamp), "percentCovered": covered}

    nearest_take, nearest_stop = closest(take, long), closest(stop, not long)
    return {
        "takeProfit": _text(take), "stopLoss": _text(stop), "exitPrice": _text(exit_price), "entryPrice": _text(entry_price),
        "exitReason": {"4": "stopLoss", "5": "takeProfit", "6": "stopOut"}.get(reason, "other"),
        "closestToTakeProfit": nearest_take,
        # A stop-out already shows how close the stop came, so this only matters for other exits.
        "closestToStopLoss": None if reason in _STOPPED_OUT else nearest_stop,
        # Percent covered for the averages on the dashboard, which count stop-outs as 100.
        "takeProfitPercent": nearest_take["percentCovered"] if nearest_take else None,
        "stopLossPercent": nearest_stop["percentCovered"] if nearest_stop else None,
    }


def _path(position, currency, settings, evidence, after_minutes, max_points, levels=None):
    contract = _number(settings.get("contractSize"))
    max_gap = _number(settings.get("quoteMaxGapSeconds"))
    why = None  # why the instrument cannot value marks; None when it can
    if contract is None:
        why = "instrumentValuationUnavailable"
    elif contract <= 0 or settings.get("valuationModel", "linear") != "linear":
        why = "instrumentModelUnsupported"
    elif settings.get("currency") != currency:
        why = "currencyConversionUnavailable"
    if why:
        contract = None
    started, closed = _at(position["openedAt"]), _at(position["closedAt"])
    finish = closed or (_at(position["asOf"]) if position["state"] == "open" else None)
    ticks, spans, sampled_spans, gaps = _quotes(*evidence)
    events = [(stamp, event) for event in position["events"] if (stamp := _at(event["at"])) is not None]
    quotes = {}
    for stamp, bid, ask in ticks:
        quotes.setdefault(stamp, []).append((bid, ask))
    points, marks = [], []
    # Never carry a sampled mark across undocumented or stale quote intervals.
    full = bool(contract and position["coverage"] == "available"
                and _covers(ticks, spans, gaps, started, finish, max_gap))
    opening_tick = next((tick for tick in reversed(ticks) if tick[0] <= started), None) if started and sampled_spans else None
    sampled_gap = min(max_gap, _NATIVE_MAX_QUOTE_GAP) if max_gap is not None else _NATIVE_MAX_QUOTE_GAP
    estimated = bool(not full and contract and position["coverage"] == "available" and opening_tick
                     and _covers(ticks, sampled_spans, gaps, started, finish, sampled_gap,
                                 opening_quote=opening_tick[0]))
    if started is not None and finish is not None and contract is not None:
        schedule = {stamp for stamp in quotes if started <= stamp <= finish and stamp != closed}
        if full or estimated:
            schedule.update(stamp for stamp, _ in events if started <= stamp < finish)
        if estimated:
            schedule.add(started)
        index, latest = 0, opening_tick[1:] if estimated else None
        states = {}  # the event state only changes when the event index does
        for stamp in sorted(schedule):
            at_quotes = quotes.get(stamp)
            if at_quotes:
                latest = at_quotes[-1]
            while index < len(events) and events[index][0] <= stamp:
                index += 1
            if not index or latest is None:
                full = estimated = False
                continue
            if index not in states:
                states[index] = _event_state(events[index - 1][1])
            current = states[index]
            for pair in at_quotes or [latest]:
                unrealized, net = _mark(*pair, current, contract)
                if net is None:
                    full = estimated = False
                    continue
                marks.append((stamp, net))
                if max_points is not None:
                    points.append(_point(stamp, *pair, current[2], unrealized, net, "quote" if at_quotes else "event"))
    elif max_points is not None and started is not None and finish is not None:
        points = [_point(stamp, bid, ask, None, None, None, "quote")
                  for stamp, bid, ask in ticks if started <= stamp <= finish]
    realized = _number(position["netRealized"]) if closed else None
    if realized is not None and max_points is not None:
        points.append(_point(closed, None, None, realized, Decimal(0), realized, "realized"))
    first_positive = next((stamp for stamp, mark in marks if mark > 0), None)
    observed_peak = max((mark for _, mark in marks), default=None)
    full = full and observed_peak is not None
    estimated = estimated and observed_peak is not None
    peak = max(observed_peak, realized) if (full or estimated) and realized is not None else (
        observed_peak if full or estimated else None
    )
    positive_seconds = loss_seconds = lifetime_seconds = None
    if full or estimated:
        spans_of_mark = list(zip(marks, [stamp for stamp, _ in marks[1:]] + [finish]))
        positive_seconds = sum((right - left for (left, mark), right in spans_of_mark if mark > 0), timedelta()).total_seconds()
        loss_seconds = sum((right - left for (left, mark), right in spans_of_mark if mark < 0), timedelta()).total_seconds()
        lifetime_seconds = (finish - started).total_seconds()
    classification = None
    if realized is not None and realized < 0:
        classification = ("previouslyInProfit" if first_positive else
                          "neverObservedInProfit" if full or estimated else "insufficientQuoteHistory")
    metrics = {
        "coverage": "complete" if full else "estimated" if estimated else "partial" if marks else "unavailable",
        "classification": classification,
        "giveback": _text(peak - realized) if peak is not None and realized is not None else None,
        "timeInProfitSeconds": positive_seconds,
        "timeInLossSeconds": loss_seconds,
        "lifetimeSeconds": lifetime_seconds,
    }
    if max_points is None:
        reached = _levels(position, ticks, started, finish, levels) if levels else {}
        metrics["takeProfitPercent"] = reached.get("takeProfitPercent")
        metrics["stopLossPercent"] = reached.get("stopLossPercent")
        return metrics
    return {
        **metrics, "positionId": position["positionId"], "symbol": position["symbol"], "currency": currency,
        "reasonCode": None if full else "quoteCoverageEstimated" if estimated else "quoteCoveragePartial" if marks else
                      why or "eligibleQuotesUnavailable",
        "gaps": [{"from": _iso(start), "to": _iso(end)} for start, end in sorted(set(gaps))],
        "points": _sample(points, max_points),
        "observedPeak": _text(observed_peak), "peak": _text(peak), "firstPositiveAt": _iso(first_positive),
        "afterExit": _after_exit(ticks, spans, gaps, events, closed, after_minutes, contract, max_gap),
        "levels": _levels(position, ticks, started, finish, levels or {}),
    }


def position_path(storage, account_id, position_id, *, after_minutes=60, max_points=240):
    if type(after_minutes) is not int or not 1 <= after_minutes <= 1440:
        raise ValueError("Select a post-close window between 1 and 1440 minutes.")
    if type(max_points) is not int or not 2 <= max_points <= 1000:
        raise ValueError("Select a limit between 2 and 1000 points.")
    account = storage.get_account(account_id)
    position = next((row for row in reports.positions(storage, account_id) if row["positionId"] == position_id), None)
    if position is None:
        raise KeyError(position_id)
    symbol = position["symbol"]
    instrument = storage.get_record(account_id, "instruments", symbol) if symbol else None
    started, closed = _at(position["openedAt"]), _at(position["closedAt"])
    finish = closed or (_at(position["asOf"]) if position["state"] == "open" else None)
    saved = storage.get_record(account_id, "quotes", position_id) if started else None
    native = f"ticks:{symbol}"
    state = storage.sync_state(account_id, native) if started else _EMPTY_QUOTE_STATE
    read_end = finish + timedelta(minutes=after_minutes) + _MILLISECOND if finish else started
    records = storage.tick_rows(account_id, symbol, _iso(started - timedelta(seconds=_NATIVE_MAX_QUOTE_GAP)),
                                _iso(read_end)) if started else []
    order = storage.get_record(account_id, "orders", position_id)
    return _path(position, account["currency"], instrument["data"] if instrument else {},
                 (saved["data"] if saved else {}, state, records), after_minutes, max_points,
                 order["data"] if order else None)


_QUOTE_MARGIN = timedelta(minutes=1)


def quote_window(storage, account_id, position_id, after_minutes=0):
    """Window of broker ticks that covers a position, with a small margin on both sides and optional time after close."""
    position = next((row for row in reports.positions(storage, account_id) if row["positionId"] == position_id), None)
    if position is None:
        raise KeyError(position_id)
    started, closed = _at(position["openedAt"]), _at(position["closedAt"])
    finish = closed or (_at(position["asOf"]) if position["state"] == "open" else None)
    if not position["symbol"] or started is None or finish is None:
        raise ValueError("This position has no recorded open and close time to read quotes for.")
    after = timedelta(minutes=after_minutes) if closed else timedelta()
    return position["symbol"], started - _QUOTE_MARGIN, min(finish + after, datetime.now(timezone.utc)) + _QUOTE_MARGIN


def quotes_attempted(storage, account_id, symbol, start, end):
    """True when successful reads cover the window, even when the broker returned no ticks."""
    state = storage.sync_state(account_id, f"ticks:{symbol}")
    return _contains(_spans(state["coveredRanges"]), start, end)


_BACKFILL_AFTER_CLOSE = timedelta(minutes=60)  # the default After close review window
_BACKFILL_JOIN = timedelta(minutes=15)


def quote_backfill_windows(positions, now):
    """Merged tick windows to read for each symbol, covering every position and its After close hour."""
    spans = defaultdict(list)
    for position in positions:
        started, closed = _at(position["openedAt"]), _at(position["closedAt"])
        finish = closed or (_at(position["asOf"]) if position["state"] == "open" else None)
        if not position["symbol"] or started is None or finish is None:
            continue
        end = min(finish + (_BACKFILL_AFTER_CLOSE if closed else timedelta()), now)
        if end > started:
            spans[position["symbol"]].append((started - _QUOTE_MARGIN, end + _QUOTE_MARGIN))
    merged = {}
    for symbol, windows in spans.items():
        windows.sort()
        out = [windows[0]]
        for start, end in windows[1:]:
            if start <= out[-1][1] + _BACKFILL_JOIN:
                out[-1] = (out[-1][0], max(out[-1][1], end))
            else:
                out.append((start, end))
        merged[symbol] = out
    return merged


def _hold_batches(positions):
    batch = []
    for opened, closed, position in sorted(positions, key=lambda item: item[0]):
        if batch and (opened > end + _BATCH_GAP or closed > max(end, start + _BATCH_SPAN)):
            yield start, end, batch
            batch = []
        if not batch:
            start = opened
            end = closed
        end = max(end, closed)
        batch.append((opened, closed, position))
    if batch:
        yield start, end, batch


# A position's path only changes when the position or the evidence behind it changes, so keep it between requests,
# in memory for this run and in the database across restarts.
_PATH_CACHE = {}


def _signature(position, settings, saved, order, source_state, low, high):
    """What a position's result was computed from. Past quotes never change, so only their coverage of this window counts."""
    def clip(ranges):
        return [[max(item["from"], low), min(item["to"], high)] for item in ranges if item["to"] > low and item["from"] < high]
    fingerprint = [position, settings, saved, order, source_state["status"], clip(source_state["coveredRanges"]), clip(source_state["gaps"])]
    return hashlib.sha1(json.dumps(fingerprint, sort_keys=True, default=str).encode()).hexdigest()


def _loss_paths(storage, account, positions):
    account_id, currency = account["accountId"], account["currency"]
    evidence_states = {}
    cache = _PATH_CACHE.setdefault(account_id, {})

    def state(source):
        evidence_states[source] = sync = storage.sync_state(account_id, source)
        return sync

    def index(source):
        return {row["id"]: row["data"] for row in storage.records(account_id, source)} if state(source)["revision"] else {}

    instruments = index("instruments")
    # Position-local quote segments are supplied by the synthetic fixture importer.
    # Broker ticks use individual, symbol-indexed rows and bounded range reads.
    saved = index("quotes")
    orders = index("orders")  # an opening order shares its ticket with the position and holds its take profit and stop loss
    windows = defaultdict(list)
    results = {}
    signatures = {}
    stored = None  # finished results from the database, read once and only when memory misses
    fresh = {}
    for position in positions:
        opened, closed = _at(position["openedAt"]), _at(position["closedAt"])
        if opened is None:
            results[position["positionId"]] = _path(
                position, currency, instruments.get(position["symbol"], {}), ({}, _EMPTY_QUOTE_STATE, []), 0, None,
            )
            continue
        position_id = position["positionId"]
        window_start = _iso(opened - timedelta(seconds=_NATIVE_MAX_QUOTE_GAP))
        signatures[position_id] = _signature(
            position, instruments.get(position["symbol"], {}), saved.get(position_id, {}), orders.get(position_id),
            state(f"ticks:{position['symbol']}"), window_start, _iso(closed + _MILLISECOND),
        )
        if position_id in cache and cache[position_id][0] == signatures[position_id]:
            results[position_id] = cache[position_id][1]
            continue
        if stored is None:
            stored = storage.path_results(account_id)
        if position_id in stored and stored[position_id][0] == signatures[position_id]:
            results[position_id] = stored[position_id][1]
            cache[position_id] = (signatures[position_id], results[position_id])
            continue
        windows[position["symbol"]].append((opened, closed + _MILLISECOND, position))

    for symbol, holds in windows.items():
        native = f"ticks:{symbol}"
        source_state = state(native)
        settings = instruments.get(symbol, {})
        for start, end, batch in _hold_batches(holds):
            ticks = storage.tick_rows(account_id, symbol, _iso(start - timedelta(seconds=_NATIVE_MAX_QUOTE_GAP)),
                                      _iso(end)) if source_state["revision"] else []
            timestamps = [row[0] for row in ticks]
            for opened, closed, position in batch:
                first = bisect_left(timestamps, _ms(opened - timedelta(seconds=_NATIVE_MAX_QUOTE_GAP)))
                last = bisect_left(timestamps, _ms(closed))
                position_id = position["positionId"]
                results[position_id] = _path(
                    position, currency, settings, (saved.get(position_id, {}), source_state, ticks[first:last]), 0, None, orders.get(position_id),
                )
                cache[position_id] = (signatures[position_id], results[position_id])
                fresh[position_id] = cache[position_id]
    storage.save_path_results(account_id, fresh)
    # Quotes are append-only and covered by each result's signature, so only the other sources must hold still.
    if any(storage.sync_state(account_id, source)["revision"] != source_state["revision"]
           for source, source_state in evidence_states.items() if not source.startswith("ticks:")):
        raise Conflict("Quote evidence changed during the query. Try again.")
    return results


def _lifetime_profile(paths):
    """Average split of position lifetime between profit and loss, over positions with quote coverage."""
    rows = [path for path in paths if path["coverage"] in {"complete", "estimated"} and path["lifetimeSeconds"]]
    if not rows:
        return {"count": 0}
    n = len(rows)
    take = [Decimal(path["takeProfitPercent"]) for path in rows if path.get("takeProfitPercent") is not None]
    stop = [Decimal(path["stopLossPercent"]) for path in rows if path.get("stopLossPercent") is not None]
    return {
        "takeProfitCount": len(take), "averageTakeProfitPercent": float(sum(take) / len(take)) if take else None,
        "stopLossCount": len(stop), "averageStopLossPercent": float(sum(stop) / len(stop)) if stop else None,
        "count": n,
        "averageProfitSeconds": sum(path["timeInProfitSeconds"] for path in rows) / n,
        "averageLossSeconds": sum(path["timeInLossSeconds"] for path in rows) / n,
        "averageProfitShare": sum(path["timeInProfitSeconds"] / path["lifetimeSeconds"] for path in rows) / n,
        "averageLossShare": sum(path["timeInLossSeconds"] / path["lifetimeSeconds"] for path in rows) / n,
    }


def loss_analysis(storage, account_id, start=None, end=None):
    """Return loss cohorts and exact distribution membership for a closing scope."""
    account = storage.get_account(account_id)
    parsed_start, parsed_end = _at(start), _at(end)
    if start is not None and parsed_start is None or end is not None and parsed_end is None:
        raise ValueError("Use UTC report bounds.")
    start, end = _iso(parsed_start), _iso(parsed_end)
    positions, closed_positions = [], []
    for position in reports.positions(storage, account_id):
        closed = position["closedAt"]
        if not closed or start and closed < start or end and closed >= end:
            continue
        closed_positions.append(position)
        realized = _number(position["netRealized"])
        if realized is not None and realized < 0:
            positions.append(position)

    cohorts = {key: [] for key in ("previouslyInProfit", "neverObservedInProfit", "insufficientQuoteHistory")}
    giveback = [
        {"key": "0to100", "label": "0–100", "positionIds": []},
        {"key": "100to250", "label": "100–250", "positionIds": []},
        {"key": "over250", "label": "Over 250", "positionIds": []},
    ]
    time_in_profit = [
        {"key": "under15", "label": "Under 15 min", "positionIds": []},
        {"key": "15to60", "label": "15–60 min", "positionIds": []},
        {"key": "over60", "label": "Over 60 min", "positionIds": []},
    ]
    paths = _loss_paths(storage, account, closed_positions) if closed_positions else {}
    complete = estimated = 0
    for position in positions:
        position_id = position["positionId"]
        path = paths[position_id]
        cohorts[path["classification"]].append(position_id)
        amount, seconds = _number(path["giveback"]), path["timeInProfitSeconds"]
        if path["coverage"] in {"complete", "estimated"}:
            complete += path["coverage"] == "complete"
            estimated += path["coverage"] == "estimated"
            if amount is not None:
                giveback[0 if amount <= 100 else 1 if amount <= 250 else 2]["positionIds"].append(position_id)
            if seconds is not None:
                time_in_profit[0 if seconds < 900 else 1 if seconds <= 3600 else 2]["positionIds"].append(position_id)
    return {"cohorts": cohorts, "giveback": giveback, "timeInProfit": time_in_profit,
            "lifetime": _lifetime_profile(paths.values()),
            "eligible": len(positions), "currency": account["currency"],
            "coverage": {"complete": complete, "estimated": estimated, "eligible": len(positions)}}


def loss_cohorts(storage, account_id, start=None, end=None):
    return loss_analysis(storage, account_id, start, end)["cohorts"]
