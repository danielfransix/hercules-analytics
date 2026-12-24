"""Run the real app against a fake MT5 so the connect flow can be driven without any terminal.

    uv run --locked python tests/fake_mt5/serve.py [port]      (default 8793)

Everything lives in a temp folder that is deleted on exit: state dir, a fake Program Files with one
terminal64.exe, and a fake AppData terminal data folder whose logs list three accounts.
"""
import os
import shutil
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(REPO))

temp = Path(tempfile.mkdtemp(prefix="fake-mt5-"))
programs, programs86, appdata, state = temp / "Program Files", temp / "Program Files (x86)", temp / "AppData", temp / "state"
install = programs / "Fake MetaTrader 5"
install.mkdir(parents=True)
programs86.mkdir()
(install / "terminal64.exe").write_bytes(b"MZ")
data = appdata / "MetaQuotes" / "Terminal" / ("A" * 32)
(data / "config").mkdir(parents=True)
(data / "logs").mkdir()
(data / "origin.txt").write_text(str(install), encoding="utf-16")
(data / "config" / "common.ini").write_text("[Common]\r\nLogin=1234567\r\nServer=Deriv-Demo\r\n", encoding="utf-8")
(data / "logs" / "20261220.log").write_text(
    "".join(f"HH\t0\t09:00:0{n}.000\tNetwork\t'{login}': authorized on {server} through {server}-1 (ping: 12 ms)\r\n"
            for n, (login, server) in enumerate((("1234501", "Tickmill-Demo"), ("778899", "Deriv-Live"), ("1234567", "Deriv-Demo")))),
    encoding="utf-16")

os.environ.update({"ProgramFiles": str(programs), "ProgramFiles(x86)": str(programs86), "APPDATA": str(appdata),
                   "HERCULES_ANALYTICS_STATE_DIR": str(state)})

import hercules_analytics.ingestion as ingestion  # noqa: E402

_run_child = ingestion.run_child
_WORKER = f"import sys; sys.path[:0] = [{str(HERE)!r}, {str(REPO)!r}]; from hercules_analytics import mt5_worker; mt5_worker.main()"


async def run_child(command, **kwargs):
    # The worker env is scrubbed (no PYTHONPATH), so the stub is put on its path by a -c launcher instead.
    if "hercules_analytics.mt5_worker" in command:
        command = (command[0], "-c", _WORKER, command[-1])
    return await _run_child(command, **kwargs)


ingestion.run_child = run_child

if __name__ == "__main__":
    sys.argv = ["hercules_analytics", "--port", sys.argv[1] if len(sys.argv) > 1 else "8793"]
    from hercules_analytics.__main__ import main
    try:
        main()
    finally:
        shutil.rmtree(temp, ignore_errors=True)
