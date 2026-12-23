#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Encode an interval or a whole trusted local MP4/MOV for GroovyVideoBench.

python3 tools/encode-variants.py master.mp4 sweep --variant 18:medium:48 --variant 26:medium:48

Load the original in A, set the same analysis length and choose the VB files in B.
Video only. Default H.264, 8-bit 4:2:0. No HDR tone mapping. Keep the clips and manifest local.
"""
import argparse
from decimal import Decimal
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time
from typing import NamedTuple

VERSION = '1.5.0'
CODECS = {'libx264': 'h264', 'libx265': 'hevc'}
FORMATS = ('yuv420p', 'yuv420p10le', 'yuv422p', 'yuv422p10le', 'yuv444p', 'yuv444p10le')
MAX_PICTURES = 100_000  # FrameAlign's per-file limit.
MAX_SECONDS = 2_147_483_647
JOB_TIMEOUT = 3600
PRESETS = 'ultrafast superfast veryfast faster fast medium slow slower veryslow'.split()
# Force one demuxer, disallow external media references and network protocols.
INPUT = ['-f', 'mov', '-protocol_whitelist', 'file', '-enable_drefs', '0',
         '-use_absolute_path', '0', '-max_pixels', str(3840*2160), '-threads', '1']


def local_path(value):
    if re.match(r'^(?:[A-Za-z][A-Za-z0-9+.-]*:|//)', value):
        raise argparse.ArgumentTypeError('Use a filesystem path, never a URL or protocol.')
    return Path(value)


class Recipe(NamedTuple):
    crf: int | None
    preset: str
    max_gop: int | None
    max_b_frames: int | None
    bitrate_kbps: int | None
    codec: str
    pixel_format: str


def recipe(crf=None, preset=None, max_gop=None, max_b_frames=None, bitrate_kbps=None,
           codec='libx264', pixel_format='yuv420p'):
    if type(codec) is not str or codec not in CODECS or pixel_format not in FORMATS:
        raise argparse.ArgumentTypeError('Use libx264 or libx265 and a listed 8- or 10-bit YUV format.')
    if ((crf is None) == (bitrate_kbps is None) or
            (crf is not None and (type(crf) is not int or not 0 <= crf <= 51)) or
            (bitrate_kbps is not None and (type(bitrate_kbps) is not int or not 1 <= bitrate_kbps <= 1_000_000))):
        raise argparse.ArgumentTypeError('Select one rate control, CRF 0–51 or a target of 1–1,000,000 kb/s.')
    if (preset not in PRESETS or
            (max_gop is not None and (type(max_gop) is not int or not 1 <= max_gop <= 600)) or
            (max_b_frames is not None and (type(max_b_frames) is not int or not 0 <= max_b_frames <= 16))):
        raise argparse.ArgumentTypeError('Use a supported speed preset, optional maximum GOP 1–600 '
                                         'and optional maximum B-frames 0–16.')
    return Recipe(crf, preset, max_gop, max_b_frames, bitrate_kbps, codec, pixel_format)


def variant(spec):
    parts = spec.split(':')
    if len(parts) in (5, 6):
        # Empty GOP and B-frame fields keep the encoder defaults.
        codec = parts[4]
        fmt = parts[5] if len(parts) == 6 else 'yuv420p'
        spec = ':'.join(parts[:4]).rstrip(':')
    else:
        codec, fmt = 'libx264', 'yuv420p'
    match = re.fullmatch(r'([0-9]{1,2}|[0-9]{1,7}k):([a-z]+)(?::([0-9]{0,3})(?::([0-9]{1,2}))?)?', spec)
    if not match or (match[3] == '' and match[4] is None):
        raise argparse.ArgumentTypeError('Use 22:medium::0, 800k:fast or 22:fast:48:0:libx265:yuv422p10le.')
    target = match[1].endswith('k')
    return recipe(None if target else int(match[1]), match[2], int(match[3]) if match[3] else None,
                  int(match[4]) if match[4] else None, int(match[1][:-1]) if target else None, codec, fmt)


def run(program, *args, timeout=300):
    return subprocess.run([program, *args], stdin=subprocess.DEVNULL, capture_output=True,
                          check=True, timeout=timeout)


@lru_cache(maxsize=2)
def formats_for(codec):
    # Query the active installation once per encoder, including on dry runs.
    try:
        help_text = run('ffmpeg', '-hide_banner', '-h', 'encoder=' + codec).stdout
    except subprocess.CalledProcessError:
        help_text = b''
    match = re.search(rb'Supported pixel formats:[ \t]*([^\r\n]+)', help_text)
    if not match:
        raise argparse.ArgumentTypeError(f'FFmpeg could not list formats for {codec}. Check the installed encoder.')
    return match[1].decode('ascii').split()


def check_formats(specs, source=None):
    for item in specs:
        if item.pixel_format not in formats_for(item.codec):
            raise argparse.ArgumentTypeError(f'This {item.codec} build does not support {item.pixel_format}.')
        if source is None:
            continue
        w, h = source['width'], source['height']
        if ((item.pixel_format.startswith(('yuv420', 'yuv422')) and w % 2)
                or (item.pixel_format.startswith('yuv420') and h % 2)):
            raise argparse.ArgumentTypeError(f'{w}×{h} is incompatible with {item.pixel_format}. '
                                             'Choose a different format or resize the master explicitly.')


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


def validate_interval(start, seconds):
    if (type(start) is not int or not 0 <= start <= MAX_SECONDS or
            (seconds != 'end' and (type(seconds) is not int or not 1 <= seconds <= MAX_SECONDS))):
        raise argparse.ArgumentTypeError('Use whole seconds from zero for start and a positive length or "end".')


def window_filter(start, seconds, *, rebase=True):
    # Time zero is the first presented picture, even for a movie with an edit list.
    # Select [start, end) before resetting the selected pictures' clock.
    validate_interval(start, seconds)
    chain = 'setpts=PTS-STARTPTS'
    if start or seconds != 'end':
        chain += f',trim=start={start}'
        if seconds != 'end':
            chain += f':end={start + seconds}'
        if start and rebase:
            chain += ',setpts=PTS-STARTPTS'
    return chain


def measure(path, seconds, start=0, *, cache=None):
    # Cache only the clock and metadata. Keep this cache inside one batch.
    select = window_filter(start, seconds, rebase=False)
    sha = digest(path)
    key = (sha, tuple(INPUT), 'V:0', select)
    if cache is not None and key in cache:
        return cache[key]
    data = json.loads(run('ffprobe', '-v', 'error', *INPUT, '-select_streams', 'V:0',
                          '-show_entries', 'stream=codec_name,pix_fmt,width,height,time_base,'
                          'start_time,duration,nb_frames', '-of', 'json', str(path)).stdout)
    stream = data['streams'][0]
    # Decode through the same trim as the encoder. One integer per picture, with
    # one extra to detect overflow, even for late starts and variable frame rates.
    ticks = run('ffmpeg', '-nostdin', '-v', 'error', '-xerror', *INPUT, '-i', str(path),
                '-map', '0:V:0', '-vf', select, '-frames:v', str(MAX_PICTURES + 1),
                '-fps_mode', 'passthrough', '-enc_time_base', 'demux', '-c:v', 'wrapped_avframe',
                '-stats_mux_pre', 'pipe:1', '-stats_mux_pre_fmt', '{pts}', '-f', 'null', '-',
                timeout=JOB_TIMEOUT).stdout.splitlines()
    if not ticks:
        raise argparse.ArgumentTypeError('No pictures in this interval. Choose an earlier start.')
    if len(ticks) > MAX_PICTURES:
        raise argparse.ArgumentTypeError('More than 100,000 pictures. Choose a shorter interval.')
    num, den = map(int, stream['time_base'].split('/'))
    def us(t):
        return (t * num * 1_000_000 + den // 2) // den
    first = int(ticks[0])
    stamps = [us(int(t) - first) for t in ticks]
    if any(a >= b for a, b in zip(stamps, stamps[1:])):
        raise ValueError('Expected video with increasing presentation times.')
    info = dict(sha256=sha, bytes=path.stat().st_size, codec=stream['codec_name'],
                pixel_format=stream['pix_fmt'], width=stream['width'], height=stream['height'],
                time_base=stream['time_base'], duration_us=micros(stream['duration']),
                indexed_pictures=int(stream['nb_frames']) if 'nb_frames' in stream else None,
                first_pts_us=micros(stream.get('start_time', '0')), window_start_us=us(first),
                window_pictures=len(stamps), window_pts_us=stamps)
    if cache is not None:
        cache[key] = info
    return info


def local_movie(source):
    if source.is_symlink() or source.suffix.lower() not in ('.mp4', '.mov') or not source.is_file():
        raise ValueError('Expected one regular local MP4 or MOV.')
    source = source.resolve(strict=True)
    with source.open('rb') as handle:
        if handle.read(8)[4:] != b'ftyp':
            raise ValueError('Expected a self-contained movie with an initial ftyp box.')
    return source


def encode(source, directory, seconds, specs, *, start_seconds=0, byte_limit=None, measured=None):
    source = local_movie(source)
    if directory.exists() or directory.is_symlink():
        raise ValueError('Choose a new output directory.')
    check_formats(specs)
    before = signature(source)
    select = window_filter(start_seconds, seconds)
    manifest = dict(schema='videobench.variants.v1', tool_version=VERSION,
                    ffmpeg_version=run('ffmpeg', '-version').stdout.split()[2].decode('ascii'),
                    ffprobe_version=run('ffprobe', '-version').stdout.split()[2].decode('ascii'),
                    start_seconds=start_seconds, seconds=seconds, audio=False,
                    source=measured or measure(source, seconds, start_seconds), variants=[])
    check_formats(specs, manifest['source'])
    directory.mkdir(mode=0o700)
    for index, spec in enumerate(specs, 1):
        gop, b_frames = spec.max_gop, spec.max_b_frames
        rate_args = (['-b:v', f'{spec.bitrate_kbps}k'] if spec.bitrate_kbps is not None
                     else ['-crf', str(spec.crf)])
        rate_name = f'{spec.bitrate_kbps}k' if spec.bitrate_kbps is not None else f'crf{spec.crf}'
        label = f'VB{index:02d}'
        name = (f'{label}-{rate_name}-{spec.preset}' + (f'-g{gop}' if gop else '') +
                (f'-bf{b_frames}' if b_frames is not None else '') + '.mp4')
        output = directory.resolve() / name
        limit = byte_limit() if byte_limit else None
        start = time.monotonic()
        hevc = spec.codec == 'libx265'
        encoder_args = (['-x265-params', 'pools=none:frame-threads=1', '-tag:v', 'hvc1'] if hevc else [])
        argv = ['ffmpeg', '-nostdin', '-hide_banner', '-nostats', '-n', '-xerror',
                *INPUT, '-i', '{master}', '-map', '0:V:0', '-an', '-sn', '-dn',
                '-map_metadata', '-1', '-map_metadata:s:v', '-1', '-map_chapters', '-1',
                '-vf', select, '-fps_mode', 'passthrough',
                '-enc_time_base', 'demux', '-c:v', spec.codec, '-threads', '1', '-pix_fmt', spec.pixel_format,
                *encoder_args,
                *rate_args, '-preset', spec.preset, *(['-g', str(gop)] if gop else []),
                *(['-bf', str(b_frames)] if b_frames is not None else []),
                *(['-fs', str(limit)] if limit else []), '-movflags', '+faststart', '{variant}']
        paths = {'{master}': str(source), '{variant}': str(output)}
        result = run(*(paths.get(arg, arg) for arg in argv), timeout=JOB_TIMEOUT)
        if limit and output.stat().st_size >= limit:
            raise ValueError('Output exceeded its space budget.')
        elapsed = round(1000 * (time.monotonic() - start))
        version = re.search(rb'\[libx264 @ [^]]+\] 264 - core ([0-9]+(?: r[0-9]+ [a-fA-F0-9]+)?)', result.stderr)
        if hevc:
            version = re.search(rb'x265 \[info\]: HEVC encoder version ([-+.0-9a-zA-Z]+)', result.stderr)
        info = measure(output, 'end')
        if info['codec'] != CODECS[spec.codec] or info['pixel_format'] != spec.pixel_format:
            raise argparse.ArgumentTypeError('Encoded codec or pixel format differs from the recipe. '
                                             'Discard this incomplete run.')
        if signature(source) != before:
            raise ValueError('Source changed during encoding.')
        manifest['variants'].append(dict(id=label, file=name, encoder=spec.codec, encode_argv=argv,
            encoder_core=version[1].decode() if version else None,
            measured_file_kbps=round(info['bytes'] * 8000 / info['duration_us'], 3) if info['duration_us'] > 0 else None,
            elapsed_ms=elapsed, crf=spec.crf, bitrate_kbps=spec.bitrate_kbps, preset=spec.preset,
            max_gop=gop, max_b_frames=b_frames,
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
    parser.add_argument('--start-seconds', type=int, default=0, help='whole seconds from the first picture')
    parser.add_argument('--seconds', type=lambda s: s if s == 'end' else int(s), default=8,
                        help='positive whole seconds or end for the remainder, default 8')
    parser.add_argument('--variant', action='append', required=True, type=variant,
                        metavar='RATE:PRESET[:GOP[:BFRAMES[:CODEC[:PIXEL_FORMAT]]]]',
                        help='up to six encodes. Use 22:medium for CRF or 800k:medium for target kb/s. '
                             'For HEVC try 22:medium:::libx265:yuv420p10le')
    args = parser.parse_args()
    if len(args.variant) > 6:
        parser.error('Use one to six variants.')
    try:
        encode(args.source, args.new_directory, args.seconds, args.variant, start_seconds=args.start_seconds)
    except argparse.ArgumentTypeError as exc:
        parser.error(str(exc))
    except (OSError, ValueError, ArithmeticError, IndexError, KeyError, subprocess.SubprocessError):
        parser.error('Could not finish. Check local MP4/MOV, the requested FFmpeg encoder, FFprobe and a fresh directory. '
                     'Discard incomplete outputs.')


if __name__ == '__main__':
    main()
