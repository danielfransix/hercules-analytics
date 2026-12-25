#!/bin/bash
# macOS launcher (experimental): runs the Windows app inside the Wine that ships with MetaTrader 5.
# Open MetaTrader 5 and sign in first. Close this window or press Ctrl+C to stop.
set -euo pipefail
cd "$(dirname "$0")"

fail() { echo "ERROR: $*"; read -r -p "Press Return to close." _ || true; exit 1; }
trap 'fail "a step failed, see the messages above"' ERR

export WINEPREFIX="${WINEPREFIX:-$HOME/Library/Application Support/net.metaquotes.wine.metatrader5}"
export WINEDEBUG="${WINEDEBUG:--all}"
APP="${MT5_APP:-/Applications/MetaTrader 5.app}"
[ -d "$WINEPREFIX" ] || fail "MetaTrader 5's Wine folder was not found. Install MetaTrader 5 and open it once."
WINE="${WINE:-}"
for name in wine64 wine; do
  [ -n "$WINE" ] || WINE="$(find "$APP" -type f -name "$name" -print -quit 2>/dev/null || true)"
done
[ -n "$WINE" ] || fail "Wine was not found inside $APP."

PY='C:\HerculesPython\python.exe'
if [ ! -f "$WINEPREFIX/drive_c/HerculesPython/python.exe" ]; then
  echo "First run: installing Windows Python inside MetaTrader's Wine folder..."
  installer="${TMPDIR:-/tmp}/python-3.14.9-amd64.exe"
  curl -fL -o "$installer" https://www.python.org/ftp/python/3.14.9/python-3.14.9-amd64.exe
  "$WINE" "$installer" /quiet 'TargetDir=C:\HerculesPython' Include_launcher=0
fi
"$WINE" "$PY" -m pip install --quiet --disable-pip-version-check tzdata==2026.5 metatrader5==5.0.6231

if [ ! -f frontend/dist/index.html ]; then
  command -v npm >/dev/null || fail "The screens are not built. Install Node.js 24 from nodejs.org, then run this again."
  npm --prefix frontend ci
  npm --prefix frontend run build
fi

echo "Checking the connection to MetaTrader 5 (saved to mac-report.txt)..."
"$WINE" "$PY" scripts/mac_probe.py 2>&1 | tee mac-report.txt || echo "The check failed. Starting the app anyway."

(for _ in $(seq 120); do
  curl -fs http://127.0.0.1:8765/api/health >/dev/null && { open http://127.0.0.1:8765; break; }
  sleep 1
done) &
"$WINE" "$PY" -m hercules_analytics
