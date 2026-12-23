#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Private app worker. Reuse the bundled sweep validator and encoder without running a comparison."""
import json
from pathlib import Path
import runpy
import sys
from tempfile import NamedTemporaryFile


def publish_progress(event):
    # The native reader polls a single private file. Never expose FFmpeg text or media paths.
    with NamedTemporaryFile('w', dir='.', delete=False, encoding='ascii') as stream:
        json.dump(event, stream, separators=(',', ':'), allow_nan=False)
    Path(stream.name).replace('progress.json')


def main(master):
    lab = runpy.run_path(str(Path(__file__).with_name("framealign-lab")))
    settings, recipes = lab["settings"](Path("settings.json"))
    output = Path("variants")
    limit = 48 * 1024**2

    def room():
        remaining = limit - sum(p.stat().st_size for p in output.glob("*.mp4"))
        if remaining <= 0:
            raise ValueError("Quick encode size limit")
        return min(remaining + 1, lab["room"](Path.cwd()))

    lab["avc"].encode(master, output, settings["seconds"], recipes,
                      start_seconds=settings.get("start_seconds", 0), byte_limit=room,
                      progress=publish_progress)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
