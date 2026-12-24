#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Private app worker. Reuse the bundled sweep validator and encoder without running a comparison."""
import json
from pathlib import Path
import runpy
import shutil
import sys
from tempfile import NamedTemporaryFile


def publish_progress(event):
    # The native reader polls a single private file. Never expose FFmpeg text or media paths.
    with NamedTemporaryFile('w', dir='.', delete=False, encoding='ascii') as stream:
        json.dump(event, stream, separators=(',', ':'), allow_nan=False)
    Path(stream.name).replace('progress.json')


MIB = 1024**2
LIMIT = 48 * MIB
# Retain the safety margin and muxer/manifest reserve. Only the batch lab
# needs a further 16 GiB for experiments and temporary raw picture files.
RESERVE = (256 + 32) * MIB


def room(output):
    remaining = LIMIT - sum(p.stat().st_size for p in output.glob("*.mp4"))
    if remaining <= 0:
        raise SystemExit("framealign: quick-limit")
    if shutil.disk_usage(output.parent).free < RESERVE + remaining:
        raise SystemExit("framealign: quick-space")
    # The shared encoder rejects an output reaching -fs, even at the boundary.
    return remaining + 1


def main(master):
    lab = runpy.run_path(str(Path(__file__).with_name("framealign-lab")))
    settings, recipes = lab["settings"](Path("settings.json"))
    output = Path("variants")
    room(output)
    try:
        lab["avc"].encode(master, output, settings["seconds"], recipes,
                          start_seconds=settings.get("start_seconds", 0),
                          byte_limit=lambda: room(output), progress=publish_progress)
    except ValueError as error:
        if str(error) == "Output exceeded its space budget.":
            raise SystemExit("framealign: quick-limit") from None
        raise


if __name__ == "__main__":
    main(Path(sys.argv[1]))
