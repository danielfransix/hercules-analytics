"""Account-scoped, transactionally published analytics data."""

from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import shutil
import sqlite3
import time
from uuid import uuid4
from zoneinfo import ZoneInfo

from .broker_time import BrokerClock


class Conflict(ValueError):
    """The caller's data revision is no longer current."""


_SCHEMA_VERSION = 3
_APPLICATION_ID = 0x48414E41
_SCHEMA = (
    """
    CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        server TEXT NOT NULL,
        login TEXT NOT NULL,
        currency TEXT NOT NULL,
        label TEXT NOT NULL,
        reporting_zone TEXT NOT NULL,
        clock_policy TEXT NOT NULL,
        terminal_path TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1,
        UNIQUE (server, login)
    )
    """,
    """
    CREATE TABLE sources (
        account_id TEXT NOT NULL REFERENCES accounts(id),
        source TEXT NOT NULL,
        revision INTEGER NOT NULL,
        status TEXT NOT NULL,
        as_of TEXT,
        last_success_at TEXT,
        covered_ranges TEXT NOT NULL,
        gaps TEXT NOT NULL,
        cursor TEXT,
        reason_code TEXT,
        PRIMARY KEY (account_id, source)
    )
    """,
    """
    CREATE TABLE records (
        account_id TEXT NOT NULL,
        source TEXT NOT NULL,
        id TEXT NOT NULL,
        at TEXT,
        data TEXT NOT NULL,
        PRIMARY KEY (account_id, source, id),
        FOREIGN KEY (account_id, source) REFERENCES sources(account_id, source)
    )
    """,
    "CREATE INDEX records_by_time ON records (account_id, source, at DESC, id DESC)",
    """
    CREATE TABLE snapshots (
        account_id TEXT NOT NULL,
        source TEXT NOT NULL,
        revision INTEGER NOT NULL,
        as_of TEXT NOT NULL,
        records TEXT NOT NULL,
        PRIMARY KEY (account_id, source, revision),
        FOREIGN KEY (account_id, source) REFERENCES sources(account_id, source)
    )
    """,
    """
    CREATE TABLE notes (
        account_id TEXT NOT NULL REFERENCES accounts(id),
        kind TEXT NOT NULL,
        entry_key TEXT NOT NULL,
        content TEXT,
        revision INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT,
        draft TEXT,
        draft_revision INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (account_id, kind, entry_key)
    )
    """,
    """
    CREATE TABLE jobs (
        account_id TEXT NOT NULL REFERENCES accounts(id),
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        request_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        revision INTEGER NOT NULL DEFAULT 1,
        request TEXT NOT NULL,
        result TEXT,
        reason_code TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (account_id, id),
        UNIQUE (account_id, kind, request_key)
    )
    """,
)

# Broker quotes are by far the largest data set, so they get their own compact tables instead of one JSON row each.
# A stream is one symbol of one account; a tick is its time in milliseconds, its order within that millisecond and two prices.
_TICK_SCHEMA = (
    """
    CREATE TABLE tick_streams (
        id INTEGER PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        symbol TEXT NOT NULL,
        UNIQUE (account_id, symbol)
    )
    """,
    """
    CREATE TABLE ticks (
        stream INTEGER NOT NULL REFERENCES tick_streams(id),
        t INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        bid TEXT NOT NULL,
        ask TEXT NOT NULL,
        flags INTEGER,
        PRIMARY KEY (stream, t, seq)
    ) WITHOUT ROWID
    """,
    # Finished per-position results, so the dashboard does not recompute them after every restart.
    """
    CREATE TABLE path_results (
        account_id TEXT NOT NULL REFERENCES accounts(id),
        position_id TEXT NOT NULL,
        signature TEXT NOT NULL,
        result TEXT NOT NULL,
        PRIMARY KEY (account_id, position_id)
    ) WITHOUT ROWID
    """,
)

_CREDENTIAL_SCHEMA = """
    CREATE TABLE credential_refs (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id),
        reference TEXT NOT NULL
    )
"""


_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
_MILLISECOND = timedelta(milliseconds=1)


def _to_ms(stamp: str) -> int:
    return (datetime.fromisoformat(stamp).astimezone(timezone.utc) - _EPOCH) // _MILLISECOND


def _from_ms(ms: int) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(ms // 1000)) + ".%03dZ" % (ms % 1000)


def _json(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"), sort_keys=True)


def _time(value):
    if not isinstance(value, str):
        raise ValueError("An ISO timestamp with a timezone is required.")
    stamp = datetime.fromisoformat(value)
    if stamp.utcoffset() is None:
        raise ValueError("An ISO timestamp with a timezone is required.")
    return stamp.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _now():
    return _time(datetime.now(timezone.utc).isoformat())


def _ranges(values):
    result = []
    for item in values:
        start, end = _time(item["from"]), _time(item["to"])
        if start >= end:
            raise ValueError("Coverage ranges must have a positive duration.")
        result.append({**item, "from": start, "to": end})
    return _json(result)


def _account(row):
    return {
        "accountId": row["id"],
        "server": row["server"],
        "login": row["login"],
        "currency": row["currency"],
        "label": row["label"],
        "reportingZone": row["reporting_zone"],
        "clockPolicy": json.loads(row["clock_policy"]),
        "terminalPath": row["terminal_path"],
        "revision": row["revision"],
    }


def _source(source, row):
    return {
        "source": source,
        "revision": row["revision"] if row else 0,
        "status": row["status"] if row else "pending",
        "asOf": row["as_of"] if row else None,
        "lastSuccessAt": row["last_success_at"] if row else None,
        "coveredRanges": json.loads(row["covered_ranges"]) if row else [],
        "gaps": json.loads(row["gaps"]) if row else [],
        "cursor": row["cursor"] if row else None,
        "reasonCode": row["reason_code"] if row else None,
    }


def _note(account_id, kind, key, row):
    return {
        "accountId": account_id,
        "entryKind": kind,
        "entryKey": key,
        "content": row["content"] if row else None,
        "revision": row["revision"] if row else 0,
        "updatedAt": row["updated_at"] if row else None,
        "draft": row["draft"] if row else None,
        "draftRevision": row["draft_revision"] if row else 0,
    }


def _job(row):
    return {
        "accountId": row["account_id"],
        "jobId": row["id"],
        "kind": row["kind"],
        "requestKey": row["request_key"],
        "status": row["status"],
        "revision": row["revision"],
        "request": json.loads(row["request"]),
        "result": json.loads(row["result"]) if row["result"] else None,
        "reasonCode": row["reason_code"],
        "updatedAt": row["updated_at"],
    }


class Storage:
    def __init__(self, path: Path):
        self.path = Path(path).resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        before = self._schema_version()
        if 0 < before < _SCHEMA_VERSION:
            # Keep an untouched copy of the database, since notes and journal entries cannot be re-read from MT5.
            backups = self.path.parent / "backups"
            backups.mkdir(exist_ok=True)
            with closing(sqlite3.connect(self.path)) as source, closing(sqlite3.connect(backups / f"analytics.before-v{_SCHEMA_VERSION}.sqlite3")) as copy:
                source.backup(copy)
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            self._migrate(db)
            db.commit()
            db.execute("PRAGMA journal_mode = WAL")
        if 0 < before < _SCHEMA_VERSION:
            with closing(sqlite3.connect(self.path)) as db:
                db.execute("VACUUM")  # hand the freed pages back to the disk

    def _schema_version(self) -> int:
        if not self.path.exists():
            return 0
        with closing(sqlite3.connect(self.path)) as db:
            return db.execute("PRAGMA user_version").fetchone()[0]

    @staticmethod
    def _migrate(db):
        version = db.execute("PRAGMA user_version").fetchone()[0]
        app_id = db.execute("PRAGMA application_id").fetchone()[0]
        if version == 0 and app_id == 0:
            if db.execute("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").fetchone():
                raise ValueError("The selected database belongs to another application.")
            for statement in _SCHEMA:
                db.execute(statement)
            db.execute(f"PRAGMA application_id = {_APPLICATION_ID}")
            version = 1
        elif app_id != _APPLICATION_ID or version not in (1, 2, _SCHEMA_VERSION):
            raise ValueError("Unsupported Hercules Analytics database version.")
        if version == 1:
            db.execute(_CREDENTIAL_SCHEMA)
            version = 2
        if version == 2:
            for statement in _TICK_SCHEMA:
                db.execute(statement.replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS", 1))
            # Move quotes out of the generic records table. A record id is "<symbol>:<time>:<order in that millisecond>".
            db.execute("""INSERT INTO tick_streams (account_id, symbol)
                SELECT DISTINCT account_id, substr(source, 7) FROM records WHERE source LIKE 'ticks:%'""")
            db.execute("""INSERT OR REPLACE INTO ticks
                SELECT s.id,
                       CAST(strftime('%s', substr(r.at, 1, 19)) AS INTEGER) * 1000 + CAST(substr(r.at, 21, 3) AS INTEGER),
                       CAST(substr(r.id, length(s.symbol) + length(r.at) + 3) AS INTEGER),
                       json_extract(r.data, '$.bid'), json_extract(r.data, '$.ask'), json_extract(r.data, '$.flags')
                FROM records r JOIN tick_streams s ON s.account_id = r.account_id AND r.source = 'ticks:' || s.symbol
                WHERE r.source LIKE 'ticks:%' AND r.at IS NOT NULL AND json_extract(r.data, '$.bid') IS NOT NULL
                  AND json_extract(r.data, '$.ask') IS NOT NULL""")
            db.execute("DELETE FROM records WHERE source LIKE 'ticks:%'")
            db.execute(f"PRAGMA user_version = {_SCHEMA_VERSION}")
        # Archiving is no longer a feature: accounts archived earlier become normal accounts.
        db.execute("UPDATE accounts SET archived = 0 WHERE archived != 0")

    @contextmanager
    def _connect(self, *, write: bool = False):
        db = sqlite3.connect(self.path, timeout=10)
        try:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys = ON")
            db.execute("PRAGMA synchronous = NORMAL")  # safe with WAL, and much faster for bulk quote writes
            db.execute("PRAGMA cache_size = -65536")
            db.execute("PRAGMA mmap_size = 268435456")
            db.execute("PRAGMA temp_store = MEMORY")
            with db:
                if write:
                    db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    @staticmethod
    def _account_row(db, account_id):
        row = db.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
        if row is None:
            raise KeyError("Account not found.")
        return row

    @staticmethod
    def _source_row(db, account_id, source):
        return db.execute(
            "SELECT * FROM sources WHERE account_id = ? AND source = ?",
            (account_id, source),
        ).fetchone()

    def save_account(
        self, server: str, login: str | int, currency: str, *,
        label: str | None = None, reporting_zone: str | None = None,
        clock_policy: dict | None = None, terminal_path: str | None = None,
        expected_revision: int | None = None,
    ) -> dict:
        """Save a verified identity."""
        if not isinstance(server, str) or not server.strip() or not isinstance(currency, str) or not currency.strip():
            raise ValueError("Broker server and currency are required.")
        if type(login) not in (str, int) or not str(login).isascii() or not str(login).isdigit():
            raise ValueError("Login must be a positive decimal broker ID.")
        number = int(login)
        if not 0 < number < 2**64:
            raise ValueError("Login must be a positive unsigned 64-bit broker ID.")
        login = str(number)
        if reporting_zone is not None:
            ZoneInfo(reporting_zone)
        if clock_policy is not None:
            BrokerClock(clock_policy)
        with self._connect(write=True) as db:
            row = db.execute("SELECT * FROM accounts WHERE server = ? AND login = ?", (server, login)).fetchone()
            if expected_revision is not None and (row is None or row["revision"] != expected_revision):
                raise Conflict("Account changed before its settings were saved.")
            if row is None:
                account_id = uuid4().hex
                db.execute(
                    """INSERT INTO accounts (id, server, login, currency, label, reporting_zone, clock_policy, terminal_path)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (account_id, server, login, currency, label or server, reporting_zone or "UTC",
                     _json(clock_policy or {"basis": "UTC"}), terminal_path),
                )
            else:
                account_id = row["id"]
                fields = {
                    "currency": currency,
                    "label": row["label"] if label is None else label,
                    "reporting_zone": row["reporting_zone"] if reporting_zone is None else reporting_zone,
                    "clock_policy": row["clock_policy"] if clock_policy is None else _json(clock_policy),
                    "terminal_path": row["terminal_path"] if terminal_path is None else terminal_path,
                }
                if any(row[key] != value for key, value in fields.items()):
                    db.execute(
                        """UPDATE accounts SET currency = :currency, label = :label, reporting_zone = :reporting_zone,
                        clock_policy = :clock_policy, terminal_path = :terminal_path, revision = revision + 1 WHERE id = :id""",
                        {**fields, "id": account_id},
                    )
            return _account(self._account_row(db, account_id))

    def get_account(self, account_id: str) -> dict:
        with self._connect() as db:
            return _account(self._account_row(db, account_id))

    def list_accounts(self) -> list[dict]:
        with self._connect() as db:
            return [_account(row) for row in db.execute("SELECT * FROM accounts ORDER BY server, login")]

    def delete_account(self, account_id: str) -> str | None:
        """Remove an account and everything stored for it. Returns its secret reference, if any."""
        with self._connect(write=True) as db:
            self._account_row(db, account_id)
            reference = self._credential_ref(db, account_id)
            db.execute("DELETE FROM ticks WHERE stream IN (SELECT id FROM tick_streams WHERE account_id = ?)", (account_id,))
            for table in ("tick_streams", "path_results", "records", "snapshots", "sources", "notes", "jobs", "credential_refs"):
                db.execute(f"DELETE FROM {table} WHERE account_id = ?", (account_id,))
            db.execute("DELETE FROM accounts WHERE id = ?", (account_id,))
            return reference

    def get_credential_ref(self, account_id: str) -> str | None:
        """Return the local secret-store reference for internal worker use."""
        with self._connect() as db:
            self._account_row(db, account_id)
            return self._credential_ref(db, account_id)

    @staticmethod
    def _credential_ref(db, account_id):
        row = db.execute(
            "SELECT reference FROM credential_refs WHERE account_id = ?", (account_id,),
        ).fetchone()
        return row["reference"] if row else None

    def set_credential_ref(
        self, account_id: str, reference: str | None, *, expected_account_revision: int,
    ) -> dict:
        if reference is not None and (
            not isinstance(reference, str) or not reference.strip()
            or len(reference) > 256 or not reference.isprintable()
        ):
            raise ValueError("A nonempty opaque credential reference is required.")
        with self._connect(write=True) as db:
            account = self._account_row(db, account_id)
            if account["revision"] != expected_account_revision:
                raise Conflict("Account changed before its credential reference was saved.")
            if self._credential_ref(db, account_id) == reference:
                return _account(account)
            if reference is None:
                db.execute("DELETE FROM credential_refs WHERE account_id = ?", (account_id,))
            else:
                db.execute(
                    """INSERT INTO credential_refs VALUES (?, ?)
                    ON CONFLICT (account_id) DO UPDATE SET reference = excluded.reference""",
                    (account_id, reference),
                )
            db.execute("UPDATE accounts SET revision = revision + 1 WHERE id = ?", (account_id,))
            return _account(self._account_row(db, account_id))

    def sync_state(self, account_id: str, source: str) -> dict:
        with self._connect() as db:
            self._account_row(db, account_id)
            return _source(source, self._source_row(db, account_id, source))

    def _guard_sync(self, db, account_id, source, expected_revision, expected_account_revision):
        account = self._account_row(db, account_id)
        if account["revision"] != expected_account_revision:
            raise Conflict("Account changed before sync completed.")
        previous = _source(source, self._source_row(db, account_id, source))
        if previous["revision"] != expected_revision:
            raise Conflict("Source changed before sync completed.")
        return previous

    @staticmethod
    def _publish_source(db, account_id, source, revision, status, as_of, last_success_at,
                        covered_ranges, gaps, cursor, reason_code):
        db.execute(
            """INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (account_id, source) DO UPDATE SET
            revision=excluded.revision, status=excluded.status, as_of=excluded.as_of,
            last_success_at=excluded.last_success_at, covered_ranges=excluded.covered_ranges,
            gaps=excluded.gaps, cursor=excluded.cursor, reason_code=excluded.reason_code""",
            (account_id, source, revision, status, as_of, last_success_at, covered_ranges, gaps, cursor, reason_code),
        )

    def ingest_batch(
        self, account_id: str, source: str, records, *,
        expected_revision: int, expected_account_revision: int, as_of: str,
        status: str = "available", covered_ranges=(), gaps=(), cursor: str | None = None,
        snapshot: bool = False, reason_code: str | None = None,
    ) -> dict:
        if status not in {"available", "partial"} or not source:
            raise ValueError("An identified source and successful or partial data are required.")
        if cursor is not None and not isinstance(cursor, str):
            raise ValueError("Source cursor must be a string.")
        rows = []
        ids = set()
        quotes = source.startswith("ticks:")
        as_of = _time(as_of)
        coverage, gaps = _ranges(covered_ranges), _ranges(gaps)
        for record in records:
            record_id = record["id"]
            data = record["data"]
            if not isinstance(record_id, str) or not record_id or record_id in ids:
                raise ValueError("Batch record IDs must be nonempty and unique strings.")
            if not isinstance(data, dict) or data.get("accountId", account_id) != account_id:
                raise ValueError("Record account does not match the sync account.")
            ids.add(record_id)
            at = _time(record["at"]) if record.get("at") is not None else None
            if quotes:
                if at is None or data.get("bid") is None or data.get("ask") is None:
                    continue  # a quote without a time or both prices carries nothing to keep
                millisecond = _to_ms(at)
                tail = record_id.rsplit(":", 1)[-1]
                # Ids end in the order within the millisecond; for any other id, number the quotes of that millisecond as they arrive.
                seq = int(tail) if tail.isdigit() else sum(1 for row in rows if row[0] == millisecond)
                rows.append((millisecond, seq, str(data["bid"]), str(data["ask"]), data.get("flags")))
                continue
            rows.append((record_id, at, _json(data)))
        with self._connect(write=True) as db:
            previous = self._guard_sync(db, account_id, source, expected_revision, expected_account_revision)
            revision = previous["revision"] + 1
            if previous["asOf"] and as_of < previous["asOf"]:
                raise Conflict("This batch predates the published source.")
            self._publish_source(
                db, account_id, source, revision, status, as_of,
                _now() if status == "available" else previous["lastSuccessAt"],
                coverage, gaps, cursor, reason_code,
            )
            if quotes:
                db.execute("INSERT OR IGNORE INTO tick_streams (account_id, symbol) VALUES (?, ?)", (account_id, source[6:]))
                stream = db.execute("SELECT id FROM tick_streams WHERE account_id = ? AND symbol = ?", (account_id, source[6:])).fetchone()[0]
                db.executemany(
                    """INSERT INTO ticks VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT (stream, t, seq) DO UPDATE SET bid=excluded.bid, ask=excluded.ask, flags=excluded.flags""",
                    ((stream, *row) for row in rows),
                )
                return _source(source, self._source_row(db, account_id, source))
            if snapshot:
                db.execute("DELETE FROM records WHERE account_id = ? AND source = ?", (account_id, source))
                db.execute(
                    "INSERT INTO snapshots VALUES (?, ?, ?, ?, ?)",
                    (account_id, source, revision, as_of, _json([
                        {"id": record_id, "at": at, "data": json.loads(payload)}
                        for record_id, at, payload in rows
                    ])),
                )
            db.executemany(
                """INSERT INTO records VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (account_id, source, id) DO UPDATE SET at=excluded.at, data=excluded.data""",
                ((account_id, source, *row) for row in rows),
            )
            return _source(source, self._source_row(db, account_id, source))

    def fail_sync(
        self, account_id: str, source: str, *, expected_revision: int,
        expected_account_revision: int, reason_code: str, disconnected: bool = False,
    ) -> dict:
        with self._connect(write=True) as db:
            previous = self._guard_sync(db, account_id, source, expected_revision, expected_account_revision)
            status = "stale" if previous["asOf"] else "notConnected" if disconnected else "unavailable"
            self._publish_source(
                db, account_id, source, previous["revision"] + 1, status, previous["asOf"],
                previous["lastSuccessAt"], _json(previous["coveredRanges"]), _json(previous["gaps"]),
                previous["cursor"], reason_code,
            )
            return _source(source, self._source_row(db, account_id, source))

    def records(self, account_id: str, source: str, *, start: str | None = None,
                end: str | None = None, limit: int | None = None, before: tuple[str | None, str] | None = None) -> list[dict]:
        if source.startswith("ticks:"):
            return self._tick_records(account_id, source[6:], start, end, limit, before)
        conditions = ["account_id = ?", "source = ?"]
        parameters = [account_id, source]
        for operator, boundary in ((">=", start), ("<", end)):
            if boundary is not None:
                conditions.append(f"at {operator} ?")
                parameters.append(_time(boundary))
        if before is not None:
            at, record_id = before
            if at is None:
                conditions.append("at IS NULL AND id < ?")
                parameters.append(record_id)
            else:
                conditions.append("(at IS NULL OR at < ? OR (at = ? AND id < ?))")
                at = _time(at)
                parameters.extend((at, at, record_id))
        if limit is not None and (type(limit) is not int or limit < 1):
            raise ValueError("Limit must be a positive integer.")
        with self._connect() as db:
            rows = db.execute(
                f"SELECT id, at, data FROM records WHERE {' AND '.join(conditions)} ORDER BY at DESC, id DESC LIMIT ?",
                (*parameters, -1 if limit is None else limit),
            )
            return [{"id": row["id"], "at": row["at"], "data": json.loads(row["data"])} for row in rows]

    def note_reference_evidence(self, account_id: str, search: str, position_deal_types: set[int], limit: int) -> tuple[dict, list[dict]]:
        """Read lifecycle evidence only for the matching tickets."""
        with self._connect() as db:
            db.execute("BEGIN")
            states = {
                source: _source(source, self._source_row(db, account_id, source))
                for source in ("deals", "livePositions")
            }
            rows = db.execute(
                """WITH candidates AS (
                    SELECT
                        CASE source WHEN 'deals' THEN CAST(json_extract(data, '$.position_id') AS TEXT) ELSE id END AS ticket,
                        CASE WHEN source IN ('deals', 'livePositions') THEN 'position' ELSE 'order' END AS kind,
                        json_extract(data, '$.symbol') AS symbol,
                        at
                    FROM records
                    WHERE account_id = :account AND (
                        source IN ('orders', 'liveOrders', 'livePositions')
                        OR (source = 'deals' AND json_extract(data, '$.type') IN (SELECT value FROM json_each(:deal_types)))
                    )
                ), selected AS (
                    SELECT ticket, kind, max(at) AS recent
                    FROM candidates
                    WHERE ticket IS NOT NULL AND ticket != '0'
                        AND (:search = '' OR instr(ticket, :search) > 0 OR instr(lower(symbol), :search) > 0)
                    GROUP BY ticket, kind
                    ORDER BY ticket = :search DESC, recent DESC, length(ticket) DESC, ticket DESC, kind
                    LIMIT :limit
                )
                SELECT source, id, at, data
                FROM records
                WHERE account_id = :account AND (
                    (source = 'deals' AND CAST(json_extract(data, '$.position_id') AS TEXT) IN (
                        SELECT ticket FROM selected WHERE kind = 'position'
                    ))
                    OR (source = 'livePositions' AND id IN (SELECT ticket FROM selected WHERE kind = 'position'))
                    OR (source IN ('orders', 'liveOrders') AND id IN (SELECT ticket FROM selected WHERE kind = 'order'))
                )""",
                {"account": account_id, "search": search, "deal_types": _json(sorted(position_deal_types)), "limit": limit},
            )
            return states, [
                {"source": row["source"], "id": row["id"], "at": row["at"], "data": json.loads(row["data"])}
                for row in rows
            ]

    def _tick_records(self, account_id, symbol, start, end, limit, before):
        """Quotes as records, newest first, shaped like every other source: id, time and the two prices."""
        if before is not None:
            raise ValueError("Quotes are read by time range.")
        if limit is not None and (type(limit) is not int or limit < 1):
            raise ValueError("Limit must be a positive integer.")
        conditions, parameters = [], []
        for operator, boundary in ((">=", start), ("<", end)):
            if boundary is not None:
                conditions.append(f"t {operator} ?")
                parameters.append(_to_ms(_time(boundary)))
        where = "".join(f" AND {condition}" for condition in conditions)
        with self._connect() as db:
            rows = db.execute(
                f"""SELECT t, seq, bid, ask, flags FROM ticks
                WHERE stream = (SELECT id FROM tick_streams WHERE account_id = ? AND symbol = ?){where}
                ORDER BY t DESC, seq DESC LIMIT ?""",
                (account_id, symbol, *parameters, -1 if limit is None else limit),
            ).fetchall()
        result = []
        for t, seq, bid, ask, flags in rows:
            at = _from_ms(t)
            data = {"bid": bid, "ask": ask}
            if flags is not None:
                data["flags"] = flags
            result.append({"id": f"{symbol}:{at}:{seq}", "at": at, "data": data})
        return result

    def tick_rows(self, account_id: str, symbol: str, start: str, end: str) -> list[tuple]:
        """Quotes in [start, end) as (milliseconds, order within the millisecond, bid, ask), oldest first, with no per-row objects."""
        with self._connect() as db:
            db.row_factory = None  # plain tuples: there can be hundreds of thousands of rows
            return db.execute(
                """SELECT t, seq, bid, ask FROM ticks
                WHERE stream = (SELECT id FROM tick_streams WHERE account_id = ? AND symbol = ?) AND t >= ? AND t < ?
                ORDER BY t, seq""",
                (account_id, symbol, _to_ms(_time(start)), _to_ms(_time(end))),
            ).fetchall()

    # Finished per-position results keyed by a signature of everything they were computed from.
    def path_results(self, account_id: str) -> dict:
        with self._connect() as db:
            return {row["position_id"]: (row["signature"], json.loads(row["result"]))
                    for row in db.execute("SELECT position_id, signature, result FROM path_results WHERE account_id = ?", (account_id,))}

    def save_path_results(self, account_id: str, results: dict) -> None:
        if not results:
            return
        with self._connect(write=True) as db:
            db.executemany(
                """INSERT INTO path_results VALUES (?, ?, ?, ?)
                ON CONFLICT (account_id, position_id) DO UPDATE SET signature=excluded.signature, result=excluded.result""",
                ((account_id, position_id, signature, json.dumps(result, default=str, separators=(",", ":")))
                 for position_id, (signature, result) in results.items()),
            )

    def get_record(self, account_id: str, source: str, record_id: str) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT id, at, data FROM records WHERE account_id = ? AND source = ? AND id = ?",
                (account_id, source, record_id),
            ).fetchone()
            return {"id": row["id"], "at": row["at"], "data": json.loads(row["data"])} if row else None

    def snapshot(self, account_id: str, source: str, revision: int) -> dict | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT as_of, records FROM snapshots WHERE account_id = ? AND source = ? AND revision = ?",
                (account_id, source, revision),
            ).fetchone()
            return {"asOf": row["as_of"], "revision": revision, "records": json.loads(row["records"])} if row else None

    def snapshot_at(self, account_id: str, source: str, at: str) -> list[dict] | None:
        with self._connect() as db:
            row = db.execute(
                """SELECT records FROM snapshots WHERE account_id = ? AND source = ? AND as_of = ?
                   ORDER BY revision DESC LIMIT 1""",
                (account_id, source, _time(at)),
            ).fetchone()
            return json.loads(row["records"]) if row else None

    def get_note(self, account_id: str, kind: str, key: str) -> dict:
        with self._connect() as db:
            self._account_row(db, account_id)
            return _note(account_id, kind, key, self._note_row(db, account_id, kind, key))

    @staticmethod
    def _note_row(db, account_id, kind, key):
        return db.execute(
            "SELECT * FROM notes WHERE account_id = ? AND kind = ? AND entry_key = ?",
            (account_id, kind, key),
        ).fetchone()

    def notes(self, account_id: str) -> list[dict]:
        with self._connect() as db:
            self._account_row(db, account_id)
            return [_note(account_id, row["kind"], row["entry_key"], row) for row in db.execute(
                "SELECT * FROM notes WHERE account_id = ? AND (content IS NOT NULL OR draft IS NOT NULL) ORDER BY kind, entry_key",
                (account_id,),
            )]

    def save_note(self, account_id: str, kind: str, key: str, content: str | None, *,
                  expected_revision: int, expected_draft_revision: int | None = None) -> dict:
        with self._connect(write=True) as db:
            note = self._ensure_note(db, account_id, kind, key)
            if note["revision"] != expected_revision or (
                expected_draft_revision is not None and note["draft_revision"] != expected_draft_revision
            ):
                raise Conflict("Note or draft changed before save.")
            db.execute(
                """UPDATE notes SET content = ?, updated_at = ?, revision = revision + 1,
                draft = CASE WHEN ? THEN NULL ELSE draft END, draft_revision = draft_revision + ?
                WHERE account_id = ? AND kind = ? AND entry_key = ?""",
                (content, _now(), expected_draft_revision is not None, expected_draft_revision is not None, account_id, kind, key),
            )
            return _note(account_id, kind, key, self._note_row(db, account_id, kind, key))

    def save_draft(self, account_id: str, kind: str, key: str, content: str | None, *,
                   expected_revision: int, expected_draft_revision: int) -> dict:
        with self._connect(write=True) as db:
            note = self._ensure_note(db, account_id, kind, key)
            if (note["revision"], note["draft_revision"]) != (expected_revision, expected_draft_revision):
                raise Conflict("Note or draft changed before save.")
            db.execute(
                "UPDATE notes SET draft = ?, draft_revision = draft_revision + 1 WHERE account_id = ? AND kind = ? AND entry_key = ?",
                (content, account_id, kind, key),
            )
            return _note(account_id, kind, key, self._note_row(db, account_id, kind, key))

    def _ensure_note(self, db, account_id, kind, key):
        if kind not in {"day", "week", "month", "position"} or not key:
            raise ValueError("An entry kind and key are required.")
        self._account_row(db, account_id)
        db.execute("INSERT OR IGNORE INTO notes (account_id, kind, entry_key) VALUES (?, ?, ?)", (account_id, kind, key))
        return self._note_row(db, account_id, kind, key)

    def create_job(self, account_id: str, kind: str, request_key: str, request: dict) -> dict:
        with self._connect(write=True) as db:
            self._account_row(db, account_id)
            encoded = _json(request)
            db.execute(
                "INSERT OR IGNORE INTO jobs (account_id, id, kind, request_key, request, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (account_id, uuid4().hex, kind, request_key, encoded, _now()),
            )
            row = db.execute(
                "SELECT * FROM jobs WHERE account_id = ? AND kind = ? AND request_key = ?",
                (account_id, kind, request_key),
            ).fetchone()
            if row["request"] != encoded:
                raise Conflict("The job key already identifies a different request.")
            return _job(row)

    def get_job(self, account_id: str, job_id: str) -> dict:
        with self._connect() as db:
            return _job(self._job_row(db, account_id, job_id))

    @staticmethod
    def _job_row(db, account_id, job_id):
        row = db.execute("SELECT * FROM jobs WHERE account_id = ? AND id = ?", (account_id, job_id)).fetchone()
        if row is None:
            raise KeyError("Job not found.")
        return row

    def update_job(self, account_id: str, job_id: str, *, expected_revision: int, status: str,
                   result: dict | None = None, reason_code: str | None = None) -> dict:
        if status not in {"queued", "running", "completed", "partial", "failed", "cancelled"}:
            raise ValueError("Unknown job status.")
        with self._connect(write=True) as db:
            existing = self._job_row(db, account_id, job_id)
            if existing["revision"] != expected_revision:
                raise Conflict("Job changed before save.")
            db.execute(
                """UPDATE jobs SET status = ?, revision = revision + 1, result = ?, reason_code = ?, updated_at = ?
                WHERE account_id = ? AND id = ?""",
                (status, _json(result) if result is not None else None, reason_code, _now(), account_id, job_id),
            )
            return _job(self._job_row(db, account_id, job_id))

    def backup(self, destination: Path) -> Path:
        destination = Path(destination).resolve()
        with destination.open("xb"):
            pass
        try:
            with self._connect() as source:
                output = sqlite3.connect(destination)
                try:
                    source.backup(output)
                finally:
                    output.close()
        except BaseException:
            destination.unlink(missing_ok=True)
            raise
        return destination

    def restore(self, backup: Path) -> None:
        """Restore a verified backup while analytics users and workers are stopped."""
        backup = Path(backup).resolve(strict=True)
        if backup == self.path:
            raise ValueError("Restore requires a separate backup file.")
        with closing(sqlite3.connect(backup.as_uri() + "?mode=ro", uri=True)) as recovery:
            app_id = recovery.execute("PRAGMA application_id").fetchone()[0]
            version = recovery.execute("PRAGMA user_version").fetchone()[0]
            if (app_id != _APPLICATION_ID or version not in (1, 2, _SCHEMA_VERSION)
                    or recovery.execute("PRAGMA quick_check").fetchone()[0] != "ok"):
                raise ValueError("Invalid Hercules Analytics backup.")
            if version != _SCHEMA_VERSION:
                with closing(sqlite3.connect(":memory:")) as migrated:
                    recovery.backup(migrated)
                    with migrated:
                        migrated.execute("BEGIN IMMEDIATE")
                        self._migrate(migrated)
                    with self._connect() as target:
                        migrated.backup(target)
            else:
                with self._connect() as target:
                    recovery.backup(target)
