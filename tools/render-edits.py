#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Render an approved GroovyVideoBench EDL from the original local master.

python3 tools/render-edits.py master.mp4 --edl videobench-edits.csv cut.mov

Choose the exact master used for A. The numeric CSV contains no media identity.
Only continuous, zero-based progressive CFR H.264 SDR, optional aligned AAC/PCM.
Output is a new H.264 MOV with uncompressed sound when present.
"""
import argparse
from fractions import Fraction
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

HEADER = ('segment,source_a_in_us,source_a_out_exclusive_us,output_in_us,'
          'output_out_exclusive_us,seek_preview,overview,capture_warning,partial,truncated')
INPUT = ['-f', 'mov', '-protocol_whitelist', 'file', '-enable_drefs', '0', '-use_absolute_path', '0',
         '-max_pixels', '2073600', '-threads', '1']
LIMIT = 120_000_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def local(name):
    require(not re.match(r'^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|//)', name), 'Use local paths only.')
    return Path(name).absolute()


def identity(path, limit):
    require(not path.is_symlink() and path.is_file(), 'Choose a regular local file.')
    info = path.stat()
    require(0 < info.st_size <= limit, 'File outside the supported size limit.')
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def ranges(path):
    header, *lines = path.read_text('ascii').splitlines()
    require(header == HEADER and 1 <= len(lines) <= 64, 'Use the approved 1–64 segment EDL CSV.')
    cuts, cursor = [], 0
    for i, line in enumerate(lines, 1):
        require(re.fullmatch(r'(?:[0-9]{1,9},){5}[01](?:,[01]){4}', line), 'Invalid numeric EDL row.')
        index, start, end, offset, stop, seek, overview, warning, partial, truncated = map(int, line.split(','))
        require(not (seek or overview or warning or partial), 'Recheck A with a clean, complete comparison.')
        require(index == i and 0 <= start < end <= LIMIT and offset == cursor and
                stop == offset + end - start and stop <= LIMIT, 'Invalid source or output interval.')
        require(all(start >= hi or end <= lo for lo, hi in cuts), 'Overlapping source ranges.')
        # A truncated window is usable only when both edges are verified below.
        cursor = stop
        cuts.append((start, end))
    return cuts


def run(*args):
    result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=300)
    require(not result.returncode and not result.stderr, args[0] + ' failed to read or render the file cleanly.')
    return result.stdout


def inspect(path):
    def probe(fields):
        return json.loads(run('ffprobe', '-v', 'error', *INPUT, '-read_intervals', '%+#20000',
                              '-show_entries', fields, '-of', 'json', path))
    streams = probe('stream=codec_type,codec_name,width,height,pix_fmt,time_base,start_pts,duration_ts,'
                    'field_order,color_transfer,sample_aspect_ratio,nb_frames,sample_rate,channels:'
                    'stream_side_data=rotation:stream_disposition=attached_pic')['streams']
    video = [s for s in streams if s['codec_type'] == 'video']
    audio = [s for s in streams if s['codec_type'] == 'audio']
    require(len(video) == 1 and len(audio) <= 1 and len(streams) == 1 + len(audio),
            'Use one video and at most one audio track.')
    v = video[0]
    require(v['codec_name'] == 'h264' and v['pix_fmt'] == 'yuv420p' and v['field_order'] == 'progressive'
            and v.get('color_transfer') in (None, 'bt709', 'smpte170m', 'bt470bg')
            and v.get('sample_aspect_ratio', '1:1') == '1:1' and not v.get('side_data_list')
            and not v['disposition']['attached_pic'] and v['start_pts'] == 0,
            'Use unrotated progressive 8-bit H.264 SDR starting at zero.')
    count = int(v['nb_frames'])
    duration = v['duration_ts'] * Fraction(v['time_base'])
    require(0 < duration <= 120 and 0 < count <= 7200 and 1 <= count/duration <= 60,
            'Use up to 120 seconds and 60 fps.')
    step = Fraction(v['duration_ts'], count)
    rate = channels = 0
    if audio:
        a = audio[0]
        rate, channels = int(a['sample_rate']), a['channels']
        require(a['codec_name'] in ('aac', 'pcm_s16le') and rate in (44100, 48000)
                and channels in (1, 2) and Fraction(a['time_base']) == Fraction(1, rate)
                and a['start_pts'] == 0 and a['duration_ts'] == rate * duration,
                'Audio must be aligned mono or stereo AAC or PCM at 44.1 or 48 kHz.')
    pictures = samples = 0
    frames = probe('frame=media_type,pts,duration,nb_samples,width,height,pix_fmt,interlaced_frame:frame_side_data=')
    for f in frames['frames']:
        if f['media_type'] == 'video':
            require(f['pts'] == pictures * step and f['duration'] == step and not f['interlaced_frame'] and
                    all(f[k] == v[k] for k in ('width', 'height', 'pix_fmt')), 'Uncertain picture clock or format.')
            pictures += 1
        else:
            require(f['pts'] == samples and f['duration'] == f['nb_samples'], 'Discontinuous audio.')
            samples += f['nb_samples']
    require(pictures == count and samples == duration * rate, 'Incomplete video or audio clock.')
    return count, count/duration, rate, channels, v['width'], v['height']


def render(master, edl, output):
    require(master.suffix.lower() in ('.mov', '.mp4') and output.suffix.lower() == '.mov',
            'Choose a local MP4/MOV master and new .mov output.')
    require(not output.exists() and not output.is_symlink(), 'Output already exists.')
    def inputs():
        return identity(master, 512 << 20), identity(edl, 16384)
    original = inputs()
    cuts = ranges(edl)
    count, fps, rate, channels, width, height = inspect(master)
    # Separate decoder inputs let FFmpeg trim reordered segments without
    # buffering an entire master in a split filter. Bound aggregate decoder cost.
    require(len(cuts)*width*height <= 64*1280*720, 'Use fewer segments at this resolution.')
    ticks = {round(i*1_000_000/fps): i for i in range(count+1)}
    command = ['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n', '-filter_complex_threads', '1']
    parts, total, cursor = [], 0, 0
    for i, (start, end) in enumerate(cuts):
        require(start in ticks and end in ticks, 'A cut is outside the master or between pictures.')
        lo, hi = ticks[start], ticks[end]
        command.extend([*INPUT, '-i', master])
        parts.append(f'[{i}:v]trim=start_frame={lo}:end_frame={hi},setpts=PTS-STARTPTS[v{i}]')
        if rate:
            x, y = lo*rate/fps, hi*rate/fps
            require(x.denominator == y.denominator == 1, 'Choose cuts on exact audio sample boundaries.')
            parts.append(f'[{i}:a]atrim=start_sample={x}:end_sample={y},asetpts=PTS-STARTPTS[a{i}]')
        total += hi-lo
        cursor += end-start
        require(round(total*1_000_000/fps) == cursor, 'Output clock rounding would change a splice.')
    n = len(cuts)
    parts.append(''.join(f'[v{i}]' for i in range(n)) +
                 f'concat=n={n}:v=1:a=0,settb=1/{fps.numerator},setpts=N*{fps.denominator}[v]')
    if rate:
        parts.append(''.join(f'[a{i}]' for i in range(n)) + f'concat=n={n}:v=0:a=1,asetpts=N/SR/TB[a]')
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        temp = Path(folder) / 'render.mov'
        run(*command, '-filter_complex', ';'.join(parts), '-map', '[v]',
            *(['-map', '[a]', '-c:a', 'pcm_s16le'] if rate else []),
            '-map_metadata', '-1', '-map_chapters', '-1', '-c:v', 'libx264', '-crf', '16',
            '-threads:v', '1', '-r:v', str(fps), '-fps_mode', 'cfr', '-fs', str(512 << 20), temp)
        require(inspect(temp) == (total, fps, rate, channels, width, height), 'Output clock mismatch.')
        require(inputs() == original, 'An input changed during rendering.')
        os.link(temp, output)  # Atomic publication without replacing a racing destination.
    print(f'Rendered {n} segment{"s" if n > 1 else ""}, {total} pictures, {cursor} µs.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('master')
    parser.add_argument('--edl', required=True, help='Approved numeric CSV for this exact master')
    parser.add_argument('output')
    args = parser.parse_args()
    try:
        render(local(args.master), local(args.edl), local(args.output))
    except (ValueError, OSError, KeyError, TypeError, ZeroDivisionError, subprocess.TimeoutExpired) as error:
        parser.error(str(error) if isinstance(error, ValueError) else 'Unsupported media or local file error.')
