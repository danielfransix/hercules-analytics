"""Resolve the app-owned state directory; the trader's state is never a default."""

from contextlib import closing
import os
from pathlib import Path
import shutil
import sqlite3


def project_data_directory() -> Path:
    """The git-ignored `data` folder next to the code, so the database travels with the checkout but never into git."""
    return Path(__file__).resolve().parents[1] / "data"


def legacy_state_directory() -> Path | None:
    """Where earlier versions kept the database."""
    local = os.environ.get("LOCALAPPDATA")
    if local:
        return Path(local) / "Hercules Analytics"
    return Path.home() / ".local" / "share" / "hercules-analytics"


def state_directory():
    override = os.environ.get("HERCULES_ANALYTICS_STATE_DIR")
    if override:
        path = Path(override)
        if not path.is_absolute():
            raise ValueError("HERCULES_ANALYTICS_STATE_DIR must be an absolute path")
        return path.resolve()
    return project_data_directory()


def import_state(source: Path, root: Path, guard):
    """Copy another data folder into an empty state directory. The source is left as it was."""
    source = source.resolve(strict=True)
    old, new = source / "analytics.sqlite3", root / "analytics.sqlite3"
    if not old.is_file():
        raise ValueError("That folder has no Hercules Analytics database.")
    if new.exists():
        raise ValueError("This app already has data. Import works only before the first use.")
    with guard(source):
        for name in ("secrets", "terminals"):
            if (source / name).is_dir():
                shutil.copytree(source / name, root / name, dirs_exist_ok=True)
        # The database goes last and atomically, so an interrupted import can simply be run again.
        partial = root / "analytics.sqlite3.importing"
        partial.unlink(missing_ok=True)
        with closing(sqlite3.connect(old)) as src, closing(sqlite3.connect(partial)) as dst:
            src.backup(dst)
        partial.replace(new)


def adopt_legacy_state(root: Path, guard) -> bool:
    """Move an existing database from the old location into the project's data folder, once.

    `guard` is the state-access lock context manager: it refuses when another instance is still using the old folder.
    """
    legacy = legacy_state_directory()
    if root != project_data_directory().resolve() or legacy is None or not legacy.is_dir():
        return False
    old, new = legacy / "analytics.sqlite3", root / "analytics.sqlite3"
    if new.exists() or not old.is_file():
        return False
    with guard(legacy):
        with closing(sqlite3.connect(old)) as db:
            db.execute("PRAGMA wal_checkpoint(TRUNCATE)")  # fold pending writes into the main file before it moves
        root.mkdir(parents=True, exist_ok=True)
        for name in ("analytics.sqlite3", "secrets", "terminals"):
            if (legacy / name).exists():
                shutil.move(str(legacy / name), str(root / name))
        for name in ("analytics.sqlite3-wal", "analytics.sqlite3-shm"):
            (legacy / name).unlink(missing_ok=True)
    return True
