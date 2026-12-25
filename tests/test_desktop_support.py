from contextlib import closing
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[1]


def run(state, *args, **kwargs):
    env = {**os.environ, "HERCULES_ANALYTICS_STATE_DIR": str(state)}
    return subprocess.run([sys.executable, "-m", "hercules_analytics", *args], cwd=ROOT, env=env,
                          capture_output=True, text=True, timeout=60, **kwargs)


class DesktopSupportTest(unittest.TestCase):
    def test_import_copies_data_and_never_overwrites(self):
        with TemporaryDirectory() as folder:
            source, target = Path(folder, "old"), Path(folder, "new")
            (source / "secrets").mkdir(parents=True)
            (source / "secrets" / "a.dpapi").write_bytes(b"x")
            with closing(sqlite3.connect(source / "analytics.sqlite3")) as db, db:
                db.execute("CREATE TABLE marker (value TEXT)")
                db.execute("INSERT INTO marker VALUES ('kept')")
            self.assertEqual(run(target, "--import-from", str(source)).returncode, 0)
            with closing(sqlite3.connect(target / "analytics.sqlite3")) as db:
                self.assertEqual(db.execute("SELECT value FROM marker").fetchone()[0], "kept")
            self.assertEqual((target / "secrets" / "a.dpapi").read_bytes(), b"x")
            self.assertTrue((source / "analytics.sqlite3").is_file())
            self.assertNotEqual(run(target, "--import-from", str(source)).returncode, 0)

    @unittest.skipUnless((ROOT / "frontend" / "dist" / "index.html").is_file(), "frontend not built")
    def test_server_stops_when_input_closes(self):
        with TemporaryDirectory() as folder:
            done = run(Path(folder), "--port", "0", "--stop-on-stdin-close", input="")
            self.assertEqual(done.returncode, 0, done.stderr)


if __name__ == "__main__":
    unittest.main()
