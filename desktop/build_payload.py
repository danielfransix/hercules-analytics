"""Assemble desktop/payload: a private Python, its packages, the server code and the built screens.

Run `npm.cmd --prefix frontend run build` first, then `uv run --locked python desktop/build_payload.py`.
"""
import hashlib
from pathlib import Path
import shutil
import subprocess
from urllib.request import urlopen
import zipfile

PYTHON = "3.14.9"
SHA256 = "3c01d7cfc666f746a6f064f60fb2156ab0ec464d3d738ab796371a46a9bb24a2"
DESKTOP = Path(__file__).resolve().parent
ROOT = DESKTOP.parent
PAYLOAD = DESKTOP / "payload"


def main():
    dist = ROOT / "frontend" / "dist"
    if not (dist / "index.html").is_file():
        raise SystemExit("Build the frontend first.")
    name = f"python-{PYTHON}-embed-amd64.zip"
    archive = DESKTOP / ".cache" / name
    if not archive.is_file():
        archive.parent.mkdir(exist_ok=True)
        with urlopen(f"https://www.python.org/ftp/python/{PYTHON}/{name}", timeout=120) as response:
            archive.write_bytes(response.read())
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != SHA256:
        raise SystemExit(f"{name} has an unexpected checksum: {digest}")

    shutil.rmtree(PAYLOAD, ignore_errors=True)
    python, app = PAYLOAD / "python", PAYLOAD / "app"
    with zipfile.ZipFile(archive) as bundle:
        bundle.extractall(python)

    requirements = DESKTOP / ".cache" / "requirements.txt"
    subprocess.run(["uv", "export", "--locked", "--no-emit-project", "--no-header", "-o", str(requirements)],
                   cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    subprocess.run(["uv", "pip", "install", "--require-hashes", "--only-binary", ":all:", "--python-version", "3.14",
                    "--python-platform", "x86_64-pc-windows-msvc", "--target", str(python / "Lib" / "site-packages"),
                    "-r", str(requirements)], check=True)
    # numpy's tests, type stubs and C headers are never used here, and every file slows installing.
    numpy = python / "Lib" / "site-packages" / "numpy"
    for folder in [*numpy.rglob("tests"), *numpy.rglob("include")]:
        shutil.rmtree(folder, ignore_errors=True)
    for file in [*numpy.rglob("*.pyi"), *numpy.rglob("*.lib")]:
        file.unlink()

    ignore = shutil.ignore_patterns("__pycache__")
    shutil.copytree(ROOT / "hercules_analytics", app / "hercules_analytics", ignore=ignore)
    shutil.copytree(dist, app / "frontend" / "dist")
    # The embeddable Python ignores the working directory, so name both import folders here.
    pth = next(python.glob("python*._pth"))
    pth.write_text(f"{pth.stem}.zip\n.\nLib\\site-packages\n..\\app\n", encoding="ascii")
    print(f"Payload ready in {PAYLOAD}")


if __name__ == "__main__":
    main()
