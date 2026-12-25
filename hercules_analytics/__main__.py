import argparse
from collections.abc import Callable
from contextlib import closing, contextmanager
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
from pathlib import Path
import secrets
import sqlite3
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import parse_qs, urlsplit


# Exit codes the desktop shell turns into plain messages; argparse already uses 2.
EXIT_IN_USE, EXIT_DATABASE, EXIT_PORT = 10, 11, 12


class InUse(ValueError):
    pass


class PortTaken(OSError):
    pass


class LocalServer(ThreadingHTTPServer):
    # On Windows, address reuse lets a second program bind a port that is already being served.
    allow_reuse_address = os.name != "nt"


Api = Callable[[str, str, dict[str, list[str]], dict | None], tuple[int, object]]


def _reject_constant(value: str):
    raise ValueError(f"Invalid JSON constant {value}")


class AnalyticsHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, api: Api | None, token: str, **kwargs):
        self._api = api
        self._token = token
        super().__init__(*args, **kwargs)

    def log_request(self, code="-", size="-"):
        # Request URLs may identify individual accounts and transactions.
        pass

    def end_headers(self):
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "SAMEORIGIN")  # panes in the side-by-side view frame this same origin
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def _local_origin(self) -> str | None:
        port = self.server.server_port
        local_hosts = {"127.0.0.1", "localhost"}
        allowed_hosts = {f"{host}:{port}" for host in local_hosts}
        if port == 80:
            allowed_hosts.update(local_hosts)
        hosts = self.headers.get_all("Host", [])
        if len(hosts) == 1 and hosts[0].lower() in allowed_hosts:
            return f"http://{hosts[0].lower()}"
        return None

    def _same_origin(self, origin: str, *, required: bool = False) -> bool:
        origins = self.headers.get_all("Origin", [])
        if self.headers.get("Sec-Fetch-Site", "") not in {"", "same-origin", "none"}:
            return False
        return origins == [origin] or not origins and not required

    def _json(self, status: int, value: object):
        body = b"" if status in {204, 304} else json.dumps(value, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        return BytesIO(body)

    def _api_error(self, status: int, reason: str):
        return self._json(status, {"error": reason})

    def _api_response(self, method: str, payload: dict | None = None):
        if self._api is None:
            return self._api_error(HTTPStatus.NOT_FOUND, "API route not found")
        try:
            parsed = urlsplit(self.path)
            query = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=48)
        except ValueError:
            return self._api_error(HTTPStatus.BAD_REQUEST, "Invalid request query")
        try:
            status, result = self._api(method, parsed.path, query, payload)
            return self._json(status, result)
        except Exception:
            # API errors must never expose credentials or native diagnostics.
            return self._api_error(HTTPStatus.INTERNAL_SERVER_ERROR, "Request failed")

    def send_head(self):
        origin = self._local_origin()
        if origin is None:
            self.send_error(HTTPStatus.BAD_REQUEST, "Expected a local host")
            return None

        route = self.path.partition("?")[0]
        if route.startswith("/api/"):
            if not self._same_origin(origin):
                return self._api_error(HTTPStatus.FORBIDDEN, "Cross-origin API request")
            if route == "/api/health":
                # The desktop shell sends a random value so it can tell its own server from another one.
                instance = os.environ.get("HERCULES_ANALYTICS_INSTANCE")
                return self._json(HTTPStatus.OK, {"status": "ok", **({"instance": instance} if instance else {})})
            if route == "/api/session":
                return self._json(HTTPStatus.OK, {"token": self._token})
            return self._api_response("GET")

        root = Path(self.directory)
        requested_file = Path(self.translate_path(self.path)).resolve()
        client_route = route in {"/", "/connect", "/settings", "/compare"} or route.startswith("/accounts/")
        if client_route and (root / "index.html").resolve() == root / "index.html":
            original_path, self.path = self.path, "/index.html"
            try:
                return super().send_head()
            finally:
                self.path = original_path

        is_index = route == "/index.html" and requested_file == root / "index.html"
        is_asset = route.startswith("/assets/") and requested_file.is_relative_to(root / "assets")
        if not (is_index or is_asset) or not requested_file.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return None
        return super().send_head()

    def _write_response(self):
        origin = self._local_origin()
        if origin is None:
            return self._api_error(HTTPStatus.BAD_REQUEST, "Expected a local host")
        if not self.path.startswith("/api/"):
            return self._api_error(HTTPStatus.NOT_FOUND, "API route not found")
        if not self._same_origin(origin, required=True):
            return self._api_error(HTTPStatus.FORBIDDEN, "Cross-origin API request")
        tokens = self.headers.get_all("X-Local-Session", [])
        if (
            len(tokens) != 1
            or not tokens[0].isascii()
            or not secrets.compare_digest(tokens[0], self._token)
        ):
            return self._api_error(HTTPStatus.FORBIDDEN, "A local session is required")

        lengths = self.headers.get_all("Content-Length", [])
        if (
            self.headers.get("Transfer-Encoding") is not None
            or len(lengths) != 1
            or not lengths[0].isascii()
            or not lengths[0].isdecimal()
            or len(lengths[0]) > 7
        ):
            return self._api_error(HTTPStatus.BAD_REQUEST, "A bounded request body is required")
        size = int(lengths[0])
        if size > 1024 * 1024:
            return self._api_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Request body is too large")
        self.connection.settimeout(10)
        try:
            raw = self.rfile.read(size)
            if (
                len(self.headers.get_all("Content-Type", [])) != 1
                or self.headers.get_content_type() != "application/json"
            ):
                return self._api_error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Expected JSON")
            payload = json.loads(raw, parse_constant=_reject_constant)
        except (TimeoutError, ValueError, RecursionError):
            return self._api_error(HTTPStatus.BAD_REQUEST, "Invalid JSON request")
        if len(raw) != size or not isinstance(payload, dict):
            return self._api_error(HTTPStatus.BAD_REQUEST, "Expected a JSON object")
        return self._api_response(self.command, payload)

    def do_POST(self):
        with self._write_response() as response:
            self.copyfile(response, self.wfile)

    do_PUT = do_PATCH = do_DELETE = do_POST


def make_server(dist: Path, port: int, *, api: Api | None = None) -> ThreadingHTTPServer:
    if not (dist / "index.html").is_file():
        raise FileNotFoundError("Build the frontend first with npm run build in frontend.")
    return LocalServer(
        ("127.0.0.1", port),
        partial(AnalyticsHandler, directory=str(dist.resolve()), api=api, token=secrets.token_urlsafe(32)),
    )


@contextmanager
def _state_access(root: Path):
    root.mkdir(parents=True, exist_ok=True)
    lock = root / "analytics.lock"
    with lock.open("a+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt

                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise InUse("Stop the Hercules Analytics instance using this state directory first.") from error
        yield lock


def _catalog_kind(path: Path) -> str | None:
    if not path.exists():
        return None
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        if db.execute("SELECT 1 FROM sqlite_schema WHERE name = 'analytics_catalog_kind'").fetchone() is None:
            return None
        row = db.execute("SELECT kind FROM analytics_catalog_kind").fetchone()
        return row[0] if row else "invalid"


def _mark_catalog(path: Path, kind: str):
    with closing(sqlite3.connect(path)) as db, db:
        if kind == "backup":
            db.execute("PRAGMA secure_delete = ON")
            db.execute("DELETE FROM credential_refs")
        db.execute("CREATE TABLE analytics_catalog_kind (kind TEXT NOT NULL)")
        db.execute("INSERT INTO analytics_catalog_kind VALUES (?)", (kind,))


def _backup(database: Path, destination: Path) -> Path:
    from .storage import Storage

    if not database.is_file():
        raise ValueError("There is no saved analytics database to back up.")
    destination = destination.resolve()
    if destination.exists():
        raise ValueError("Choose a new backup filename. The existing file was left intact.")
    with TemporaryDirectory(prefix="backup-", dir=destination.parent) as staging:
        candidate = Storage(database).backup(Path(staging) / "analytics.sqlite3")
        _mark_catalog(candidate, "backup")
        os.link(candidate, destination)
    return destination


def _recover(root: Path, lock: Path, source: Path):
    from .storage import Storage

    source = source.resolve(strict=True)
    if any(path != lock for path in root.iterdir()):
        raise ValueError("Restore requires a fresh state directory. The existing state was left intact.")
    if _catalog_kind(source) != "backup":
        raise ValueError("Use a verified backup created with Hercules Analytics --backup.")
    with TemporaryDirectory(prefix="restore-", dir=root) as staging:
        candidate = Path(staging) / "analytics.sqlite3"
        Storage(candidate).restore(source)
        with closing(sqlite3.connect(candidate)) as db:
            db.execute("DROP TABLE analytics_catalog_kind")
            db.commit()
            if db.execute("PRAGMA journal_mode = DELETE").fetchone()[0] != "delete":
                raise ValueError("Could not finalize the restored database.")
        # Publish the checked database atomically without replacing an existing file.
        os.link(candidate, root / candidate.name)


def _stop_when_input_closes(server):
    while sys.stdin.buffer.read(4096):
        pass
    server.shutdown()


def _serve(root: Path, port: int, *, fixture: Path | None = None, stop_on_stdin_close: bool = False):
    from .api import AnalyticsApi
    from .connections import Connections
    from .storage import Storage

    dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
    storage = Storage(root / "analytics.sqlite3")
    if fixture is not None:
        from .ingestion import import_fixture

        _mark_catalog(storage.path, "fixture")
        import_fixture(storage, fixture)
    connections = None if fixture else Connections(storage, root)
    api = AnalyticsApi(storage, fixture=fixture is not None, connections=connections)
    if connections is not None:
        for account in storage.list_accounts():
            connections.start_backfill(account["accountId"])
    try:
        server = make_server(dist, port, api=api)
    except FileNotFoundError:
        raise
    except OSError as error:
        raise PortTaken(f"Port {port} is already in use.") from error
    with server:
        print(f"Hercules Analytics is available at http://127.0.0.1:{server.server_port}", flush=True)
        if stop_on_stdin_close:
            Thread(target=_stop_when_input_closes, args=(server,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


def main():
    from .state import adopt_legacy_state, import_state, state_directory

    parser = argparse.ArgumentParser(description="Serve the built Hercules Analytics frontend.")
    parser.add_argument("--port", type=int, default=8765)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--fixture", type=Path, help="Open a synthetic fixture in temporary state")
    mode.add_argument("--backup", type=Path, help="Back up saved analytics state to a new file while the app is stopped")
    mode.add_argument("--restore", type=Path, help="Restore an analytics backup into a fresh state directory")
    mode.add_argument("--import-from", type=Path, help="Copy data from another data folder into an empty state directory")
    parser.add_argument("--stop-on-stdin-close", action="store_true", help="Stop when standard input closes (desktop app)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")

    try:
        if args.fixture:
            with TemporaryDirectory(prefix="hercules-analytics-") as temporary:
                _serve(Path(temporary), args.port, fixture=args.fixture)
            return
        root = state_directory().resolve()
        if adopt_legacy_state(root, _state_access):
            print(f"Moved the analytics database into {root}.", flush=True)
        database = root / "analytics.sqlite3"
        with _state_access(root) as lock:
            if args.import_from:
                import_state(args.import_from, root, _state_access)
                print(f"Imported analytics data into {root}.")
                return
            if args.restore:
                _recover(root, lock, args.restore)
                print(f"Restored analytics into {root}. Re-enter credentials when reconnecting accounts.")
                return
            if _catalog_kind(database) is not None:
                raise ValueError("A demo or backup database cannot be used as live analytics state.")
            if args.backup:
                backup = _backup(database, args.backup)
                print(f"Saved analytics backup to {backup}.")
                return
            _serve(root, args.port, stop_on_stdin_close=args.stop_on_stdin_close)
    except InUse as error:
        parser.exit(EXIT_IN_USE, f"{error}\n")
    except PortTaken as error:
        parser.exit(EXIT_PORT, f"{error}\n")
    except sqlite3.DatabaseError as error:
        parser.exit(EXIT_DATABASE, f"{error}\n")
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
