#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline smoke test for framealign --vmaf and the paired FFmpeg build.

Run python3 -IB tests/quality/cli-vmaf.py [path/to/framealign] with ffmpeg
(libx264), ffprobe and ffmpeg-phalign on PATH. The CLI's FRAMEALIGN_PATCHED,
FRAMEALIGN_FFPROBE and FRAMEALIGN_VMAF_MODEL settings are inherited.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile

MODELS = dict(neg='vmaf_v0.6.1neg', v1='vmaf_v1.0.16_3d0h', legacy='vmaf_v0.6.1')
METRICS = ('neg', 'v1', 'legacy', 'psnr_y', 'psnr_cb', 'psnr_cr', 'float_ssim',
           'cambi', 'cambi_source', 'cambi_full_reference')


def samples(root):
    def encode(name, crf, filters, *source):
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', *source, '-vf', filters, '-an',
                        '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-threads', '2', '-crf', str(crf),
                        '-movflags', '+faststart', name], cwd=root, check=True, timeout=45)

    encode('reference.mp4', 13, 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
           '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24', '-frames:v', '16')
    encode('encode.mp4', 21, "select='not(eq(n,7))',setpts=N/(24*TB)", '-i', 'reference.mp4')
    encode('smaller.mp4', 21, 'scale=640:360', '-i', 'encode.mp4')
    encode('untagged.mp4', 21, 'setparams=color_trc=unknown', '-i', 'encode.mp4')


def validate(root, report):
    alignment = report['alignment']
    assert (alignment['reference_count'], alignment['candidate_count']) == (16, 15)
    pairs = alignment['pairs']
    assert [(r, c) for r, c, d in pairs] == [(i + int(i >= 7), i) for i in range(15)]
    assert all(type(n) is int and 0 <= n <= 64 for row in pairs for n in row)
    assert report['source_sha256'] == [hashlib.sha256((root / name).read_bytes()).hexdigest()
                                       for name in ('reference.mp4', 'encode.mp4')]
    assert report['models'] == MODELS and report['vmaf_alias'] == 'neg'
    frames, pooled = report['frames'], report['pooled_metrics']
    assert [f['frameNum'] for f in frames] == list(range(15))
    assert pooled['vmaf'] == pooled['neg']
    assert all(f['metrics']['vmaf'] == f['metrics']['neg'] for f in frames)
    for key in METRICS:
        values = [f['metrics'][key] for f in frames]
        assert all(type(v) in (int, float) and math.isfinite(v) for v in values), key
        # libvmaf serializes per-frame and pooled means separately to six places.
        assert math.isclose(pooled[key]['mean'], math.fsum(values) / len(values),
                            rel_tol=0, abs_tol=1.1e-6), key


def check(binary, root):
    samples(root)

    def score(name, out):
        return subprocess.run([binary, '--vmaf', '-o', out, 'reference.mp4', name],
                              cwd=root, capture_output=True, timeout=90)

    output = root / 'output.json'
    run = score('encode.mp4', output.name)
    assert run.returncode == 0, run.stderr[-1000:]
    original = output.read_bytes()
    validate(root, json.loads(original))

    # Nothing from a rejected run, including a partial report, may be published.
    before = set(root.iterdir())
    for candidate, dest in [('smaller.mp4', 'rejected.json'), ('untagged.mp4', 'rejected.json'),
                            ('encode.mp4', output.name)]:
        run = score(candidate, dest)
        assert run.returncode != 0, (candidate, dest)
        assert set(root.iterdir()) == before and output.read_bytes() == original, (candidate, dest)
    print('Passed 15/15 exact pairs, missing reference frame 7, SHA-256, three models, '
          'CAMBI, SSIM, PSNR, size and transfer rejection, and existing report preservation.')


if __name__ == '__main__':
    if not __debug__ or len(sys.argv) > 2:
        raise SystemExit('Run python3 -IB tests/quality/cli-vmaf.py [path/to/framealign]')
    program = sys.argv[1] if len(sys.argv) == 2 else os.environ.get('FRAMEALIGN_BIN', 'framealign')
    if os.sep in program:
        program = os.path.abspath(program)
    with tempfile.TemporaryDirectory(prefix='bench-vmaf-') as folder:
        check(program, Path(folder))
