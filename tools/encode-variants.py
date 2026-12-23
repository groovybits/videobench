#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Encode the first few seconds of a trusted local MP4/MOV for GroovyVideoBench.

python3 tools/encode-variants.py master.mp4 sweep --variant 18:medium:48 --variant 26:medium:48

Load the original in A, set the same analysis length and choose the VB files in B.
Video only, 8-bit 4:2:0. No HDR tone mapping. Keep the clips and manifest local.
"""
import argparse
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time

VERSION = '1.2.0'
PRESETS = 'ultrafast superfast veryfast faster fast medium slow slower veryslow'.split()
# Force one demuxer, disallow external media references and network protocols.
INPUT = ['-f', 'mov', '-protocol_whitelist', 'file', '-enable_drefs', '0',
         '-use_absolute_path', '0', '-max_pixels', str(3840*2160), '-threads', '1']


def local_path(value):
    if re.match(r'^(?:[A-Za-z][A-Za-z0-9+.-]*:|//)', value):
        raise argparse.ArgumentTypeError('Use a filesystem path, never a URL or protocol.')
    return Path(value)


def recipe(crf, preset, max_gop=None, max_b_frames=None):
    if (type(crf) is not int or not 0 <= crf <= 51 or preset not in PRESETS or
            (max_gop is not None and (type(max_gop) is not int or not 1 <= max_gop <= 600)) or
            (max_b_frames is not None and (type(max_b_frames) is not int or not 0 <= max_b_frames <= 16))):
        raise argparse.ArgumentTypeError('Use CRF 0–51, an x264 preset, optional maximum GOP 1–600 '
                                         'and optional maximum B-frames 0–16.')
    return crf, preset, max_gop, max_b_frames


def variant(spec):
    match = re.fullmatch(r'([0-9]{1,2}):([a-z]+)(?::([0-9]{0,3})(?::([0-9]{1,2}))?)?', spec)
    if not match or (match[3] == '' and match[4] is None):
        raise argparse.ArgumentTypeError('Use CRF:PRESET[:GOP[:BFRAMES]], for example 22:medium::0.')
    return recipe(int(match[1]), match[2], int(match[3]) if match[3] else None,
                  int(match[4]) if match[4] else None)


def run(program, *args):
    return subprocess.run([program, *args], stdin=subprocess.DEVNULL, capture_output=True,
                          check=True, timeout=300)


def signature(path):
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024*1024), b''):
            result.update(block)
    return result.hexdigest()


def micros(seconds):
    return int(Decimal(seconds) * 1000000)


def measure(path, seconds):
    # Allow for reordered frames at the endpoint, then select by presentation
    # time. Keep the full-file metadata distinct from the observed window.
    data = json.loads(run('ffprobe', '-v', 'error', *INPUT, '-select_streams', 'V:0',
                          '-read_intervals', f'%+{seconds+1}', '-show_entries',
                          'stream=codec_name,pix_fmt,width,height,time_base,duration,nb_frames:'
                          'frame=best_effort_timestamp_time', '-of', 'json', str(path)).stdout)
    stream = data['streams'][0]
    times = [micros(f['best_effort_timestamp_time']) for f in data['frames']]
    if not times or any(a >= b for a, b in zip(times, times[1:])):
        raise ValueError('Expected video with increasing presentation times.')
    stamps = [t - times[0] for t in times if t - times[0] < seconds * 1000000]
    return dict(sha256=digest(path), bytes=path.stat().st_size, codec=stream['codec_name'],
                pixel_format=stream['pix_fmt'], width=stream['width'], height=stream['height'],
                time_base=stream['time_base'], duration_us=micros(stream['duration']),
                indexed_pictures=int(stream['nb_frames']) if 'nb_frames' in stream else None,
                first_pts_us=times[0], window_pictures=len(stamps), window_pts_us=stamps)


def local_movie(source):
    if source.is_symlink() or source.suffix.lower() not in ('.mp4', '.mov') or not source.is_file():
        raise ValueError('Expected one regular local MP4 or MOV.')
    source = source.resolve(strict=True)
    with source.open('rb') as handle:
        if handle.read(8)[4:] != b'ftyp':
            raise ValueError('Expected a self-contained movie with an initial ftyp box.')
    return source


def encode(source, directory, seconds, specs, *, byte_limit=None):
    source = local_movie(source)
    if directory.exists() or directory.is_symlink():
        raise ValueError('Choose a new output directory.')
    before = signature(source)
    manifest = dict(schema='videobench.variants.v1', tool_version=VERSION,
                    ffmpeg_version=run('ffmpeg', '-version').stdout.split()[2].decode('ascii'),
                    ffprobe_version=run('ffprobe', '-version').stdout.split()[2].decode('ascii'),
                    seconds=seconds, audio=False, source=measure(source, seconds), variants=[])
    directory.mkdir(mode=0o700)
    for index, (crf, preset, gop, b_frames) in enumerate(specs, 1):
        label = f'VB{index:02d}'
        name = (f'{label}-crf{crf}-{preset}' + (f'-g{gop}' if gop else '') +
                (f'-bf{b_frames}' if b_frames is not None else '') + '.mp4')
        output = directory.resolve() / name
        limit = byte_limit() if byte_limit else None
        start = time.monotonic()
        argv = ['ffmpeg', '-nostdin', '-hide_banner', '-nostats', '-n', '-xerror',
                *INPUT, '-i', '{master}', '-map', '0:V:0', '-an', '-sn', '-dn',
                '-map_metadata', '-1', '-map_metadata:s:v', '-1', '-map_chapters', '-1',
                '-vf', 'setpts=PTS-STARTPTS', '-t', str(seconds), '-fps_mode', 'passthrough',
                '-enc_time_base', 'demux', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p',
                '-crf', str(crf), '-preset', preset, *(['-g', str(gop)] if gop else []),
                *(['-bf', str(b_frames)] if b_frames is not None else []),
                *(['-fs', str(limit)] if limit else []), '-movflags', '+faststart', '{variant}']
        paths = {'{master}': str(source), '{variant}': str(output)}
        result = run(*(paths.get(arg, arg) for arg in argv))
        if limit and output.stat().st_size >= limit:
            raise ValueError('Output exceeded its space budget.')
        elapsed = round(1000 * (time.monotonic() - start))
        version = re.search(rb'\[libx264 @ [^]]+\] 264 - core ([0-9]+(?: r[0-9]+ [a-fA-F0-9]+)?)', result.stderr)
        info = measure(output, seconds)
        if signature(source) != before:
            raise ValueError('Source changed during encoding.')
        manifest['variants'].append(dict(id=label, file=name, encoder='libx264', encode_argv=argv,
            encoder_core=version[1].decode() if version else None,
            crf=crf, preset=preset, max_gop=gop, max_b_frames=b_frames, elapsed_ms=elapsed,
            same_window_pts=info['window_pts_us'] == manifest['source']['window_pts_us'], **info))
        print(label, info['window_pictures'], 'pictures,', info['bytes'], 'bytes')
    # Publish the manifest only when every variant has been read back.
    with (directory / 'manifest.json').open('x', encoding='utf-8') as dest:
        json.dump(manifest, dest, indent=2, allow_nan=False)
        dest.write('\n')
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--version', action='version', version=VERSION)
    parser.add_argument('source', type=local_path)
    parser.add_argument('new_directory', type=local_path)
    parser.add_argument('--seconds', type=int, default=8, help='1–30 seconds, default 8')
    parser.add_argument('--variant', action='append', required=True, type=variant,
                        metavar='CRF:PRESET[:GOP[:BFRAMES]]',
                        help='repeat up to six times. Use 22:medium::0 for automatic GOP and no B-frames')
    args = parser.parse_args()
    if not 1 <= args.seconds <= 30 or len(args.variant) > 6:
        parser.error('Use 1–30 seconds and one to six variants.')
    try:
        encode(args.source, args.new_directory, args.seconds, args.variant)
    except (OSError, ValueError, ArithmeticError, IndexError, KeyError, subprocess.SubprocessError):
        parser.error('Could not finish. Check local MP4/MOV, FFmpeg with libx264, FFprobe and a fresh directory. '
                     'Discard incomplete outputs.')


if __name__ == '__main__':
    main()
