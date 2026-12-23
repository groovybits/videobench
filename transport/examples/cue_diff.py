"""Compare selected program splice commands in a native compare.py report."""
from collections import Counter, defaultdict

WRAP = 1 << 33


def _signed(ticks):
    d = ticks % WRAP
    if d == WRAP // 2:
        return None
    return d - WRAP if d > WRAP // 2 else d


def _picture_delta(report):
    """Use a constant offset from the available resolved picture anchors."""
    a, b = (deck['frames'] for deck in report['decks'])
    offsets = set()
    for i, j in report['pairs']:
        if a[i][-1] == b[j][-1] == 'Packet':
            offsets.add((b[j][0] - a[i][0]) % WRAP)
    return _signed(offsets.pop()) if len(offsets) == 1 else None


def compare_cues(report):
    """Return evidence by splice_event_id. Never infer that a break aired."""
    picture_delta = _picture_delta(report)
    commands = defaultdict(lambda: [Counter(), Counter()])
    summary = {'picture_delta_90k': picture_delta, 'time_signals': [], 'cue_errors': [], 'events': []}
    for i, deck in enumerate(report['decks']):
        observations = deck['transport']
        summary['cue_errors'].append(len(observations['cue_errors']))
        summary['time_signals'].append(sum(row[3] == 'TimeSignal' for row in observations['cues']))
        for row in observations['cues']:
            if row[4] is not None:
                commands[row[4]][i][tuple(row[3:])] += 1

    for event, sides in sorted(commands.items()):
        counts = [sum(side.values()) for side in sides]
        repeats = [n - len(side) for n, side in zip(counts, sides)]
        cancelled = [sum(n for cmd, n in side.items() if cmd[0] == 'Cancel') for side in sides]
        delta = None
        if any(cancelled):
            status = 'cancel_observed'
        elif not counts[0] or not counts[1]:
            status = 'only_a' if counts[0] else 'only_b'
        elif any(len(side) != 1 for side in sides):
            status = 'ambiguous'
        else:
            a, b = (next(iter(side)) for side in sides)
            # kind, ID, raw, adjustment, adjusted, duration, autoReturn
            if a[0] != b[0] or a[5:] != b[5:]:
                status = 'changed'
            elif None in (a[4], b[4], picture_delta):
                status = 'unresolved'
            else:
                delta = _signed(b[4] - a[4] - picture_delta)
                status = 'unresolved' if delta is None else 'shifted' if delta else 'same_time'
        summary['events'].append({'event_id': event, 'observations': counts, 'repeats': repeats,
                                  'cancels': cancelled, 'status': status, 'delta_90k': delta})
    return summary
