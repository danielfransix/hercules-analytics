"""Keep credentials in current-user DPAPI blobs, separate from analytics data."""

import ctypes
from ctypes import wintypes
import os
from pathlib import Path
import re
import tempfile
from uuid import uuid4


class _DataBlob(ctypes.Structure):
    _fields_ = [
        ("size", wintypes.DWORD),
        ("data", ctypes.POINTER(ctypes.c_ubyte)),
    ]


def _dpapi(data: bytes, *, protect: bool) -> bytes:
    if os.name != "nt":
        raise RuntimeError("The Windows credential store is unavailable on this platform")

    crypt32 = ctypes.WinDLL("Crypt32.dll", use_last_error=True)
    function = crypt32.CryptProtectData if protect else crypt32.CryptUnprotectData
    function.argtypes = [
        ctypes.POINTER(_DataBlob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.DWORD,
        ctypes.POINTER(_DataBlob),
    ]
    function.restype = wintypes.BOOL
    free = ctypes.WinDLL("Kernel32.dll").LocalFree
    free.argtypes = [ctypes.c_void_p]
    free.restype = ctypes.c_void_p

    buffer = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source = _DataBlob(len(buffer), buffer)
    output = _DataBlob()
    try:
        # CRYPTPROTECT_UI_FORBIDDEN keeps this operation non-interactive.
        if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
            raise ctypes.WinError(ctypes.get_last_error())
        return ctypes.string_at(output.data, output.size)
    finally:
        ctypes.memset(buffer, 0, len(buffer))
        if output.data:
            ctypes.memset(output.data, 0, output.size)
            free(output.data)


class SecretStore:
    """Manage opaque credential references without a plaintext fallback."""

    def __init__(self, directory: Path):
        self.directory = Path(directory)

    def _path(self, ref: str) -> Path:
        if not isinstance(ref, str) or not re.fullmatch(r"[0-9a-f]{32}", ref):
            raise ValueError("Invalid credential reference")
        return self.directory / f"{ref}.dpapi"

    def save(self, password: str) -> str:
        if not isinstance(password, str) or not password:
            raise ValueError("A nonempty credential is required")
        ciphertext = _dpapi(password.encode("utf-8"), protect=True)
        ref = uuid4().hex
        destination = self._path(ref)
        self.directory.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=self.directory) as staging:
            temporary = Path(staging) / "credential"
            with temporary.open("wb") as private:
                private.write(ciphertext)
                private.flush()
                os.fsync(private.fileno())
            os.replace(temporary, destination)
        return ref

    def load(self, ref: str) -> str:
        ciphertext = self._path(ref).read_bytes()
        return _dpapi(ciphertext, protect=False).decode("utf-8")

    def delete(self, ref: str) -> None:
        self._path(ref).unlink(missing_ok=True)
