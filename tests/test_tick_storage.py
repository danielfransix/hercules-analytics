from contextlib import closing
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from unittest import TestCase

from hercules_analytics.storage import Storage

AT = "2026-01-13T08:00:00.123Z"
END = "2026-01-14T00:00:00.000Z"


class TickStorageTests(TestCase):
    def setUp(self):
        work = TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.directory = Path(work.name)
        self.storage = Storage(self.directory / "analytics.sqlite3")
        self.account = self.storage.save_account("Demo-A", "0042", "USD")
        self.account_id = self.account["accountId"]

    def publish(self, records, revision=0):
        return self.storage.ingest_batch(
            self.account_id, "ticks:EURUSD", records, expected_revision=revision,
            expected_account_revision=self.account["revision"], as_of=END,
        )

    def test_quotes_round_trip_in_the_record_shape_and_overwrite_by_position(self):
        self.publish([
            {"id": f"EURUSD:{AT}:0", "at": AT, "data": {"bid": "1.1000", "ask": "1.1002", "flags": 134}},
            {"id": f"EURUSD:{AT}:1", "at": AT, "data": {"bid": "1.1001", "ask": "1.1003"}},
        ])
        rows = self.storage.records(self.account_id, "ticks:EURUSD")
        self.assertEqual([row["id"] for row in rows], [f"EURUSD:{AT}:1", f"EURUSD:{AT}:0"])
        self.assertEqual(rows[1]["data"], {"bid": "1.1000", "ask": "1.1002", "flags": 134})
        self.publish([{"id": f"EURUSD:{AT}:0", "at": AT, "data": {"bid": "1.2000", "ask": "1.2002"}}], revision=1)
        self.assertEqual([row[1] for row in self.storage.tick_rows(self.account_id, "EURUSD", "2026-01-13T00:00:00Z", END)], [0, 1])
        self.assertEqual(self.storage.tick_rows(self.account_id, "EURUSD", "2026-01-13T00:00:00Z", END)[0][2], "1.2000")

    def test_quotes_are_stored_per_symbol_and_removed_with_the_account(self):
        self.publish([{"id": f"EURUSD:{AT}:0", "at": AT, "data": {"bid": "1", "ask": "2"}}])
        self.assertEqual(self.storage.tick_rows(self.account_id, "GBPUSD", "2026-01-13T00:00:00Z", END), [])
        self.storage.delete_account(self.account_id)
        with closing(sqlite3.connect(self.directory / "analytics.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM ticks").fetchone()[0], 0)

    def test_finished_results_are_saved_and_read_back(self):
        self.storage.save_path_results(self.account_id, {"1": ("sig", {"coverage": "complete", "giveback": "5.0"})})
        self.assertEqual(self.storage.path_results(self.account_id), {"1": ("sig", {"coverage": "complete", "giveback": "5.0"})})

    def test_a_version_2_database_moves_its_quotes_and_keeps_a_backup(self):
        legacy = self.directory / "legacy.sqlite3"
        # Build a database the way the previous version stored quotes: one JSON record each.
        with closing(sqlite3.connect(self.directory / "analytics.sqlite3")) as source, closing(sqlite3.connect(legacy)) as db:
            source.backup(db)
            db.execute("DROP TABLE ticks")
            db.execute("DROP TABLE tick_streams")
            db.execute("DROP TABLE path_results")
            db.execute("INSERT INTO sources VALUES (?, 'ticks:EURUSD', 1, 'available', ?, ?, '[]', '[]', NULL, NULL)", (self.account_id, END, END))
            db.executemany("INSERT INTO records VALUES (?, 'ticks:EURUSD', ?, ?, ?)", [
                (self.account_id, f"EURUSD:{AT}:0", AT, '{"ask":"1.1002","bid":"1.1000","flags":134,"time_msc":"1"}'),
                (self.account_id, f"EURUSD:{AT}:1", AT, '{"ask":"1.1003","bid":"1.1001"}'),
            ])
            db.execute("PRAGMA user_version = 2")
            db.commit()
        migrated = Storage(legacy)
        self.assertEqual(migrated.tick_rows(self.account_id, "EURUSD", "2026-01-13T00:00:00Z", END),
                         [(1768291200123, 0, "1.1000", "1.1002"), (1768291200123, 1, "1.1001", "1.1003")])
        self.assertEqual([row["id"] for row in migrated.records(self.account_id, "ticks:EURUSD")], [f"EURUSD:{AT}:1", f"EURUSD:{AT}:0"])
        with closing(sqlite3.connect(legacy)) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM records WHERE source LIKE 'ticks:%'").fetchone()[0], 0)
        self.assertTrue((self.directory / "backups" / "analytics.before-v3.sqlite3").is_file())
