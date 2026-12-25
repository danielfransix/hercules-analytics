# Native apps for Windows and Mac

**Recommendation:** keep the current React screens and Python server, and wrap them in a Tauri app on both systems.

- **Windows:** Tauri window + private copy of Python, with Tauri's installer and automatic updates.
- **Mac:** a Tauri `.app` that runs the same Python package inside MetaTrader 5's Wine. Send a browser-based version first, to prove it works.

MT5 stays a separate install on both. Code signing is handled separately. Rankings are engineering judgement: nothing here has been benchmarked, and nothing has run on a Mac.

## What affects speed

The window around the app changes startup time, memory and download size. It barely changes how fast clicks, filters and charts respond, because every option below that keeps our code runs the same screens and server.

Speed of interaction comes from the app itself, so measure it before optimising:

| Measure | Proposed target |
| --- | --- |
| Icon click to window visible | under 1 s (show a loading screen at once) |
| Icon click to usable Overview | under 3 s |
| Page switch or filter | under 200 ms |
| Refresh with little new data | under 5 s, with the app still usable |

Test with a real history. The current database is about 70 MB, mostly price ticks.

## Windows, best to worst

| Rank | Route | Good | Bad |
| --- | --- | --- | --- |
| 1 | **Tauri window + private Python** | Own window, built-in installer and automatic updater, ready-made tray and single-copy features, same tool as on Mac | Adds Rust, and a second process to start and stop cleanly |
| 2 | Private Python + pywebview window + installer | One language, simplest process setup | We would write the updater; pythonnet must work with Python 3.14 |
| 3 | Private Python + default browser + installer | Least work, very reliable | Feels like a website; closing the tab leaves the server running |
| 4 | PyInstaller or Nuitka single `.exe` | One file | The MT5 worker starts with `python -m`, which a frozen app breaks; antivirus may flag it |
| 5 | Electron + private Python | Mature, same engine everywhere | Largest download and memory use, adds Node at runtime |
| 6 | Rewrite the server | Could start faster | Months of work and new calculation risk, and the MT5 library still needs Python |

## Mac, best to worst

Every Wine route needs the connection test to pass first ([mac.md](mac.md)).

| Rank | Route | Good | Bad |
| --- | --- | --- | --- |
| 1 | **Tauri `.app` + bundled Windows Python, run in MT5's Wine** | Feels like a Mac app, automatic updates, no downloads on first run, same code as Windows | Depends on MT5's Wine staying compatible; must be built on a Mac or a Mac build server |
| 2 | Same `.app`, opening the browser | Can be assembled from Windows, quickest to test | Feels less native |
| 3 | Native Mac server + MQL5 exporter inside MT5 | No Python in Wine, likely faster and sturdier | New exporter, importer and connect screen; refresh works differently from Windows |
| 4 | `.app` carrying its own Wine | We control the Wine version | Much larger, and may not be able to talk to the user's MT5 |
| 5 | Windows machine in the cloud or a virtual machine | Behaves exactly like Windows | Setup and running cost, poor for a regular user |

**Long-term risk:** Apple plans to sharply limit Rosetta, which runs Intel software on Apple Silicon, from macOS 28 ([report](https://www.makeuseof.com/your-mac-is-about-to-lose-support-for-an-entire-generation-of-apps/)). Wine generally relies on it, so the Wine routes, and possibly MT5 for Mac itself, could be affected. Check MetaQuotes' plans before investing heavily.

## Plan

1. **Prove the Mac connection.** Send the current `hercules-analytics-mac.zip`. This decides between the Wine routes and the exporter.
2. **Make the app installable.** Move saved data to the user's app-data folder (keeping existing history), allow only one running copy, and stop the server when the app closes.
3. **Windows app.** Set up Tauri, have it start and stop the bundled Python server, build the installer, test on a PC without developer tools.
4. **Mac test app.** Put the same package in an unsigned `.app` (route 2) and send it.
5. **Mac app.** Once the test app works, move it into Tauri (route 1), built on a Mac build server.
6. **Updates.** Use Tauri's updater: download in the background, install when the app closes or next opens. Keep the update signing key safe, publish releases (such as on GitHub Releases), mention the version check in the README, and test each release on a clean PC.
7. **Finish.** Clear error messages (MT5 missing or signed out), and buttons for backup and restore.

## Done when

- A new user installs and opens the app without a terminal or any developer tools.
- Existing history and journal notes survive installing and updating.
- Net P&L, win rate and drawdown match MT5 and the current app.
- The speed targets above are met on an ordinary laptop.
- Quitting the app leaves no processes running.
