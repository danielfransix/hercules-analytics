import json
import os
from pathlib import Path
import tempfile
import unittest

from hercules_analytics.api import AnalyticsApi
from hercules_analytics.connections import Connections
from hercules_analytics.storage import Conflict, Storage
from hercules_analytics import terminal_accounts


class AccountSafetyTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.storage = Storage(self.root / "analytics.sqlite3")
        self.connections = Connections(self.storage, self.root)
        self.api = AnalyticsApi(self.storage, connections=self.connections)
        self.account = self.storage.save_account("Demo", "42", "USD")["accountId"]

    def test_delete_is_refused_while_a_sync_runs(self):
        self.connections.sync._active[self.account] = (("refresh",), None)
        with self.assertRaises(Conflict):
            self.connections.delete(self.account)
        self.assertEqual(self.api("DELETE", f"/api/accounts/{self.account}", {}, {})[0], 409)
        del self.connections.sync._active[self.account]
        self.assertEqual(self.connections.delete(self.account), {"deleted": self.account})

    def test_delete_succeeds_even_when_the_secret_cannot_be_removed(self):
        self.storage.set_credential_ref(self.account, "ref-1", expected_account_revision=self.storage.get_account(self.account)["revision"])
        self.connections.secrets.delete = lambda reference: (_ for _ in ()).throw(OSError("locked"))
        self.connections.delete(self.account)
        self.assertEqual([row for row in self.storage.list_accounts() if row["accountId"] == self.account], [])

    def test_missing_or_non_string_connection_fields_are_a_400(self):
        for payload in ({}, {"server": "Demo", "login": 42, "terminalPath": "C:\t.exe"}, {"server": " ", "login": "1", "terminalPath": "C:\t.exe"}):
            for path in ("/api/verify", "/api/accounts"):
                status, body = self.api("POST", path, {}, payload)
                self.assertEqual(status, 400, (path, payload))
                self.assertIn("required", body["error"])

    def test_linked_log_folder_is_not_followed(self):
        data = self.root / "data"
        (data / "config").mkdir(parents=True)
        (data / "config" / "common.ini").write_text("Login=111\nServer=Real-Demo\n", encoding="utf-8")
        outside = self.root / "outside"
        outside.mkdir()
        (outside / "20260101.log").write_text("'999': authorized on Evil-Server through x\n", encoding="utf-8")
        link = data / "logs"
        try:
            os.symlink(outside, link, target_is_directory=True)
        except OSError:
            self.skipTest("symlinks need privileges on this machine")
        exe = data / "terminal64.exe"
        exe.touch()
        accounts = terminal_accounts.list_accounts(exe)
        self.assertEqual([row["login"] for row in accounts], ["111"])

    def test_utf16_tail_read_stays_aligned(self):
        log = self.root / "20260101.log"
        text = ("x" * 3 + "'777': authorized on Aligned-Demo through y\n").encode("utf-16-le")
        log.write_bytes(b"\xff\xfe" + b"z\x00" * (terminal_accounts._MAX_FILE // 2 + 1) + text)
        self.assertIn("Aligned-Demo", terminal_accounts._plain(log) or "")


if __name__ == "__main__":
    unittest.main()
