#!/usr/bin/env python3
"""Check the Beta 8 SDR working formats with synthetic FFV1 clips in temporary storage."""
import argparse
from fractions import Fraction
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def executable(name):
    path = shutil.which(name)
    if not path:
        raise argparse.ArgumentTypeError(f'Cannot find executable {name}')
    return str(Path(path).absolute())


def check(args, folder):
    def run(*cmd, reject=None):
        p = subprocess.run(cmd, cwd=folder, capture_output=True, timeout=30,
                           env=dict(os.environ, FRAMEALIGN_FFMPEG=args.ffmpeg))
        error = p.stderr.decode(errors='replace')
        if reject:
            require(p.returncode > 0 and reject in error,
                    f'Expected rejection containing "{reject}". {error[-1200:]}')
        else:
            require(p.returncode == 0, f'{Path(cmd[0]).name} failed. {error[-1200:]}')
        return p.stdout

    def make(name, source, filters, levels='tv'):
        run(args.ffmpeg, '-v', 'error', '-nostdin', '-filter_threads', '1', *source,
            '-vf', filters, '-color_range', levels, '-colorspace', 'bt709',
            '-color_trc', 'bt709', '-color_primaries', 'bt709',
            '-c:v', 'ffv1', '-threads', '1', name)
        keys = 'width,height,pix_fmt,color_range,interlaced_frame,top_field_first,pts_time'
        return json.loads(run(args.ffprobe, '-v', 'error', '-select_streams', 'v:0',
                              '-show_entries', 'frame=' + keys, '-of', 'json', name))['frames']

    source = ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=0.5']
    # Exercise low bits rather than only left-shifting 8-bit values.
    high = make('high.mkv', source, "format=yuv420p10le,lutyuv=y='val+mod(val/4,4)'")
    raw = run(args.ffmpeg, '-v', 'error', '-nostdin', '-i', 'high.mkv',
              '-frames:v', '1', '-pix_fmt', 'yuv420p10le', '-f', 'rawvideo', '-')
    require({b & 3 for b in raw[:320 * 180 * 2:2]} == {0, 1, 2, 3}, 'Missing low luma bits')
    ref = make('ref.mkv', ['-i', 'high.mkv'], 'scale=iw:ih:out_range=tv,format=yuv420p')
    full = make('full.mkv', ['-i', 'ref.mkv'], 'scale=iw:ih:in_range=tv:out_range=pc', 'pc')
    small = make('small.mkv', ['-i', 'high.mkv'],
                 'scale=160:90:flags=area:in_range=tv:out_range=pc,format=yuv420p10le', 'pc')
    for frames, width, height, fmt, levels in (
        (high, 320, 180, 'yuv420p10le', 'tv'), (ref, 320, 180, 'yuv420p', 'tv'),
        (full, 320, 180, 'yuv420p', 'pc'), (small, 160, 90, 'yuv420p10le', 'pc'),
    ):
        require(len(frames) == 12 and all(
            (f['width'], f['height'], f['pix_fmt'], f['color_range']) ==
            (width, height, fmt, levels) for f in frames), 'Unexpected source format')

    def compare(candidate, *options):
        report = json.loads(run(args.framealign, '--sadd', *options, candidate, 'ref.mkv'))
        require([r[:2] for r in report['pairs']] == [[i, i] for i in range(12)],
                f'Unexpected source positions for {candidate}')
        return report

    mixed = compare('small.mkv', '--left-range', 'full', '--right-range', 'limited')
    require([mixed[k]['bit_depth'] for k in ('left_timing', 'right_timing')] == [10, 8],
            'CLI did not report source depths')
    tagged = compare('full.mkv')['sadd']['pairs']
    explicit = compare('full.mkv', '--left-range', 'full', '--right-range', 'limited')
    wrong = compare('full.mkv', '--left-range', 'limited')
    require(tagged == explicit['sadd']['pairs'] and
            [r[0] for r in tagged] != [r[0] for r in wrong['sadd']['pairs']],
            'Expected metadata and correct range declarations to agree and wrong Y to differ')
    print('PASS  CLI thumbnails across resolutions and 10/8 bits, explicit and embedded ranges')

    strict = [args.patched, '-hide_banner', '-nostdin', '-nostats', '-xerror',
              '-noauto_conversion_filters', '-filter_complex_threads', '1', '-i', 'ref.mkv']
    run(*strict, '-i', 'high.mkv', '-filter_complex', '[0:v][1:v]framealign[r][c]',
        '-map', '[r]', '-map', '[c]', '-f', 'null', '-', reject='do not have a common format')
    print('PASS  Strict framealign refuses implicit 10-bit reduction')
    # This scores the declared working pictures only. The profile is synthetic SDR.
    graph = ('[1:v]scale=320:180:flags=bicubic:in_range=pc:out_range=tv,format=yuv420p[d];'
             '[0:v][d]framealign=file_recovery=1:regional_recovery=1[r][c];'
             '[c][r]libvmaf=n_threads=1:log_fmt=json:log_path=quality.json[q]')
    run(*strict, '-i', 'small.mkv', '-filter_complex', graph, '-map', '[q]', '-f', 'null', '-')
    rows = json.loads((folder / 'quality.json').read_text())['frames']
    require([r['frameNum'] for r in rows] == list(range(12)) and
            all(math.isfinite(r['metrics']['vmaf']) for r in rows), 'Incomplete VMAF output')
    print('PASS  Explicit scale, full to limited and 10 to 8 bits, 12 regional VMAF rows')

    filters = {row.split()[1] for row in run(args.ffmpeg, '-hide_banner', '-filters')
               .decode().splitlines() if len(row.split()) > 1}
    if not {'tinterlace', 'bwdif'} <= filters:
        print('SKIP  Field checks require tinterlace and bwdif in stock FFmpeg')
        return
    for order, parity in [('top', 'tff'), ('bottom', 'bff')]:
        woven = make(parity + '.mkv', ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=50:d=0.4'],
                     'tinterlace=mode=interleave_' + order)
        require(len(woven) == 10 and all(f['interlaced_frame'] == 1 and
                f['top_field_first'] == int(order == 'top') and Fraction(f['pts_time']) == Fraction(i, 25)
                for i, f in enumerate(woven)), f'Unexpected {parity} input flags or cadence')
        bob = make(parity + '-progressive.mkv', ['-i', parity + '.mkv'],
                   f'bwdif=mode=send_field:parity={parity}:deint=interlaced')
        require(len(bob) == 20 and all(f['interlaced_frame'] == 0 and
                Fraction(f['pts_time']) == Fraction(i, 50) for i, f in enumerate(bob)),
                f'Unexpected {parity} output flags or cadence')
        print(f'PASS  Stock FFmpeg {parity.upper()} 10 interlaced frames at 25 fps to 20 at 50p')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for flag, default in [('ffmpeg', 'ffmpeg'), ('ffprobe', 'ffprobe'),
                          ('framealign', 'framealign'), ('patched', 'ffmpeg-phalign')]:
        parser.add_argument('--' + flag, type=executable, default=default,
                            help='Executable name or path (default: %(default)s)')
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='working-picture-') as tmp:
        check(options, Path(tmp))
