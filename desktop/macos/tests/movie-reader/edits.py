#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check the Mac preview reader against actual pictures across empty edits."""
import argparse
import csv
import json
from pathlib import Path
import platform
import runpy
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
chart = runpy.run_path(str(HERE.parents[3] / 'tests/suite/cadence_hdr.py'))
reader = runpy.run_path(str(HERE / 'check.py'))
ffmpeg = reader['ffmpeg']
require = reader['require']
W, H = chart['W'], chart['H']
STRIDE = 8 + W * H * 4


def clocks(src, transfer=None):
    frames = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-threads', '1', '-select_streams', 'v:0',
        '-show_entries', 'frame=best_effort_timestamp_time,pix_fmt,color_transfer,color_primaries,color_space',
        '-of', 'json', src], timeout=30))['frames']
    times = [round(float(f['best_effort_timestamp_time']) * 1_000_000) for f in frames]
    if transfer:
        fmt = 'yuv422p10le' if src.suffix == '.mov' else 'yuv420p10le'
        require(all((f['pix_fmt'], f['color_transfer'], f['color_primaries'], f['color_space']) ==
                    (fmt, transfer, 'bt2020', 'bt2020nc') for f in frames), 'Unexpected signal tags')
        require(times == [2_000_000 + round(t * 1_000_000 / 120) for t in chart['TICKS']],
                'Generated chart lost its source timeline')
    return times


def capture(probe, src, times, start=0, end=5_000_000):
    expected = [t for t in times if start <= t < end]
    raw = subprocess.check_output([probe, src, str(start), str(end), str(W), str(H)], timeout=35)
    w, h, duration = struct.unpack_from('>3q', raw)
    require((w, h) == (W, H) and duration > times[-1], 'Bad display dimensions or duration')
    require((len(raw) - 24) % STRIDE == 0, 'Short RGBA record')
    offsets = range(24, len(raw), STRIDE)
    pts = [struct.unpack_from('>q', raw, i)[0] for i in offsets]
    require(pts == expected,
            f'{src.name} [{start}, {end}) got {len(pts)} pictures starting {pts[:2]}, '
            f'expected {len(expected)} starting {expected[:2]}')
    return [memoryview(raw)[i+8:i+STRIDE] for i in offsets]


def black(probe, folder):
    # Same coded black frames in both files. Only the presentation edit changes.
    base, delayed = folder / 'black.mp4', folder / 'delayed-black.mp4'
    ffmpeg('-f', 'lavfi', '-i', f'color=black:size={W}x{H}:rate=24:duration=0.5',
           '-c:v', 'libx264', '-threads:v', '1', '-pix_fmt', 'yuv420p', base)
    ffmpeg('-i', base, '-c:v', 'copy', '-output_ts_offset', '2', delayed)
    original, times = clocks(base), clocks(delayed)
    require(len(original) == 12 and original[0] == 0 and
            times == [2_000_000 + t for t in original], 'Invalid black control')
    first = capture(probe, base, original)
    second = capture(probe, delayed, times)
    require(first == second, 'Black picture bytes changed')
    capture(probe, delayed, times, 0, 2_000_000)
    capture(probe, delayed, times, 1_500_000, 2_000_001)
    capture(probe, delayed, times, 2_000_001)
    print('PASS 12 coded black pictures twice, no media before 2 s on delayed copy, exact boundaries')


def hdr(probe, folder):
    raw = chart['chart']()
    for trc in chart['TRANSFERS']:
        mov, mp4 = (folder / (trc + ext) for ext in ('.mov', '.mp4'))
        chart['encode'](mov, trc, raw)
        ffmpeg('-i', mov, '-vf', 'format=yuv420p10le', '-c:v', 'libx265',
               '-preset', 'ultrafast', '-x265-params',
               'lossless=1:pools=none:frame-threads=1:log-level=error:bframes=2',
               '-tag:v', 'hvc1', '-threads:v', '1', '-fps_mode', 'passthrough',
               '-enc_time_base:v', '1:12000', '-video_track_timescale', '12000',
               '-output_ts_offset', '2', '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc',
               '-color_range', 'tv', '-color_trc', trc, '-movflags', '+faststart', mp4)
        for src in (mov, mp4):
            times = clocks(src, trc)
            frames = capture(probe, src, times)
            require(times[36] - times[35] == 500_000, 'Missing half-second interval')
            # Never require a particular display transform. Require ordered steps
            # and a moving marker at its intended presentation time.
            def green(frame, x, y):
                return frame[4 * (y * W + x) + 1]

            for i, frame in enumerate(frames):
                levels = [green(frame, x, 20) for x in range(16, W, 32)]
                require(levels == sorted(levels) and levels[-1] - levels[0] > 100,
                        f'{src.name} bad ramp at {i}')
                x = 5 * i + 8
                # Some adjacent highlights can collapse in a preview. A dark
                # background gives an unambiguous check of the marker's timing.
                if x < W // 2:
                    require(green(frame, x, 78) - green(frame, x, 20) > 40,
                            f'{src.name} missing marker at {i}')
            print(f'PASS {src.name} {len(times)} original clocks, 500 ms interval, preview ramp and motion')


def exports(app, root):
    # Exercise the full report at zero and with a two-second empty edit on
    # either deck. The second encode prevents a same-file shortcut.
    smoke = runpy.run_path(str(HERE.parent / 'background/run.py'))
    exe = smoke['build'](app, root)
    a, b, late = (root / name for name in ('A.mp4', 'B.mp4', 'late.mp4'))
    for path, crf in ((a, '14'), (b, '22')):
        ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=16:duration=2',
               '-c:v', 'libx264', '-g', '16', '-bf', '2', '-threads:v', '1',
               '-pix_fmt', 'yuv420p', '-crf', crf, path)
    ffmpeg('-i', b, '-c:v', 'copy', '-output_ts_offset', '2', late)
    timeline = [62_500 * i for i in range(32)]
    require(clocks(a) == clocks(b) == timeline and clocks(late) == [v + 2_000_000 for v in timeline],
            'Incorrect report fixture clocks')
    baseline = None
    for i, (left, right) in enumerate(((a, b), (a, late), (late, a))):
        report = root / f'pairs-{i}.csv'
        smoke['run'](exe, left, right, report, HERE.parent / 'background/page.js', '0', '0', timeout=70)
        with report.open(newline='', encoding='utf-8-sig') as src:
            rows = list(csv.reader(src, strict=True))[1:]
        expected = [(n, n, x, y, y-x) for n, (x, y) in enumerate(
            zip(clocks(left), clocks(right), strict=True), 1)]
        require([tuple(map(int, row[:5])) for row in rows] == expected, 'Unexpected source times or indices')
        require(all(len(row) == 16 and row[8:] == ['0']*8 for row in rows), 'Unexpected report flags')
        measurements = [row[5:8] for row in rows]
        if baseline is None:
            baseline = measurements
        require(measurements == baseline, 'Changed hash distances or pixel measurements')
        print(f'PASS {left.name} / {right.name} 32 native rows and unchanged distances, MSE and PSNR')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--keep', type=Path, help='Keep the six generated clips in a new directory')
    parser.add_argument('--app', type=Path, help='Also test hidden-window CSV export with this preview build')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='bench-edits-') as temp:
        root = Path(temp)
        dest = args.keep or root / 'clips'
        dest.mkdir(mode=0o700)
        probe = root / 'probe'
        subprocess.run(['xcrun', 'swiftc', '-swift-version', '5', '-O',
                        '-target', platform.machine() + '-apple-macos14.0',
                        '-module-cache-path', root / 'modules', reader['READER'], HERE / 'main.swift',
                        '-o', probe], check=True, timeout=240)
        black(probe, dest)
        hdr(probe, dest)
        if args.app:
            exports(args.app, root)
