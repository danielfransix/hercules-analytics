"""One bounded, read-only request against an app-owned portable MT5 terminal."""

from collections import Counter
from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path
import os
import sys
import time
from zoneinfo import ZoneInfoNotFoundError

from .broker_time import BrokerClock, DataUnavailable, MILLISECOND_FIELDS, SECOND_FIELDS


_HISTORY = {"deals", "orders", "ticks"}
_SOURCES = _HISTORY | {"account", "livePositions", "liveOrders", "instruments"}
_MAX_INSTRUMENTS = 200
# MT5 SYMBOL_CALC_MODE_* values whose profit is price difference x volume x contract size (forex, CFD, index CFD).
_LINEAR_CALC_MODES = frozenset({0, 2, 3, 4, 5})
_MAX_ROWS = 4096
_MAX_OUTPUT = 3 * 1024 * 1024
_MAX_INPUT = 16 * 1024
_TIMEOUT_MS = 5000
_MAX_SYMBOLS = 5000
_MAX_UINT64 = 2**64 - 1
_SAFE_FIELDS = frozenset(
    (*SECOND_FIELDS, *MILLISECOND_FIELDS,
     "ticket", "identifier", "order", "position_id", "position_by_id", "symbol",
     "type", "entry", "reason", "state", "magic", "type_time", "type_filling",
     "volume", "volume_initial", "volume_current", "price", "price_open",
     "price_current", "price_stoplimit", "sl", "tp", "commission", "swap",
     "profit", "fee", "bid", "ask", "last", "flags", "volume_real")
)
_INTEGERS_AS_TEXT = frozenset(
    (*SECOND_FIELDS, *MILLISECOND_FIELDS, "ticket", "identifier", "order",
     "position_id", "position_by_id", "magic")
)


_DECIMAL_FIELDS = frozenset(
    ("volume", "volume_initial", "volume_current", "price", "price_open",
     "price_current", "price_stoplimit", "sl", "tp", "commission", "swap",
     "profit", "fee", "bid", "ask", "last", "volume_real")
)

class ReadUnavailable(Exception):
    """A display-safe source failure without native diagnostic text."""


def _utc(text):
    if not isinstance(text, str):
        raise ValueError("Expected UTC datetime")
    value = datetime.fromisoformat(text)
    if value.utcoffset() != timedelta(0):
        raise ValueError("Expected UTC datetime")
    return value


def _stamp(value):
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _uint(value, *, allow_zero=False):
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise ValueError("Expected broker ID")
    text = str(value)
    if len(text) > 20 or not text.isascii() or not text.isdecimal():
        raise ValueError("Expected broker ID")
    number = int(text)
    if str(number) != text or not int(not allow_zero) <= number <= _MAX_UINT64:
        raise ValueError("Expected broker ID")
    return text


def install_roots():
    """Standard Windows install folders an MT5 terminal can live in."""
    found = (Path(os.environ[name]) for name in ("ProgramFiles", "ProgramFiles(x86)") if os.environ.get(name))
    return tuple(path for path in found if path.is_absolute() and path.is_dir())


def _terminal_path(value, roots):
    if not isinstance(value, str):
        raise ReadUnavailable("terminalInvalid")
    roots = (roots,) if isinstance(roots, Path) else tuple(roots)
    selected = Path(value)
    if not selected.is_absolute() or not roots or not all(root.is_absolute() for root in roots):
        raise ReadUnavailable("terminalInvalid")
    terminal = selected.resolve()
    if terminal.name.lower() != "terminal64.exe" or not any(terminal.is_relative_to(root.resolve()) for root in roots):
        raise ReadUnavailable("terminalOutsideAnalytics")
    if not terminal.is_file():
        raise ReadUnavailable("terminalMissing")
    return terminal


def _terminal_identity(broker, terminal, *, require_connected=False, portable=True):
    info = broker.terminal_info()
    if info is None:
        raise ReadUnavailable("terminalUnavailable")
    # An ordinary install keeps its data under AppData, so only its program folder is checked.
    for reported in (getattr(info, "path", None), *((getattr(info, "data_path", None),) if portable else ())):
        if not isinstance(reported, str) or not Path(reported).is_absolute():
            raise ReadUnavailable("terminalIdentityMismatch")
        if Path(reported).resolve() != terminal.parent:
            raise ReadUnavailable("terminalIdentityMismatch")
    if require_connected and getattr(info, "connected", None) is not True:
        raise ReadUnavailable("terminalDisconnected")


def _decimal(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return str(value) if math.isfinite(value) else None


def _account_identity(broker, server, login):
    info = broker.account_info()
    if info is None:
        raise ReadUnavailable("accountUnavailable")
    if getattr(info, "server", None) != server or str(getattr(info, "login", "")) != login:
        raise ReadUnavailable("accountMismatch")
    # Any valid password is accepted, trading or investor: this module only calls history and info functions,
    # never order functions (tests assert that), so a trade-enabled session is still used read-only.
    currency = getattr(info, "currency", None)
    if not isinstance(currency, str) or not currency:
        raise ReadUnavailable("accountUnavailable")
    return {
        "server": server,
        "login": login,
        "currency": currency,
        "balance": _decimal(getattr(info, "balance", None)),
        "equity": _decimal(getattr(info, "equity", None)),
        "margin": _decimal(getattr(info, "margin", None)),
    }


def _native_rows(broker, source, bounds, symbol):
    match source:
        case "account":
            return ()
        case "deals":
            return broker.history_deals_get(*bounds)
        case "orders":
            return broker.history_orders_get(*bounds)
        case "liveOrders":
            return broker.orders_get()
        case "livePositions":
            return broker.positions_get()
        case "ticks":
            return broker.copy_ticks_range(symbol, *bounds, broker.COPY_TICKS_INFO)
    raise ValueError("Unknown source")


def _raw(row):
    if hasattr(row, "_asdict"):
        return row._asdict()
    return {key: row[key].item() for key in row.dtype.names}


def _wire(raw):
    result = {}
    for key, value in raw.items():
        if key not in _SAFE_FIELDS:
            continue
        if key in _INTEGERS_AS_TEXT and value is not None:
            result[key] = _uint(value, allow_zero=True)
        elif key in _DECIMAL_FIELDS:
            result[key] = _decimal(value)
        elif isinstance(value, str):
            result[key] = value[:128]
        else:
            result[key] = value
    return result


def _event_at(raw, time_field, clock):
    raw_millis = raw.get(time_field + "_msc")
    if raw_millis:
        utc_seconds = clock.decode(raw_millis, milliseconds=True) / 1000
    else:
        raw_seconds = raw.get(time_field)
        if not raw_seconds:
            return None
        utc_seconds = clock.decode(raw_seconds)
    return datetime.fromtimestamp(utc_seconds, timezone.utc)


def _records(rows, source, clock, start, end, symbol):
    records = []
    incomplete = False
    seen_ticks = Counter()
    time_field = {"orders": "time_done", "liveOrders": "time_setup"}.get(source, "time")
    for row in rows:
        raw = _raw(row)
        try:
            at = _event_at(raw, time_field, clock)
        except (ValueError, DataUnavailable, OSError, OverflowError):
            at = None
        incomplete |= at is None
        if at is not None and start is not None and not start <= at < end:
            continue
        try:
            if source == "ticks":
                if at is None:
                    continue
                timestamp = _stamp(at)
                index = seen_ticks[timestamp]
                seen_ticks[timestamp] += 1
                record_id = f"{symbol}:{timestamp}:{index}"
            else:
                key = "identifier" if source == "livePositions" else "ticket"
                record_id = _uint(raw.get(key))
            data = _wire(raw)
        except ValueError:
            incomplete = True
            continue
        records.append({"id": record_id, "at": _stamp(at) if at else None, "data": data})
    return records, incomplete


def _response(status, *, records=(), reason=None, account=None):
    result = {
        "status": status,
        "records": list(records),
        "reasonCode": reason,
        "asOf": _stamp(datetime.now(timezone.utc)),
    }
    if account is not None:
        result["account"] = account
    return result


def _roots(terminal_root):
    # The launcher passes a JSON list of roots; a bare path string is still accepted.
    try:
        parts = json.loads(terminal_root) if isinstance(terminal_root, str) else terminal_root
    except ValueError:
        parts = None
    if not isinstance(parts, (list, tuple)):
        parts = [terminal_root]
    return tuple(Path(str(part)) for part in parts if part)


def read(request, broker, terminal_root):
    """Stage a read and publish it only after the terminal and account are rechecked."""
    try:
        source = request.get("source")
        if not isinstance(source, str) or source not in _SOURCES:
            raise ValueError("Unknown source")
        roots = _roots(terminal_root)
        terminal = _terminal_path(request.get("terminalPath"), roots)
        portable = terminal.is_relative_to(roots[0].resolve())
        server = request.get("server")
        if not isinstance(server, str) or not server.strip() or len(server) > 200:
            raise ValueError("Expected broker server")
        login = _uint(request.get("login"))
        password = request.get("password")
        if password is not None and (not isinstance(password, str) or len(password) > 1024):
            raise ValueError("Invalid password")
        clock = BrokerClock(request.get("clockPolicy"))
        symbol = request.get("symbol")
        if source == "ticks" and (
            not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 64
        ):
            raise ValueError("Expected symbol")
        symbols = request.get("symbols")
        if source == "instruments" and (
            not isinstance(symbols, list) or not 0 < len(symbols) <= _MAX_INSTRUMENTS
            or not all(isinstance(item, str) and 0 < len(item) <= 64 for item in symbols)
        ):
            raise ValueError("Expected symbols")
        start = end = bounds = None
        if source in _HISTORY:
            start, end = _utc(request.get("from")), _utc(request.get("to"))
            max_days = 1 if source == "ticks" else 31
            if not start < end <= start + timedelta(days=max_days):
                raise ReadUnavailable("invalidReadWindow")
            try:
                bounds = clock.query_bounds(start, end)
            except DataUnavailable as error:
                raise ReadUnavailable("brokerClockUnresolved") from error
    except ReadUnavailable as error:
        return _response("unavailable", reason=str(error))
    except (AttributeError, TypeError, ValueError, OverflowError, OSError, ZoneInfoNotFoundError):
        return _response("unavailable", reason="invalidRequest")

    try:
        if not broker.initialize(str(terminal), timeout=_TIMEOUT_MS, **({"portable": True} if portable else {})):
            return _response("unavailable", reason="terminalUnavailable")
        _terminal_identity(broker, terminal, portable=portable)
        if password and not broker.login(
            int(login), password=password, server=server, timeout=_TIMEOUT_MS
        ):
            return _response("unavailable", reason="loginFailed")
        _terminal_identity(broker, terminal, require_connected=True, portable=portable)
        _account_identity(broker, server, login)
        if source == "instruments":
            records, incomplete = _instrument_records(broker, symbols)
            account = _account_identity(broker, server, login)
            return _response("partial" if incomplete else "available", records=records,
                             reason="instrumentsMissing" if incomplete else None, account=account)
        rows = _native_rows(broker, source, bounds, symbol)
        native_failure = rows is None
        if native_failure:
            broker.last_error()
        _terminal_identity(broker, terminal, require_connected=True, portable=portable)
        account = _account_identity(broker, server, login)
        if native_failure:
            return _response("unavailable", reason="nativeReadFailed")
        if len(rows) > _MAX_ROWS:
            return _response("unavailable", reason="windowTooLarge")
        records, incomplete = _records(rows, source, clock, start, end, symbol)
        reason = "unresolvedRecords" if incomplete else None
        status = "partial" if incomplete else "available"
        # Tick history does not prove that the broker supplied every tick in the window.
        if source == "ticks" and not incomplete:
            status, reason = "partial", "tickCoverageUnknown"
        return _response(status, records=records, reason=reason, account=account)
    except ReadUnavailable as error:
        return _response("unavailable", reason=str(error))
    except (AttributeError, TypeError, ValueError, OSError, RuntimeError, OverflowError):
        return _response("unavailable", reason="nativeReadFailed")
    finally:
        broker.shutdown()


def _instrument_records(broker, symbols):
    """Valuation inputs per symbol, shaped like the `instruments` records quote_paths reads."""
    records, incomplete = [], False
    for name in dict.fromkeys(symbols):
        info = broker.symbol_info(name)
        size, profit = getattr(info, "trade_contract_size", None), getattr(info, "currency_profit", None)
        if info is None or _decimal(size) is None or not isinstance(profit, str) or not profit:
            incomplete = True
            continue
        base = getattr(info, "currency_base", None)
        records.append({"id": name, "at": None, "data": {
            "symbol": name, "contractSize": _decimal(size), "currency": profit[:16],
            "baseCurrency": base[:16] if isinstance(base, str) else None,
            "valuationModel": "linear" if getattr(info, "trade_calc_mode", None) in _LINEAR_CALC_MODES else "unsupported",
        }})
    return records, incomplete


def _symbol_clock(broker, symbol, now=None, sleep=None):
    """Broker clock policy from one symbol the user says is trading.

    Liveness is empirical: the symbol's tick time must advance within about 6 seconds, otherwise a stale
    tick (closed session) would be mistaken for a clock offset.

    shortcut: derives a fixed offset only (no IANA zone, so DST changes are not tracked); upgrade by
    letting the user pick the broker's IANA zone.
    """
    info = getattr(broker, "symbol_info", None)
    if info is not None and info(symbol) is None:
        raise ReadUnavailable("symbolUnknown")
    # Only add the symbol to Market Watch when it is hidden, and undo that afterwards: the terminal may be shared.
    added = hasattr(broker, "symbol_select") and getattr(info(symbol) if info else None, "visible", True) is False
    if added:
        broker.symbol_select(symbol, True)
    try:
        return _tick_offset(broker, symbol, now, sleep)
    finally:
        if added:
            broker.symbol_select(symbol, False)


def _tick_offset(broker, symbol, now, sleep):
    def tick_time():
        value = getattr(broker.symbol_info_tick(symbol), "time", 0)
        return value if isinstance(value, (int, float)) and value > 0 else 0

    first = latest = tick_time()
    for _ in range(3):
        if first and latest > first:
            break
        (sleep or time.sleep)(2)
        latest = tick_time()
    if not first or latest <= first:
        raise ReadUnavailable("symbolNotTicking")
    delta = latest - (now or datetime.now(timezone.utc)).timestamp()
    offset = round(delta / 900) * 900
    if abs(delta - offset) > 120 or abs(offset) > 14 * 3600:
        raise ReadUnavailable("offsetImplausible")
    policy = {"basis": "UTC"} if offset == 0 else {"basis": "WALL_TIME", "timezone": "UTC", "wall_shift_seconds": offset}
    return policy, offset


def _terminal_session(request, broker, terminal_root, work):
    """Attach to the selected terminal, run work() -> response, and always shut down."""
    try:
        roots = _roots(terminal_root)
        terminal = _terminal_path(request.get("terminalPath"), roots)
        portable = terminal.is_relative_to(roots[0].resolve())
    except ReadUnavailable as error:
        return _response("unavailable", reason=str(error))
    try:
        if not broker.initialize(str(terminal), timeout=_TIMEOUT_MS, **({"portable": True} if portable else {})):
            return _response("unavailable", reason="terminalUnavailable")
        _terminal_identity(broker, terminal, require_connected=True, portable=portable)
        return work()
    except ReadUnavailable as error:
        return _response("unavailable", reason=str(error))
    except (AttributeError, TypeError, ValueError, OSError, RuntimeError, OverflowError):
        return _response("unavailable", reason="nativeReadFailed")
    finally:
        broker.shutdown()


def symbols(request, broker, terminal_root):
    """List the terminal's symbols (visible Market Watch ones first) so the user can pick an active one."""
    def work():
        found = sorted(broker.symbols_get() or (), key=lambda item: not getattr(item, "visible", False))[:_MAX_SYMBOLS]
        text = lambda value: value[:100] if isinstance(value, str) else ""
        result = _response("available")
        result["symbols"] = [
            {"name": text(item.name), "description": text(getattr(item, "description", ""))} for item in found if text(item.name)
        ]
        return result
    return _terminal_session(request, broker, terminal_root, work)


def broker_time(request, broker, terminal_root):
    """Read the broker clock from a live tick of the symbol the user picked."""
    symbol = request.get("symbol")
    if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 64 or not symbol.isprintable():
        return _response("unavailable", reason="symbolUnknown")

    def work():
        policy, offset = _symbol_clock(broker, symbol.strip())
        result = _response("available")
        result.update(symbol=symbol.strip(), clockPolicy=policy, offsetSeconds=offset)
        return result
    return _terminal_session(request, broker, terminal_root, work)


def detect(request, broker, terminal_root):
    """Report the account a terminal is already logged into, without a password."""
    try:
        roots = _roots(terminal_root)
        terminal = _terminal_path(request.get("terminalPath"), roots)
        portable = terminal.is_relative_to(roots[0].resolve())
    except ReadUnavailable as error:
        return _response("unavailable", reason=str(error))
    try:
        if not broker.initialize(str(terminal), timeout=_TIMEOUT_MS, **({"portable": True} if portable else {})):
            return _response("unavailable", reason="terminalUnavailable")
        _terminal_identity(broker, terminal, require_connected=True, portable=portable)
        info = broker.account_info()
        server, login = getattr(info, "server", None), getattr(info, "login", None)
        if info is None or not isinstance(server, str) or not server or not login:
            return _response("unavailable", reason="noAccountInTerminal")
        name = getattr(info, "name", None)
        # Some brokers (Deriv demo) report the literal "null null" for an unnamed account.
        name = name.strip() if isinstance(name, str) and set(name.casefold().split()) - {"null", "none", "undefined"} else ""
        return _response("available", account={
            "server": server, "login": str(login),
            "name": name,
            "currency": getattr(info, "currency", None) if isinstance(getattr(info, "currency", None), str) else "",
            "tradeAllowed": getattr(info, "trade_allowed", None) is True,
        })
    except ReadUnavailable as error:
        return _response("unavailable", reason=str(error))
    except (AttributeError, TypeError, ValueError, OSError, RuntimeError):
        return _response("unavailable", reason="nativeReadFailed")
    finally:
        broker.shutdown()


def main():
    if len(sys.argv) != 2:
        result = _response("unavailable", reason="invalidRequest")
    else:
        raw = sys.stdin.buffer.read(_MAX_INPUT + 1)
        try:
            request = json.loads(raw) if len(raw) <= _MAX_INPUT else None
        except (ValueError, UnicodeError):
            request = None
        if not isinstance(request, dict):
            result = _response("unavailable", reason="invalidRequest")
        else:
            try:
                import MetaTrader5 as broker
            except ImportError:
                result = _response("unavailable", reason="sdkUnavailable")
            else:
                handler = {"detect": detect, "symbols": symbols, "brokerTime": broker_time}.get(request.get("source"), read)
                result = handler(request, broker, sys.argv[1])
    response = json.dumps(result, allow_nan=False, separators=(",", ":")).encode()
    if len(response) > _MAX_OUTPUT:
        response = json.dumps(_response("unavailable", reason="windowTooLarge")).encode()
    sys.stdout.buffer.write(response + b"\n")


if __name__ == "__main__":
    main()
