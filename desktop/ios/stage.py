# SPDX-License-Identifier: LGPL-2.1-or-later
"""Xcode build phase. Use the Mac allowlist, manifest and byte checks directly."""
from pathlib import Path
import runpy
import sys

if __name__ == "__main__":
    app = Path(sys.argv[1])
    # Catalyst uses Contents/Resources inside the Mac app. Validate both
    # bundle layouts before creating any subdirectories or writing assets.
    mac = app.parts[-2:] == ("Contents", "Resources")
    bundle = app.parent.parent if mac else app
    if sys.argv[1:] != ["--update-list"] and (
        bundle.suffix != ".app" or bundle.is_symlink() or
        (mac and (app.is_symlink() or app.parent.is_symlink()))
    ):
        raise SystemExit("Expected the generated application resources")
    shared = runpy.run_path(str(Path(__file__).resolve().parents[1] / "macos/scripts/stage-assets.py"))
    files = shared["player_files"]()
    # Xcode permits writes to each declared output. Listing just Web/
    # does not grant the build phase access to nested player files.
    paths = {Path(key) for key in files}
    paths.update(d for key in files for d in Path(key).parents if d != Path("."))
    prefix = "$(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/"
    listing = "".join(prefix + key.as_posix() + "\n" for key in sorted(paths))
    output = Path(__file__).with_name("PlayerOutputs.xcfilelist")
    if sys.argv[1:] == ["--update-list"]:
        output.write_text(listing)
        raise SystemExit(0)
    if listing != output.read_text():
        raise SystemExit("Refresh Xcode outputs with python3 -IB desktop/ios/stage.py --update-list")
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
