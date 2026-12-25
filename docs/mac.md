# Testing Hercules Analytics on a Mac

This is experimental and has never run on a Mac. It runs the Windows app inside Wine, the compatibility layer that the Mac version of MetaTrader 5 uses. It only reads your account and never places orders.

## Before you start

1. Install MetaTrader 5 from metatrader5.com, open it and sign in. A demo account or an investor (read-only) password is best.
2. Unzip the Hercules Analytics folder somewhere like Documents.

## Start it

1. Open Terminal, type `bash ` (with a space), drag `start.command` into the window and press Return.
2. The first run downloads Windows Python (about 32 MB) and two packages, so it needs internet.
3. Your browser opens at http://127.0.0.1:8765. Press **Connect account** and follow the steps.

Next time you can double-click `start.command`. If macOS blocks it, allow it under **System Settings > Privacy & Security**.

## What to send back

- Your Mac model and macOS version.
- `mac-report.txt` from the folder. It has no login or server name, but it does show your trade counts and net result.
- A screenshot of the Terminal window if anything stops with an error.
- Whether each of these worked:
  - [ ] The report ends with `PASS`
  - [ ] The account connects and history imports
  - [ ] Overview shows your trades
  - [ ] A position page shows its price path
  - [ ] After restarting, **Refresh data** works without asking for the password
