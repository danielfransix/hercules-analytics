# Fake MT5 harness

Runs the real app with a scripted `MetaTrader5` module so the connect flow (terminal list, account detect,
symbol list, broker time, verify, import) can be tried with no real terminal.

```powershell
uv run --locked python tests/fake_mt5/serve.py 8793
```

- Terminal: one fake install under a temp Program Files. Account 1234567 on Deriv-Demo (read-only, name `null null`),
  plus 1234501 / 778899 in the fake terminal logs.
- Symbols: ~300. `EURUSD` ticks with a UTC+2 broker clock, `FROZEN` never ticks, other names are unknown.
- History: two closed EURUSD positions are generated inside whatever window is requested.
- State, AppData and Program Files are temp folders, deleted on exit. The real analytics state is untouched.
- The worker env is scrubbed by the app, so `serve.py` swaps the worker launch for a `-c` command that puts this
  folder first on `sys.path`; no app code is patched on disk.
