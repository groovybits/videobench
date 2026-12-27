#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise a codec in a developer-selected FFmpeg build. Generated video only."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

if __package__:
    from . import loopback, av2
else:
    import loopback, av2

# Each approved output is a single local file. Codec names come from the build.
FORMATS = {'matroska': 'mkv', 'webm': 'webm', 'mp4': 'mp4', 'mov': 'mov',
           'mpegts': 'ts', 'nut': 'nut', 'avi': 'avi', 'ivf': 'ivf', 'mxf': 'mxf'}
SIZE, FRAMES, FPS = '320x192', 24, 24
RAW_SIZE = 320*192*3//2
RAW = ['-f', 'rawvideo', '-pixel_format', 'yuv420p', '-video_size', SIZE, '-framerate', str(FPS)]
IDENTIFIER = re.compile(r'[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,95}')


def run(binary, args, data=b'', timeout=30):
    return subprocess.run([binary, '-nostdin', '-hide_banner', '-v', 'error', '-xerror', *args],
                          input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=timeout, check=True).stdout


def inventory(binary):
    def video(flag):
        listing = run(binary, [flag]).decode(errors='replace')
        return sorted({fields[1] for row in listing.splitlines()
                       if len(fields := row.split()) >= 2 and fields[0].startswith('V')
                       and len(fields[0]) == 6 and IDENTIFIER.fullmatch(fields[1])})
    version = run(binary, ['-version']).decode(errors='replace').splitlines()
    return dict(version=version[0].split(' Copyright')[0],
                executable_sha256=sha256(Path(binary).read_bytes()).hexdigest(),
                encoders=video('-encoders'), decoders=video('-decoders'))


def check_video(args, writer, reader, report):
    out = args.out
    target = out / ('encoded.' + FORMATS[args.container])
    preview = out / 'preview.mp4'
    timings = report['elapsed_ms'] = {}

    def step(stage, binary, flags, data=b''):
        report['stage'] = stage
        start = time.monotonic()
        try:
            return run(binary, flags, data)
        finally:
            timings[stage] = round((time.monotonic()-start)*1000, 2)

    def decode(stage, binary, stream, decoder):
        return step(stage, binary, ['-protocol_whitelist', 'file', '-c:v', decoder,
                    '-i', str(stream), '-map', '0:v:0', '-an', '-sn', '-dn',
                    '-frames:v', str(FRAMES+1), '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p',
                    '-f', 'rawvideo', 'pipe:1'])

    report.update(encoder=args.encoder, decoder=args.decoder, container=args.container,
                  target_kbps=args.kbps, threads=2, requested_format=args.pixel_format,
                  experimental=args.experimental, input=dict(generator='testsrc2', size=SIZE,
                  frames=FRAMES, fps=FPS, pixel_format='yuv420p', audio=False))
    for role, name, available in [('encode', args.encoder, writer['encoders']),
                                   ('decode', args.decoder, reader['decoders'])]:
        if name is not None and name not in available:
            report.update(status='unavailable', stage=role, detail='Codec not registered for this role')
            return
    raw = step('generate', args.ffmpeg, ['-f', 'lavfi', '-i', f'testsrc2=s={SIZE}:r={FPS}',
               '-frames:v', str(FRAMES), '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1'])
    if len(raw) != FRAMES*RAW_SIZE:
        raise ValueError('Incorrect generated length')
    report['input']['sha256'] = sha256(raw).hexdigest()
    extra = ['-strict', 'experimental'] if args.experimental else []
    if args.kbps is not None:
        extra += ['-b:v', str(args.kbps)+'k']
    extra += ['-vf', 'scale=iw:ih,format='+args.pixel_format, '-pix_fmt', '+'+args.pixel_format]
    step('encode', args.ffmpeg, ['-n', *RAW, '-i', 'pipe:0', '-c:v', args.encoder, *extra,
         '-threads:v', '2', '-f', args.container, '-fs', '16777216', str(target)], raw)
    report['encoded'] = dict(file=target.name, size=target.stat().st_size,
                             sha256=sha256(target.read_bytes()).hexdigest())
    if not 0 < report['encoded']['size'] < 16777216:
        raise ValueError('Encoded output is empty or reached the safety limit')
    report['encoded']['file_kbps'] = round(target.stat().st_size * 8 * FPS / (1000 * FRAMES), 3)
    if not args.decoder:
        report.update(status='encoded', decode_tested=False)
        return
    decoded = decode('decode', args.reader, target, args.decoder)
    report['decoded'] = dict(bytes=len(decoded), sha256=sha256(decoded).hexdigest())
    if len(decoded) != FRAMES*RAW_SIZE:
        raise ValueError('Unexpected decoded length for an 8-bit 4:2:0 return')
    report['decoded']['normalized_frames'] = FRAMES
    report.update(stage='decode', status='passed')
    if not args.preview:
        return
    if 'libx264' not in reader['encoders'] or 'h264' not in reader['decoders']:
        report.update(stage='preview', status='unavailable', detail='H.264 preview unavailable in reader')
        return
    step('preview', args.reader, ['-n', *RAW, '-i', 'pipe:0', '-c:v', 'libx264', '-threads:v', '2',
         '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(preview)], decoded)
    returned = decode('preview-decode', args.reader, preview, 'h264')
    if len(returned) != len(raw):
        raise ValueError('Preview length changed')
    report['preview'] = dict(file=preview.name, frames=FRAMES, codec='H.264',
                             direct_playback_tested=False)


def binary(value):
    path = shutil.which(value)
    if not path:
        raise argparse.ArgumentTypeError('Choose an installed FFmpeg executable')
    return str(Path(path).resolve())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ffmpeg', default='ffmpeg', type=binary, help='Trusted local FFmpeg executable')
    parser.add_argument('--reader', type=binary, help='Optional second FFmpeg build for decoding')
    commands = parser.add_subparsers(dest='operation', required=True)
    commands.add_parser('list', help='Query registered video encoders and decoders without running them')
    video = commands.add_parser('video', help='Encode and decode one second of generated video')
    video.add_argument('--encoder', required=True)
    video.add_argument('--decoder', help='Omit for an encode-only experiment')
    video.add_argument('--kbps', type=int, help='Video bitrate target from 1 to 500000 kb/s')
    video.add_argument('--pixel-format', choices=['yuv420p','yuv420p10le','yuv422p10le','yuv444p10le'],
                       default='yuv420p', help='Requested encoder input. Generated source is 8-bit.')
    video.add_argument('--container', choices=FORMATS, default='matroska')
    video.add_argument('--out', required=True, type=Path, help='New directory for files and report')
    video.add_argument('--preview', action='store_true', help='Also make a separate H.264 MP4 for the player')
    video.add_argument('--experimental', action='store_true', help='Allow an experimental encoder')
    reference = commands.add_parser('av2', help='Exercise a local reference AVM build on six pictures')
    reference.add_argument('--avm', required=True, type=Path, help='Trusted directory with avmenc and avmdec')
    reference.add_argument('--out', required=True, type=Path, help='New directory for files and report')
    reference.add_argument('--qp', type=int, default=120)
    reference.add_argument('--check-order', action='store_true',
                           help='Use moving markers and test a reordered copy of the decode')
    reference.add_argument('--preview', action='store_true', help='Make a separate enlarged H.264 preview')
    check = commands.add_parser('loopback', help='Send a generated stream on this machine only')
    check.add_argument('protocol', choices=loopback.PROTOCOLS)
    args = parser.parse_args()
    args.reader = args.reader or args.ffmpeg
    report = dict(schema='videobench.media-lab.v1', operation=args.operation,
                  stage='inventory', status='failed')
    if args.operation == 'video':
        if args.kbps is not None and not 1 <= args.kbps <= 500000:
            parser.error('Bitrate must be between 1 and 500000 kb/s')
        if args.preview and not args.decoder:
            parser.error('A preview requires a decoder')
        if not all(IDENTIFIER.fullmatch(n) for n in (args.encoder, args.decoder) if n is not None):
            parser.error('Use an exact video codec name from list')
    if args.operation == 'av2' and not 0 <= args.qp <= 255:
        parser.error('Use AV2 QP between 0 and 255')
    if hasattr(args, 'out'):
        try:
            args.out.mkdir(mode=0o700)
        except OSError:
            parser.error('Choose a fresh, writable output directory')
    try:
        writer = inventory(args.ffmpeg)
        reader = writer if args.reader == args.ffmpeg else inventory(args.reader)
        if args.operation == 'list':
            report.update(status='listed', encoders=writer['encoders'], decoders=reader['decoders'],
                          local_protocol_tests=sorted(loopback.PROTOCOLS))
        for k, info in [('writer', writer), ('reader', reader)]:
            report[k] = {field:info[field] for field in ('version','executable_sha256')}
        if args.operation == 'video':
            check_video(args, writer, reader, report)
        if args.operation == 'av2':
            av2.exercise(args, report)
        if args.operation == 'loopback':
            report.update(stage='loopback', **loopback.run(args.ffmpeg, args.protocol))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        # Do not include developer paths, machine configuration or raw stderr in a shared report.
        report.update(status='failed', detail=type(error).__name__)
        if isinstance(error, subprocess.CalledProcessError):
            report['returncode'] = error.returncode
            print(error.stderr.decode(errors='replace')[-1000:], file=sys.stderr)
    text = json.dumps(report, indent=2, sort_keys=True)
    if hasattr(args, 'out'):
        with (args.out/'report.json').open('x') as stream:
            stream.write(text+'\n')
    print(text)
    return 0 if report['status'] in ('passed', 'listed', 'encoded') else 2 if report['status']=='unavailable' else 1


if __name__ == '__main__':
    sys.exit(main())
