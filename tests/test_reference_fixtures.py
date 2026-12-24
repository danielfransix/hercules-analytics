from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
from unittest import TestCase


FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def load_fixture(name):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8-sig"))


def net(deals):
    return sum(Decimal(deal[field]) for deal in deals for field in ("profit", "commission", "swap", "fee"))


class ReferenceFixtureTest(TestCase):
    def test_closed_positions_cash_flows_and_quote_gap(self):
        fixture = load_fixture("mt5-hercules-v1.json")
        self.assertFalse(fixture["provenance"]["brokerReconciled"])
        account = fixture["accounts"][0]
        self.assertEqual(account["account"]["login"], fixture["accounts"][1]["account"]["login"])
        self.assertNotEqual(account["account"]["server"], fixture["accounts"][1]["account"]["server"])

        cases = fixture["cases"]
        closed = [cases["closedPosition"], cases["losingPosition"]]
        deals = account["deals"]
        for position in closed:
            records = [deal for deal in deals if deal["position_id"] == position["positionId"]]
            self.assertTrue(records)
            self.assertEqual(net(records), Decimal(position["netRealized"]))
        realized = sum(Decimal(position["netRealized"]) for position in closed)
        cash = net(deal for deal in deals if deal["position_id"] == "0")
        self.assertEqual(realized, Decimal(cases["dailySummary"]["netRealized"]))
        self.assertEqual(cash, Decimal(cases["dailySummary"]["netExternalFlows"]))
        opening = Decimal(fixture["settings"]["openingBalance"])
        self.assertEqual(opening + realized + cash, Decimal(cases["dailySummary"]["endingBalance"]))

        segment = account["quoteSegments"][0]
        self.assertEqual(segment["positionId"], cases["losingPosition"]["positionId"])
        self.assertTrue(segment["gaps"])
        self.assertEqual(cases["losingPosition"]["timeInProfitStatus"], "unknown")

    def test_session_boundaries_and_account_scoped_run_links(self):
        fixture = load_fixture("mt5-hercules-v1.json")
        sessions = fixture["settings"]["sessions"]
        for case in fixture["cases"]["sessionBoundaries"]:
            boundary = datetime.fromisoformat(case["firstFillAt"]).strftime("%H:%M")
            matching = [session for session in sessions if session["start"] <= boundary < session["end"]]
            latest_start = max((session["start"] for session in matching), default=None)
            selected_id = min(
                (session["id"] for session in matching if session["start"] == latest_start),
                default=None,
            )
            self.assertEqual(selected_id, case["sessionId"])

        for case in fixture["cases"]["links"]:
            source = next(account for account in fixture["accounts"] if account["account"] == case["account"])
            self.assertGreater(int(case["ticket"]), 2**53 - 1)
            linked = next(
                (
                    run["runId"]
                    for run in source["herculesRuns"]["records"]
                    if {"kind": case["kind"], "ticket": case["ticket"]} in run["brokerLinks"]
                ),
                None,
            )
            self.assertEqual(linked, case["runId"])

    def test_reversal_preserves_identity_and_closes_once(self):
        fixture = load_fixture("mt5-netting-reversal-v1.json")
        expected = fixture["expected"]
        exposure = Decimal(0)
        changes = []
        for deal in fixture["deals"]:
            self.assertEqual(deal["position_id"], expected["stablePositionId"])
            volume = Decimal(deal["volume"])
            exposure += volume if deal["type"] == 0 else -volume
            changes.append(exposure)
        self.assertEqual(changes, [Decimal("1"), Decimal("-0.5"), Decimal("0")])
        self.assertEqual(changes.count(Decimal(0)), expected["flatClose"]["closedPositionCount"])
        self.assertEqual(net(fixture["deals"]), Decimal(expected["netRealized"]))
