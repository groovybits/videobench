#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Optional full-format example. Run with stock FFmpeg, FFprobe and FrameAlign on PATH."""
import json
from pathlib import Path
import subprocess
import tempfile

LAB = Path(__file__).resolve().parents[2] / 'tools' / 'framealign-lab'
FORMATS = ('yuv420p', 'yuv420p10le', 'yuv422p', 'yuv422p10le', 'yuv444p', 'yuv444p10le')


def main():
    results = []
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        master = root/'master.mp4'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=12:duration=1', '-c:v', 'libx264',
                        '-threads', '1', master], check=True, timeout=30)
        for codec, expected in [('libx264', 'h264'), ('libx265', 'hevc')]:
            config = root/'settings.json'
            variants = [dict(crf=21, preset='fast', codec=codec, pixel_format=f) for f in FORMATS]
            config.write_text(json.dumps(dict(schema='videobench.sweep.v1', seconds='end', variants=variants)))
            out = root/codec
            subprocess.run([LAB, '--config', config, '--out', out, master],
                           stdout=subprocess.DEVNULL, check=True, timeout=90)
            rows = json.loads((out/'results.json').read_text())['results']
            actual = json.loads((out/'S01/manifest.json').read_text())['variants']
            for fmt, row, metadata in zip(FORMATS, rows, actual, strict=True):
                if (row['codec'] != codec or metadata['codec'] != expected or
                        row['pixel_format'] != fmt or metadata['pixel_format'] != fmt or
                        not row['same_window_pts'] or row['left_count'] != 12 or row['right_count'] != 12):
                    raise RuntimeError(f'Unexpected format or clock for {codec} {fmt}')
                outcome = {k: row[k] for k in ('codec', 'pixel_format', 'left_count', 'right_count',
                                               'matched_count', 'same_window_pts', 'warnings')}
                outcome.update(encoder_core=metadata['encoder_core'], time_base=metadata['time_base'],
                               output_codec=metadata['codec'])
                results.append(outcome)
    print(json.dumps(results, indent=2))


if __name__ == '__main__':
    main()
