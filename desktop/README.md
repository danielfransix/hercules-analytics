# Desktop app (Windows)

A Tauri shell that runs a private copy of Python with the server and shows its screens. Plan and remaining steps: [../docs/native-build-plan.md](../docs/native-build-plan.md).

## Build

Needs Node 24, uv, [Rust](https://rustup.rs) and the Microsoft C++ build tools. From the repository root:

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
uv run --locked python desktop/build_payload.py
npm.cmd --prefix desktop ci
npm.cmd --prefix desktop run build
```

The installer is written to `desktop/src-tauri/target/release/bundle/nsis/`.

## Desktop settings

- **Data and backups** contains Back up, Restore backup, and Import existing data.
- **Desktop app** shows the installed version and contains Check for updates, Open log folder, and Quit.
- On the welcome screen, **Data and updates** opens these controls before you connect an account.
- If the app cannot start, **Recovery options** offers access to logs and, when the data is available to replace, restore or import.

## Where an installed app keeps things

- Data: `%LOCALAPPDATA%\HerculesAnalyticsData`
- Logs: `%LOCALAPPDATA%\com.danielfransix.herculesanalytics\logs`

## Releasing an update

Raise `version` in `src-tauri/tauri.conf.json` (four numbers, written `0.1.0+2` for 0.1.0.2), commit and push to `main`, then:

```powershell
uv run --locked python desktop/release.py --publish
```

Installed apps check at launch and daily, download in the background and install when closed.

The signing key is `%USERPROFILE%\.tauri\hercules-analytics.key`. **Back it up and never commit it.** Without it, installed apps cannot be updated.

## Not done yet

- Third-party licence notices for the Rust parts.
