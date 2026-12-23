#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generate short local Beta 12 picture checks. The only persistent output is stdout."""
import argparse
from fractions import Fraction
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

LAB = Path(__file__).resolve().parents[2]/'tools/framealign-lab'
FF = ['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-filter_threads', '1', '-threads', '1']
EXPECTED = [[i+2, i] for i in range(6)]
# Coded size, rate, pixel aspect, sampling and depth, expected square-pixel grid.
LOSSLESS = [
    ('720x480', '30000/1001', '8/9', 'yuv420p', [640,480]),
    ('720x576', '25', '16/15', 'yuv422p', [768,576]),
    ('704x480', '30000/1001', '10/11', 'yuv444p', [640,480]),
    ('704x576', '25', '12/11', 'yuv444p10le', [768,576]),
    ('1280x720', '50', '1', 'yuv422p10le', [1280,720]),
    ('1920x1080', '30000/1001', '1', 'yuv420p10le', [1920,1080]),
]
MXF = [
    ('720x576', 'yuv422p', 'mpeg2video', ['-b:v', '18M']),
    ('1280x720', 'yuv422p10le', 'libx264', ['-x264-params', 'avcintra-class=100']),
    ('1280x720', 'yuv422p10le', 'dnxhd', ['-b:v', '90M']),
]


def require(condition, detail):
    if not condition:
        raise RuntimeError(detail)


def run(*args, decoder=None, reject=None):
    env = dict(os.environ, FRAMEALIGN_FFMPEG=decoder) if decoder else None
    p = subprocess.run(args, stdin=subprocess.DEVNULL, text=True, capture_output=True, timeout=60, env=env)
    if reject:
        require(p.returncode == 2 and reject in p.stderr, (reject, p.returncode, p.stderr[-800:]))
        return
    if decoder and p.returncode == 1 and 'no video frames were decoded' in p.stderr:
        return None
    require(p.returncode == 0, (args[0], p.returncode, p.stderr[-800:]))
    return p.stdout


def stream(path):
    keys = 'width,height,pix_fmt,avg_frame_rate,sample_aspect_ratio,color_range,color_space,color_transfer'
    return json.loads(run('ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                          'stream='+keys, '-of', 'json', path))['streams'][0]


def compare(root, options, size, rate, sar, fmt, target, encoder='ffv1', flags=()):
    mxf = encoder != 'ffv1'
    ext = '.mxf' if mxf else '.nut'
    paths = [root/('a'+ext), root/('b'+ext)]
    # Preserve the generated samples. NUT can discard color metadata, so
    # request no implicit matrix conversion on the second encode.
    encode = ['-pix_fmt', '+'+fmt, '-c:v', encoder, '-threads:v', '1', *flags]
    tags = ',setparams=range=tv:colorspace=bt709:color_trc=bt709:color_primaries=bt709'
    run(*FF, '-f', 'lavfi', '-i', f'testsrc2=s={size}:r={rate},format={fmt}',
        '-vf', 'setsar='+sar+tags, '-frames:v', '8', *encode, paths[0])
    run(*FF, '-i', paths[0], '-vf', 'trim=start_frame=2,setpts=PTS-STARTPTS'+tags, *encode, paths[1])
    for path in paths:
        meta = stream(path)
        require(f"{meta['width']}x{meta['height']}" == size and meta['pix_fmt'] == fmt, meta)
        require(Fraction(meta['avg_frame_rate']) == Fraction(rate), meta)
        require(Fraction(meta['sample_aspect_ratio'].replace(':', '/')) == Fraction(sar), meta)

    out = root/'run'
    run(sys.executable, '-IB', LAB, '--compare', '--picture', 'reference', '--range-a', 'limited',
        '--range-b', 'limited', '--out', out, *paths)
    result = json.loads((out/'results.json').read_bytes())
    require([p[:2] for p in result['alignment']['pairs']] == EXPECTED, result['alignment']['pairs'])
    require((result['coverage']['left_count'], result['coverage']['right_count']) == (8, 6), 'Picture counts')
    metrics = result['picture_metrics']
    require(metrics['target'] == target and metrics['pair_count'] == 6, metrics['target'])
    require(metrics['depth'] == (10 if '10le' in fmt else 8) and metrics['chroma'] == int(fmt[3:6]), fmt)
    exact = all(p['exact'] for p in metrics['planes'].values())
    require(mxf or exact, 'Unexpected loss between two identical FFV1 extracts')
    print('LAB', encoder, size, rate, sar, fmt, 'to', target, '6/6', 'exact planes' if exact else 'lossy')
    if mxf:
        for detector in ('ffmpeg', options.bundled_decoder):
            if not detector:
                continue
            decoder = shutil.which(detector)
            require(decoder, 'Missing decoder executable '+detector)
            raw = run('framealign', '--sadd', '--phash', 'mean64', *paths, decoder=decoder)
            if raw is None and detector != 'ffmpeg':
                print('DIRECT', encoder, Path(decoder).name, 'no decoded frames')
                continue
            require(raw and [p[:2] for p in json.loads(raw)['pairs']] == EXPECTED, 'Direct map mismatch')
            print('DIRECT', encoder, Path(decoder).name, '6/6')
    elif fmt == 'yuv420p':
        renamed = root/'wrong.mxf'
        paths[0].rename(renamed)
        reject(root, renamed, 'single-video MXF')


def reject(root, path, error):
    out = root/'unsafe'
    run(sys.executable, '-IB', LAB, '--compare', '--dry-run', '--picture', 'reference',
        '--range-a', 'limited', '--range-b', 'limited', '--out', out, path, path, reject=error)
    require(not out.exists(), 'Rejected input left an output')


def limits(root):
    odd = root/'odd.nut'
    run(*FF, '-f', 'lavfi', '-i', 'testsrc=s=321x181:r=25,format=yuv444p', '-frames:v', '2',
        '-c:v', 'ffv1', '-threads:v', '1', odd)
    info = stream(odd)
    require((info['width'], info['height']) == (321,181), info)
    reject(root, odd, 'even source dimensions')
    for matrix, transfer in [('bt709','smpte2084'), ('bt709','arib-std-b67'), ('smpte170m','bt709')]:
        path = root/(transfer+'.mp4')
        run(*FF, '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25,format=yuv420p10le',
            '-vf', f'setparams=range=tv:colorspace={matrix}:color_trc={transfer}:color_primaries=bt709',
            '-frames:v', '2', '-c:v', 'libx264', '-threads:v', '1', '-pix_fmt', '+', path)
        info = stream(path)
        require(info['color_space'] == matrix and info['color_transfer'] == transfer, info)
        reject(root, path, 'PQ and HLG' if matrix == 'bt709' else 'non-BT.709 matrix')
    print('REJECT odd 321x181, tagged PQ, HLG and SMPTE 170M matrix')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundled-decoder', help='Optional FFmpeg build as external decoder for direct MXF')
    args = parser.parse_args()
    for binary in ('framealign', 'ffmpeg', 'ffprobe', args.bundled_decoder):
        if binary:
            print(run(binary, '--version' if binary == 'framealign' else '-version').splitlines()[0])
    for size, fmt, encoder, flags in MXF:
        with tempfile.TemporaryDirectory() as temp:
            compare(Path(temp), args, size, '25', '1', fmt, list(map(int, size.split('x'))), encoder, flags)
    for case in LOSSLESS:
        with tempfile.TemporaryDirectory() as temp:
            compare(Path(temp), args, *case)
    with tempfile.TemporaryDirectory() as temp:
        limits(Path(temp))
    print('PASS 54/54 expected pairs with two-picture reference heads, including three MXF cases')
