# SPDX-License-Identifier: LGPL-2.1-or-later
"""Measure decoded source codes, then replay the accepted map on prepared YUV."""
from collections import Counter
from contextlib import contextmanager
import importlib.util
from math import log10
from pathlib import Path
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


def restore(value, nominal):
    """10 -> 8 -> 10, nearest with ties up. Clamp only at storage endpoints."""
    if nominal == 'limited':
        return min(255, (value+2)//4)*4
    eight = (value*255+511)//1023
    return (eight*1023+127)//255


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
        restored = restore(value, nominal)
        if restored != value:
            changed += count
            squared += count*(value-restored)**2
    return dict(**result, low_two_bits=residues, roundtrip_changed=changed, roundtrip_sse=squared,
                evidence='codes between 8-bit grid points' if changed else 'consistent with an 8-bit grid, inconclusive')


class SeamProbe:
    """Look for repeated two-axis luma jumps on the original 8-pixel grid.

    Each 32x32 sample needs two seams per axis. Each seam needs support on
    three lines, relative to immediate interior detail on both sides. This
    rejects an isolated contour, one-directional stripes and smooth slopes.
    A natural grid can still produce the same pattern as an encoder.
    """
    def __init__(self, shape, bounds):
        def origins(size, cap):
            tiles = size//32
            n = min(tiles, cap)
            return [32*((2*i+1)*tiles//(2*n)) for i in range(n)]

        width, height = shape
        self.x, self.y = origins(width, 8), origins(height, 6)
        self.hits = [0]*(len(self.x)*len(self.y))
        self.grades = bytearray()
        self.affected = []
        self.thresholds = [(k*(bounds[1]-bounds[0])+218)//219 for k in (3, 8, 16)]
        # Cache a sparse gather plan across decoder chunks. At most 4,608
        # samples are stored for a picture, including the interior controls.
        plan = {}
        position = 0
        for y in self.y:
            for x in self.x:
                for start, extent, step, across in ((x,width,1,width), (y,height,width,1)):
                    # The fourth seam probes a tile border to include 16-pixel
                    # spacing. A single 32-wide tile has no such neighbor.
                    last = 32 if start+34 <= extent else (0 if start else None)
                    for seam in (8, 16, 24, last):
                        for line in (5, 14, 27):
                            for delta in (-2, -1, 0, 1):
                                pixel = (y*width+x+line*across+(seam+delta)*step) if seam is not None else 0
                                chunk, offset = divmod(pixel, BLOCK)
                                dest, src = plan.setdefault(chunk, ([], []))
                                dest.append(position)
                                src.append(offset)
                                position += 1
        if np is None:
            self.picks = {k:list(zip(*v)) for k,v in plan.items()}
            self.values = [0]*position
        else:
            self.picks = {k:(np.array(a), np.array(b)) for k,(a,b) in plan.items()}
            self.values = np.empty(position, dtype=np.int32)

    def feed(self, chunk, values):
        selection = self.picks.get(chunk)
        if selection is None:
            return
        if np is None:
            for dest, src in selection:
                self.values[dest] = values[src]
        else:
            dest, src = selection
            self.values[dest] = values[src]

    def strengths(self):
        if np is not None:
            a, b, c, d = self.values.reshape(len(self.hits), 2, 4, 3, 4).transpose(4,0,1,2,3)
            jumps = abs(c-b) - 2*np.maximum(abs(b-a), abs(d-c))
            seams = jumps.min(axis=3)
            return np.sort(seams, axis=2)[:,:, -2].min(axis=1).tolist()
        values = iter(self.values)
        def seam():
            jumps = []
            for _ in range(3):
                a, b, c, d = next(values), next(values), next(values), next(values)
                jumps.append(abs(c-b) - 2*max(abs(b-a), abs(d-c)))
            return min(jumps)
        def axis():
            return sorted(seam() for _ in range(4))[-2]
        return [min(axis(), axis()) for _ in self.hits]

    def end(self):
        if not self.hits:
            return
        affected = 0
        scores = self.strengths()
        for i, score in enumerate(scores):
            if score >= self.thresholds[0]:
                self.hits[i] += 1
                affected += 1
        peak = max(scores)
        self.grades.append(b'.123'[sum(peak >= k for k in self.thresholds)])
        self.affected.append(affected)

    def report(self):
        return dict(method='8-pixel luma seam proxy, separate from FFmpeg blockdetect. '
                           'Repeated natural grids can also trigger this measure.',
                    units='Peak tile grade per original picture. Seam jump minus twice the larger '
                          'adjacent interior jump. Two seams per axis, three lines each.',
                    thresholds=self.thresholds, grades=self.grades.decode('ascii'),
                    legend={'.':'below threshold', '1':'low', '2':'medium', '3':'high'},
                    area='Divide affected_tiles by sampled_tiles for an estimated fraction. '
                         '32x32 probes in coded pixels. Zero sampled tiles means unavailable.',
                    sampled_tiles=len(self.hits), affected_tiles=self.affected,
                    x=self.x, y=self.y, hits_row_major=self.hits)


def measure(path, inputs, working, count, timeout):
    """One original decode covers all three planes, including borders and unpaired pictures."""
    fmt, nominal = working['format'], working['range']
    chroma, depth = layout(fmt)
    planes = sizes(working['source'], chroma)
    # One character per source picture per trace, even for alternating states.
    # Do not retain frame pixels or per-frame histograms. A field pair still
    # points to a single original picture and shares its evidence.
    unit = 1 << (depth-8)
    limits = [(16*unit, (235 if i == 0 else 240)*unit) if nominal == 'limited'
              else (0, (1 << depth)-1) for i in range(3)]
    seams = SeamProbe(working['source'], limits[0])
    levels = [bytearray() for _ in PLANES]
    precision = [bytearray() for _ in PLANES]
    off_grid = {k for k in range(1024) if k != restore(k, nominal)} if depth == 10 else set()
    if np is None:
        histograms = [Counter() for _ in PLANES]
    else:
        totals = np.zeros((3, 1 << depth), dtype=np.int64)
        mask = np.array([k in off_grid for k in range(1 << depth)], dtype=bool)
    with decode(path, inputs, fmt, count, timeout) as stream:
        for _ in range(count):
            for i, size in enumerate(planes):
                hist = Counter() if np is None else np.zeros(1 << depth, dtype=np.int64)
                for chunk, n in enumerate(blocks(size)):
                    values = read(stream, n, depth)
                    if i == 0:
                        seams.feed(chunk, values)
                    if np is None:
                        hist.update(values)
                    else:
                        bins = np.bincount(values, minlength=1 << depth)
                        if bins.size != 1 << depth:
                            raise ValueError('Observed a code outside the declared bit depth.')
                        hist += bins
                if i == 0:
                    seams.end()
                if np is None:
                    histograms[i].update(hist)
                    lo, hi = min(hist), max(hist)
                    off = not off_grid.isdisjoint(hist)
                else:
                    totals[i] += hist
                    codes = np.flatnonzero(hist)
                    lo, hi = int(codes[0]), int(codes[-1])
                    off = depth == 10 and mask[codes].any()
                low, high = limits[i]
                levels[i].append(b'.<>!'[(lo < low) + 2*(hi > high)])
                if lo == hi:
                    flag = 'F'
                elif depth == 8:
                    flag = '8'
                else:
                    flag = '+' if off else 'G'
                precision[i].append(ord(flag))
    if np is not None:
        histograms = [{k:int(n) for k,n in enumerate(row) if n} for row in totals]
    result = {p:describe(h, depth, nominal) for p,h in zip(PLANES, histograms)}
    timeline = dict(blockiness=seams.report(),
                    index='One character per original picture. Use scan.<deck>.pictures[output].source '
                          'and source_pts with source_time_base. Includes unmatched pictures before preparation.',
                    levels={'.':'within nominal range', '<':'below', '>':'above', '!':'below and above'},
                    precision={'F':'flat, inconclusive', '8':'varied 8-bit', 'G':'varied 10-bit on 8-bit grid',
                               '+':'varied 10-bit with off-grid codes'}, planes={})
    for i, p in enumerate(PLANES):
        low, high = limits[i]
        h = histograms[i]
        timeline['planes'][p] = dict(bounds=[low, high], levels=levels[i].decode('ascii'),
                                     precision=precision[i].decode('ascii'),
                                     below=sum(n for k,n in h.items() if k < low),
                                     above=sum(n for k,n in h.items() if k > high))
    y = {k:result['y'][k] for k in ('samples', 'minimum', 'maximum')}
    y.update({k:timeline['planes']['y'][k] for k in ('below', 'above')})
    rule = ('limited codes divided by 4 and restored by 4' if nominal == 'limited' else
            'full codes scaled by 255/1023 and restored by 1023/255')
    return y, dict(planes=result, depth=depth, chroma=chroma, timeline=timeline,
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


def source_events(decks, pairs):
    """Join original source evidence to the accepted map without filling gaps."""
    timelines = [decks[k]['working']['source_precision']['timeline'] for k in 'ab']
    traces = [t['planes'] for t in timelines]
    pictures = [decks[k]['pictures'] for k in 'ab']
    events = dict(index='One character per alignment.pairs entry. Join each output to its original '
                        'source picture. Fields share evidence. No conclusions about unpaired pictures.',
                  levels={'.':'neither', 'A':'A only', 'B':'B only', '=':'both'},
                  precision={'?':'inconclusive', 'D':'possible 10 to 8-bit loss',
                             'G':'possible 10 to 8 to 10-bit loss'},
                  scope='Level flags indicate presence per plane. Severity and location may differ. '
                        'A grid pattern cannot establish conversion history.', planes={})
    if all(t.get('blockiness', {}).get('sampled_tiles') for t in timelines):
        a, b = (t['blockiness']['grades'] for t in timelines)
        events['blockiness'] = ''.join(
            '.AB='[(a[pictures[0][x]['source']] != '.') + 2*(b[pictures[1][y]['source']] != '.')]
            for x, y, _ in pairs)
    loss = {('+', '8'): 'D', ('+', 'G'): 'G'}
    for p in PLANES:
        a, b = (t[p] for t in traces)
        below, above, precision = bytearray(), bytearray(), bytearray()
        for x, y, _ in pairs:
            i, j = pictures[0][x]['source'], pictures[1][y]['source']
            la, lb = a['levels'][i], b['levels'][j]
            below.append(b'.AB='[(la in '<!') + 2*(lb in '<!')])
            above.append(b'.AB='[(la in '>!') + 2*(lb in '>!')])
            pa, pb = a['precision'][i], b['precision'][j]
            precision.append(ord(loss.get((pa, pb), '?')))
        events['planes'][p] = dict(below=below.decode('ascii'), above=above.decode('ascii'),
                                   precision=precision.decode('ascii'))
    return events


def error(a, b, shift_a, shift_b):
    if np is not None:
        # No 10-bit sample difference can overflow int32 on squaring.
        d = (a.astype(np.int32) << shift_a) - (b.astype(np.int32) << shift_b)
        return int(np.sum(d*d, dtype=np.int64))
    return sum(((x << shift_a) - (y << shift_b))**2 for x,y in zip(a,b))


def motion_probe(decks):
    """Older installations can run without the optional sibling module."""
    path = Path(__file__).resolve().with_name('motion_evidence.py')
    if not path.is_file():
        return None
    spec = importlib.util.spec_from_file_location('motion_evidence', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.Motion(decks)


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
    motion = motion_probe(decks)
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
            if motion is not None:
                motion.begin(x, y)
            for i, size in enumerate(lengths):
                for n in blocks(size):
                    va, vb = read(left, n, depths[0]), read(right, n, depths[1])
                    total[i] += error(va, vb, depth-depths[0], depth-depths[1])
                    if motion is not None and i == 0:
                        motion.feed(va, vb)
            if motion is not None:
                motion.end()
            cursor[0] += 1
            cursor[1] += 1
        # Confirm even unmatched tails have the expected length.
        skip(0, counts[0])
        skip(1, counts[1])
    if motion is not None:
        result['motion'] = motion.finish()
    if all('timeline' in w.get('source_precision', {}) for w in working):
        result['source_events'] = source_events(decks, pairs)
    result['planes'] = {}
    for name, length, squared in zip(PLANES, lengths, total):
        samples = length * len(pairs)
        mse = squared / samples
        result['planes'][name] = dict(samples=samples, sse=squared, mse=mse, exact=squared == 0,
                                      psnr_db=10*log10(peak**2/mse) if squared else None)
    return result
