# SPDX-License-Identifier: LGPL-2.1-or-later
"""Measure decoded source codes, then replay the accepted map on prepared YUV."""
from collections import Counter
from contextlib import contextmanager
from math import log10
import re
import subprocess
import sys
from threading import Timer
from time import monotonic

try:
    import numpy as np
except ImportError:
    np = None  # The CLI also works with a standard Python installation.


PLANES = ('y', 'cb', 'cr')
BLOCK = 131072  # samples per plane chunk, independent of movie length


def layout(fmt):
    match = re.fullmatch(r'yuvj?(420|422|444)p(10le)?', fmt)
    if not match:
        raise ValueError('Expected planar 8-bit or 10-bit YUV.')
    return int(match[1]), 10 if match[2] else 8


def sizes(shape, chroma):
    width, height = shape
    pixels = width * height
    c = pixels // {420: 4, 422: 2, 444: 1}[chroma]
    return pixels, c, c


@contextmanager
def decode(path, inputs, fmt, count, timeout, upsample=None):
    """Do not ask FFmpeg to infer range, depth or frame rate conversions."""
    args = ['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-filter_threads', '1',
            '-noauto_conversion_filters', '-noautorotate', *inputs, '-i', str(path),
            '-map', '0:v:0', '-an', '-sn', '-dn']
    chroma, depth = layout(fmt)
    if upsample is not None and upsample != chroma:
        if upsample not in (422, 444) or upsample < chroma:
            raise ValueError('Unexpected chroma conversion.')
        fmt = f'yuv{upsample}p' + ('10le' if depth == 10 else '')
        args += ['-vf', 'scale=iw:ih:flags=neighbor:in_range=tv:out_range=tv,format='+fmt]
    args += ['-fps_mode', 'passthrough', '-frames:v', str(count+1), '-threads:v', '1',
             '-c:v', 'rawvideo', '-pix_fmt', '+'+fmt, '-f', 'rawvideo', 'pipe:1']
    deadline = monotonic() + timeout
    with subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as process:
        timer = Timer(max(0, deadline-monotonic()), process.kill)
        timer.start()
        try:
            yield process.stdout
            if process.stdout.read(1) or process.wait():
                raise ValueError('Unexpected extra picture or decoder failure in plane measurement.')
        finally:
            timer.cancel()
            if process.poll() is None:
                process.kill()
            timer.join()
            if monotonic() >= deadline:
                raise ValueError('Plane measurement timed out.')


def blocks(total):
    for offset in range(0, total, BLOCK):
        yield min(BLOCK, total-offset)


def read(stream, n, depth):
    size = n * (1 if depth == 8 else 2)
    raw = stream.read(size)
    if len(raw) != size:
        raise ValueError('Incomplete decoded picture during plane measurement.')
    if np is not None:
        return np.frombuffer(raw, dtype='u1' if depth == 8 else '<u2')
    if depth == 8:
        return raw
    if sys.byteorder == 'little':
        return memoryview(raw).cast('H')
    from array import array
    words = array('H', raw)
    words.byteswap()
    return words


def describe(hist, depth, nominal):
    """Test two concrete 8-bit expansion conventions, never infer encoder history."""
    result = dict(samples=sum(hist.values()), minimum=min(hist), maximum=max(hist),
                  distinct=len(hist))
    if result['maximum'] >= (1 << depth):
        raise ValueError('Observed a code outside the declared bit depth.')
    if depth == 8:
        return dict(**result, evidence='8-bit input, prior precision unknown')
    residues = [0]*4
    changed = squared = 0
    for value, count in hist.items():
        residues[value % 4] += count
        # Compare to a hypothetical 10 -> 8 -> 10 conversion. Round to
        # nearest with half steps up. Saturate only at the storage endpoints.
        if nominal == 'limited':
            restored = min(255, (value+2)//4)*4
        else:
            eight = (value*255+511)//1023
            restored = (eight*1023+127)//255
        if restored != value:
            changed += count
            squared += count*(value-restored)**2
    return dict(**result, low_two_bits=residues, roundtrip_changed=changed, roundtrip_sse=squared,
                evidence='codes between 8-bit grid points' if changed else 'consistent with an 8-bit grid, inconclusive')


def measure(path, inputs, working, count, timeout):
    """One original decode covers all three planes, including borders and unpaired pictures."""
    fmt, nominal = working['format'], working['range']
    chroma, depth = layout(fmt)
    planes = sizes(working['source'], chroma)
    histograms = [Counter() for _ in PLANES]
    if np is not None:
        totals = np.zeros((3, 1 << depth), dtype=np.int64)
    with decode(path, inputs, fmt, count, timeout) as stream:
        for _ in range(count):
            for i, size in enumerate(planes):
                for n in blocks(size):
                    values = read(stream, n, depth)
                    if np is None:
                        histograms[i].update(values)
                    else:
                        bins = np.bincount(values, minlength=1 << depth)
                        if bins.size != 1 << depth:
                            raise ValueError('Observed a code outside the declared bit depth.')
                        totals[i] += bins
    if np is not None:
        histograms = [{k:int(n) for k,n in enumerate(row) if n} for row in totals]
    result = {p:describe(h, depth, nominal) for p,h in zip(PLANES, histograms)}
    unit = 1 << (depth-8)
    low, high = (16*unit, 235*unit) if nominal == 'limited' else (0, (1 << depth)-1)
    y = {k:result['y'][k] for k in ('samples', 'minimum', 'maximum')}
    y.update(below=sum(n for k,n in histograms[0].items() if k < low),
             above=sum(n for k,n in histograms[0].items() if k > high))
    rule = ('limited codes divided by 4 and restored by 4' if nominal == 'limited' else
            'full codes scaled by 255/1023 and restored by 1023/255')
    return y, dict(planes=result, depth=depth, chroma=chroma,
                   roundtrip=(rule + ', nearest ties up, clamp to storage limits') if depth == 10 else None)


def transitions(decks):
    """Only describe patterns in whole-source histograms, never assert a conversion chain."""
    left, right = (decks[k]['working']['source_precision'] for k in 'ab')
    evidence = {}
    for p in PLANES:
        a, b = left['planes'][p], right['planes'][p]
        if left['depth'] == 8:
            note = '8-bit reference, earlier loss unknown'
        elif min(a['distinct'], b['distinct']) <= 1 or a['roundtrip_changed'] == 0:
            note = 'inconclusive, insufficient source variation off the 8-bit grid'
        elif right['depth'] == 8:
            note = 'possible 10 to 8-bit loss'
        elif b['roundtrip_changed'] == 0:
            note = 'possible 10 to 8 to 10-bit loss'
        else:
            note = 'inconclusive, off-grid codes in both sources'
        evidence[p] = note
    return dict(planes=evidence, scope='Decoded files before preparation, including unmatched pictures. '
                'These patterns cannot establish conversion history. Compression and dithering can mask earlier loss.')


def error(a, b, shift_a, shift_b):
    if np is not None:
        # No 10-bit sample difference can overflow int32 on squaring.
        d = (a.astype(np.int32) << shift_a) - (b.astype(np.int32) << shift_b)
        return int(np.sum(d*d, dtype=np.int64))
    return sum(((x << shift_a) - (y << shift_b))**2 for x,y in zip(a,b))


def replay(paths, inputs, decks, pairs, timeout):
    """Compare the ordered pairs at full working resolution. Do not duplicate or fill gaps."""
    working = [decks[k]['working'] for k in 'ab']
    a, b = working
    if a['target'] != b['target'] or any(w['output_range'] != 'limited' for w in working):
        raise ValueError('Expected common picture dimensions and limited working range.')
    formats = [w['format'].replace('yuvj','yuv') for w in working]
    chroma, depth = map(max, zip(*(layout(f) for f in formats)))
    depths = [w['depth'] for w in working]
    peak = (1 << depth) - 1
    lengths = sizes(a['target'], chroma)
    counts = [len(decks[k]['pictures']) for k in 'ab']
    result = dict(target=a['target'], depth=depth, chroma=chroma, range='limited', peak=peak,
                  depth_rule='Keep higher depth. Shift limited 8-bit codes left two bits when paired with 10-bit.',
                  chroma_rule='Keep denser sampling. Nearest neighbor for subsampled planes only.',
                  rounding='No rounding or dithering during pair replay.',
                  pair_count=len(pairs), pair_order='alignment.pairs', planes=None)
    if not pairs:
        return result
    total = [0, 0, 0]
    cursor = [0, 0]

    def skip(side, stop):
        if type(stop) is not int or not cursor[side] <= stop <= counts[side]:
            raise ValueError('Invalid or reordered picture index during replay.')
        for n in blocks((stop-cursor[side])*sum(lengths)):
            read(streams[side], n, depths[side])
        cursor[side] = stop

    def source(i):
        return decode(paths[i], inputs[i], formats[i], counts[i], timeout, chroma)

    with source(0) as left, source(1) as right:
        streams = left, right
        for x, y, _ in pairs:
            skip(0, x)
            skip(1, y)
            for i, size in enumerate(lengths):
                for n in blocks(size):
                    total[i] += error(read(left, n, depths[0]), read(right, n, depths[1]),
                                      depth-depths[0], depth-depths[1])
            cursor[0] += 1
            cursor[1] += 1
        # Confirm even unmatched tails have the expected length.
        skip(0, counts[0])
        skip(1, counts[1])
    result['planes'] = {}
    for name, length, squared in zip(PLANES, lengths, total):
        samples = length * len(pairs)
        mse = squared / samples
        result['planes'][name] = dict(samples=samples, sse=squared, mse=mse, exact=squared == 0,
                                      psnr_db=10*log10(peak**2/mse) if squared else None)
    return result
