# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generate stereo timing marks and check a Save B levels CSV against decoded PCM."""
import argparse
from array import array
import csv
import json
import math
from pathlib import Path
import subprocess
import sys
import wave

RATE = 48000
SECONDS = 6
SHORT = {'Short64.mp4': 3072, 'Short65.mp4': 3120}
NAMES = ('Linear.mov', 'Pulse.mp4', 'Quiet.mp4', *SHORT)
FIELDS = ['channel', 'bin_start_s', 'bin_end_s', 'min', 'max', 'rms_linear']
# Half-open intervals in milliseconds. The last marks continue to the end.
MARKS = (
    [(0, 94), (583, 716), (1561, 1675), (2840, 2993), (3715, 3776),
     (3917, 4030), (4509, 4664), (5327, 5403), (5870, 6000)],
    [(33, 117), (335, 417), (1024, 1217), (2111, 2193), (3260, 3400),
     (3826, 3908), (4263, 4364), (4983, 5132), (5730, 5808), (5932, 6000)],
)


def generate(folder):
    folder.mkdir(mode=0o700)
    samples = array('h', [0]) * (SECONDS * RATE * 2)
    for channel, marks in enumerate(MARKS):
        for start, end in marks:
            for i in range(48 * start, 48 * end):
                ramp = min(1, (i - 48 * start) / 96, (48 * end - i) / 96)
                phase = math.tau * (880, 1100)[channel] * i / RATE
                samples[2 * i + channel] = round(10000 * ramp * math.sin(phase))
    with wave.open(str(folder / 'markers.wav'), 'wb') as stream:
        stream.setparams((2, 2, RATE, 0, 'NONE', ''))
        stream.writeframes(samples.tobytes())

    def encode(*args):
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-filter_threads', '1', *args],
                       cwd=folder, check=True, timeout=60)

    encode('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=6', '-i', 'markers.wav',
           '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-crf', '22', '-g', '30',
           '-pix_fmt', 'yuv420p', '-threads:v', '2', '-c:a', 'pcm_s16le',
           '-metadata:s:a:0', 'language=eng', 'Linear.mov')
    for name, audio in [('Pulse.mp4', []), ('Quiet.mp4', ['-af', 'volume=0'])]:
        encode('-i', 'Linear.mov', '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', *audio,
               '-c:a', 'aac', '-threads:a', '1', '-b:a', '192k', '-metadata:s:a:0', 'language=eng', name)
    # The audio ends before picture three. One extra millisecond starts a new AAC packet.
    encode('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=0.75', '-an',
           '-c:v', 'libx264', '-threads:v', '2', '-crf', '21', '-preset', 'veryfast', 'video.mp4')
    for name, frames in SHORT.items():
        tone = ('aevalsrc=0.29*sin(2*PI*880*t)|0.29*sin(2*PI*1100*t):s=48000:d=1,'
                f'atrim=end_sample={frames}')
        encode('-i', 'video.mp4', '-f', 'lavfi', '-i', tone, '-map', '0:v', '-map', '1:a',
               '-c:v', 'copy', '-c:a', 'aac', '-threads:a', '1', '-b:a', '192k',
               '-metadata:s:a:0', 'language=spa', '-movie_timescale', str(RATE), name)
    for name in NAMES:
        decode(folder / name)
        print('Verified marker source', name)


def rms(data):
    return math.sqrt(sum(x * x for x in data) / len(data))


def decode(movie):
    if movie.name not in NAMES or not movie.is_file():
        raise ValueError('Choose one of the generated movies')
    frames = SHORT.get(movie.name, SECONDS * RATE)
    if movie.name in SHORT:
        # A full AAC decoder block can extend past the actual presentation end.
        probe = json.loads(subprocess.check_output([
            'ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov',
            '-select_streams', 'a', '-show_entries', 'stream=time_base,start_pts,duration_ts,channels',
            '-of', 'json', str(movie.resolve())], timeout=30))
        track, = probe.get('streams', [])
        if (track.get('time_base'), track.get('start_pts'), track.get('duration_ts'),
                track.get('channels')) != (f'1/{RATE}', 0, frames, 2):
            raise ValueError(f'Expected {frames} presented stereo frames starting at zero')
    raw = subprocess.check_output([
        'ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-protocol_whitelist', 'file',
        '-f', 'mov', '-i', str(movie.resolve()), '-map', '0:a:0', '-t', str(frames / RATE),
        '-ar', str(RATE), '-ac', '2', '-f', 'f32le', '-'], timeout=30)
    data = array('f', raw)
    if len(data) != frames * 2 or not all(map(math.isfinite, data)):
        raise ValueError(f'Expected {frames} stereo frames')
    if movie.name in SHORT:
        # Check each millisecond, then pad the picture's silent remainder.
        block = 2 * RATE // 1000
        for side in (0, 1):
            if any(rms(data[i + side:i + block:2]) < 0.08 for i in range(0, len(data), block)):
                raise ValueError('Expected a continuous stereo burst at the start')
        data.extend(array('f', [0]) * (2 * (RATE * 3 // 4 - frames)))
        return data[::2], data[1::2]
    channels = data[::2], data[1::2]
    for side, signal in enumerate(channels):
        gates = [] if movie.name == 'Quiet.mp4' else MARKS[side]
        # Ignore the 2 ms ramps and codec transients near each edge.
        for t in range(0, SECONDS * 1000, 10):
            if any(t - 4 < edge < t + 14 for mark in gates for edge in mark):
                continue
            active = any(a <= t < b for a, b in gates)
            if (rms(signal[48 * t:48 * (t + 10)]) > 0.08) != active:
                raise ValueError(f'{movie.name} channel {side + 1} unexpected source at {t} ms')
    return channels


def check(channels, path, quiet):
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f)
        if next(reader, []) != FIELDS:
            raise ValueError('Expected the Save B levels header')
        rows = list(reader)
    if len(rows) != 320:
        raise ValueError('Expected 160 bins per channel')

    duration = len(channels[0]) / RATE
    errors = []
    step = None
    min_width, max_width = (0.003, 0.005) if duration < 1 else (0.033, 0.039)
    grid = []
    for side, signal in enumerate(channels):
        previous = 0
        for index, row in enumerate(rows[160 * side:160 * (side + 1)]):
            channel, a, b, low, high, level = map(float, row)
            if not all(map(math.isfinite, (a, b, low, high, level))) or low > high or level < 0:
                raise ValueError('Invalid level or time')
            if step is None:
                step = b - a
            if (channel != side + 1 or a != previous or not min_width <= b - a <= max_width
                    or b > duration or (b < duration and abs(b - a - step) > 1.1e-6)):
                raise ValueError('Unexpected channel or noncontiguous time bins')
            if side == 0:
                grid.append((a, b))
            elif (a, b) != grid[index]:
                raise ValueError('Channel clocks differ')
            previous = b
            expected = rms(signal[round(a * RATE):round(b * RATE)])
            # Allow small decoder and resampler differences at marker edges.
            if level > max(abs(low), abs(high)) + 1e-6 or level + 1e-6 < max(low, -high):
                raise ValueError('RMS is inconsistent with the reported extrema')
            if abs(level - expected) > 0.01 or (quiet and (low != 0 or high != 0 or level != 0)):
                errors.append(f'channel {side + 1} [{a:.6f}, {b:.6f}) s '
                              f'CSV RMS {level:.6f}, decoded {expected:.6f}')
        if previous != duration:
            raise ValueError(f'Expected the final bin to end at {duration:g} seconds')
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    cmds = parser.add_subparsers(dest='command', required=True)
    cmds.add_parser('generate').add_argument('new_folder', type=Path)
    verify = cmds.add_parser('check')
    verify.add_argument('movie', type=Path)
    verify.add_argument('levels', type=Path)
    args = parser.parse_args()
    if sys.byteorder != 'little':
        parser.error('This check requires little-endian PCM')
    try:
        if args.command == 'generate':
            generate(args.new_folder)
            return 0
        errors = check(decode(args.movie), args.levels, args.movie.name == 'Quiet.mp4')
    except (OSError, ValueError, csv.Error, subprocess.SubprocessError) as err:
        parser.error(str(err))
    if errors:
        print(f'FAIL {len(errors)} of 320 bins differ')
        print(*errors[:3], sep='\n')
        print('Last difference', errors[-1])
        return 1
    print('PASS Both channels agree with the decoded marker levels')
    return 0


if __name__ == '__main__':
    sys.exit(main())
