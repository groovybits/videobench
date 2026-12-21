#!/usr/bin/env python3
"""Inspect two trusted, self-contained MP4s with stock FFmpeg and ffprobe.

python3 tools/inspect_video.py reference.mp4 encode.mp4 > signals.json

Each deck is measured independently in presentation order. Never subtract
same-index rows as if they were aligned. Code values depend on range, matrix
and transfer. Temporal differences can include motion, edits and lighting.
Bit-plane occupancy cannot establish an earlier bit-depth conversion.
"""
import argparse
import json
import math
from pathlib import Path
import re
from statistics import median
import subprocess
import sys


LIMIT = 2048
PIXELS = 3840 * 2160
INPUT = ['-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0',
         '-use_absolute_path', '0', '-max_pixels', str(PIXELS)]
# Measure code values before narrowing for the 8-bit blackframe and block filters.
# Discard any preexisting tags. Keep integer microseconds instead of parsing
# the rounded pts_time string. The extra picture indicates a truncated report.
FILTERS = (f'trim=end_frame={LIMIT + 1},metadata=mode=delete,settb=1/1000000,'
           'signalstats,blackdetect=d=0:pic_th=0.98:pix_th=0.1,'
           'freezedetect=n=0.001:d=0.5,format=yuv420p,'
           'blackframe=amount=0:threshold=32,blockdetect,metadata=print:file=-')


def run(args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, check=True, timeout=120).stdout.decode()


def metadata(text):
    frames = []
    for line in text.splitlines():
        if line.startswith('frame:'):
            match = re.match(r'frame:\s*(\d+)\s+pts:\s*(-?\d+)\s', line)
            if not match or int(match[1]) != len(frames):
                raise ValueError('Missing frame number or timestamp')
            frames.append({'pts': int(match[2])})
        elif line.startswith('lavfi.'):
            key, value = line[6:].split('=', 1)
            number = float(value)
            frames[-1][key] = number if math.isfinite(number) else None
    if not frames:
        raise ValueError('No pictures')
    return frames


def measurements(rows):
    intervals = [b['pts'] - a['pts'] for a, b in zip(rows, rows[1:])]
    positive = [d for d in intervals if d > 0]
    nominal = median(positive) if positive else None
    black = frozen = 0
    frames = []
    for i, row in enumerate(rows):
        if 'black_start' in row:
            black = 1
        if 'black_end' in row:
            black = 0
        if row.get('freezedetect.freeze_start') is not None:
            # The detector announces a hold only after its duration threshold.
            start = row['freezedetect.freeze_start'] * 1_000_000
            first = min(range(i + 1), key=lambda n: abs(rows[n]['pts'] - start))
            for prior in frames[first:]:
                prior['frozen'] = 1
            frozen = 1
        # A change exactly at the threshold emits both events on one row.
        # The end picture already belongs to the next interval.
        if 'freezedetect.freeze_end' in row:
            frozen = 0
        frame = dict(time_ms=(row['pts'] - rows[0]['pts']) / 1000,
                     pts_ms=row['pts'] / 1000,
                     delta_ms=intervals[i-1] / 1000 if i else None,
                     jitter_ms=(intervals[i-1] - nominal) / 1000 if i and nominal is not None else None,
                     black_pct=row['blackframe.pblack'], black=black,
                     frozen=frozen, block=row.get('block'))
        for plane in 'yuv':
            key = 'signalstats.' + plane.upper()
            frame[plane] = row[key + 'AVG']
            frame[plane + '_bits'] = row[key + 'BITDEPTH']
            frame[plane + '_diff'] = row[key + 'DIF']
        frames.append(frame)
    return dict(frames=frames,
                median_delta_ms=nominal / 1000 if nominal is not None else None,
                max_jitter_ms=max(abs(d - nominal) / 1000 for d in intervals) if nominal is not None else None,
                nonpositive_deltas=sum(d <= 0 for d in intervals))


def inspect(path):
    if path.is_symlink() or not path.is_file() or not 0 < path.stat().st_size <= 256 * 1024**2:
        raise ValueError('Expected a small, regular file')
    source = [*INPUT, '-i', str(path.resolve(strict=True))]
    fields = 'pix_fmt,width,height,color_range,color_space,color_transfer,color_primaries'
    data = run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                'stream=' + fields, '-of', 'json', *source])
    stream = json.loads(data)['streams'][0]
    fmt = stream['pix_fmt']
    match = re.fullmatch(r'yuvj?(?:420|422|444)p(?:(9|10|12|14|16)le)?', fmt)
    if (not match or max(stream['width'], stream['height']) > 3840 or
            stream['width'] * stream['height'] > PIXELS):
        raise ValueError('Unsupported dimensions or pixel format')
    text = run(['ffmpeg', '-v', 'error', '-nostdin', '-xerror', '-copyts', '-noautorotate',
                '-threads', '2', '-filter_threads', '2', *source, '-map', '0:v:0',
                '-vf', FILTERS, '-frames:v', str(LIMIT + 1), '-fps_mode', 'passthrough',
                '-f', 'null', '-'])
    rows = metadata(text)
    color = {k: v for k, v in stream.items() if k.startswith('color_')}
    return dict(format=fmt, bits=int(match[1] or 8), truncated=len(rows) > LIMIT,
                **color, **measurements(rows[:LIMIT]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('reference', type=Path)
    parser.add_argument('encode', type=Path)
    args = parser.parse_args()
    decks = []
    for label, path in [('reference', args.reference), ('encode', args.encode)]:
        try:
            decks.append(inspect(path))
        except (OSError, ValueError, KeyError, IndexError, subprocess.SubprocessError):
            parser.error(f'Cannot inspect {label}. Check the local YUV MP4, dimensions, '
                         '256 MiB limit and full FFmpeg/ffprobe installation.')
    report = json.dumps(dict(videobench_signals=1, decks=decks),
                        allow_nan=False, separators=(',', ':'))
    if len(report) + 1 > 4 * 1024**2:
        parser.error('Report exceeds 4 MiB')
    print(report)


if __name__ == '__main__':
    main()
