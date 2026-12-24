# Hercules Analytics release verification

Review date December 24, 2026. This is local release-candidate evidence for the standalone app. The release decision remains open.

| Check | Status | Evidence |
| --- | --- | --- |
| Standalone Windows install | Passed | A clean source copy with no Hercules checkout or installed frontend dependencies passed `npm ci`, `uv sync --locked`, and the production frontend build. The packaged loopback app served the four-account demo and a separate empty catalog. |
| Automated regressions | Passed | 82 Python tests covered broker timestamp normalization, ingestion failures, exact position calculations, account isolation, ledger filtering, loss bands, recovery, notes, quote gaps, and news states. The production and Storybook builds passed. |
| Packaged browser checks | Passed for exercised cases | The clean build passed 288 responsive checks from 360 to 1,600 px across both themes. Interaction checks covered account selection, Scope presets, inclusive custom ranges, keyboard focus, tabs, theme persistence, Runs outcome and error-type filtering, exact loss-band drill-down, and terminal selection using a fake file. |
| Backup and restore | Passed on synthetic state | A clean-checkout CLI round trip recovered an exact journal note and verified the original remained intact. Tests also exercised credential-reference exclusion, competing process locks, source validation, and fresh-directory restore. See [backup and recovery](../README.md#backup-and-recovery). |
| Windows performance | Passed on synthetic state | Warm report/first-page and paint targets passed for one and four accounts, 90 days and All, with and without a synthetic writer. Raw measurements are linked below. |
| Terminal detection and account delete | Partly passed | Fake-broker worker tests cover `POST /api/detect` (signed-in account, no account) and an API test covers `DELETE /api/accounts/:id`. Detection against a real MT5 terminal, including a normal Program Files install in portable mode, is not yet verified. |
| Trading-session connect and refresh | Passed with fake MT5 | An isolated Edge run confirmed the password, found EURUSD by search, detected UTC+02:00, and saved Africa/Lagos as a separate reporting zone. A frozen symbol returned an error. Connecting imported history, and the refresh toast disappeared after 4 seconds. |
| Native broker and actual writer | Blocked | A verified dedicated investor-authenticated MT5 session or sanitized validation evidence is needed. Native SDK queue timing, exact live quote valuation, and real trader timing are unverified. |
| Live ledger and news | Blocked | The reader was tested with isolated source files and a synthetic writer. A compatible authorized ledger and a configured approved news catalog are needed for live acceptance. |
| Full design parity | Open | The [visual state manifest](visual-state-manifest.md) pairs 141 named states per theme. Responsive and targeted interaction evidence covers a subset. A passing layout sweep does not establish pixel or behavior parity for every state. |

## Windows measurements

The i7-13700H Windows host used a synthetic 2.92 MB fixture with 3,351 deals and 3,459 orders, with 20 warm API samples per case. Cold runs used new catalogs and browsers while the Windows filesystem cache remained available.

| Accounts | Window | Synthetic writer | Cold first useful paint | Warm paint p95 | Summary API p95 | First-page API p95 |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 1 | 90 days | Off | 971 ms | 310 ms | 96 ms | 72 ms |
| 1 | All | Off | 1,556 ms | 550 ms | 93 ms | 92 ms |
| 4 | 90 days | Off | 1,640 ms | 469 ms | 529 ms | 394 ms |
| 4 | All | Off | 1,020 ms | 566 ms | 263 ms | 296 ms |
| 1 | 90 days | On | 888 ms | 389 ms | 108 ms | 97 ms |
| 1 | All | On | 688 ms | 335 ms | 101 ms | 93 ms |
| 4 | 90 days | On | 961 ms | 952 ms | 273 ms | 299 ms |
| 4 | All | On | 868 ms | 476 ms | 291 ms | 266 ms |

The plan targets warm first useful paint of at most 1 second, one-account warm 90-day API p95 of at most 200 ms and four-account warm API p95 of at most 750 ms. These cases passed. Physical SQLite scan counts and native SDK timing were outside this benchmark.

The separate synthetic writer preserved all 852 commits. Commit p95 measured 3.75–4.53 ms with the ledger reader off and 3.77–4.41 ms with it on. One trial returned three handled busy responses to the reader. Commit-to-observation p95 was 136–148 ms.

Local raw data is in [the performance matrix](../.runtime/performance-win/results-idle.json) and [the separate-writer control](../.runtime/performance-win/separate-ledger-results.json). These files are local QA artifacts.

## Browser evidence

The release-candidate [responsive results](../.runtime/visual-qa/clean-release/results.json) report 288 checks and zero failures. The [dark terminal picker capture](../.runtime/visual-qa/release-features/dark-terminal-picker.png) and [dark Runs filter capture](../.runtime/visual-qa/release-features/dark-runs-filtered.png) come from the same packaged build. No actual terminal was launched.
