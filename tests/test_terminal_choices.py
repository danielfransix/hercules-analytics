import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from hercules_analytics.terminal_choices import list_terminal_choices


class TerminalChoicesTests(TestCase):
    def setUp(self):
        workspace = TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.root = Path(workspace.name) / "terminals"

    def create_file(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"synthetic fixture, never executable")
        return path.resolve()

    def test_lists_only_executable_names_in_owned_portable_locations(self):
        first = self.create_file(self.root / "Alpha" / "Portable" / "TERMINAL64.EXE")
        second = self.create_file(self.root / "Zephyr" / "terminal64.exe")
        self.create_file(second.parent / "MQL5" / "Data" / "terminal64.exe")
        self.create_file(self.root.parent / "Elsewhere" / "terminal64.exe")
        self.create_file(self.root / "Terminal32" / "terminal.exe")
        (self.root / "A directory" / "terminal64.exe").mkdir(parents=True)

        self.assertEqual(list_terminal_choices(self.root), {
            "terminals": [
                {"label": "Alpha/Portable", "path": str(first)},
                {"label": "Zephyr", "path": str(second)},
            ],
            "incomplete": False,
        })

    def test_missing_root_is_empty(self):
        self.assertEqual(list_terminal_choices(self.root), {"terminals": [], "incomplete": False})

    def test_does_not_follow_redirected_directories(self):
        outside = self.create_file(self.root.parent / "Elsewhere" / "terminal64.exe").parent
        self.root.mkdir()
        link = self.root / "Redirected"
        redirected_root = self.root.with_name("Redirected root")
        if os.name == "nt":
            import _winapi

            _winapi.CreateJunction(str(outside), str(link))
            _winapi.CreateJunction(str(outside), str(redirected_root))
        else:
            link.symlink_to(outside, target_is_directory=True)
            redirected_root.symlink_to(outside, target_is_directory=True)

        self.assertEqual(list_terminal_choices(self.root), {"terminals": [], "incomplete": False})
        self.assertEqual(list_terminal_choices(redirected_root), {"terminals": [], "incomplete": True})

    def test_reports_when_search_bounds_may_have_omitted_results(self):
        for name in ("One", "Two", "Three"):
            self.create_file(self.root / name / "terminal64.exe")
        with patch("hercules_analytics.terminal_choices._MAX_ENTRIES", 1):
            self.assertEqual(list_terminal_choices(self.root), {"terminals": [], "incomplete": True})
        with patch("hercules_analytics.terminal_choices._MAX_CHOICES", 1):
            result = list_terminal_choices(self.root)
        self.assertEqual(len(result["terminals"]), 1)
        self.assertTrue(result["incomplete"])
