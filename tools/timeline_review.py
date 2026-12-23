# SPDX-License-Identifier: LGPL-2.1-or-later
"""Read-only timestamp review alongside a verified FrameAlign comparison.

All times are rational seconds. Subtract b_offset from B to express it on A's
clock. Only the original alignment.pairs may feed quality measurements.
"""
from bisect import bisect_right
from collections import Counter
from fractions import Fraction
import re


def _seconds(value):
    if isinstance(value, Fraction) or type(value) is int:
        return Fraction(value)
    if isinstance(value, str) and len(value) <= 80 and re.fullmatch(r'[+-]?[0-9]+(?:/[1-9][0-9]*|\.[0-9]+)?', value):
        return Fraction(value)
    raise ValueError('Use exact seconds, for example 0.02 or 1/50.')


def output_durations(recipe, frames):
    """Call after scan.plan while original FFprobe frame records are available."""
    clock = _seconds(recipe['source_time_base'])
    counts = Counter(p['source'] for p in recipe['pictures'])
    if clock <= 0 or set(counts) != set(range(len(frames))) or any(n not in (1, 2) for n in counts.values()):
        raise ValueError('Check the field map and source time base.')
    values = []
    for p in recipe['pictures']:
        i = p['source']
        ticks = frames[i].get('duration')
        values.append(str(ticks * clock / counts[i]) if type(ticks) is int and ticks > 0 else None)
    return values


def repeat_flags(frames):
    """Retain decoder flags as evidence without inferring telecine or pixel identity."""
    return [dict(source=i, repeat_pict=f['repeat_pict']) for i, f in enumerate(frames)
            if f.get('repeat_pict')]


class _Clock:
    def __init__(self, deck, durations, offset, repeats):
        self.times = times = [_seconds(p['presentation_seconds']) - offset for p in deck['pictures']]
        steps = [b - a for a, b in zip(times, times[1:])]
        if not times or any(step <= 0 for step in steps):
            raise ValueError('Review requires increasing picture times.')
        tick = _seconds(deck['source_time_base'])
        if tick <= 0:
            raise ValueError('Source time base must be positive.')
        self.origin = times[0] + offset
        self.repeats = repeats
        if durations is None:
            durations = [None] * len(times)
        if len(durations) != len(times):
            raise ValueError('Need one duration per output picture.')
        self.ends, self.holes, self.overlaps, self.residuals = [], [], [], []
        for i, (time, length) in enumerate(zip(times, durations)):
            end = None if length is None else time + _seconds(length)
            if end is not None and end <= time:
                raise ValueError('Picture duration must be positive or unknown.')
            if end is not None and i < len(steps):
                following = times[i + 1]
                # Preserve even a one-tick timing residual. It can reflect
                # quantization at 59.94 Hz on a 90 kHz clock. Keep that
                # uncertainty separate from a missing display interval.
                if end != following and abs(end-following) <= min(tick, steps[i]/100):
                    self.residuals.append(dict(after=i, end_minus_next=str(end-following)))
                    end = min(end, following)
                elif end < following:
                    self.holes.append(dict(after=i, start=str(end), end=str(following)))
                elif end > following:
                    self.overlaps.append(i)
                    end = following  # a later picture replaces the earlier one
            self.ends.append(end)
        # Group near-identical spacings to tolerate one tick of PTS rounding.
        # A declared hole interrupts a run, even if every step has equal size.
        holes = {h['after'] for h in self.holes}
        runs = []
        start = None
        for i, step in enumerate(steps):
            if i in holes:
                start = None
                continue
            if start is None or abs(step - steps[start]) > min(tick, steps[start]/100):
                runs.append([i, i+1])
                start = i
            else:
                runs[-1][1] = i+1
        self.rates = [dict(first=i, last=j, fps=str((j-i)/(times[j]-times[i]))) for i,j in runs]
        self.unknown = self.ends.count(None)
        self.period = None
        if len(runs) == 1 and len(steps) >= 4 and not holes and not self.overlaps:
            self.period = (times[-1]-times[0])/len(steps)

    def hole_at(self, time):
        i = bisect_right(self.times, time)-1
        return (0 <= i < len(self.times)-1 and self.ends[i] is not None and time >= self.ends[i])

    def nearest(self, time, tolerance):
        i = bisect_right(self.times, time)
        if not i or self.hole_at(time):
            return None
        if i == len(self.times):
            if time > self.times[-1] and (self.ends[-1] is None or time >= self.ends[-1]):
                return None
        elif self.times[i]-time < time-self.times[i-1]:
            i += 1
        pick = i-1  # earlier picture wins a midpoint tie
        return pick if abs(self.times[pick]-time) <= tolerance else None

    def elapsed(self, matched):
        if any(end is None for end in self.ends):
            return None  # no duration guessing at tails or across VFR intervals
        span = self.ends[-1]-self.times[0]
        covered = sum((self.ends[i]-self.times[i] for i in matched), Fraction(0))
        return dict(span=str(span), accepted=str(covered), fraction=str(covered/span))

    def describe(self, matched, other):
        ranges = []
        anchors = list(matched)
        for k in range(len(anchors)+1):
            left = anchors[k-1] if k else -1
            right = anchors[k] if k < len(anchors) else len(self.times)
            if right == left+1:
                continue
            kind = 'unverified'
            if not anchors:
                kind = 'no_anchor'
            elif not k:
                kind = 'leading_tail'
            elif k == len(anchors):
                kind = 'trailing_tail'
            elif (not self.unknown and not other.unknown
                  and not self.repeats and not other.repeats and self.period and other.period
                  and self.period*101 < other.period*100
                  and matched[right] == matched[left]+1
                  and abs((right-left)*self.period-other.period) < self.period
                  and all(abs(self.times[i]-other.times[matched[i]]) <= other.period/2 for i in (left,right))):
                # A faster deck has additional display positions between
                # consecutive slower anchors. This is timing evidence only.
                kind = 'expected_rate_omission'
            for i in range(left+1, right):
                reason = 'other_clock_gap' if other.hole_at(self.times[i]) else kind
                if ranges and ranges[-1]['reason'] == reason and ranges[-1]['end'] == i:
                    ranges[-1]['end'] += 1
                else:
                    ranges.append(dict(first=i, end=i+1, reason=reason))
        return dict(count=len(self.times), matched=len(matched), rate_runs=self.rates,
                    origin_seconds=str(self.origin), review_origin_seconds=str(self.times[0]),
                    repeat_flags=self.repeats,
                    stable_fps=str(1/self.period) if self.period else None, clock_gaps=self.holes,
                    timing_residuals=self.residuals, clipped_overlaps=self.overlaps, unknown_durations=self.unknown,
                    unpaired=ranges, elapsed=self.elapsed(matched))


def parameters(mode='exact', tolerance=None, b_offset=0):
    if mode not in ('exact','nearest'):
        raise ValueError('Choose exact or nearest review.')
    tolerance = _seconds(0 if tolerance is None else tolerance)
    if (mode == 'nearest' and tolerance <= 0) or (mode == 'exact' and tolerance != 0):
        raise ValueError('Use zero tolerance for exact and an explicit positive tolerance for nearest.')
    offset = _seconds(b_offset)
    return dict(mode=mode, tolerance=tolerance, b_offset=offset)


def review(decks, pairs, *, mode='exact', tolerance=None, b_offset=0, durations=None, repeat_flags=None):
    """Review B at A's timestamps without creating score pairs. Missing durations yield null coverage.

    In the returned JSON, unpaired ranges have an exclusive end index. Rate
    runs include their last PTS. A reused index describes a repeated clock
    selection. Decoder repeat flags do not prove picture identity. Clock gaps
    use reported durations. Expected omissions describe timing consistency
    between accepted anchors. Neither label establishes a cause.
    """
    options = parameters(mode, tolerance, b_offset)
    tolerance, offset = options['tolerance'], options['b_offset']
    a, b = [_Clock(decks[s], None if durations is None else durations[s], shift,
                   [] if repeat_flags is None else repeat_flags[s])
            for s, shift in [('a', 0), ('b', offset)]]
    forward, reverse = {}, {}
    last_a = last_b = -1
    for i,j,distance in pairs:
        if (any(type(x) is not int for x in (i,j,distance)) or not 0 <= distance <= 64
                or not last_a < i < len(a.times) or not last_b < j < len(b.times)):
            raise ValueError('Expected the original ordered alignment map.')
        forward[i], reverse[j] = j,i
        last_a,last_b = i,j
    rows, previous, reused = [], None, 0
    for i,time in enumerate(a.times):
        j = b.nearest(time, tolerance)
        repeat = j is not None and j == previous
        if j is not None:
            previous = j
        reused += repeat
        accepted = forward.get(i)
        rows.append(dict(a=i, accepted_b=accepted, review_b=j, reused=repeat,
                         accepted_delta=None if accepted is None else str(b.times[accepted]-time),
                         delta=None if j is None else str(b.times[j]-time),
                         agrees=j is not None and accepted == j))
    # Each accepted source position contributes at most once. The clipped
    # half-open display intervals are disjoint, so their overlaps need no union.
    shared = None
    if None not in a.ends and None not in b.ends:
        span = max(0, min(a.ends[-1], b.ends[-1])-max(a.times[0], b.times[0]))
        covered = sum((max(0, min(a.ends[i], b.ends[j])-max(a.times[i], b.times[j]))
                       for i,j in forward.items()), Fraction(0))
        shared = dict(span=str(span), accepted_overlap=str(covered),
                      fraction=str(covered/span) if span else None)
    return dict(schema='videobench.timeline.v1', mode=mode, tolerance_seconds=str(tolerance),
                subtract_from_b_seconds=str(offset), scoring_map='alignment.pairs',
                review_only=True, a=a.describe(forward,b), b=b.describe(reverse,a),
                shared_elapsed=shared, reuse_count=reused, positions=rows)
