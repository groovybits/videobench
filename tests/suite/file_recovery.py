# SPDX-License-Identifier: LGPL-2.1-or-later
"""28 file controls adapted from ffmpeg-phalign fcd59b7 test_file_recovery.py."""
import argparse
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from test_bridge import clip, video

FLAGS = '--phash mean64 --temporal --sadd --check-mixes --recover-overlays --texture --blend-guard --context --guard-chroma --guard-replays'.split()
PROFILE = 'texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1'


def compare(cli, ff, a, b, mode, regional=False):
    flags = {'local': [], 'eager': ['--relock'], 'file': ['--file-recovery']}[mode]
    if regional and mode == 'file':
        flags.append('--regional-recovery')
    p = subprocess.run([cli, *FLAGS, *flags, a, b], capture_output=True, timeout=60)
    if p.returncode not in (0, 2):
        raise RuntimeError(p.stderr[-500:])
    report = json.loads(p.stdout)
    if mode == 'file':
        extra = ':regional_recovery=1' if regional else ''
        graph = f'[0:v][1:v]framealign=file_recovery=1:{PROFILE}{extra}[a][b]'
        log = subprocess.run([ff, '-nostdin', '-xerror', '-nostats', '-hide_banner',
                              '-i', a, '-i', b, '-filter_complex', graph,
                              '-map', '[a]', '-map', '[b]', '-f', 'null', '-'],
                             capture_output=True, timeout=60, check=True).stderr
        rows = re.findall(rb'pair=\d+ reference=(\d+) candidate=(\d+) distance=(\d+) .*?steps=(\d+),(\d+),(\d+)', log)
        summary = re.findall(rb'framealign reference_count=(\d+) candidate_count=(\d+) matched=(\d+)', log)
        assert len(summary) == 1
        assert list(map(int, summary[0])) == [report[key+'_count'] for key in ('left', 'right', 'matched')]
        assert [list(map(int, row[:3])) for row in rows] == report['pairs']
        assert [list(map(int, row[3:])) for row in rows] == report['matched_steps']
    return {tuple(p) for p in report['pairs']}, report.get('file_recovery')


def cases():
    ref = list(range(120))
    pad = list(range(120, 1320))
    yield 'intact', ref, [], False
    yield 'trailing_only', ref+pad, [], False
    yield 'late_start', pad+ref, [], False
    yield 'middle', ref[:40]+pad+ref[40:], [], False
    yield 'middle_h264', ref[:40]+pad+ref[40:], [], True
    yield 'two_gaps', ref[:28]+pad[:500]+ref[28:77]+pad[500:]+ref[77:], [], False
    yield 'different_program', pad[:120], [], False
    for n in (1, 2, 3, 4):
        for edge, keys, target in (
            ('end', ref[:-n]+pad+ref[-n:], ref[-n:]),
            ('start', pad[:600]+ref[:n]+pad[600:]+ref[n:], ref[:n])):
            yield f'{edge}_{n}', keys, [], False
            yield f'{edge}_mark_{n}', keys, target, False


def more_cases():
    """Another scene, smaller gap, edited negative controls and a replay."""
    ref = list(clip(120, 62))
    pad = list(clip(141, 91))
    head, tail = ref[:60]+pad, ref[60:]
    before = {(i, i) for i in range(60)}
    after = {(i, i+141) for i in range(60, 120)}
    yield 'second_h264', ref, head+tail, True, before | after
    yield 'repeated', ref, head+tail[:15]+tail, True, before | {(i, i+156) for i in range(75, 120)}
    pos = 160*96+50
    edited = [row[:pos]+bytes([200])*6+row[pos+6:] for row in tail]
    assert all(x != y for x, y in zip(edited, tail))
    yield 'chroma_only', ref, head+edited, False, before
    edited = tail.copy()
    edited[25] = tail[25][:664]+bytes([218])*8+tail[25][672:]
    assert edited[25] != tail[25]
    yield 'tiny_mark_h264', ref, head+edited, True, before | (after-{(85, 226)})
    yield 'replaced', ref, head+list(clip(60, 93)), True, before


def fixtures():
    media = list(clip(120, 9)) + list(clip(1200, 36))
    assert len(set(media)) == len(media)
    for name, ids, altered, lossy in cases():
        truth = {(i, j) for j, i in enumerate(ids) if i < 120 and i not in altered}
        def picture(i):
            raw = media[i]
            if i in altered:
                pos = 4*160+24
                assert raw[pos:pos+8] != bytes([218])*8
                return raw[:pos]+bytes([218])*8+raw[pos+8:]
            return raw
        yield name, media[:120], [picture(i) for i in ids], lossy, truth
    yield from more_cases()


def run(ff, cli, regional=False):
    for name, ref, other, lossy, truth in fixtures():
        with TemporaryDirectory() as tmp:
            a, b = Path(tmp)/'a.mkv', Path(tmp)/'b.mkv'
            video(a, ref, '30')
            video(b, other, '30', lossy)
            rows = []
            for mode in ('local', 'eager', 'file'):
                out, state = compare(cli, ff, a, b, mode, regional)
                rev, reverse_state = compare(cli, ff, b, a, mode, regional)
                assert out == {(j, i, d) for i, j, d in rev}, (name, mode)
                assert state == reverse_state
                rows.append({(i, j) for i, j, _ in out})
            local, eager, auto = rows
            print(name, state, 'eligible', len(truth), 'local', len(local & truth),
                  'eager', len(eager & truth), 'eager_extra', len(eager-truth),
                  'file', len(auto & truth), 'extra', len(auto-truth),
                  'lost', len(local-auto), flush=True)
            assert local <= auto <= truth, name
            assert not (eager & truth) - auto, name
            assert auto == truth, name
            if name in ('intact', 'trailing_only'):
                assert state == 'local'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('ff', 'cli'):
        parser.add_argument(key, type=lambda s: Path(s).resolve(strict=True))
    parser.add_argument('--regional', action='store_true', help='Also enable regional recovery in file mode')
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run with assertions enabled')
    run(args.ff, args.cli, args.regional)
