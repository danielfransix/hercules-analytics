from contextlib import closing
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase

from hercules_analytics.__main__ import _mark_catalog, _state_access
from hercules_analytics.storage import Storage


ENTRY = "2026-01-13@UTC"


class RecoveryCliTests(TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.original = self.directory / "original"
        self.recovered = self.directory / "recovered"
        self.backup = self.directory / "backup.sqlite3"
        self.storage = Storage(self.original / "analytics.sqlite3")
        self.account_id = self.storage.save_account("Synthetic-Demo", "42", "USD")["accountId"]
        self.storage.save_note(self.account_id, "day", ENTRY, "before backup", expected_revision=0)
        self.storage.set_credential_ref(self.account_id, "synthetic-ref", expected_account_revision=1)

    def run_cli(self, root, *arguments):
        return subprocess.run(
            [sys.executable, "-m", "hercules_analytics", *arguments],
            env={**os.environ, "HERCULES_ANALYTICS_STATE_DIR": str(root)},
            capture_output=True, text=True, timeout=20,
        )

    def test_backup_and_restore_recover_a_note_without_replacing_state(self):
        created = self.run_cli(self.original, "--backup", str(self.backup))
        self.assertEqual(created.returncode, 0, created.stderr)
        original_bytes = self.backup.read_bytes()
        self.assertNotIn(b"synthetic-ref", original_bytes)
        backup_again = self.run_cli(self.original, "--backup", str(self.backup))
        self.assertNotEqual(backup_again.returncode, 0)
        self.assertEqual(self.backup.read_bytes(), original_bytes)

        self.storage.save_note(self.account_id, "day", ENTRY, "after backup", expected_revision=1)
        existing_target = self.run_cli(self.original, "--restore", str(self.backup))
        self.assertNotEqual(existing_target.returncode, 0)
        self.assertIn("fresh state directory", existing_target.stderr)
        restored = self.run_cli(self.recovered, "--restore", str(self.backup))
        self.assertEqual(restored.returncode, 0, restored.stderr)
        recovered = Storage(self.recovered / "analytics.sqlite3")
        self.assertEqual(recovered.get_note(self.account_id, "day", ENTRY)["content"], "before backup")
        self.assertEqual(self.storage.get_note(self.account_id, "day", ENTRY)["content"], "after backup")
        self.assertIsNone(recovered.get_credential_ref(self.account_id))
        self.assertEqual(self.storage.get_credential_ref(self.account_id), "synthetic-ref")
        self.assertEqual(self.backup.read_bytes(), original_bytes)

    def test_busy_state_and_fixture_operations_are_rejected(self):
        with _state_access(self.original):
            busy = self.run_cli(self.original, "--backup", str(self.backup))
        self.assertNotEqual(busy.returncode, 0)
        self.assertIn("Stop the Hercules Analytics instance", busy.stderr)
        invalid_flags = self.run_cli(self.original, "--backup", str(self.backup), "--fixture", "fixture.json")
        self.assertNotEqual(invalid_flags.returncode, 0)
        self.assertIn("not allowed with argument", invalid_flags.stderr)
        self.assertFalse(self.backup.exists())

        fixture_root = self.directory / "fixture"
        fixture_db = Storage(fixture_root / "analytics.sqlite3").path
        _mark_catalog(fixture_db, "fixture")
        fixture_backup = self.run_cli(fixture_root, "--backup", str(self.backup))
        self.assertNotEqual(fixture_backup.returncode, 0)
        self.assertIn("demo or backup database", fixture_backup.stderr)
        fixture_restore = self.run_cli(self.recovered, "--restore", str(fixture_db))
        self.assertNotEqual(fixture_restore.returncode, 0)
        self.assertFalse((self.recovered / "analytics.sqlite3").exists())

    def test_backup_validation_precedes_publishing_the_recovered_database(self):
        saved = self.run_cli(self.original, "--backup", str(self.backup))
        self.assertEqual(saved.returncode, 0, saved.stderr)
        with closing(sqlite3.connect(self.backup)) as db:
            db.execute("PRAGMA application_id = 0")
        invalid = self.run_cli(self.recovered, "--restore", str(self.backup))
        self.assertNotEqual(invalid.returncode, 0)
        self.assertIn("Invalid Hercules Analytics backup", invalid.stderr)
        self.assertFalse((self.recovered / "analytics.sqlite3").exists())
