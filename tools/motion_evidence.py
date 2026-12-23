# SPDX-License-Identifier: LGPL-2.1-or-later
"""Read-only moving edge observations at verified working-plane pair indices.

A is the moving reference. Sample the same small stencil in A and B, never search
for a match or synthesize a picture. Report only the middle of each triplet.
"""
from bisect import bisect_left
from collections import deque
from fractions import Fraction


def _grid(width, height, pad):
    """Stagger probes within grid cells so thin edges can hit different rows."""
    left, top, right, bottom = pad
    w, h = width-left-right, height-top-bottom
    cols, rows = max(0, min(w, 24)), max(0, min(h, 16))
    sites, pixels = [], set()
    for row in range(rows):
        for col in range(cols):
            x = left + (col*rows + (row*7) % rows)*w//(cols*rows)
            y = top + (row*cols + (col*11) % cols)*h//(cols*rows)
            p = y*width+x
            neighbors = []
            for d in (1, 2, 4, 8):
                if x+d < width-right:
                    neighbors.append(p+d)
                if y+d < height-bottom:
                    neighbors.append(p+d*width)
            if neighbors:
                sites.append((p, neighbors))
                pixels.add(p)
                pixels.update(neighbors)
    # A narrow moving edge can fall between all the grid points. Two rows
    # and two columns, each capped at 1024 samples, provide a fallback.
    lines = []
    for length, span, step, cross in ((w, h, 1, width), (h, w, width, 1)):
        if length <= 192 or span < 3:
            continue
        for n in (1, 2):
            start = top*width + left + n*span//3*cross
            line = [start+x*step for x in range(0, length, (length+1023)//1024)]
            pixels.update(line)
            lines.append(line)
    offsets = sorted(pixels)
    index = {p:i for i,p in enumerate(offsets)}
    grid = [(index[p], [index[q] for q in near]) for p, near in sites]
    return offsets, grid, [[index[p] for p in line] for line in lines]


def _time(picture):
    if isinstance(picture, dict):
        value = picture.get('presentation_seconds')
        if isinstance(value, (str, Fraction)) or type(value) is int:
            try:
                return Fraction(value)
            except (ValueError, ZeroDivisionError):
                pass
    return None


def _edge(a0, a1, a2, b0, b1, b2, i, j):
    """Site i changed first. Site j follows one step later in the same direction."""
    # Codes are on the limited 10-bit grid. Equal 8-bit samples shift left two.
    step = a1[i]-a1[j]
    strength = abs(step)
    if strength < 32*4:
        return None
    if max(abs(a0[i]-a1[j]), abs(a0[j]-a1[j]), abs(a2[i]-a1[i]), abs(a2[j]-a1[i])) > 8*4:
        return None
    # Reject a large pre-existing mismatch on the outer, settled samples.
    if max(abs(b0[j]-a0[j]), abs(b2[i]-a2[i])) > 12*4:
        return None
    sign = 1 if step > 0 else -1
    late = (a1[i]-b1[i])*sign
    early = (b1[j]-a1[j])*sign
    follow = (a2[j]-b2[j])*sign
    threshold = max(6*4, strength//10)
    # Symmetric inward changes weaken contrast on both sides of the edge.
    # A lag needs a directional residual at two successive edge positions,
    # with little change ahead and recovery behind. Exclude whole-frame lag.
    if (min(late, early) >= threshold and max(late, early) <= 2*min(late, early)
            and late+early <= strength):
        return 'D'
    if (min(late, follow) >= threshold and 3*max(late, follow) <= 2*strength
            and max(late, follow) <= 2*min(late, follow)
            and 3*max(abs(early), abs(b0[i]-a0[i]), abs(b2[i]-a2[i])) <= late):
        return 'T'
    return '.'


class Motion:
    """One begin, one or more Y blocks via feed, then end for each accepted pair."""
    def __init__(self, decks):
        self.pictures = [decks[k]['pictures'] for k in 'ab']
        working = [decks[k]['working'] for k in 'ab']
        width, height = working[0]['target']
        self.size = width*height
        self.shifts = [10-w['depth'] for w in working]
        pad = [max(x) for x in zip(*(w.get('pad', [0]*4) for w in working))]
        self.offsets, self.sites, self.lines = _grid(width, height, pad)
        self.window = deque(maxlen=3)
        self.trace = bytearray()
        self.samples = self.detail = self.trail = 0

    def begin(self, x, y):
        times = [_time(deck[i]) for deck, i in zip(self.pictures, (x, y))]
        self.block = 0
        self.current = ((x, y), times, [], [])

    def feed(self, a, b):
        if len(a) != len(b) or self.block + len(a) > self.size:
            raise ValueError('Unexpected working luma block length.')
        stop = self.block + len(a)
        first = bisect_left(self.offsets, self.block)
        last = bisect_left(self.offsets, stop, first)
        if first < last and None not in self.current[1]:
            offsets = self.offsets[first:last]
            for values, shift, out in zip((a, b), self.shifts, self.current[2:]):
                out.extend(int(values[p-self.block]) << shift for p in offsets)
        self.block = stop

    def end(self):
        if self.block != self.size:
            raise ValueError('Incomplete working luma for motion review.')
        self.window.append(self.current)
        self.trace.append(ord('-'))
        if len(self.window) == 3:
            self.trace[-2] = ord(self._center())
            self.window.popleft()  # leave space for the next pair before sampling it

    def _center(self):
        previous, center, following = self.window
        steps = []
        for first, last in ((previous, center), (center, following)):
            if any(y != x+1 for x, y in zip(first[0], last[0])):
                return 'g'
            if None in first[1] or None in last[1]:
                return 't'
            steps.extend(y-x for x, y in zip(first[1], last[1]))
        if min(steps) <= 0 or max(steps) > Fraction(1, 10) or 100*max(steps) > 105*min(steps):
            return 't'
        for first, last in ((previous, center), (center, following)):
            for a, b in zip(first[2:], last[2:]):
                if 4*sum(abs(a[p]-b[p]) >= 24*4 for p,_ in self.sites) > len(self.sites):
                    return 'c'
        a0, a1, a2 = previous[2], center[2], following[2]
        seen = detail = trail = 0
        for p, neighbors in self.sites:
            changed = abs(a1[p]-a0[p]) >= 24*4
            if not changed and abs(a2[p]-a1[p]) < 24*4:
                continue
            for q in neighbors:
                i, j = (p, q) if changed else (q, p)
                flag = _edge(a0, a1, a2, previous[3], center[3], following[3], i, j)
                if flag is not None:
                    seen += 1
                    detail += flag == 'D'
                    trail += flag == 'T'
                    break  # count each probe at most once
        if seen < 2:
            # Do not mix overlapping grid and line votes. Count at most one
            # crossing per line, abstaining on conflicting edges.
            seen = detail = trail = 0
            for line in self.lines:
                votes = set()
                for p, q in zip(line, line[1:]):
                    if abs(a1[p]-a1[q]) < 32*4:
                        continue
                    i, j = (p, q) if abs(a1[p]-a0[p]) >= 24*4 else (q, p)
                    flag = _edge(a0, a1, a2, previous[3], center[3], following[3], i, j)
                    if flag is not None:
                        votes.add(flag)
                if len(votes) == 1:
                    seen += 1
                    detail += 'D' in votes
                    trail += 'T' in votes
            if seen < 2:
                return '?'
        self.samples += seen
        self.detail += detail
        self.trail += trail
        minimum = max(2, (seen+2)//3)
        return '.DT*'[(detail >= minimum) + 2*(trail >= minimum)]

    def finish(self):
        marks = self.trace.decode('ascii')
        return dict(index='One character per alignment.pairs entry. Inspect the middle pair of each triplet.',
                    trace=marks, legend={'-':'endpoint', 'g':'nonadjacent pairs', 't':'unusable timing',
                    'c':'widespread change', '?':'insufficient moving edges', '.':'no supported flag',
                    'D':'added edge contrast loss', 'T':'persistent trailing residual', '*':'both'},
                    evaluated=sum(marks.count(k) for k in '.DT*'),
                    detail_loss=marks.count('D')+marks.count('*'), trailing=marks.count('T')+marks.count('*'),
                    probes=dict(evaluated=self.samples, detail_loss=self.detail, trailing=self.trail),
                    scope='Sparse working Y, B relative to A, excluding padding. At least two probes and one '
                          'third of eligible probes must agree. Sparse samples can miss changes. '
                          'Observations do not establish cause, picture identity or a quality score.')
