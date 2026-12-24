from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from hercules_analytics.ingestion import import_fixture
from hercules_analytics.quote_paths import loss_analysis, loss_cohorts, position_path
from hercules_analytics.storage import Storage


FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"
OPEN = "2026-01-13T12:00:00.000Z"
MINUTE = "2026-01-13T12:01:00.000Z"
CLOSE = "2026-01-13T12:02:00.000Z"
AFTER = "2026-01-13T12:03:00.000Z"
END = "2026-01-13T12:04:00.000Z"
PACK_SHORT = "9007199254741002"


class QuotePathTests(TestCase):
    def setUp(self):
        self.storage = Storage(Path(self.enterContext(TemporaryDirectory())) / "quotes.sqlite3")

    def publish(self, account, source, rows, **metadata):
        return self.storage.ingest_batch(
            account["accountId"], source, rows,
            expected_revision=self.storage.sync_state(account["accountId"], source)["revision"],
            expected_account_revision=account["revision"], as_of=END, **metadata,
        )

    def stock_case(self, *, currency="USD", gap=False, subsecond_cross=False, native=False, stale=False):
        account = self.storage.save_account("Test broker", "1", "USD")
        self.publish(account, "instruments", [{"id": "TEST", "at": None, "data": {
            "symbol": "TEST", "currency": currency, "contractSize": "1",
            **({} if native else {"quoteMaxGapSeconds": "60"}),
        }}])
        self.publish(account, "deals", [
            {"id": str(index), "at": stamp, "data": {
                "symbol": "TEST", "position_id": "9", "type": side, "entry": side, "volume": "1",
                "price": price, "profit": booked, "commission": fee, "swap": "0", "fee": "0",
            }}
            for index, (stamp, side, price, booked, fee) in enumerate(
                [(OPEN, 0, "100", "0", "-1"), (CLOSE, 1, "90", "-10", "0")], 1)
        ], covered_ranges=[{"from": OPEN, "to": END}])
        quote_start = "2026-01-13T11:59:55.000Z" if native else OPEN
        ticks = [(quote_start, "105" if native else "95", "106" if native else "96")]
        if native:
            ticks.append(("2026-01-13T12:00:30.000Z", "99", "100"))
        if not stale:
            ticks.append((MINUTE, "96", "97"))
        ticks.extend([(CLOSE, "90", "91"), (AFTER, "101", "102")])
        if subsecond_cross:
            ticks.insert(1, (MINUTE, "106", "107"))
        self.publish(account, "ticks:TEST", [
            {"id": f"TEST:{stamp}:{index}", "at": stamp, "data": {"bid": bid, "ask": ask}}
            for index, (stamp, bid, ask) in enumerate(ticks)
        ], covered_ranges=[{"from": quote_start, "to": END}],
            **({"status": "partial", "reason_code": "tickCoverageUnknown"} if native else {}),
            gaps=[{"from": MINUTE, "to": CLOSE}] if gap else [])
        return account["accountId"]

    def test_observed_profit_does_not_require_complete_lifetime(self):
        first, other = import_fixture(self.storage, FIXTURES / "mt5-hercules-v1.json")
        result = position_path(self.storage, first["accountId"], PACK_SHORT, max_points=2)
        self.assertEqual(result["classification"], "previouslyInProfit")
        self.assertEqual(result["coverage"], "partial")
        self.assertEqual(Decimal(result["observedPeak"]), Decimal("99.50"))
        self.assertEqual(result["firstPositiveAt"], "2026-01-13T14:05:00.103Z")
        self.assertIsNone(result["timeInProfitSeconds"])
        self.assertIsNone(result["giveback"])
        self.assertEqual(result["points"][-1]["estimatedNet"], "-101.00")
        self.assertEqual(result["afterExit"]["status"], "unavailable")
        self.assertEqual(loss_cohorts(self.storage, first["accountId"])["previouslyInProfit"], [PACK_SHORT])
        with self.assertRaises(KeyError):
            position_path(self.storage, other["accountId"], PACK_SHORT)

    def test_complete_losing_path_and_after_exit_are_distinct(self):
        account = self.stock_case()
        result = position_path(self.storage, account, "9", after_minutes=2)
        self.assertEqual(result["coverage"], "complete")
        self.assertEqual(result["classification"], "neverObservedInProfit")
        self.assertEqual(result["timeInProfitSeconds"], 0)
        self.assertEqual(result["peak"], "-5")
        self.assertEqual(result["giveback"], "6")
        self.assertEqual(result["afterExit"]["firstObservedEntryAt"], AFTER)
        self.assertEqual(result["afterExit"]["firstObservedBreakEvenAt"], AFTER)
        self.assertEqual(result["afterExit"]["breakEvenStatus"], "crossed")

    def test_unknown_when_currency_or_interval_is_unavailable(self):
        for currency, gap in (("EUR", False), ("USD", True)):
            with self.subTest(currency=currency, gap=gap):
                self.storage = Storage(Path(self.enterContext(TemporaryDirectory())) / "case.sqlite3")
                account = self.stock_case(currency=currency, gap=gap)
                result = position_path(self.storage, account, "9")
                self.assertEqual(result["classification"], "insufficientQuoteHistory")
                self.assertIsNone(result["peak"])
                self.assertIsNone(result["timeInProfitSeconds"])
                if currency == "EUR":
                    self.assertEqual(result["reasonCode"], "currencyConversionUnavailable")

    def test_same_timestamp_quotes_keep_peak_before_sampling(self):
        account = self.stock_case(subsecond_cross=True)
        result = position_path(self.storage, account, "9", max_points=2)
        self.assertEqual(result["classification"], "previouslyInProfit")
        self.assertEqual(result["peak"], "5")
        self.assertEqual(result["firstPositiveAt"], MINUTE)
        self.assertEqual(result["timeInProfitSeconds"], 0)
        self.assertEqual(len(result["points"]), 2)

    def test_live_tick_estimate_counts_opening_quote_and_reports_sampled_coverage(self):
        account = self.stock_case(native=True)
        result = position_path(self.storage, account, "9")
        self.assertEqual(result["coverage"], "estimated")
        self.assertEqual(result["reasonCode"], "quoteCoverageEstimated")
        self.assertEqual(result["timeInProfitSeconds"], 30)
        self.assertEqual(result["giveback"], "15")
        losses = loss_analysis(self.storage, account)
        self.assertEqual(losses["coverage"], {"complete": 0, "estimated": 1, "eligible": 1})
        self.assertEqual(losses["timeInProfit"][0]["positionIds"], ["9"])

    def test_live_quote_gaps_leave_duration_unknown(self):
        for options in ({"gap": True}, {"stale": True}):
            with self.subTest(options=options):
                self.storage = Storage(Path(self.enterContext(TemporaryDirectory())) / "case.sqlite3")
                account = self.stock_case(native=True, **options)
                result = position_path(self.storage, account, "9")
                self.assertEqual(result["coverage"], "partial")
                self.assertIsNone(result["timeInProfitSeconds"])
                self.assertEqual(loss_analysis(self.storage, account)["coverage"]["estimated"], 0)

    def test_price_chart_keeps_quotes_when_profit_conversion_is_unavailable(self):
        account = self.stock_case(native=True, currency="EUR")
        result = position_path(self.storage, account, "9")
        self.assertEqual(result["reasonCode"], "currencyConversionUnavailable")
        self.assertTrue(any(point["bid"] is not None for point in result["points"]))
        self.assertIsNone(result["timeInProfitSeconds"])


    def test_loss_distribution_counts_only_complete_paths_and_uses_exact_edges(self):
        account = self.storage.save_account("Test broker", "1", "USD")
        opened = datetime.fromisoformat("2026-01-13T10:00:00.000Z")

        def timestamp(seconds):
            return (opened + timedelta(seconds=seconds)).isoformat(timespec="milliseconds").replace("+00:00", "Z")

        start, close = timestamp(0), timestamp(3661)
        coverage = [{"from": start, "to": END}]
        cases = [
            ("101", "ZERO", "0", 0, "-10", "0"),
            ("102", "EDGE", "100", 899.999, "-10", "0"),
            ("103", "MINUTE", "100.01", 900, "-10", "0"),
            ("104", "HOUR", "250", 3600, "-10", "0"),
            ("105", "OVER", "250.01", 3600.001, "-10", "0"),
            ("106", "GAP", "105", 100, "-10", "0"),
            ("107", "FOREIGN", "100", 100, "-10", "0"),
            ("108", "EDGE", "100", 899.999, "5", "0"),
            ("109", "EDGE", "100", 899.999, "0", "0"),
            ("110", "EDGE", "100", 899.999, "-10", None),
            ("111", "EDGE", "100", 899.999, "-10", "0"),
        ]
        symbols = {}
        deals = []
        for position_id, symbol, amount, positive_seconds, realized, commission in cases:
            symbols.setdefault(symbol, (amount, positive_seconds))
            for code, at, price, profit, cost in ((0, start, "100", "0", "0"), (1, close, "90", realized, commission)):
                deals.append({"id": position_id + str(code), "at": at, "data": {
                    "symbol": symbol, "position_id": position_id, "type": code, "entry": code,
                    "volume": "1", "price": price, "profit": profit, "commission": cost, "swap": "0", "fee": "0",
                }})
        self.publish(account, "instruments", [{"id": symbol, "at": None, "data": {
            "contractSize": "1", "quoteMaxGapSeconds": "5000", "currency": "EUR" if symbol == "FOREIGN" else "USD",
        }} for symbol in symbols])
        self.publish(account, "deals", deals, covered_ranges=coverage)
        for symbol, (amount, positive_seconds) in symbols.items():
            quotes = [(start, Decimal(90) + Decimal(amount)), (close, Decimal(90))]
            if positive_seconds:
                quotes.append((timestamp(positive_seconds), Decimal(90)))
            self.publish(account, "ticks:" + symbol, [
                {"id": f"{symbol}:{at}:1", "at": at, "data": {"bid": str(bid), "ask": str(bid + 1)}}
                for at, bid in quotes
            ], covered_ranges=coverage, gaps=[{"from": timestamp(60), "to": timestamp(61)}] if symbol == "GAP" else [])

        account_id = account["accountId"]
        with patch.object(self.storage, "tick_rows", wraps=self.storage.tick_rows) as reads:
            result = loss_analysis(self.storage, account_id, close, END)
        self.assertEqual(sum(call.args[1] == "EDGE" for call in reads.call_args_list), 1)
        self.assertEqual(result["coverage"], {"complete": 6, "estimated": 0, "eligible": 8})
        self.assertEqual(result["currency"], "USD")
        self.assertEqual(result["cohorts"], {
            "previouslyInProfit": ["102", "103", "104", "105", "106", "111"],
            "neverObservedInProfit": ["101"],
            "insufficientQuoteHistory": ["107"],
        })
        self.assertEqual({band["key"]: band["positionIds"] for band in result["giveback"]}, {
            "0to100": ["101", "102", "111"], "100to250": ["103", "104"], "over250": ["105"],
        })
        self.assertEqual({band["key"]: band["positionIds"] for band in result["timeInProfit"]}, {
            "under15": ["101", "102", "111"], "15to60": ["103", "104"], "over60": ["105"],
        })
        self.assertEqual(loss_analysis(self.storage, account_id, start, close)["eligible"], 0)
        self.assertEqual(result["cohorts"], loss_cohorts(self.storage, account_id, close, END))

    def test_loss_analysis_uses_current_quote_coverage_for_each_request(self):
        account_id = self.stock_case()
        self.assertEqual(loss_analysis(self.storage, account_id)["giveback"][0]["positionIds"], ["9"])
        account = self.storage.get_account(account_id)
        self.publish(account, "ticks:TEST", [], covered_ranges=[{"from": OPEN, "to": END}],
                     gaps=[{"from": MINUTE, "to": CLOSE}])
        refreshed = loss_analysis(self.storage, account_id)
        self.assertEqual(refreshed["cohorts"]["insufficientQuoteHistory"], ["9"])
        self.assertEqual(refreshed["coverage"], {"complete": 0, "estimated": 0, "eligible": 1})
        self.assertTrue(all(not band["positionIds"] for band in refreshed["giveback"] + refreshed["timeInProfit"]))
