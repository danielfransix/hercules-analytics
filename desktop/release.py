"""Build a signed installer and, with --publish, release it on GitHub for installed apps to pick up.

Raise "version" in src-tauri/tauri.conf.json first. Run from the repository root:
    uv run --locked python desktop/release.py            # build and prepare only
    uv run --locked python desktop/release.py --publish
"""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

DESKTOP = Path(__file__).resolve().parent
ROOT = DESKTOP.parent
KEY = Path(os.environ.get("HERCULES_UPDATE_KEY") or Path.home() / ".tauri" / "hercules-analytics.key")
REPO = "danielfransix/hercules-analytics"


def run(*command, cwd=ROOT, **kwargs):
    program = shutil.which(command[0]) or command[0]
    return subprocess.run([program, *command[1:]], cwd=cwd, check=True, **kwargs)


def output(*command):
    return run(*command, capture_output=True, text=True).stdout.strip()


def main():
    publish = "--publish" in sys.argv[1:]
    version = json.loads((DESKTOP / "src-tauri" / "tauri.conf.json").read_text())["version"]
    shown = version.replace("+", ".")  # stored as 0.1.0+1, published as 0.1.0.1
    if shown.count(".") != 3:
        raise SystemExit("Write the version with four numbers, as in 0.1.0+1.")
    tag = f"v{shown}"
    if not KEY.is_file():
        raise SystemExit(f"The update signing key is missing: {KEY}")
    if publish:
        # A release must match code that others can see.
        run("git", "fetch", "--quiet", "origin", "main")
        if output("git", "status", "--porcelain") or output("git", "rev-parse", "HEAD") != output("git", "rev-parse", "origin/main"):
            raise SystemExit("Commit and push everything to main before publishing.")
        released = output("gh", "release", "list", "--repo", REPO, "--json", "tagName", "-q", ".[].tagName")
        if tag in released.split():
            raise SystemExit(f"{tag} is already released. Raise the version first.")

    run("npm", "--prefix", "frontend", "ci")
    run("npm", "--prefix", "frontend", "run", "build")
    run("uv", "run", "--locked", "python", "-m", "unittest", "discover", "-s", "tests")
    run("uv", "run", "--locked", "python", "desktop/build_payload.py")
    environment = {**os.environ, "TAURI_SIGNING_PRIVATE_KEY": str(KEY), "TAURI_SIGNING_PRIVATE_KEY_PASSWORD": ""}
    environment["PATH"] = f"{Path.home() / '.cargo' / 'bin'}{os.pathsep}{environment['PATH']}"
    override = DESKTOP / ".cache" / "release.conf.json"
    override.write_text(json.dumps({"bundle": {"createUpdaterArtifacts": True}}))
    run("npm", "run", "tauri", "--", "build", "--config", str(override), cwd=DESKTOP, env=environment)

    built = DESKTOP / "src-tauri" / "target" / "release" / "bundle" / "nsis" / f"Hercules Analytics_{version}_x64-setup.exe"
    out = DESKTOP / ".cache" / "release"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)
    installer = out / f"Hercules-Analytics-{shown}-setup.exe"  # no spaces: GitHub renames them
    shutil.copy2(built, installer)
    manifest = out / "latest.json"
    manifest.write_text(json.dumps({
        "version": version,
        "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": {"windows-x86_64": {
            "signature": Path(f"{built}.sig").read_text().strip(),
            "url": f"https://github.com/{REPO}/releases/download/{tag}/{installer.name}",
        }},
    }, indent=2))
    if publish:
        run("gh", "release", "create", tag, str(installer), str(manifest), "--repo", REPO, "--target", "main",
            "--title", f"Hercules Analytics {shown}", "--generate-notes")
        print(f"Published {tag}.")
    else:
        print(f"Prepared {installer} and {manifest}. Nothing was published.")


if __name__ == "__main__":
    main()
