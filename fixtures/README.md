# Fixtures

## Populated demo workspace

Run these commands from the standalone repository root:

```powershell
uv run --locked python fixtures/generate_demo.py
uv run --locked python -m hercules_analytics --fixture .runtime/mt5-demo.json
```

The generator writes an ignored local file with four invented accounts in USD, EUR, and GBP. It covers 122 calendar days from August 24 through December 23, 2026. The last account has a shorter history and a long label to exercise coverage and layout. The demo includes multiple symbols and sessions, live and pending records, canceled orders, complete and missing quote history, journal notes, and accounts with and without a Hercules run source. The small packs below are the hand-checked reconciliation cases.

## Synthetic MT5 and Hercules reference case

`mt5-hercules-v1.json` contains invented inputs and hand-checked expected answers for the first analytics data contract. It contains no live brokerage or Hercules state. All prices, fills, IDs, balances and source availability are illustrative. The second server exists to test isolation between accounts with the same login and recycled ticket.

The pack uses original MT5 field names under each account. Fixture timestamps use UTC and preserve raw millisecond values. Decimal strings preserve the supplied precision. Tickets are above JavaScript's safe-integer limit to expose accidental conversion. The example instrument has a USD contract multiplier of 100.

## Expected calculations

| Case | Reference calculation | Expected |
| --- | --- | --- |
| Two opening fills | (0.50 × 100.00 + 0.50 × 104.00) ÷ 1.00 | Average opening price 102.00 |
| Partial close then full close | 0.50 × (110.00 − 102.00) × 100 + 0.50 × (98.00 − 102.00) × 100 | Gross realized 200.00 |
| First position net | 200.00 − 2.00 commission − 2.00 swap − 0.25 fee | 195.75 |
| Closed short | 0.50 × (112.00 − 114.00) × 100 − 1.00 commission | −101.00 |
| Observed short profit | 0.50 × (112.00 − 110.00 ask) × 100 | Gross mark 100.00 at the observed tick. Missing quotes leave exact time in profit unknown. |
| Daily closed performance | 195.75 + (−101.00) | 94.75 net, two closed positions |
| Daily balance | 10,000.00 opening + 94.75 closed net + 500.00 deposit − 50.00 withdrawal | 10,544.75 ending balance. Transfers are excluded from trading P&L. |

Session checks cover matching starts, expired ends, a later overlap, equal opening times and no matching session. The long starts at 08:30 UTC and goes to London, which opens after Asia and wins its opening-time tie by stable session ID. The short opens at 14:00 UTC and goes to New York. The live position opens outside all named sessions. One order has a previous-day submission and a completion in the reporting period. The pending order remains visible as part of the current snapshot despite its previous-day submission. The canceled order has zero fills and no position or matched run. The linked run has no historical configuration snapshot.

## Isolated netting reversal

`mt5-netting-reversal-v1.json` is independent of the main pack and contributes nothing to its report totals. A buy of 1.00 lot at 100.00 opens in London. A New York sell of 1.50 at 110.00 closes the long leg for 1,000.00 gross and opens a 0.50-lot short. The MT5 position ticket changes while the stable position identifier and London session remain the same. A buy of 0.50 at 108.00 earns 100.00 gross on the remaining short, closes the stable lifecycle and produces one closed position. Net realized P&L is 1,097.25 after 1.50 commission, 1.00 swap and 0.25 fee.

## Replace synthetic assumptions with broker evidence at the release gate

1. Use an authorized read-only MT5 connection in an isolated terminal. Record the selected account's broker clock policy, report timezone and coverage for the selected period.
2. Collect deals, active and historical orders, positions, relevant quote windows and account currency/contract details. If available, read a copy of the Hercules ledger in read-only mode and retain only evidence needed for matching. Capture the broker's authoritative totals and the evidence cut-off time separately from the app's calculated totals.
3. Keep originals outside the repository. Strip free-text comments, terminal paths, credentials and account identifiers. Replace account IDs and tickets consistently across source records and corresponding evidence links. Preserve event ordering, currencies and monetary inputs only in material authorized for sharing.
4. Recalculate exact closed position totals and reconcile them with the MT5 report, including fees, cash flows and coverage. Record which expected results were verified against the broker and which are synthetic. Preserve any missing quotes or historical configuration as unknown.
