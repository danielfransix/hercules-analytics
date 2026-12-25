# Desktop app build plan (Tauri)

Windows first, then Mac. Background and rejected options: [native-apps.md](native-apps.md). Nothing here is built yet. Checks for every step are in the last section.

## How it works

The Tauri shell is a small native program that:

1. starts our Python server as a hidden child process,
2. waits until it answers,
3. shows the existing screens from `http://127.0.0.1:8765` in its window,
4. stops the server on quit,
5. updates the app.

The screens and calculations stay as they are. The page gets **no access to Tauri's native commands**; updates and dialogs run entirely in the shell. MT5 is installed separately by the user. Code signing is handled by Daniel.

## Decide before starting

| Decision | Suggestion |
| --- | --- |
| Where releases are published | GitHub Releases, if the files can be public (the app can't safely carry a private access token) |
| App name, identifier and icon | Fix these first. Changing the identifier later breaks updates |
| Windows versions | Windows 10 and 11, 64-bit |
| First version number | 0.1.0, kept in one place and copied into the shell, Python and screens |

## Windows

**W1. Tooling.** Install Rust, the Microsoft C++ build tools and the Tauri CLI (none of Rust is on the current PC). Add the shell in `desktop/`. `start.cmd` and the developer commands keep working.

**W2. Move user data out of the app folder.**
- Today it lives in `data/` beside the code. Updates and uninstalls must never touch it.
- The shell sets `HERCULES_ANALYTICS_STATE_DIR` to `%LOCALAPPDATA%\HerculesAnalyticsData`.
- Do **not** use `%LOCALAPPDATA%\Hercules Analytics`: the code treats it as the old data location, and a per-user install is likely to put the program there.
- Existing users need a one-time **Import existing data** choice (pick the old `data` folder). Copy, never move; refuse if the new folder already has data; include the database, `secrets` and `terminals`. Saved passwords only work for the same Windows user.
- Uninstall keeps the data.

**W3. Bundle Python.**
- Use the official 64-bit embeddable Python 3.14, not a frozen `.exe`: the MT5 worker starts with `python -m`.
- Add `metatrader5`, `tzdata` and what they depend on, at versions pinned from `uv.lock`.
- Keep the layout `hercules_analytics/` beside `frontend/dist/`, because the server finds the screens relative to its own code.
- List the app folder in Python's `._pth` file so the worker can import the package.
- A script assembles this folder from a clean checkout. Include third-party licences.

**W4. Server changes.**
- Stop cleanly when the shell asks (for example when its input pipe closes), ending background imports safely.
- Let the shell confirm it is talking to *its own* server: pass a random value at start and have the health check return it.
- Write a log file in the data folder, with no passwords, logins or request addresses.
- Report startup failures (data in use, damaged database, port taken) as distinct codes the shell can explain.

**W5. Shell: start and stop.**
- Allow one copy; opening again focuses the window.
- Show a loading screen at once, start Python with no console window, load the app when the health check passes, show a readable error after a timeout.
- **Keep port 8765.** Theme, selected account and other preferences are stored per address and would be lost on another port. If something else holds it, say so.
- On quit or crash, leave no Python processes (use a Windows job object).
- If the server dies, offer to restart it.

**W6. Shell: window behaviour.**
- Links that open a new tab ("View data table", "Expand", news articles): app pages open in an app window, outside links in the default browser. Block all other navigation.
- Check the side-by-side view (same-address frames), back and forward, zoom, copy and paste.
- Remember window size and position. Closing the window quits; no tray in the first version.

**W7. Things that only existed as commands.** Add menu items for Back up, Restore, Open logs folder, Check for updates and About (version). Restore stops the server first. The news catalog setting stays developer-only for now.

**W8. MT5 problems in plain words.** Not installed, not running, signed out, and terminal outside `Program Files` each get a clear message with a next step.

**W9. Installer.** Tauri's NSIS installer, per user (no admin prompt), with a Start menu entry. Include Microsoft's WebView2 download step for PCs that lack it.

**W10. Automatic updates.**
- Generate Tauri's update key. Back up the private key outside the repository; losing it strands installed apps. The public key goes in the app.
- Check at launch and daily. Download in the background. Install on quit, after the server has stopped.
- Offline or a failed check is silent and never blocks the app.
- Before a new version upgrades the database, keep a backup. An older app must refuse a newer database, not damage it.
- A bad release is fixed by publishing a higher version.

**W11. Release process.** One command or GitHub Actions job: tests, build screens, assemble Python, build installer, sign, publish installer and update manifest. Secrets stay in the CI secret store. Add the update check to the README's privacy statement.

## Mac

**M0. Gate: prove the connection.** A Mac user runs the current zip ([mac.md](mac.md)). If Python in MT5's Wine can't connect reliably, stop here and plan the MQL5 exporter instead. The rest assumes it passes.

**M1. Test the bundled Python under Wine.** The zip test uses the normal Python installer; the app will carry the embeddable one. Confirm it runs, imports `metatrader5`, starts the worker, keeps the database on a Mac folder and saves passwords (Windows encryption inside Wine).

**M2. Build machine.** A Mac or a GitHub Actions macOS runner. Build for Apple Silicon and Intel.

**M3. Package.** The `.app` carries the same Python folder as Windows. Nothing is downloaded at first run. Python must not write inside the `.app` (turn off bytecode files), because that breaks its signature.

**M4. Data and logs.** `~/Library/Application Support/Hercules Analytics`, passed to the Windows Python as a Wine path.

**M5. Find MT5.** Locate MT5's app, its Wine program and its Wine folder. If any is missing, explain and let the user choose the MT5 app. Ask them to open and sign in to MT5 if it isn't running.

**M6. Start and stop.** Same as W5, launching Python through MT5's Wine. **Quitting must stop only our processes.** Never shut down Wine as a whole, which would close the user's MT5.

**M7. Window behaviour.** Same as W6 and W7, plus the standard Mac menu and Command-key shortcuts. Tauri uses Safari's engine here: check every page, and whether macOS needs permission to load the local `http` address.

**M8. Distribution and updates.** A `.dmg` for first install, Tauri's updater after that, with the same key rules. Updates must not leave the old server running. macOS blocks or warns on unsigned apps, so signing and notarising need to be in place before non-testers get it.

**M9. MetaTrader changes.** Show a clear message if a new MT5 version breaks the connection, and record the MT5 and macOS versions that are known to work. Watch Apple's Rosetta changes ([native-apps.md](native-apps.md)).

## Testing and success checks

Run these after the build, on a clean PC or Mac without developer tools. A step is done only when its check passes.

| Step | Passes when |
| --- | --- |
| W1 | A fresh checkout builds an empty shell; `start.cmd` and existing tests still work |
| W2 | Import brings over accounts, history, journal and saved password; the source is unchanged; data survives update and uninstall |
| W3 | The bundled folder runs on a PC with no Python, and the worker connects to MT5 |
| W4 | Quitting during an import leaves a healthy database; each forced failure shows its own message; logs hold no secrets |
| W5 | Ten open and quit cycles leave no processes; a second launch focuses the first; killing the shell or server is handled; a busy port is explained; preferences persist |
| W6 | Every link and the side-by-side view work; an outside link opens in the browser |
| W7 | A backup restores into an empty data folder and matches the original |
| W8 | Each of the four MT5 problems shows the right message |
| W9 | A non-developer installs and opens it without help or an admin prompt, including on a PC without WebView2 |
| W10 | Version A updates itself to B with data intact; a tampered or wrongly signed update is rejected; offline start works; an interrupted download leaves A working |
| W11 | A release can be produced from a clean checkout by following the written steps |
| M0 | `mac-report.txt` shows `PASS` three times, matching Windows figures for the same account |
| M1 | All five items work under Wine |
| M2 | The build runs on both Apple Silicon and Intel |
| M3 | First launch works offline, and the signature is still valid after use |
| M4 | Data is in the stated folder and survives an update |
| M5 | Missing, moved or closed MT5 each gives a clear message |
| M6 | After quitting, MT5 is still running and none of our processes are |
| M7 | Every page and shortcut works and looks right |
| M8 | Install from `.dmg` and update A to B both succeed for a new user |
| M9 | The known-good versions are written down |

**Final check for both:** net P&L, win rate, profit factor, drawdown and trade count match MT5 and the current app for the same account and dates. Refresh picks up a new trade. With real history, window in under 1 s, Overview in under 3 s, page switches under 200 ms.
