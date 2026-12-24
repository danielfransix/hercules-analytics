import json
import os
from collections import namedtuple
from datetime import datetime, timezone
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
import unittest.mock

from hercules_analytics.mt5_worker import ReadUnavailable, _symbol_clock, broker_time, detect, read, symbols


Trade = namedtuple(
    "Trade", "ticket position_id time time_msc volume price profit comment"
)


def deal(ticket, when):
    value = datetime.fromisoformat(when).timestamp()
    return Trade(ticket, 4, int(value), round(value * 1000), 1, 101.5, 10.0, "secret comment")


class Broker:
    COPY_TICKS_INFO = 1

    def __init__(self, folder):
        self.folder = folder
        self.data = ()
        self.calls = []
        self.account = SimpleNamespace(
            login=42, server="Demo", currency="USD", trade_allowed=False,
            balance=10_000, equity=10_010.5,
        )
        self.changed_after_read = False
        self.connected = True

    def initialize(self, path, **options):
        self.calls.append(("initialize", path, options))
        return True

    def login(self, login, **options):
        self.calls.append(("login", login, options))
        return True

    def terminal_info(self):
        self.calls.append("terminal_info")
        return SimpleNamespace(path=str(self.folder), data_path=str(self.folder), connected=self.connected)

    def account_info(self):
        self.calls.append("account_info")
        return self.account

    def symbols_get(self):
        return getattr(self, "symbols", ())

    def symbol_info_tick(self, name):
        return getattr(self, "ticks", {}).get(name)

    def history_deals_get(self, start, end):
        self.calls.append(("deals", start, end))
        if self.changed_after_read:
            self.account.server = "Other"
        return self.data

    def copy_ticks_range(self, symbol, start, end, flags):
        self.calls.append(("ticks", symbol, start, end, flags))
        return self.data

    def last_error(self):
        self.calls.append("last_error")
        return (-1, "native secret")

    def shutdown(self):
        self.calls.append("shutdown")


class WorkerTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / "analytics"
        self.terminal = self.root / "instance" / "terminal64.exe"
        self.terminal.parent.mkdir(parents=True)
        self.terminal.touch()
        self.broker = Broker(self.terminal.parent)
        self.request = {
            "source": "deals",
            "terminalPath": str(self.terminal),
            "server": "Demo",
            "login": "42",
            "clockPolicy": {"basis": "UTC"},
            "from": "2026-01-13T00:00:00.100Z",
            "to": "2026-01-13T00:00:01.100Z",
        }

    def test_exact_cutoff_and_safe_native_fields(self):
        kept_ticket = 9007199254743001
        self.broker.data = (
            deal(10, "2026-01-13T00:00:00.099Z"),
            deal(kept_ticket, "2026-01-13T00:00:00.100Z"),
            deal(12, "2026-01-13T00:00:01.100Z"),
        )
        result = read(self.request, self.broker, self.root)
        self.assertEqual(result["status"], "available")
        self.assertEqual(result["account"]["equity"], "10010.5")
        self.assertEqual(len(result["records"]), 1)
        row = result["records"][0]
        self.assertEqual(row["id"], str(kept_ticket))
        self.assertEqual(row["at"], "2026-01-13T00:00:00.100Z")
        self.assertIsInstance(row["data"]["time_msc"], str)
        self.assertEqual(row["data"]["volume"], "1")
        self.assertNotIn("comment", row["data"])
        native = next(call for call in self.broker.calls if isinstance(call, tuple) and call[0] == "deals")
        self.assertEqual(native[1:], (
            datetime(2026, 1, 13, tzinfo=timezone.utc),
            datetime(2026, 1, 13, second=2, tzinfo=timezone.utc),
        ))
        self.assertEqual(self.broker.calls[-1], "shutdown")

    def test_wrong_terminal_is_rejected_before_login(self):
        self.broker.folder = self.root.parent
        result = read({**self.request, "password": "investor"}, self.broker, self.root)
        self.assertEqual(result["reasonCode"], "terminalIdentityMismatch")
        self.assertNotIn("login", [call[0] for call in self.broker.calls if isinstance(call, tuple)])
        self.assertEqual(self.broker.calls[-1], "shutdown")

    def test_outside_root_and_unlisted_reads_never_initialize(self):
        outside = self.root.parent / "terminal64.exe"
        outside.touch()
        for request, reason in (
            ({**self.request, "terminalPath": str(outside)}, "terminalOutsideAnalytics"),
            ({**self.request, "source": "order_send"}, "invalidRequest"),
            ({**self.request, "to": "2026-03-01T00:00Z"}, "invalidReadWindow"),
        ):
            self.assertEqual(read(request, self.broker, self.root)["reasonCode"], reason)
        self.assertEqual(self.broker.calls, [])

    def test_a_trade_enabled_session_is_accepted_and_still_read_only(self):
        self.broker.account.trade_allowed = True
        result = read(self.request, self.broker, self.root)
        self.assertEqual(result["status"], "available")
        called = [call[0] if isinstance(call, tuple) else call for call in self.broker.calls]
        self.assertFalse([name for name in called if str(name).startswith("order")])

    def test_changed_account_discards_records(self):
        self.broker.data = (deal(11, "2026-01-13T00:00:00.100Z"),)
        self.broker.changed_after_read = True
        result = read(self.request, self.broker, self.root)
        self.assertEqual(result["reasonCode"], "accountMismatch")
        self.assertEqual(result["records"], [])
        self.assertNotIn("account", result)
        self.assertEqual(self.broker.calls[-1], "shutdown")

    def test_empty_distinct_from_failed_native_read_and_error_is_redacted(self):
        self.assertEqual(read(self.request, self.broker, self.root)["status"], "available")
        self.broker.data = None
        result = read(self.request, self.broker, self.root)
        self.assertEqual(result["reasonCode"], "nativeReadFailed")
        self.assertNotIn("native secret", repr(result))
        self.assertIn("last_error", self.broker.calls)

    def test_row_limit_and_invalid_timestamp(self):
        self.broker.data = (deal(11, "2026-01-13T00:00:00.100Z"),) * 4097
        self.assertEqual(read(self.request, self.broker, self.root)["reasonCode"], "windowTooLarge")
        self.broker.data = (Trade(11, 4, 0, 0, 1.0, 101.5, 10.0, ""),)
        result = read(self.request, self.broker, self.root)
        self.assertEqual(result["status"], "partial")
        self.assertIsNone(result["records"][0]["at"])

    def test_disconnected_terminal_never_reports_empty_success(self):
        self.broker.connected = False
        result = read(self.request, self.broker, self.root)
        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["reasonCode"], "terminalDisconnected")

    def test_missing_ticks_never_claim_complete_coverage(self):
        result = read({**self.request, "source": "ticks", "symbol": "EURUSD"}, self.broker, self.root)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["reasonCode"], "tickCoverageUnknown")

class InstrumentsTest(WorkerTest):
    def test_returns_valuation_inputs_and_skips_unknown_symbols(self):
        info = SimpleNamespace(trade_contract_size=100000.0, currency_profit="USD", currency_base="EUR", trade_calc_mode=0)
        index = SimpleNamespace(trade_contract_size=1.0, currency_profit="USD", currency_base="USD", trade_calc_mode=1)
        self.broker.symbol_info = lambda name: {"EURUSD": info, "FUT": index}.get(name)
        result = read({**self.request, "source": "instruments", "symbols": ["EURUSD", "FUT", "NOPE"]}, self.broker, self.root)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["reasonCode"], "instrumentsMissing")
        data = {row["id"]: row["data"] for row in result["records"]}
        self.assertEqual(data["EURUSD"], {"symbol": "EURUSD", "contractSize": "100000.0", "currency": "USD", "baseCurrency": "EUR", "valuationModel": "linear"})
        self.assertEqual(data["FUT"]["valuationModel"], "unsupported")
        self.assertNotIn("NOPE", data)

    def test_rejects_a_missing_or_oversized_symbol_list(self):
        for symbols in (None, [], ["x" * 65], ["A"] * 201):
            result = read({**self.request, "source": "instruments", "symbols": symbols}, self.broker, self.root)
            self.assertEqual(result["reasonCode"], "invalidRequest")


class DetectTest(WorkerTest):
    def test_reports_the_signed_in_account_without_a_password(self):
        self.broker.account.name = "Demo Name"
        result = detect({"terminalPath": str(self.terminal)}, self.broker, self.root)
        self.assertEqual(result["status"], "available")
        self.assertEqual(result["account"], {"server": "Demo", "login": "42", "name": "Demo Name", "currency": "USD", "tradeAllowed": False})
        self.assertFalse(any(call[0] == "login" for call in self.broker.calls if isinstance(call, tuple)))
        self.assertIn("shutdown", self.broker.calls)

    def test_ordinary_install_may_keep_its_data_elsewhere(self):
        install = Path(self.root.parent) / "Program Files" / "MT5" / "terminal64.exe"
        install.parent.mkdir(parents=True)
        install.touch()
        broker = Broker(install.parent)
        broker.terminal_info = lambda: SimpleNamespace(path=str(install.parent), data_path=str(self.root / "AppData"), connected=True)
        roots = json.dumps([str(self.root), str(install.parent.parent)])
        result = detect({"terminalPath": str(install)}, broker, roots)
        self.assertEqual(result["status"], "available")
        self.assertNotIn("portable", broker.calls[0][2])

    def test_unnamed_account_has_an_empty_name_and_flags_trading_sessions(self):
        self.broker.account.name = "null null"
        self.broker.account.trade_allowed = True
        account = detect({"terminalPath": str(self.terminal)}, self.broker, self.root)["account"]
        self.assertEqual((account["name"], account["tradeAllowed"]), ("", True))

    def test_reports_a_terminal_with_no_account(self):
        self.broker.account = None
        result = detect({"terminalPath": str(self.terminal)}, self.broker, self.root)
        self.assertEqual(result["reasonCode"], "noAccountInTerminal")

    def _ticking(self, now, offset, symbol="EURUSD"):
        """Fake broker whose tick time for `symbol` advances by one second each time the checker waits."""
        self.broker.ticks = {symbol: SimpleNamespace(time=int(now.timestamp()) + offset - 3)}

        def advance(_seconds):
            self.broker.ticks = {symbol: SimpleNamespace(time=self.broker.ticks[symbol].time + 1)}
        return advance

    def test_reads_a_fixed_broker_offset_from_a_live_symbol(self):
        now = datetime(2026, 1, 13, 12, 0, 0, tzinfo=timezone.utc)
        self.assertEqual(_symbol_clock(self.broker, "EURUSD", now, sleep=self._ticking(now, 7200)), (
            {"basis": "WALL_TIME", "timezone": "UTC", "wall_shift_seconds": 7200}, 7200,
        ))
        self.assertEqual(_symbol_clock(self.broker, "EURUSD", now, sleep=self._ticking(now, 0))[0], {"basis": "UTC"})

    def test_a_symbol_that_stops_ticking_is_rejected_even_if_its_age_looks_like_an_offset(self):
        now = datetime(2026, 1, 13, 12, 0, 0, tzinfo=timezone.utc)
        self._ticking(now, 7200)
        with self.assertRaises(ReadUnavailable) as caught:
            _symbol_clock(self.broker, "EURUSD", now, sleep=lambda _seconds: None)
        self.assertEqual(str(caught.exception), "symbolNotTicking")

    def test_an_unknown_or_tickless_symbol_and_a_far_off_clock_are_rejected(self):
        now = datetime(2026, 1, 13, 12, 0, 0, tzinfo=timezone.utc)
        reasons = {}
        for name, setup in {
            "tickless": lambda: setattr(self.broker, "ticks", {}),
            "implausible": lambda: self._ticking(now, 20 * 3600),
            "off-grid": lambda: self._ticking(now, 7200 - 400),
        }.items():
            setup()
            with self.assertRaises(ReadUnavailable) as caught:
                _symbol_clock(self.broker, "EURUSD", now, sleep=self._ticking(now, 20 * 3600) if name == "implausible" else self._ticking(now, 7200 - 400) if name == "off-grid" else (lambda _s: None))
            reasons[name] = str(caught.exception)
        self.assertEqual(reasons, {"tickless": "symbolNotTicking", "implausible": "offsetImplausible", "off-grid": "offsetImplausible"})
        self.broker.symbol_info = lambda name: None
        with self.assertRaises(ReadUnavailable) as caught:
            _symbol_clock(self.broker, "NOPE", now, sleep=lambda _s: None)
        self.assertEqual(str(caught.exception), "symbolUnknown")

    def test_broker_time_action_validates_the_symbol_and_shuts_down(self):
        for bad in (None, "", "   ", "x" * 65, "EUR\nUSD"):
            result = broker_time({"terminalPath": str(self.terminal), "symbol": bad}, self.broker, self.root)
            self.assertEqual(result["reasonCode"], "symbolUnknown")
        self.broker.ticks = {}
        with unittest.mock.patch("hercules_analytics.mt5_worker.time.sleep"):
            result = broker_time({"terminalPath": str(self.terminal), "symbol": "EURUSD"}, self.broker, self.root)
        self.assertEqual(result["reasonCode"], "symbolNotTicking")
        self.assertIn("shutdown", self.broker.calls)

    def test_symbols_action_lists_visible_first_and_caps_and_truncates(self):
        self.broker.symbols = [
            SimpleNamespace(name="HIDDEN", description="h", visible=False),
            SimpleNamespace(name="EURUSD", description="Euro vs US Dollar", visible=True),
            SimpleNamespace(name="L" * 300, description="D" * 300, visible=True),
        ]
        result = symbols({"terminalPath": str(self.terminal)}, self.broker, self.root)
        self.assertEqual([item["name"] for item in result["symbols"]], ["EURUSD", "L" * 100, "HIDDEN"])
        self.assertEqual(len(result["symbols"][1]["description"]), 100)
        many = [SimpleNamespace(name=f"S{i}", description="", visible=True) for i in range(6000)]
        self.broker.symbols = many
        self.assertEqual(len(symbols({"terminalPath": str(self.terminal)}, self.broker, self.root)["symbols"]), 5000)
        self.broker.initialize = lambda *args, **options: False
        self.assertEqual(symbols({"terminalPath": str(self.terminal)}, self.broker, self.root)["reasonCode"], "terminalUnavailable")

    def test_detect_no_longer_reads_the_clock(self):
        result = detect({"terminalPath": str(self.terminal)}, self.broker, self.root)
        self.assertNotIn("clockPolicy", result)



class SharedTerminalSafetyTest(WorkerTest):
    def _clock(self, broker, **kwargs):
        from hercules_analytics.mt5_worker import _symbol_clock
        now = datetime(2026, 1, 13, 12, 0, 0, tzinfo=timezone.utc)
        value = [int(now.timestamp()) + 7197]

        def tick(_symbol):
            value[0] += 1
            return SimpleNamespace(time=value[0])
        broker.symbol_info_tick = tick
        return _symbol_clock(broker, "EURUSD", now, sleep=lambda _s: None)

    def test_hidden_symbol_is_added_then_removed_again(self):
        selected = []
        self.broker.symbol_info = lambda name: SimpleNamespace(visible=False)
        self.broker.symbol_select = lambda name, flag: selected.append(flag)
        self.assertEqual(self._clock(self.broker)[1], 7200)
        self.assertEqual(selected, [True, False])

    def test_visible_symbol_is_left_alone(self):
        selected = []
        self.broker.symbol_info = lambda name: SimpleNamespace(visible=True)
        self.broker.symbol_select = lambda name, flag: selected.append(flag)
        self._clock(self.broker)
        self.assertEqual(selected, [])

    def test_roots_survive_semicolons_in_folder_names(self):
        from hercules_analytics.mt5_worker import _roots
        odd = str(Path(self.root.parent) / "x;y" / "terminals")
        self.assertEqual(_roots(json.dumps([odd, str(self.root)])), (Path(odd), self.root))
        self.assertEqual(_roots(str(self.root)), (self.root,))
