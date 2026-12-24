"""Scripted stand-in for the MetaTrader5 package. Never talks to a real terminal.

The terminal is signed in (read-only) to 1234567 on Deriv-Demo. EURUSD ticks with a broker clock of UTC+2,
FROZEN never ticks, anything else is unknown. History rows are generated inside the requested window.
"""
from collections import namedtuple
from pathlib import Path
from types import SimpleNamespace
import time

COPY_TICKS_INFO = 1
_STARTED = int(time.time())
_state = {"path": None, "login": 1234567}
_Deal = namedtuple("Deal", "ticket order time time_msc type entry magic position_id reason volume price commission swap profit fee symbol comment external_id")

_SYMBOLS = [SimpleNamespace(name="EURUSD", description="Euro vs US Dollar", visible=True, trade_contract_size=100000.0,
                            currency_profit="USD", currency_base="EUR", trade_calc_mode=0),
            SimpleNamespace(name="Volatility 10 Index", description="Synthetic index", visible=True, trade_contract_size=1.0,
                            currency_profit="USD", currency_base="USD", trade_calc_mode=3),
            SimpleNamespace(name="EURJPY", description="Euro vs Yen", visible=True, trade_contract_size=100000.0,
                            currency_profit="JPY", currency_base="EUR", trade_calc_mode=0),
            SimpleNamespace(name="FROZEN", description="Never ticks (closed market)", visible=True)]
_SYMBOLS += [SimpleNamespace(name=f"SYM{index:03d}", description=f"Synthetic symbol {index}", visible=False) for index in range(298)]


def initialize(path=None, **options):
    if "fake" not in str(path).lower():
        return False
    _state["path"] = str(path)
    return True


def shutdown():
    return True


def last_error():
    return (1, "Success")


def terminal_info():
    folder = str(Path(_state["path"]).resolve().parent)
    return SimpleNamespace(path=folder, data_path=folder + "\data", connected=True)


def account_info():
    return SimpleNamespace(login=_state["login"], server="Deriv-Demo", name="null null", currency="USD",
                           trade_allowed=False, balance=10000.0, equity=10012.5, margin=0.0)


def login(login, password=None, server=None, timeout=None):
    return int(login) == 1234567


def symbols_get(*args, **kwargs):
    return tuple(_SYMBOLS)


def symbol_info(name):
    return next((item for item in _SYMBOLS if item.name == name), None)


def symbol_select(name, enable=True):
    return symbol_info(name) is not None


def symbol_info_tick(name):
    if name == "EURUSD":
        return SimpleNamespace(time=int(time.time()) + 7200)  # broker clock is UTC+2 and advances in real time
    if name == "FROZEN":
        return SimpleNamespace(time=_STARTED + 7200 - 4 * 3600)
    return None


def history_deals_get(start, end):
    base = int(start.timestamp() if hasattr(start, "timestamp") else start) + 3600
    rows = []
    for position, (opened, closed, profit) in enumerate(((0, 1800, 12.5), (7200, 9000, -4.0)), start=11):
        for ticket, entry, at, gain in ((position * 10, 0, base + opened, 0.0), (position * 10 + 1, 1, base + closed, profit)):
            rows.append(_Deal(ticket, ticket, at, at * 1000, entry, entry, 0, position, 0, 0.1, 1.1 + entry / 100, 0.0, 0.0, gain, 0.0, "EURUSD", "", ""))
    return tuple(rows)


def history_orders_get(start, end):
    return ()


def orders_get(*args, **kwargs):
    return ()


def positions_get(*args, **kwargs):
    return ()


_Tick = namedtuple("Tick", "time time_msc bid ask last volume flags volume_real")


def copy_ticks_range(symbol, start, end, flags):
    """EURUSD ticks every 20s across the window. A ticks_mode.txt next to this file containing `none` returns an
    empty history and `fail` a native error (the app scrubs the worker's environment, so a file is the switch)."""
    flag = Path(__file__).with_name("ticks_mode.txt")
    mode = flag.read_text().strip() if flag.exists() else ""
    if mode == "fail":
        return None
    if mode == "none" or symbol != "EURUSD":
        return ()
    first = int(start.timestamp() if hasattr(start, "timestamp") else start)
    last = int(end.timestamp() if hasattr(end, "timestamp") else end)
    return tuple(_Tick(at, at * 1000, 1.1 + (at % 600) / 100000, 1.1002 + (at % 600) / 100000, 0.0, 0, 6, 0.0) for at in range(first, last, 20))
