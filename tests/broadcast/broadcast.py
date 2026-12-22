#!/usr/bin/env python3
"""Probe actual decoder, pair and pad results. All media are generated in a scratch directory."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess as sp
import tempfile


def run(*cmd, allow_failure=False, **kw):
    p = sp.run(cmd, text=True, capture_output=True, timeout=45, **kw)
    if p.returncode and not allow_failure:
        raise RuntimeError(p.stderr[-1500:])
    return p


def cases():
    for encoder, flags in [
        ('libx264', '-preset fast -crf 12'),
        ('libx265', '-preset fast -crf 12 -x265-params pools=none:frame-threads=1:log-level=error'),
    ]:
        for sampling in ('yuv422p', 'yuv444p'):
            deep = sampling + '10le'
            for left, right in [(sampling, sampling), (deep, deep), (deep, sampling)]:
                yield 'mp4', encoder, flags, '320x180', left, right
    yield 'mxf', 'mpeg2video', '-b:v 18M', '720x576', 'yuv422p', 'yuv422p'
    yield 'mxf', 'libx264', '-x264-params avcintra-class=100', '1280x720', 'yuv422p10le', 'yuv422p10le'
    yield 'mxf', 'dnxhd', '-b:v 90M', '1280x720', 'yuv422p10le', 'yuv422p10le'
    yield 'mov', 'prores_ks', '-profile:v 3', '320x180', 'yuv422p10le', 'yuv422p10le'


EXPECTED = [[i + 3, i] for i in range(22)]


def score(rows):
    return {'correct': len(set(map(tuple, rows)).intersection(map(tuple, EXPECTED))),
            'wrong': sum(r not in EXPECTED for r in rows), 'exact_map': rows == EXPECTED}


def cli(paths, decoder, regional):
    flags = ['--regional-recovery'] if regional else []
    p = run(args.cli, '--sadd', '--phash', 'mean64', *flags, *paths, allow_failure=True,
            env=dict(os.environ, FRAMEALIGN_FFMPEG=decoder))
    if p.returncode == 1:
        if 'regional' in p.stderr:
            return {'error': 'regional_input'}
        if 'no video frames were decoded' in p.stderr:
            return {'error': 'decode'}
        raise RuntimeError(p.stderr[-1000:])
    j = json.loads(p.stdout)
    return score([r[:2] for r in j['pairs']])


def bridge(paths, mode):
    inputs = [flag for path in paths for flag in ('-threads', '1', '-i', path)]
    p = run(args.bridge, '-nostdin', '-hide_banner', '-nostats', *inputs,
            '-filter_complex_threads', '1', '-filter_complex', f'[0:v][1:v]{mode}[a][b]',
            '-map', '[a]', '-map', '[b]', '-f', 'null', '-', allow_failure=True)
    if p.returncode:
        if re.search('decoder.*not found|no decoder|not enabled', p.stderr, re.I):
            return {'error': 'decode'}
        raise RuntimeError(p.stderr[-1000:])
    rows = [[int(a), int(b)] for a, b in re.findall(
        r'pair=\d+ reference=(\d+) candidate=(\d+)', p.stderr)]
    pads = re.findall(r'Video: wrapped_avframe, (\w+)', p.stderr)
    if len(pads) != 2:
        raise RuntimeError(p.stderr[-1000:])
    return dict(score(rows), pads=pads)


def trial(folder, ext, encoder, flags, size, left, right):
    paths = [folder / ('a.' + ext), folder / ('b.' + ext)]
    ff = [args.generator, '-v', 'error', '-nostdin', '-filter_threads', '1']
    # A contains 25 pictures. Decode A, discard exactly three, then encode B from the remaining 22.
    probe = []
    for i, (path, fmt) in enumerate(zip(paths, [left, right])):
        source = (['-threads', '1', '-i', paths[0], '-vf', 'trim=start_frame=3,setpts=PTS-STARTPTS']
                  if i else ['-f', 'lavfi', '-i', f'testsrc2=s={size}:r=25:d=1,format={fmt}'])
        run(*ff, *source, '-an', '-pix_fmt', fmt, '-c:v', encoder, '-threads', '2', *flags.split(), path)
        data = json.loads(run(args.probe, '-v', 'error', '-count_frames', '-select_streams', 'v:0',
                              '-show_entries', 'stream=codec_name,pix_fmt,profile,nb_read_frames',
                              '-of', 'json', path).stdout)['streams'][0]
        if data['pix_fmt'] != fmt or int(data['nb_read_frames']) != (22 if i else 25):
            raise RuntimeError(data)
        probe.append(data)
    row = {'container': ext, 'size': size, 'source': probe[0], 'candidate': probe[1],
           'cli_bundle': cli(paths, args.bridge, False),
           'cli_generator': cli(paths, args.generator, False),
           'cli_regional_bundle': cli(paths, args.bridge, True),
           'framealign': bridge(paths, 'framealign=regional_recovery=1'),
           'phalign': bridge(paths, 'phalign=sadd=1')}
    # Generate bounded analysis proxies only. Source frames stay untouched.
    proxies = [folder / 'a.mkv', folder / 'b.mkv']
    for path, proxy in zip(paths, proxies):
        run(*ff, '-threads', '1', '-i', path, '-vf', 'scale=out_range=tv,format=yuv420p',
            '-an', '-c:v', 'ffv1', '-threads', '1', proxy)
    row['cli_regional_proxy'] = cli(proxies, args.bridge, True)
    row['framealign_proxy'] = bridge(proxies, 'framealign=regional_recovery=1')
    return row


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('cli', help='path to the Rust framealign executable')
    parser.add_argument('bridge', help='path to the FFmpeg build with both alignment filters')
    parser.add_argument('--generator', default='ffmpeg', help='full FFmpeg with x264, x265 and broadcast codecs')
    parser.add_argument('--probe', default='ffprobe')
    args = parser.parse_args()
    report = {'versions': {k: run(v, '--version' if k == 'cli' else '-version').stdout.splitlines()[0]
                           for k, v in vars(args).items()}, 'expected_pairs_per_case': len(EXPECTED),
              'cases': []}
    for case in cases():
        with tempfile.TemporaryDirectory(dir='.') as tmp:
            report['cases'].append(trial(Path(tmp), *case))
    print(json.dumps(report, indent=2))
