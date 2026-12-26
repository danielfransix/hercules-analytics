# Hercules Analytics

A local, Windows-only app for reviewing the trading history of **MetaTrader 5 (MT5)** accounts. It reads your closed and open positions, orders and deals straight from an MT5 terminal on your own computer, stores them in a local database, and shows reports, a trade journal and per-position price paths. Nothing leaves your machine.

The desktop app checks GitHub for new versions; it sends none of your data.

It is **read-only**. The app never places, changes or closes an order, and a test checks that no order function is called.

## What you get

| Page | What it shows |
| --- | --- |
| **Overview** | Net P&L, win rate, profit factor, expectancy, max drawdown, position patterns (holding time, P&L size), "did losing positions ever trade in profit?", best and worst positions, and breakdowns by symbol, session, day, side and entry hour. |
| **Trading activity** | Searchable, filterable, sortable tables of closed positions, open positions, orders and deals. Closed and open positions show how far price got toward the stop loss and take profit. Select 2 to 4 records to open them side by side. |
| **Performance** | Daily and monthly results with a bar chart. Click a day or month to see the closed positions in it. |
| **Hercules Runs** | Optional. Run history and outcomes from a Hercules trading bot ledger (see [Optional sources](#optional-sources)). |
| **Journal** | Formatted notes for days, weeks, months and positions, with mood, rule adherence, trade rating and tags. Notes are stored as Markdown. |
| **Settings** | Connected accounts, trading sessions, reporting time zone and display preferences. |

Position pages also show the price path while the position was open, time in profit, giveback from peak, and quote coverage. Every number says when its source data is partial or missing instead of guessing.

## Requirements

- Windows 10 or 11
- An installed MT5 terminal (`terminal64.exe`) for each account you want to import
- [Node.js](https://nodejs.org) 24 and npm
- [uv](https://docs.astral.sh/uv/) and Python 3.14 (uv installs Python for you)

The MT5 Python package only exists for Windows, so live broker import does not run on macOS or Linux.

## Quick start

Double-click `start.cmd` to build and open the app. Close its window to stop it. To do the same by hand:

On a Mac (experimental, untested), see [docs/mac.md](docs/mac.md).

From the repository root, in PowerShell:

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
uv run --locked python -m hercules_analytics
```

Open the local address printed in the terminal (default `http://127.0.0.1:8765`). Use `--port` to change the port:

```powershell
uv run --locked python -m hercules_analytics --port 9000
```

The app only listens on `127.0.0.1` and rejects requests from other hosts.

### Try it with sample data first

```powershell
uv run --locked python fixtures/generate_demo.py
uv run --locked python -m hercules_analytics --fixture .runtime/mt5-demo.json
```

This opens four synthetic accounts in a temporary database that is thrown away when you close the app. See [fixtures/README.md](fixtures/README.md) for the small reconciliation fixtures used to check exact calculations.

## Connect your MT5 account

1. Open **Connect account** on first launch, or add an account in **Settings**.
2. **Terminal.** The app lists the MT5 terminals installed under Program Files. Type to filter and pick one, or choose "Enter a path manually" for a custom install.
3. **Account.** Pick an account the terminal knows. The signed-in account comes first. The list is built from the terminal's own data folder, so an account only appears if it signed in recently. The nickname fills in as the *broker server plus the last 3 digits of the login*, and you can change it.
4. **Password.** Enter the account password and press **Check password**. Leave it empty if the terminal is already signed in.
5. **Time zone.** Pick a symbol you know is trading. The app reads its live ticks to work out your broker's clock and fills in **Broker time zone**. If your broker changes its clock for daylight saving, pick a named region such as `Europe/Athens` instead of a fixed UTC offset.
6. Press **Connect**. History imports in the background. Press **Refresh data** whenever you want newer data.

Use an **investor (read-only) password** if you can. The app works with any password, but it only ever reads. The password you enter is stored on this computer, encrypted for your Windows user with Windows DPAPI, so refreshes don't ask again. It is never written to the database, logs, browser storage or this repository.

> Signing in switches the terminal to the account you picked. Don't point the app at a terminal that a live trading bot is using on a different account.

### Time zones and sessions

- **Broker time zone** is set per account when you connect. It tells the app how to turn broker timestamps into real instants.
- **Reporting time zone** is set once under **Settings → Preferences** and controls how days, months and sessions are cut in every report.
- **Trading sessions** come pre-filled with Sydney, London and New York (08:00–17:00 local) and Tokyo (09:00–18:00 local), following each city's daylight saving. Edit, add or remove them under **Settings**. A position belongs to the session that was open when it opened.

## Where your data lives

By default in a git-ignored `data` folder next to the code. Set `HERCULES_ANALYTICS_STATE_DIR` to an absolute path to keep it elsewhere. It holds one SQLite database (history, price quotes, journal notes) and references to the encrypted credentials.

### Backup and recovery

Close the app first. Back up to a new file on a local disk such as NTFS:

```powershell
uv run --locked python -m hercules_analytics --backup 'C:\Analytics Backups\workspace.sqlite3'
```

To restore, choose a fresh directory and run both commands in the same PowerShell session:

```powershell
$env:HERCULES_ANALYTICS_STATE_DIR = 'C:\Hercules Analytics Recovery'
uv run --locked python -m hercules_analytics --restore 'C:\Analytics Backups\workspace.sqlite3'
uv run --locked python -m hercules_analytics
```

Backups hold history and journal notes but **not** passwords, so re-enter them after a restore. The original data is never overwritten.

## Optional sources

- **Hercules run ledger.** If you run the Hercules trading bot, point an account at its read-only ledger under **Settings** to fill in **Hercules Runs**.
- **News catalog.** Set `HERCULES_ANALYTICS_NEWS_CATALOG` to a local catalog file to show news events around a position. Without it, news says it is unavailable.

## Configuration

| Setting | Effect |
| --- | --- |
| `--port` | Local port. Default `8765`. |
| `--fixture <file>` | Open a synthetic fixture in a temporary database. |
| `--backup <file>`, `--restore <file>` | Back up or restore the database. The app must be stopped. |
| `HERCULES_ANALYTICS_STATE_DIR` | Where the database lives. Default: `data` beside the code. |
| `HERCULES_ANALYTICS_BACKFILL_WORKERS` | Parallel workers for the background price-history import. |
| `HERCULES_ANALYTICS_NEWS_CATALOG` | Path to a news catalog file. |

## How it works

```
frontend/              React 19 + TypeScript, built with Vite, catalogued in Storybook
hercules_analytics/
  __main__.py          local HTTP server: serves the built frontend and the JSON API
  api.py               routes and the activity tables
  connections.py       connect, refresh and the price-history importer
  mt5_worker.py        isolated child process that talks to the MT5 library (read-only)
  ingestion.py         splits broker history into bounded batches
  reports.py           exact decimal reports: P&L, drawdown, patterns, breakdowns
  quote_paths.py       per-position price paths, time in profit, stop and take-profit progress
  storage.py           SQLite database
  local_security.py    DPAPI-encrypted credentials
tests/                 unit and API tests, plus a fake MT5 terminal
fixtures/              synthetic and reconciliation data
docs/                  data contract, design rules, verification notes
```

The MT5 library runs in a separate worker process with a minimal environment and a folder allow-list, so a hung terminal can't freeze the app. Money and prices travel as decimal strings and are summed with decimal arithmetic. Past quotes never change, so finished per-position results are cached in the database and recalculated only when their inputs change.

## Develop

```powershell
npm.cmd --prefix frontend run dev          # Vite dev server
npm.cmd --prefix frontend run storybook    # component catalog on http://127.0.0.1:6006
npm.cmd --prefix frontend run check        # typecheck
npm.cmd --prefix frontend test             # frontend unit tests
uv run --locked python -m unittest discover -s tests -v
```

Shared controls live in `frontend/src/components` (`atoms`, `molecules`, `organisms`, `templates`). Pages compose them, and the Storybook stories cover resting and interactive states.

To try the connect flow without a real terminal, use the fake MT5 harness in [tests/fake_mt5](tests/fake_mt5/README.md).

## Known limits

- Live import is Windows only.
- Max drawdown counts booked results only. Floating profit and loss on open positions isn't included.
- Stop loss and take profit come from each position's opening order, so later moves aren't reflected.
- Some brokers, including Deriv synthetic indices, may return no tick history. Time in profit and giveback then stay unknown.
- A terminal's account list comes from its recent logs. It can't show older accounts or tell trading logins from investor logins.

## More documentation

- [Data and UI contract](docs/data-contracts.md)
- [Design rules](docs/design-rules.md)
- [Hercules reuse manifest](docs/reuse-manifest.md)
- [Visual state manifest](docs/visual-state-manifest.md)
- [Release verification](docs/release-verification.md)

Commit synthetic or sanitized fixtures only. Keep account credentials, raw broker exports, live ledgers and app state out of the repository.
