"""Verified account onboarding and refresh without exposing saved credentials."""

import asyncio
import time
from datetime import datetime, timezone
from pathlib import Path
from datetime import timedelta
from threading import Lock, Thread

from .ingestion import SyncCoordinator
from .local_security import SecretStore
from . import reports
from .quote_paths import loss_analysis, quote_backfill_windows
from .storage import Conflict
from .terminal_accounts import list_accounts


def _terminal(payload):
    terminal = str(payload.get("terminalPath") or "").strip()
    if not terminal:
        raise ValueError("A terminal path is required.")
    return terminal


class Connections:
    def __init__(self, storage, root: Path):
        self.storage = storage
        self.terminal_root = root / "terminals"
        self.sync = SyncCoordinator(storage, self.terminal_root)
        self.secrets = SecretStore(root / "secrets")
        self.changes = Lock()
        self._backfill_state = {}  # account id -> "running" | "again"

    def verify(self, payload):
        server, login, terminal = (payload[name].strip() for name in ("server", "login", "terminalPath"))
        if not server or not login or not terminal:
            raise ValueError("Server, login and terminal path are required.")
        policy = payload.get("clockPolicy", {"basis": "UTC"})
        checked = asyncio.run(self.sync.verify_connection(
            server, login, terminal, policy, password=payload.get("password") or None,
        ))
        return checked

    def delete(self, account_id):
        with self.changes:
            with self.sync._lock:
                if account_id in self.sync._active:
                    raise Conflict("Wait for the running import to finish before deleting this account.")
            reference = self.storage.delete_account(account_id)
            if reference:
                try:
                    self.secrets.delete(reference)
                except OSError:
                    pass  # shortcut: an orphaned secret blob is harmless without its reference; add a startup sweep if it matters
        return {"deleted": account_id}

    def symbols(self, payload):
        return asyncio.run(self.sync.list_symbols(_terminal(payload)))

    def broker_time(self, payload):
        symbol = payload.get("symbol")
        if not isinstance(symbol, str) or not symbol.strip():
            raise ValueError("A symbol is required.")
        return asyncio.run(self.sync.broker_time(_terminal(payload), symbol.strip()))

    def detect(self, payload):
        terminal = _terminal(payload)
        detected = asyncio.run(self.sync.detect_account(terminal))
        if detected["status"] == "available":
            detected["accounts"] = list_accounts(Path(terminal), detected["account"])
        return detected

    def save(self, payload, account):
        with self.changes:
            verified = self.verify(payload)
            if verified["status"] != "available":
                return 422, {"error": verified["reasonCode"]}
            reference = None
            password = payload.get("password")
            if password and payload.get("remember"):
                reference = self.secrets.save(password)
            try:
                saved = self.storage.save_account(
                    account["server"], account["login"], verified["account"]["currency"],
                    label=payload.get("label"), terminal_path=payload["terminalPath"].strip(),
                    clock_policy=payload.get("clockPolicy"), reporting_zone=payload.get("reportingZone"),
                )
                old = self.storage.get_credential_ref(saved["accountId"])
                if old or reference:
                    saved = self.storage.set_credential_ref(
                        saved["accountId"], reference, expected_account_revision=saved["revision"],
                    )
            except Exception:
                if reference:
                    self.secrets.delete(reference)
                raise
            if old and old != reference:
                self.secrets.delete(old)
        return 201, {"account": saved}

    def _yield_to_user(self, account_id):
        """Pause the background backfill so a user-facing sync is not rejected as a second sync."""
        self.sync.pause_backfill.set()
        deadline = time.monotonic() + 60
        while self.sync.backfill_active(account_id) and time.monotonic() < deadline:
            time.sleep(0.1)
        self.sync.pause_backfill.clear()

    def refresh_ticks(self, account_id, symbol, start, end, *, force=False):
        self._yield_to_user(account_id)
        ref = self.storage.get_credential_ref(account_id)
        password = self.secrets.load(ref) if ref else None
        try:
            return asyncio.run(self.sync.refresh_ticks(account_id, symbol, start, end, password=password, force=force))
        finally:
            self.start_backfill(account_id)

    def refresh(self, account_id, start, end):
        self._yield_to_user(account_id)
        ref = self.storage.get_credential_ref(account_id)
        password = self.secrets.load(ref) if ref else None
        now = datetime.now(timezone.utc)
        cutoff = datetime.fromisoformat(end)
        result = asyncio.run(self.sync.refresh(
            account_id, start, min(now, cutoff).isoformat(), password=password,
        ))
        self.start_backfill(account_id)
        return result

    def backfill_quotes(self, account_id):
        """Read quote history for every position of an account, so loss analysis never waits on a page visit."""
        account = self.storage.get_account(account_id)
        if not account["terminalPath"]:
            return
        wanted = quote_backfill_windows(reports.positions(self.storage, account_id), datetime.now(timezone.utc))
        if not wanted:
            return
        ref = self.storage.get_credential_ref(account_id)
        password = self.secrets.load(ref) if ref else None
        asyncio.run(self.sync.backfill_ticks(account_id, wanted, password=password))
        loss_analysis(self.storage, account_id)  # warm the per-position cache so the dashboard opens instantly

    def start_backfill(self, account_id):
        """Run the backfill in the background; a request that arrives mid-run triggers one more pass."""
        with self.changes:
            if self._backfill_state.get(account_id):
                self._backfill_state[account_id] = "again"
                return
            self._backfill_state[account_id] = "running"

        def work():
            while True:
                try:
                    self.backfill_quotes(account_id)
                except Exception:
                    pass  # shortcut: a failed pass is retried on the next refresh or launch
                with self.changes:
                    if self._backfill_state.get(account_id) == "again":
                        self._backfill_state[account_id] = "running"
                        continue
                    del self._backfill_state[account_id]
                    return

        Thread(target=work, name="quote-backfill", daemon=True).start()

    def backfill_status(self, account_id):
        return self.sync.backfills.get(account_id) or {"running": False, "total": 0, "done": 0}
