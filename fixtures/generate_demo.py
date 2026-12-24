"""Generate a reproducible, invented MT5 workspace for UI and browser testing."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from itertools import count
import json
from pathlib import Path
from random import Random


START = datetime(2026, 8, 24, tzinfo=UTC)
END = datetime(2026, 12, 24, tzinfo=UTC)
OUTPUT = Path(__file__).resolve().parents[1] / ".runtime" / "mt5-demo.json"

SYMBOLS = {
    "EURUSD.demo": ("1.08600", "0.00010", "100000"),
    "GBPUSD.demo": ("1.26300", "0.00010", "100000"),
    "USDJPY.demo": ("146.150", "0.010", "680"),
    "XAUUSD.demo": ("2280.00", "0.10", "100"),
    "NAS100.demo": ("19160.0", "1.0", "10"),
    "USOIL.demo": ("74.80", "0.01", "1000"),
}
ACCOUNTS = (
    ("Atlas Demo", "USD", "25000.00", 7, 60),
    ("Boreal Swing Demo", "EUR", "18000.00", 4, 53),
    ("Meridian Index Demo", "GBP", "12000.00", 4, 57),
    ("Coastal Long-Name Demo Account for Multi-Session Portfolio Review", "USD", "8000.00", 4, 47),
)
SESSIONS = [
    {"id": "asia", "label": "Asia", "start": "09:00", "end": "16:00", "timezone": "Asia/Tokyo"},
    {"id": "london", "label": "London", "start": "08:00", "end": "16:30", "timezone": "Europe/London"},
    {"id": "new-york", "label": "New York", "start": "08:00", "end": "16:00", "timezone": "America/New_York"},
]
DAY_REVIEWS = [
    ("focused", "yes", "Waited for the second London setup. The first move was too crowded to chase.", "execution"),
    ("calm", "yes", "Reduced the watchlist and took fewer entries. The notes were easier to review at the close.", "process"),
    ("stressed", "no", "Entered before the planned confirmation. Recheck the entry criteria before the next session.", "discipline"),
    ("neutral", "yes", "Several exits were close together. Review the fills before changing anything about the plan.", "review"),
    ("frustrated", "no", "Stopped after the second losing setup. Record what changed before the next session.", "risk"),
]
POSITION_REVIEWS = [
    "The size matched the plan. Review the pre-entry screenshot alongside this fill.",
    "The entry was early in the move. Compare the first and last fills in Activity.",
    "The exit was the hardest decision. Review whether I reacted to the latest tick or to the original plan.",
    "The position stayed small. Mark the chart and revisit the sequence at the weekly review.",
]


def iso(at):
    return at.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def stamp(at, name):
    seconds = int(at.timestamp()) if at is not None else 0
    return {name: seconds, f"{name}_msc": str(seconds * 1000)}


def fixed(amount):
    return format(amount, "f")


def money(amount):
    return format(amount.quantize(Decimal("0.01")), "f")


def sample_quotes(identifier, opened, closed, entry, exit_price, step, side, mode):
    sign = 1 if side == 0 else -1
    move = exit_price - entry
    middle = entry + sign * step * 18 if mode in (1, 3) else entry + move * Decimal("0.5")
    levels = [entry, entry + move * Decimal("0.15"), middle,
              entry + move * Decimal("0.70"), exit_price, entry + sign * step * 22, entry + sign * step * 35]
    times = [opened + (closed - opened) * step_index / 4 for step_index in range(5)]
    times.extend([closed + timedelta(minutes=30), closed + timedelta(minutes=60)])
    points = []
    for at, level in zip(times, levels):
        mark = level.quantize(step)
        bid, ask = (mark, mark + step) if side == 0 else (mark - step, mark)
        points.append({**stamp(at, "time"), "bid": fixed(bid), "ask": fixed(ask)})
    partial = mode == 3
    return {
        "positionId": identifier, "source": "synthetic-ticks", "status": "partial" if partial else "available",
        "from": iso(opened), "to": iso(times[-1]), "ticks": points,
        "gaps": [{"from": iso(times[1]), "to": iso(times[2]), "reason": "missingTicks"}] if partial else [],
    }


def journal_notes(account_index, positions):
    notes = []
    for index, days_before in enumerate([1, 2, 5, 7, 8]):
        mood, followed, text, tag = DAY_REVIEWS[(index + account_index) % len(DAY_REVIEWS)]
        date = (END - timedelta(days=days_before)).date().isoformat()
        notes.append({"kind": "day", "key": f"{date}@UTC", "content": {
            "markdown": f"## Session review\n{text}", "mood": mood, "ruleAdherence": followed, "tags": [tag],
        }})
    for index, (identifier, symbol) in enumerate(positions[-12::3]):
        mood, followed, _, tag = DAY_REVIEWS[(index + account_index) % len(DAY_REVIEWS)]
        notes.append({"kind": "position", "key": identifier, "content": {
            "markdown": f"## {symbol}\n{POSITION_REVIEWS[index]}", "mood": mood,
            "ruleAdherence": followed, "rating": 4 if followed == "yes" else 2, "tags": [tag],
        }})
    if account_index == 0:
        notes.extend([
            {"kind": "week", "key": "2026-W52@UTC", "content": {
                "markdown": "## Weekly review\n- Review the London entries together.\n- Keep the next watchlist short.",
                "mood": "focused", "tags": ["weekly-review"],
            }},
            {"kind": "month", "key": "2026-12@UTC", "content": {
                "markdown": "## December review\nCompare the weeks with short watchlists with the busier ones.",
                "mood": "calm", "tags": ["monthly-review"],
            }},
        ])
    return notes


def make_account(index, label, currency, initial, trades_per_day, win_chance):
    rng = Random(26831 + index)
    tickets = count(9_007_199_254_741_000 + (index + 1) * 100_000)
    first = START + timedelta(days=35) if index == 3 else START
    balance = Decimal(initial)
    deals, orders, open_positions, quotes, runs = [], [], [], [], []
    closed_positions = []
    symbols = tuple(SYMBOLS)

    def market():
        symbol = rng.choice(symbols)
        base, tick, multiplier = map(Decimal, SYMBOLS[symbol])
        entry = base + tick * rng.randint(-170, 170)
        return symbol, entry, tick, multiplier, rng.randrange(2)

    def order(at, finish, symbol, side, volume, price, identifier="0", state=4):
        ticket = str(next(tickets))
        orders.append({
            "ticket": ticket, "position_id": identifier, **stamp(at, "time_setup"),
            **stamp(finish, "time_done"), "type": side, "state": state, "symbol": symbol,
            "volume_initial": fixed(volume), "volume_current": "0.00" if state == 4 else fixed(volume),
            "price_open": fixed(price),
        })
        return ticket

    def fill(at, symbol, side, volume, price, identifier, entry, profit=Decimal(0), swap=Decimal(0)):
        nonlocal balance
        order_id = order(at - timedelta(minutes=2), at, symbol, side, volume, price, identifier)
        ticket = str(next(tickets))
        commission = Decimal("-2.50") * volume
        deal = {
            "ticket": ticket, "order": order_id, "position_id": identifier, **stamp(at, "time"),
            "type": side, "entry": entry, "symbol": symbol, "volume": fixed(volume),
            "price": fixed(price), "profit": money(profit), "commission": money(commission),
            "swap": money(swap), "fee": "0.00",
        }
        balance += sum(Decimal(deal[key]) for key in ("profit", "commission", "swap", "fee"))
        deals.append(deal)
        return [{"kind": "order", "ticket": order_id}, {"kind": "deal", "ticket": ticket}]

    def run(at, symbol, links, outcome):
        status = {"filled": "completed", "rejected": "partial", "execution_error": "failed"}[outcome]
        error_types = {
            "filled": [],
            "rejected": [["policyRejection"], ["brokerRejection"]][len(runs) % 2],
            "execution_error": [["connectionError"], ["dataUnavailable"]][len(runs) % 2],
        }[outcome]
        runs.append({
            "runId": f"demo-{index + 1}-{len(runs) + 1:04}", "recordedAt": iso(at),
            "status": status, "symbols": [symbol], "brokerLinks": links,
            "errorTypes": error_types,
            "counts": {"orders": int(bool(links)), "rejected": int(outcome == "rejected"), "skipped": 0,
                       "errors": int(outcome == "execution_error")},
            "timeline": [{"at": iso(at), "kind": "new_positions", "symbol": symbol, "status": outcome,
                          "brokerLinks": links, "timeBasis": "cycleRecordedAt"}],
        })

    trade_index = 0
    day = first
    while day < END:
        if day.weekday() >= 5:
            day += timedelta(days=1)
            continue
        for leg in range(trades_per_day + rng.randint(-1, 1)):
            trade_index += 1
            symbol, entry, tick, multiplier, side = market()
            opened = day + timedelta(hours=rng.choice([1, 3, 7, 9, 12, 14, 17]), minutes=rng.randrange(60))
            closed = opened + timedelta(minutes=rng.choice([8, 24, 53, 99, 154, 212]))
            qty = Decimal(rng.choice(["0.12", "0.24", "0.36", "0.60", "0.80", "1.00", "1.20"]))
            identifier = str(next(tickets))
            sign = 1 if side == 0 else -1
            outcome = 1 if rng.randrange(100) < win_chance else -1
            exit_price = entry + sign * outcome * tick * rng.randint(3, 60)
            netting = trade_index % 27 == 0
            partial = trade_index % 13 == 0 and not netting
            links = fill(opened, symbol, side, qty, entry, identifier, 0)
            if leg == 0:
                run(opened, symbol, links, "filled")
            if netting or partial:
                halfway = opened + (closed - opened) / 2
                first_exit = (entry + exit_price) / 2
                filled = qty * (Decimal("1.5") if netting else Decimal("0.5"))
                first_closed_qty = qty if netting else filled
                fill(halfway, symbol, 1 - side, filled, first_exit, identifier, 2 if netting else 1,
                     (first_exit - entry) * sign * first_closed_qty * multiplier)
                if netting:
                    sign, side, entry = -sign, 1 - side, first_exit
                qty /= 2
            fill(closed, symbol, 1 - side, qty, exit_price, identifier, 1,
                 (exit_price - entry) * sign * qty * multiplier,
                 Decimal("-0.40") if closed.date() > opened.date() else Decimal(0))
            closed_positions.append((identifier, symbol))
            if not partial and not netting and trade_index % 5 != 0:
                quotes.append(sample_quotes(identifier, opened, closed, entry, exit_price, tick, side, trade_index % 5))
        if trade_index % 3 == 0:
            symbol, price, _, _, side = market()
            at = day + timedelta(hours=15, minutes=40)
            order(at, at + timedelta(minutes=25), symbol, side + 2, Decimal("0.30"), price, state=2)
            run(at, symbol, [], "rejected" if trade_index % 2 else "execution_error")
        if index == 3 and trade_index % 9 == 0:
            balance += Decimal("120.00")
            deals.append({"ticket": str(next(tickets)), "order": "0", "position_id": "0",
                          **stamp(day + timedelta(hours=10), "time"), "type": 2, "profit": "120.00"})
        day += timedelta(days=1)

    floating = Decimal(0)
    for live_offset in range(5):
        symbol, price, tick, multiplier, side = market()
        identifier = str(next(tickets))
        opened = END - timedelta(hours=6 + 3 * live_offset)
        qty = Decimal("0.24")
        mark = price + tick * rng.randint(-25, 25)
        profit = (mark - price) * (1 if side == 0 else -1) * qty * multiplier
        fill(opened, symbol, side, qty, price, identifier, 0)
        floating += Decimal(money(profit))
        open_positions.append({
            "ticket": str(next(tickets)), "identifier": identifier, **stamp(opened, "time"),
            "type": side, "symbol": symbol, "volume": fixed(qty), "price_open": fixed(price),
            "price_current": fixed(mark), "profit": money(profit), "swap": "0.00",
        })
        order(opened, None, symbol, side + 2, qty, price, state=1)

    return {
        "account": {"server": f"Synthetic-Broker-{index + 1}", "login": str(71000001 + index),
                    "label": label, "currency": currency},
        "range": {"from": iso(first), "to": iso(END)},
        "deals": deals, "orders": orders, "openPositions": open_positions, "quoteSegments": quotes,
        "journalNotes": journal_notes(index, closed_positions),
        "instruments": [{"symbol": symbol, "currency": currency, "contractSize": values[2], "quoteMaxGapSeconds": "1800"}
                        for symbol, values in SYMBOLS.items()],
        "accountSnapshots": [
            {"at": iso(first), "balance": initial, "equity": initial, "margin": "0.00"},
            {"at": iso(END), "balance": money(balance), "equity": money(balance + floating), "margin": "960.00"},
        ],
        "herculesRuns": {"status": "disconnected"} if index == 3 else {
            "status": "available", "sourceId": f"synthetic-ledger-{index + 1}", "records": runs,
        },
    }


def make_demo():
    return {
        "schemaVersion": 1,
        "provenance": {"kind": "synthetic", "capturedFrom": "none", "brokerReconciled": False,
                       "notes": "Deterministic sample prices, account identifiers, positions and runs."},
        "settings": {"reportingTimezone": "UTC", "brokerTimePolicy": {"basis": "UTC"}, "currency": "USD",
                     "range": {"from": iso(START), "to": iso(END)}, "snapshotAsOf": iso(END), "sessions": SESSIONS},
        "accounts": [make_account(index, *account) for index, account in enumerate(ACCOUNTS)],
    }


def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(make_demo(), separators=(",", ":")), encoding="utf-8")
    print(OUTPUT)


if __name__ == "__main__":
    main()
