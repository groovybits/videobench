# SPDX-License-Identifier: LGPL-2.1-or-later
"""Xcode build phase. Use the Mac allowlist, manifest and byte checks directly."""
from pathlib import Path
import runpy
import sys

if __name__ == "__main__":
    app = Path(sys.argv[1])
    if app.suffix != ".app" or app.is_symlink():
        raise SystemExit("Expected the generated iOS application bundle")
    shared = runpy.run_path(str(Path(__file__).resolve().parents[1] / "macos/scripts/stage-assets.py"))
    files = shared["player_files"]()
    for name, data in files.items():
        path = app / name
        if path.is_symlink() or any(p.is_symlink() for p in path.parents if app in p.parents):
            raise SystemExit("Unexpected symlink in iOS bundle")
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists() or path.read_bytes() != data:
            path.write_bytes(data)
    # A renamed or retired file left by an incremental build requires a clean build.
    shared["check"](app, files)
    print("Verified iOS player and shared release manifest.")
