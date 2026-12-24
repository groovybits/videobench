#!/usr/bin/env python3
"""Stage the verified shared player into a new Contents/Resources, or check it."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
MANIFEST = "release-manifest.json"
sys.dont_write_bytecode = True


def player_files():
    for name in ("suite.json", "lab", "matcher", "tools", "tools/verify.py"):
        if (ROOT / name).is_symlink():
            raise SystemExit(f"Unexpected source symlink: {name}")

    # Use the same offline allowlist and integrity checks as the web release.
    sys.path.insert(0, str(ROOT / "tools"))
    import verify

    verify.verify()
    suite = json.loads((ROOT / "suite.json").read_bytes())
    files = {}
    records = []
    for name in sorted(verify.FILES):
        rel = Path(name)
        if rel.is_absolute() or ".." in rel.parts or rel.as_posix() != name:
            raise SystemExit(f"Invalid asset path: {name}")
        path = "lab/" + name
        data = (ROOT / path).read_bytes()
        if name == "videobench/index.html":
            version = verify.player_version(data)
            data = verify.stamp_player(data, os.environ.get("VIDEOBENCH_REVISION"))
        files["Web/" + path] = data
        records.append({"path": path, "size": len(data), "sha256": sha256(data).hexdigest()})

    # The suite tag alone cannot identify UI changes between releases. An
    # archive or a working tree with the same files produces the same manifest.
    revision = sha256(json.dumps(records, sort_keys=True, separators=(",", ":")).encode())
    manifest = {
        "product": "VideoBench Desktop",
        "upstreamUIVersion": version,
        "upstreamRevision": "sha256:" + revision.hexdigest(),
        "provenance": "Shared lab/ assets from the VideoBench source tree",
        "browserMatcher": suite["browser_matcher"],
        "files": records,
    }
    files[MANIFEST] = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()
    return files


def check(dest, files):
    # Native resources such as the app icon are outside the Web root.
    web = dest / "Web"
    if web.is_symlink() or not web.is_dir():
        raise SystemExit("Invalid Web directory")
    for path in web.rglob("*"):
        if path.is_symlink() or (not path.is_dir() and path.relative_to(dest).as_posix() not in files):
            raise SystemExit(f"Unexpected staged asset: {path}")
    for name, data in files.items():
        path = dest / name
        if path.is_symlink() or not path.is_file() or path.read_bytes() != data:
            raise SystemExit(f"Missing or changed resource: {name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dest", type=Path, metavar="DEST", help="Contents/Resources directory")
    parser.add_argument("--check", action="store_true", help="compare an existing bundle without writing")
    args = parser.parse_args()
    dest = args.dest.absolute()
    for path in (*reversed(dest.parents), dest):
        # macOS aliases its system temporary directories under /private.
        if sys.platform == "darwin" and path in (Path("/tmp"), Path("/var")):
            continue
        if path.is_symlink():
            raise SystemExit(f"Unexpected destination symlink: {path}")
    dest = dest.resolve()
    if any(ROOT / name in dest.parents for name in ("lab", "matcher", "tools")):
        raise SystemExit("Cannot stage in the player source directories")
    files = player_files()
    if not args.check:
        if dest.exists():
            raise SystemExit("Staging requires a new Resources directory")
        dest.mkdir(parents=True)
        for name, data in files.items():
            path = dest / name
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as output:
                output.write(data)
    check(dest, files)
    print(f"Verified {len(files) - 1} desktop player assets and {MANIFEST}.")


if __name__ == "__main__":
    main()
