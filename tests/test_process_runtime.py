import asyncio
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from hercules_analytics.process_runtime import run_child


class ProcessRuntimeTest(unittest.IsolatedAsyncioTestCase):
    async def test_streams_exit_status_and_working_directory(self):
        script = (
            "import pathlib, sys\n"
            "assert sys.argv[1] == 'quoted argument & |'\n"
            "assert pathlib.Path('working-directory.txt').is_file()\n"
            "sys.stdout.buffer.write(sys.stdin.buffer.read())\n"
            "sys.stderr.buffer.write(b'worker error')\n"
            "sys.exit(7)\n"
        )
        with tempfile.TemporaryDirectory() as directory:
            cwd = Path(directory)
            (cwd / "working-directory.txt").touch()
            result = await run_child(
                (sys.executable, "-c", script, "quoted argument & |"),
                data=b"job request",
                cwd=cwd,
                timeout=5,
            )
        self.assertEqual(result, (7, b"job request", b"worker error"))

    async def test_child_does_not_inherit_credentials_or_python_path(self):
        with patch.dict(os.environ, {"HERCULES_TEST_SECRET": "secret", "PYTHONPATH": "fake"}):
            result = await run_child(
                (
                    sys.executable,
                    "-c",
                    "import os, sys; "
                    "assert 'HERCULES_TEST_SECRET' not in os.environ; "
                    "assert 'PYTHONPATH' not in os.environ; "
                    "sys.stdout.buffer.write(sys.stdin.buffer.read() or b'ok')",
                ),
                timeout=5,
            )
        self.assertEqual(result, (0, b"ok", b""))

    async def test_rejects_unbounded_timeout_and_relative_executable(self):
        with self.assertRaisesRegex(ValueError, "absolute"):
            await run_child(("python",), timeout=1)
        for timeout in (0, -1, float("inf"), float("nan")):
            with self.subTest(timeout=timeout), self.assertRaisesRegex(ValueError, "timeout"):
                await run_child((sys.executable,), timeout=timeout)

    async def test_timeout_and_cancellation_reap_owned_process(self):
        for cancel in (False, True):
            with self.subTest(cancel=cancel):
                started = asyncio.Event()
                processes = []
                create = asyncio.create_subprocess_exec

                async def track(*args, **kwargs):
                    process = await create(*args, **kwargs)
                    processes.append(process)
                    started.set()
                    return process

                with patch("asyncio.create_subprocess_exec", side_effect=track):
                    worker = asyncio.create_task(
                        run_child(
                            (sys.executable, "-c", "import time; time.sleep(30)"),
                            timeout=5 if cancel else 1,
                        )
                    )
                    try:
                        await asyncio.wait_for(started.wait(), 5)
                        if cancel:
                            worker.cancel()
                        error = asyncio.CancelledError if cancel else TimeoutError
                        done, _ = await asyncio.wait({worker}, timeout=6)
                        self.assertIn(worker, done, 'Worker cleanup did not finish')
                        with self.assertRaises(error):
                            await worker
                        self.assertIsNotNone(processes[0].returncode)
                    finally:
                        if not worker.done():
                            worker.cancel()
                            await asyncio.gather(worker, return_exceptions=True)