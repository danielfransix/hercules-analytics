"""Run an owned protocol worker without inheriting trading credentials."""

import asyncio
from collections.abc import Sequence
import math
import os
from pathlib import Path
import subprocess


_CHILD_ENV_KEYS = {"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR"}


async def run_child(
    command: Sequence[str],
    *,
    data: bytes | None = None,
    cwd: Path | None = None,
    timeout: float,
) -> tuple[int, bytes, bytes]:
    """Run a trusted absolute executable and collect its protocol streams.

    The worker must bound its output and own no subprocesses. Supply request
    data on stdin. The worker receives only OS and temporary-directory settings.
    """
    if not command or isinstance(command, str):
        raise ValueError("A worker command requires an argument sequence")
    executable = Path(command[0])
    if not executable.is_absolute() or (
        os.name == "nt" and executable.suffix.lower() != ".exe"
    ):
        raise ValueError("The worker must be an absolute executable path")
    if not math.isfinite(timeout) or timeout <= 0:
        raise ValueError("The worker timeout must be finite and positive")

    env = {
        key: value for key, value in os.environ.items() if key.upper() in _CHILD_ENV_KEYS
    }
    # shortcut: Protocol workers bound their streams and launch no descendants.
    # Add output caps and process-tree containment before changing that contract.
    process = None
    communication = None
    try:
        async with asyncio.timeout(timeout):
            process = await asyncio.create_subprocess_exec(
                *command,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=cwd,
                env=env,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            communication = asyncio.create_task(process.communicate(data))
            stdout, stderr = await asyncio.shield(communication)
        return process.returncode, stdout, stderr
    except BaseException:
        if process is not None and process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
        if communication is not None:
            await asyncio.gather(communication, return_exceptions=True)
        raise