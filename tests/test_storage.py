from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from unittest import TestCase

from hercules_analytics.storage import Conflict, Storage


START = "2026-01-13T00:00:00.000Z"
END = "2026-01-14T00:00:00.000Z"
TICKET = "9007199254741003"


class StorageTests(TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.directory = Path(work.name)
        self.storage = Storage(self.directory / "analytics.db")
        self.account = self.storage.save_account("Demo-A", "0042", "USD")
        self.account_id = self.account["accountId"]

    def publish(self, records, source="deals", **settings):
        return self.storage.ingest_batch(
            self.account_id, source, records,
            expected_account_revision=self.account["revision"],
            expected_revision=settings.pop("expected_revision", 0),
            as_of=END, **settings,
        )

    def test_identity_and_reopening(self):
        same = self.storage.save_account("Demo-A", 42, "USD")
        other = self.storage.save_account("Demo-B", "42", "USD")
        self.assertEqual(same, self.account)
        self.assertEqual(same["login"], "42")
        self.assertNotEqual(other["accountId"], self.account_id)
        reloaded = Storage(self.directory / "analytics.db")
        self.assertEqual(reloaded.get_account(self.account_id), self.account)

    def test_batch_scope_revision_and_cursor_are_atomic(self):
        record = {"id": TICKET, "at": START, "data": {"accountId": self.account_id, "profit": "12.50"}}
        state = self.publish([record], cursor="confirmed", covered_ranges=[{"from": START, "to": END}])
        self.assertEqual(state["cursor"], "confirmed")
        self.assertEqual(state["revision"], 1)
        self.assertEqual(self.storage.get_record(self.account_id, "deals", TICKET), record)
        self.assertEqual(self.storage.records(self.account_id, "deals", start=START, end=END), [record])
        self.assertEqual(self.storage.records(self.account_id, "deals", end=START), [])
        with self.assertRaises(Conflict):
            self.publish([], cursor="late")
        with self.assertRaises(ValueError):
            self.publish(
                [record, {"id": "foreign", "data": {"accountId": "other"}}],
                expected_revision=1, cursor="unverified",
            )
        self.assertEqual(self.storage.sync_state(self.account_id, "deals"), state)
        self.assertEqual(self.storage.records(self.account_id, "deals"), [record])

        self.storage.save_account("Demo-A", "0042", "USD", label="Renamed")
        with self.assertRaises(Conflict):
            self.publish([], expected_revision=1)
        self.assertEqual(self.storage.get_record(self.account_id, "deals", TICKET), record)

    def test_stale_results_and_snapshot_replacement(self):
        live = {"id": TICKET, "at": START, "data": {"volume": "0.50"}}
        source = "openPositions"
        first = self.publish([live], source=source, snapshot=True)
        failure = self.storage.fail_sync(
            self.account_id, source, expected_revision=first["revision"], expected_account_revision=1,
            reason_code="terminalUnavailable",
        )
        self.assertEqual(failure["status"], "stale")
        self.assertEqual(failure["asOf"], first["asOf"])
        self.assertEqual(failure["lastSuccessAt"], first["lastSuccessAt"])
        self.assertEqual(self.storage.records(self.account_id, source), [live])
        self.publish([], source=source, snapshot=True, expected_revision=2)
        self.assertEqual(self.storage.records(self.account_id, source), [])
        self.assertEqual(self.storage.snapshot(self.account_id, source, 1)["records"], [live])

    def test_drafts_survive_conflict_and_restore(self):
        key = "2026-01-13@UTC"
        draft = self.storage.save_draft(
            self.account_id, "day", key, "unsaved", expected_revision=0, expected_draft_revision=0,
        )
        backup = self.storage.backup(self.directory / "backup.db")
        saved = self.storage.save_note(self.account_id, "day", key, "saved", expected_revision=0)
        self.assertEqual(saved["draft"], "unsaved")
        with self.assertRaises(Conflict):
            self.storage.save_note(self.account_id, "day", key, "stale", expected_revision=0)
        with self.assertRaises(FileExistsError):
            self.storage.backup(backup)
        self.storage.restore(backup)
        self.assertEqual(self.storage.get_note(self.account_id, "day", key), draft)

    def test_job_requests_are_idempotent_and_account_scoped(self):
        request = {"kind": "close-news", "asOf": END}
        first = self.storage.create_job(self.account_id, "news", "position-close", request)
        self.assertEqual(self.storage.create_job(self.account_id, "news", "position-close", request), first)
        with self.assertRaises(Conflict):
            self.storage.create_job(self.account_id, "news", "position-close", {"asOf": START})
        done = self.storage.update_job(
            self.account_id, first["jobId"], expected_revision=1, status="completed", result={"items": []},
        )
        self.assertEqual(done["result"], {"items": []})
        with self.assertRaises(Conflict):
            self.storage.update_job(self.account_id, first["jobId"], expected_revision=1, status="failed")
        with self.assertRaises(KeyError):
            self.storage.get_job("other", first["jobId"])

    def test_unrelated_database_is_not_migrated_or_restored(self):
        foreign = self.directory / "other.db"
        db = sqlite3.connect(foreign)
        try:
            db.execute("CREATE TABLE other (n INTEGER)")
        finally:
            db.close()
        with self.assertRaisesRegex(ValueError, "another application"):
            Storage(foreign)
        with self.assertRaisesRegex(ValueError, "Invalid Hercules Analytics backup"):
            self.storage.restore(foreign)

    def test_credential_ref_is_internal_account_scoped_and_guarded(self):
        other = self.storage.save_account("Demo-B", self.account["login"], "USD")
        self.assertIsNone(self.storage.get_credential_ref(self.account_id))
        with self.assertRaises(ValueError):
            self.storage.set_credential_ref(self.account_id, "a\nb", expected_account_revision=1)
        updated = self.storage.set_credential_ref(self.account_id, "opaque-worker-ref", expected_account_revision=1)
        self.assertEqual(updated["revision"], 2)
        self.assertEqual(self.storage.get_credential_ref(self.account_id), "opaque-worker-ref")
        self.assertIsNone(self.storage.get_credential_ref(other["accountId"]))
        for response in (updated, self.storage.get_account(self.account_id), *self.storage.list_accounts()):
            self.assertNotIn("opaque-worker-ref", response.values())
        with self.assertRaises(Conflict):
            self.storage.set_credential_ref(self.account_id, None, expected_account_revision=1)
        active = self.storage.get_account(self.account_id)
        removed = self.storage.set_credential_ref(self.account_id, None, expected_account_revision=active["revision"])
        self.assertIsNone(self.storage.get_credential_ref(self.account_id))
        self.assertEqual(removed["revision"], active["revision"] + 1)

    def test_existing_v1_database_and_backup_gain_credential_refs(self):
        key = "2026-01-13@UTC"
        self.storage.save_note(self.account_id, "day", key, "existing note", expected_revision=0)
        version_one = self.storage.backup(self.directory / "version-one.db")
        legacy = sqlite3.connect(version_one)
        try:
            with legacy:
                legacy.execute("DROP TABLE credential_refs")
                legacy.execute("PRAGMA user_version = 1")
        finally:
            legacy.close()
        legacy_copy = self.directory / "opened-legacy.db"
        legacy_copy.write_bytes(version_one.read_bytes())
        reopened = Storage(legacy_copy)
        reopened.set_credential_ref(self.account_id, "new-reference", expected_account_revision=1)
        self.assertEqual(reopened.get_note(self.account_id, "day", key)["content"], "existing note")
        self.assertEqual(reopened.get_credential_ref(self.account_id), "new-reference")
        self.storage.restore(version_one)
        self.assertIsNone(self.storage.get_credential_ref(self.account_id))
        self.assertEqual(self.storage.get_note(self.account_id, "day", key)["content"], "existing note")
