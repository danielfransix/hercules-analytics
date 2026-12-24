"""List the accounts an MT5 terminal has signed in to, from its own data folder (read-only).

MT5 keeps credentials in an encrypted accounts.dat, which is never opened here. Only two plain
sources are read: config/common.ini (the last login) and the terminal logs ("'<login>': authorized
on <server> through ..."). Names are not stored in either, so `name` is always empty.
"""

import os
import re
from pathlib import Path

_MAX_FILE = 4 * 1024 * 1024  # newest bytes read per file
_MAX_LOGS = 12
_MAX_ACCOUNTS = 50
_HASH = re.compile(r"[0-9A-Fa-f]{32}")
_AUTHORIZED = re.compile(r"'(\d{1,12})': authorized on ([^\r\n]{1,128}?) through ")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def _linked(path: Path, stop: Path | None = None):
    """True when the path or any parent up to `stop` is a symlink or junction."""
    for item in (path, *path.parents):
        if item == stop:
            break
        if item.is_symlink() or item.is_junction():
            return True
    return False


def _plain(path: Path, within: Path | None = None):
    """Read the tail of a regular file as text, or None. Links (also on parent folders) and oversized reads are refused."""
    try:
        if _linked(path, within) or not path.is_file():
            return None
        with path.open("rb") as handle:
            size = path.stat().st_size
            if size > _MAX_FILE:
                handle.seek(size - _MAX_FILE + (size - _MAX_FILE) % 2)  # keep UTF-16 code units aligned
            raw = handle.read(_MAX_FILE)
    except OSError:
        return None
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return raw.decode("utf-16", errors="replace")
    if len(raw) > 1 and raw[1:2] == b"\x00":
        return raw.decode("utf-16-le", errors="replace")
    return raw.decode("utf-8", errors="replace")


def data_dir(terminal: Path, appdata: Path | None = None):
    """Portable terminals keep data beside the executable; installed ones under the MetaQuotes folder in AppData."""
    program = terminal.resolve().parent
    if (program / "config" / "common.ini").is_file():
        return program
    root = appdata if appdata is not None else Path(os.environ.get("APPDATA", "")) / "MetaQuotes" / "Terminal"
    try:
        candidates = [path for path in root.iterdir() if _HASH.fullmatch(path.name) and not _linked(path, root.parent)]
    except OSError:
        return None
    for path in candidates:
        origin = _plain(path / "origin.txt", path.parent)
        if origin and Path(origin.strip()).resolve() == program:
            return path
    return None


def _valid(login, server):
    return bool(login) and 0 < len(server) <= 128 and not _CONTROL.search(server)


def list_accounts(terminal: Path, current: dict | None = None, appdata: Path | None = None) -> list[dict]:
    """Accounts seen by this terminal, the live one first, then newest log entries first."""
    folder = data_dir(terminal, appdata)
    found: dict[tuple[str, str], None] = {}
    if folder is not None:
        logs = []
        try:
            logs = sorted((path for path in (folder / "logs").iterdir() if re.fullmatch(r"\d{8}\.log", path.name))) if not _linked(folder / "logs", folder.parent) else []
        except OSError:
            pass
        for path in logs[-_MAX_LOGS:]:
            text = _plain(path, folder.parent)
            for login, server in _AUTHORIZED.findall(text or ""):
                key = (login, server.strip())
                found.pop(key, None)  # re-insert so the most recent sign-in ends up last
                found[key] = None
        ini = _plain(folder / "config" / "common.ini", folder.parent) or ""
        login = re.search(r"^Login=(\d{1,12})\s*$", ini, re.M)
        server = re.search(r"^Server=([^\r\n]{1,128})\s*$", ini, re.M)
        if login and server:
            found.pop((login.group(1), server.group(1).strip()), None)
            found[(login.group(1), server.group(1).strip())] = None
    if current and current.get("login") and current.get("server"):
        found.pop((str(current["login"]), current["server"]), None)
        found[(str(current["login"]), current["server"])] = None
    now = (str(current["login"]), current["server"]) if current and current.get("login") and current.get("server") else None
    ordered = [key for key in reversed(list(found)) if _valid(*key)]
    ordered.sort(key=lambda key: key != now)  # stable: the live account first
    return [{"login": login, "server": server, "name": "", "current": (login, server) == now}
            for login, server in ordered[:_MAX_ACCOUNTS]]
