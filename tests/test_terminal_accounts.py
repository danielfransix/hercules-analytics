from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from hercules_analytics.terminal_accounts import list_accounts

LOG = (
    "IL\t0\t00:00:01.000\tNetwork\t'111': authorized on Demo-A through Access Server (ping: 1 ms, build 1)\n"
    "IL\t0\t00:00:02.000\tNetwork\t'222': authorized on Demo-B through Access Server (ping: 1 ms, build 1)\n"
    "IL\t0\t00:00:03.000\tNetwork\t'111': authorization on Demo-A failed (Invalid account)\n"
)


class TerminalAccountsTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.program = self.root / "Program Files" / "MT5"
        self.program.mkdir(parents=True)
        self.terminal = self.program / "terminal64.exe"
        self.terminal.touch()
        self.appdata = self.root / "Terminal"
        self.data = self.appdata / ("AB" * 16)
        (self.data / "logs").mkdir(parents=True)
        (self.data / "config").mkdir()
        (self.data / "origin.txt").write_text(str(self.program), encoding="utf-16")
        (self.data / "logs" / "20260101.log").write_text(LOG, encoding="utf-16")
        (self.data / "config" / "common.ini").write_text("[Common]\nLogin=333\nServer=Demo-C\n", encoding="utf-16")
        (self.data / "config" / "accounts.dat").write_bytes(b"\x06\x02\x00\x00secret-binary")

    def test_lists_log_and_ini_accounts_with_the_live_one_first(self):
        accounts = list_accounts(self.terminal, {"login": "222", "server": "Demo-B"}, self.appdata)
        self.assertEqual([(a["login"], a["server"], a["current"]) for a in accounts], [
            ("222", "Demo-B", True), ("333", "Demo-C", False), ("111", "Demo-A", False),
        ])

    def test_portable_terminal_reads_its_own_folder(self):
        (self.program / "config").mkdir()
        (self.program / "config" / "common.ini").write_text("Login=444\nServer=Demo-P\n", encoding="utf-8")
        self.assertEqual([a["login"] for a in list_accounts(self.terminal, None, self.appdata)], ["444"])

    def test_unknown_terminal_still_returns_the_live_account(self):
        other = self.root / "elsewhere" / "terminal64.exe"
        other.parent.mkdir()
        other.touch()
        self.assertEqual(list_accounts(other, {"login": "9", "server": "S"}, self.appdata),
                         [{"login": "9", "server": "S", "name": "", "current": True}])

    def test_rejects_hostile_log_content(self):
        (self.data / "logs" / "20260102.log").write_text("'5': authorized on " + "x" * 300 + " through \n", encoding="utf-16")
        self.assertNotIn("5", [a["login"] for a in list_accounts(self.terminal, None, self.appdata)])


if __name__ == "__main__":
    unittest.main()
