#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Replay a browser VMAF map against the exact original MP4s on the reference grid.

Supply the downloaded JSON followed by deck A and B. Use --assume709 only
for untagged movies known to be limited-range BT.709 SDR. The native JSON
is written to stdout. Positional filenames never enter the filter graph.
"""
import argparse
import json
import os
from pathlib import Path
import runpy
import shutil
import tempfile

API = runpy.run_path(str(Path(__file__).resolve().parents[2]/'tools/scaled_vmaf.py'))


def programs():
    def binary(key, name):
        path = shutil.which(os.environ.get(key, name))
        if not path:
            raise ValueError(f'Set {key} to a local {name} executable.')
        return Path(path).resolve(strict=True)
    model = os.environ.get('FRAMEALIGN_VMAF_MODEL')
    if not model:
        for prefix in ['/opt/homebrew/opt/libvmaf', '/usr/local/opt/libvmaf', '/usr/local', '/usr']:
            candidate = Path(prefix)/'share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json'
            if candidate.is_file():
                model = candidate
                break
    if not model:
        raise ValueError('Set FRAMEALIGN_VMAF_MODEL to the pinned 3H model.')
    return dict(framealign=binary('FRAMEALIGN_BIN', 'framealign'), ffmpeg=binary('FRAMEALIGN_FFMPEG', 'ffmpeg'),
                ffprobe=binary('FRAMEALIGN_FFPROBE', 'ffprobe'), patched=binary('FRAMEALIGN_PATCHED', 'ffmpeg-phalign'),
                model=Path(model).resolve(strict=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--assume709', action='store_true')
    parser.add_argument('report', type=Path)
    parser.add_argument('reference', type=Path)
    parser.add_argument('candidate', type=Path)
    args = parser.parse_args()
    if not args.report.is_file() or args.report.stat().st_size > 4*1024**2:
        parser.error('Expected a local report no larger than 4 MiB.')
    replay = json.loads(args.report.read_bytes())
    with tempfile.TemporaryDirectory() as folder:
        report = API['score']([args.reference, args.candidate], dict(assume709=args.assume709),
                              programs(), Path(folder), replay)
        working = json.loads(report)['working']
        browser = replay['working']
        if (working.get('rotation', [0, 0]) != browser.get('rotation', [0, 0]) or
                any(working[key] != browser[key] for key in ('sources', 'target', 'kernel', 'pad', 'assumed709'))):
            parser.error('Browser and native preparation plans differ.')
        print(report)


if __name__ == '__main__':
    main()
