from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from hercules_analytics.journal_settings import dispatch
from hercules_analytics.storage import Conflict, Storage


class JournalSettingsTests(TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.store = Storage(Path(temporary.name) / "analytics.sqlite3")
        self.account = self.store.save_account("Broker A", 42, "USD", reporting_zone="America/New_York")
        self.other = self.store.save_account("Broker B", 42, "USD")

    def call(self, action, tail=(), method="GET", payload=None, account=None, **kwargs):
        return dispatch(self.store, account or self.account, action, list(tail), method, payload, **kwargs)

    def test_note_scope_by_zone_account_and_revision(self):
        key = ("day", "2026-01-13")
        original = self.call("notes", key)[1]
        self.assertEqual(original["entryKey"], "2026-01-13@America/New_York")
        draft = self.call("notes", (*key, "draft"), "PUT", {
            "revision": 0, "draftRevision": 0,
            "content": {"markdown": "plan", "mood": "calm", "rating": 4, "tags": ["exit"]},
        })[1]
        self.assertEqual(draft["draftRevision"], 1)
        self.assertIn('"rating":4', draft["draft"])
        with self.assertRaises(Conflict):
            self.call("notes", key, "PUT", {"revision": 0, "draftRevision": 0, "content": "stale"})
        explicit = ("day", "2026-01-13@America", "New_York")
        saved = self.call("notes", explicit, "PUT", {"revision": 0, "draftRevision": 1, "content": "complete"})[1]
        self.assertEqual(saved["content"], "complete")
        self.assertIsNone(saved["draft"])
        self.assertIsNone(self.call("notes", explicit, account=self.other)[1]["content"])
        self.assertIsNone(self.call("notes", ("day", "2026-01-13@UTC"))[1]["content"])

    def test_valid_periods_and_lossless_trade_id(self):
        trade = ("trade", "18446744073709551615")
        status, saved = self.call("notes", trade, "PUT", {"revision": 0, "draftRevision": 0, "content": "large ID"})
        self.assertEqual(status, 200)
        self.assertEqual(saved["entryKey"], trade[1])
        self.assertEqual(saved["entryKind"], "position")
        for key in (("day", "2026-02-30"), ("week", "2026-W54"), ("month", "2026-13"), ("trade", "18446744073709551616")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.call("notes", key)

    def test_sessions_keep_stable_ids_and_replace_atomically(self):
        defaults = self.call("sessions")[1]
        self.assertEqual(defaults["revision"], 0)
        self.assertEqual(
            [(row["name"], row["timezone"], row["start"], row["end"]) for row in defaults["sessions"]],
            [
                ("Sydney", "Australia/Sydney", "08:00", "17:00"),
                ("Tokyo", "Asia/Tokyo", "09:00", "18:00"),
                ("London", "Europe/London", "08:00", "17:00"),
                ("New York", "America/New_York", "08:00", "17:00"),
            ],
        )
        session = {"id": "europe-before", "name": "Europe", "timezone": "Europe/London", "start": "22:00", "end": "06:00"}
        status, data = self.call("sessions", method="PUT", payload={"revision": 0, "sessions": [session]})
        self.assertEqual((status, data["sessions"]), (200, [session]))
        with self.assertRaises(Conflict):
            self.call("sessions", method="PUT", payload={"revision": 0, "sessions": []})
        with self.assertRaises(ValueError):
            self.call("sessions", method="PUT", payload={"revision": 1, "sessions": [session, session]})
        self.assertEqual(self.call("sessions")[1]["sessions"], [session])
        renamed = {**session, "name": "Europe overnight"}
        self.assertEqual(self.call("sessions", method="PUT", payload={"revision": 1, "sessions": [renamed]})[1]["sessions"], [renamed])
        cleared = self.call("sessions", method="PUT", payload={"revision": 2, "sessions": []})[1]
        self.assertEqual(self.call("sessions")[1], cleared)
        self.assertEqual(cleared, {"revision": 3, "sessions": []})
        self.assertEqual(self.call("sessions", account=self.other)[1], defaults)

    def test_preferences_and_profile_have_separate_revisions_and_account_delete(self):
        status, data = self.call("settings", method="PATCH", payload={
            "revision": 0, "theme": "dark", "startingBalance": "123.50", "color": "#abcdef",
        })
        self.assertEqual((status, data["revision"], data["preferences"]["startingBalance"]), (200, 1, "123.50"))
        with self.assertRaises(Conflict):
            self.call("settings", method="PATCH", payload={"revision": 0, "theme": "light"})
        account = self.call("settings", ("profile",), "PATCH", {"revision": 1, "label": "Broker nickname", "reportingZone": "UTC"})[1]["account"]
        self.assertEqual((account["revision"], account["reportingZone"]), (2, "UTC"))
        self.assertIsNone(self.call("archive", method="PATCH", payload={"revision": 2, "archived": True}))
        self.assertIsNone(self.store.delete_account(account["accountId"]))
        self.assertNotIn(account["accountId"], [row["accountId"] for row in self.store.list_accounts()])
