"""Read-only check: can Python read MT5 history and ticks here? Meant for Windows Python inside Wine on a Mac.

Usage: python mac_probe.py ["C:\\Program Files\\MetaTrader 5\\terminal64.exe"]
Run it on Windows against the same account too, and compare the two outputs.
Prints no login, server or name. Places no orders.
"""
import platform
import sys
import time

import MetaTrader5 as broker


def main() -> int:
    print("python", platform.python_version())
    if not broker.initialize(*sys.argv[1:2]):
        print("FAIL connect", broker.last_error())
        return 1
    try:
        end = int(time.time()) + 2 * 86400  # broker clocks can run ahead of UTC
        deals = broker.history_deals_get(0, end)
        orders = broker.history_orders_get(0, end)
        positions = broker.positions_get()
        if deals is None or orders is None or positions is None:
            print("FAIL read", broker.last_error())
            return 1
        trades = [d for d in deals if d.type in (0, 1)]  # buy and sell, not deposits
        net = sum(d.profit + d.commission + d.swap + d.fee for d in trades)
        print(f"deals {len(deals)}  orders {len(orders)}  open positions {len(positions)}  trade net {net:.2f}")

        spans = {}
        for d in trades:
            first, last, symbol = spans.get(d.position_id, (d.time, d.time, d.symbol))
            spans[d.position_id] = (min(first, d.time), max(last, d.time), symbol)
        ordered = sorted(spans.values())
        if not ordered:
            print("FAIL no trades, so ticks can't be checked")
            return 1
        # Oldest, middle and newest position: tick depth usually runs out at the old end.
        missing = 0
        for label, (first, last, symbol) in zip(("oldest", "middle", "newest"),
                                                (ordered[0], ordered[len(ordered) // 2], ordered[-1])):
            broker.symbol_select(symbol, True)
            ticks = broker.copy_ticks_range(symbol, first, last + 1, broker.COPY_TICKS_INFO)
            count = 0 if ticks is None else len(ticks)
            missing += not count
            print(f"ticks {label} {symbol} {time.strftime('%Y-%m-%d', time.gmtime(first))}: {count}")
        print("PASS" if not missing else f"PARTIAL {missing} of 3 positions have no ticks")
        return 0
    finally:
        broker.shutdown()


if __name__ == "__main__":
    sys.exit(main())
