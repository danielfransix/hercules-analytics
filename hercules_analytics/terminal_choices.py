"""List possible portable terminal executables without opening or running them."""

import os
from pathlib import Path

from .mt5_worker import ReadUnavailable, _terminal_path


_MAX_ENTRIES = 4096
_MAX_DEPTH = 4
_MAX_CHOICES = 64
_INSTALL_DEPTH = 2  # Program Files/<vendor>/terminal64.exe


def _scan(terminal_root: Path, max_depth: int) -> dict:
    if not terminal_root.is_absolute() or terminal_root.is_symlink() or terminal_root.is_junction():
        return {"terminals": [], "incomplete": True}

    try:
        root = terminal_root.resolve()
    except OSError:
        return {"terminals": [], "incomplete": True}
    directories = [(root, 0)]
    terminals = []
    seen = 0
    incomplete = False
    while directories and seen < _MAX_ENTRIES:
        directory, depth = directories.pop()
        children = []
        found_installation = False
        try:
            if directory.is_symlink() or directory.is_junction() or not directory.resolve().is_relative_to(root):
                continue
            with os.scandir(directory) as entries:
                for entry in entries:
                    if seen == _MAX_ENTRIES:
                        incomplete = True
                        break
                    seen += 1
                    if entry.is_symlink() or entry.is_junction():
                        continue
                    if entry.name.casefold() == "terminal64.exe" and entry.is_file(follow_symlinks=False):
                        try:
                            terminal = _terminal_path(entry.path, root)
                        except (OSError, ReadUnavailable):
                            incomplete = True
                            continue
                        found_installation = True
                        label = terminal.parent.relative_to(root).as_posix() if terminal.parent != root else terminal.name
                        if len(terminals) < _MAX_CHOICES:
                            terminals.append({"label": label, "path": str(terminal)})
                        else:
                            incomplete = True
                    if entry.is_dir(follow_symlinks=False):
                        children.append((Path(entry.path), depth + 1))
        except FileNotFoundError:
            continue
        except OSError:
            incomplete = True
        if directory == root or not found_installation:
            if depth < max_depth:
                directories.extend(children)
            elif children:
                incomplete = True
    terminals.sort(key=lambda option: (option["label"].casefold(), option["path"].casefold()))
    return {"terminals": terminals, "incomplete": incomplete or bool(directories)}


def list_terminal_choices(terminal_root: Path, install_roots: tuple[Path, ...] = ()) -> dict:
    """Portable terminals under terminal_root, plus installed ones (shallow scan) under install_roots."""
    scans = [_scan(terminal_root, _MAX_DEPTH), *(_scan(root, _INSTALL_DEPTH) for root in install_roots)]
    terminals = {item["path"]: item for scan in scans for item in scan["terminals"]}.values()
    return {
        "terminals": sorted(terminals, key=lambda option: (option["label"].casefold(), option["path"].casefold())),
        # Program Files is shallow-scanned on purpose, so only the portable root can be "incomplete".
        "incomplete": scans[0]["incomplete"],
    }
