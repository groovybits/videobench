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
from operator import mul
from pathlib import Path
import re
from statistics import median
import struct
import subprocess
from tempfile import TemporaryDirectory


LIMIT = 2048
PIXELS = 3840 * 2160
INPUT = ['-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0',
         '-use_absolute_path', '0', '-max_pixels', str(PIXELS)]
# Measure code values before narrowing for the 8-bit blackframe and block filters.
# Discard any preexisting tags. Keep integer microseconds instead of parsing
# the rounded pts_time string. The extra picture indicates a truncated report.
# The metadata branch preserves source timing. The two area-scaled thumbnails
# share a synthetic frame index for vstack so even repeated PTS stay distinct.
FILTERS = (f'[0:v:0]trim=end_frame={LIMIT + 1},split=2[stats][hash];'
           '[stats]metadata=mode=delete,settb=1/1000000,'
           'signalstats,blackdetect=d=0:pic_th=0.98:pix_th=0.1,'
           'freezedetect=n=0.001:d=0.5,format=yuv420p,'
           'blackframe=amount=0:threshold=32,blockdetect,metadata=print:file=stats.txt[out];'
           '[hash]settb=1/30,setpts=N,split=2[frame][regions];'
           '[frame]scale=32:32:flags=area,format=gray,pad=96:32:0:0[w];'
           '[regions]scale=96:96:flags=area,format=gray[g];[w][g]vstack=inputs=2[thumbs]')
RECORD = 96 * 128
BASIS = tuple(tuple(math.sqrt((2 if k else 1)/32) * math.cos(math.pi/32 * (i+.5) * k)
                    for i in range(32)) for k in range(8))
BAND = struct.Struct('64f')
FLOAT = struct.Struct('f')


def _dot(a, b):
    return sum(map(mul, a, b))


dot = getattr(math, 'sumprod', _dot)


def spectrum(line):
    # Subtract the DC baseline before projecting the seven AC frequencies.
    relative = [v - line[0] for v in line]
    return (dot(line, BASIS[0]), *(dot(relative, axis) for axis in BASIS[1:]))


def mean64(thumb):
    """The mean64.rs descriptor for a Gray8 32×32 tile, including its flat guard."""
    if thumb.count(thumb[0]) == 1024:
        return None
    rows = [spectrum(thumb[i:i+32]) for i in range(0, 1024, 32)]
    columns = [spectrum(column) for column in zip(*rows)]
    band = [v for row in zip(*columns) for v in row]
    band[0] = 0
    # As in FrameAlign, round coefficients and the mean to binary32.
    band = BAND.unpack(BAND.pack(*band))
    if dot(band, band) < 4096:
        return None
    mean = FLOAT.unpack(FLOAT.pack(sum(band) / 64))[0]
    return sum(1 << ((7 - k//8)*8 + k%8) for k, value in enumerate(band) if value > mean)


def descriptors(block):
    # Row 0 is the whole picture plus padding. Rows 1–3 contain the nine tiles.
    return [mean64(b''.join(block[k:k+32] for k in range(start, start+32*96, 96)))
            for start in (0, *(row*32*96 + col*32 for row in (1, 2, 3) for col in range(3)))]


def activity(frames, thumbs):
    """Activity belongs to one deck. A blank is never evidence of a still picture."""
    previous = None
    for i, row in enumerate(frames):
        current = descriptors(thumbs[i*RECORD:(i+1)*RECORD])
        # A single unusually long interval may also be variable-rate material.
        # Keep sustained changes measurable and expose the original intervals.
        adjacent = [round(frames[k]['delta_ms'] * 1000) for k in (i-1, i+1)
                    if 0 < k < len(frames) and frames[k]['delta_ms'] > 0]
        step = row['delta_ms']
        gap = ('first' if i == 0 else 'clock' if step <= 0 else
               'interval' if adjacent and round(step * 1000) > 1.5 * max(adjacent) else None)
        bits, tiles = None, []
        if gap is None:
            distances = [(a ^ b).bit_count() if a is not None and b is not None else None
                         for a, b in zip(previous, current)]
            bits = distances[0]
            tiles = [d for d in distances[1:] if d is not None]
        peak = max(tiles, default=None)
        row.update(activity_bits=bits, activity_pct=bits*100/64 if bits is not None else None,
                   activity_peak_bits=peak, activity_peak_pct=peak*100/64 if peak is not None else None,
                   activity_tiles=len(tiles), activity_gap=gap)
        previous = current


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
    # Only numeric metadata goes to the private scratch directory. At most
    # 2,049 records (under 25 MiB) of local luma thumbnails return over stdout.
    with TemporaryDirectory() as scratch:
        command = ['ffmpeg', '-v', 'error', '-nostdin', '-xerror', '-copyts', '-noautorotate',
                   '-threads', '2', '-filter_complex_threads', '2', *source,
                   '-filter_complex', FILTERS,
                   '-map', '[out]', '-frames:v', str(LIMIT + 1), '-fps_mode', 'passthrough',
                   '-f', 'null', '-',
                   '-map', '[thumbs]', '-frames:v', str(LIMIT + 1), '-fps_mode', 'passthrough',
                   '-threads', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']
        thumbs = subprocess.run(command, cwd=scratch, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                 check=True, timeout=120).stdout
        rows = metadata((Path(scratch) / 'stats.txt').read_text(encoding='utf-8'))
    if len(rows) > LIMIT + 1 or len(thumbs) != len(rows) * RECORD:
        raise ValueError('Thumbnail and signal frame counts differ')
    result = measurements(rows[:LIMIT])
    activity(result['frames'], thumbs)
    color = {k: v for k, v in stream.items() if k.startswith('color_')}
    return dict(format=fmt, bits=int(match[1] or 8), truncated=len(rows) > LIMIT,
                **color, **result)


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
    report = json.dumps(dict(videobench_signals=2, decks=decks),
                        allow_nan=False, separators=(',', ':'))
    if len(report) + 1 > 4 * 1024**2:
        parser.error('Report exceeds 4 MiB')
    print(report)


if __name__ == '__main__':
    main()
