"""Focused native test-tape proof with the installed Homebrew scoring tools.

Run from the checkout with:
    python3 -B tests/ui/test_native_fine_grid_vmaf.py -v
"""

from base64 import b64decode
from copy import deepcopy
from fractions import Fraction
from hashlib import sha256
import json
import math
from pathlib import Path
import platform
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))
import scaled_vmaf as native


MANIFEST = json.loads((ROOT / 'tests/ui/test-tapes.json').read_bytes())
TAPES = {kind: recipe for kind, recipe in MANIFEST['pairs'].items()
         if recipe['map'] == 'same' or kind == 'pan'}
CLOCK = [dict(presentation_seconds=str(Fraction(i, 30))) for i in range(120)]
TIMES_US = [[round(Fraction(i * 1_000_000, 30)) for i in range(120)]] * 2
COUNTS = [120, 120]


def tape_clips(kind):
    assets = ROOT / 'lab/videobench'
    return [b64decode((assets / TAPES[kind][side]).read_bytes().split(b"'")[1],
                      validate=True) for side in 'AB']


def tape_hashes(kind):
    return [MANIFEST['files'][TAPES[kind][side]]['sha256'] for side in 'AB']


def expected_pairs(kind):
    runs = MANIFEST['maps'][TAPES[kind]['map']]
    # Pan's other two runs also correspond to held pictures, but would
    # reuse each A frame. Keep the matching indices at the start of each hold.
    return [[a + i * da, b + i * db] for b, db, a, da, count in runs if (b, db) == (a, da)
            for i in range(count)]


class TestTapeProof(unittest.TestCase):
    def test_all_ordered_module_hashes_and_recipes(self):
        self.assertEqual(len(TAPES), 23)
        self.assertEqual(MANIFEST['maps']['same'], [[0, 1, 0, 1, 120]])
        self.assertEqual(MANIFEST['maps']['pan'],
                         [[0, 3, 0, 3, 40], [1, 3, 0, 3, 40], [2, 3, 0, 3, 40]])
        proof = {}
        for kind, recipe in TAPES.items():
            with self.subTest(kind=kind):
                self.assertFalse(recipe['fieldChange'] or recipe['rateChange'])
                for side in 'AB':
                    info = MANIFEST['files'][recipe[side]]
                    self.assertEqual((info['frames'], info['fps']), (120, '30'))
                hashes = [sha256(clip).hexdigest() for clip in tape_clips(kind)]
                self.assertEqual(hashes, tape_hashes(kind))
                proof[tuple(hashes)] = kind
                self.assertEqual(native.test_tape_order(hashes, [dict(pictures=CLOCK, rate=30)] * 2, COUNTS),
                                 (kind, expected_pairs(kind)))
        self.assertEqual(native.TEST_TAPES, proof)

    def test_gate_rejects_inexact_inputs(self):
        a, b = tape_hashes('finegrid')
        checked = [dict(pictures=CLOCK, rate=30)] * 2
        # An empty MP4 free atom leaves the video and audio intact.
        changed_a, changed_b = [sha256(data + b'\x00\x00\x00\x08free').hexdigest()
                                for data in tape_clips('finegrid')]
        for hashes in ([b, a], [a, a], [a, tape_hashes('pan')[1]], [a, '0' * 64],
                       [changed_a, b], [a, changed_b]):
            self.assertEqual(native.test_tape_order(hashes, checked, COUNTS), (None, None))
        for counts in ([119, 120], [120, 121]):
            self.assertEqual(native.test_tape_order([a, b], checked, counts), (None, None))
        bad_clock = CLOCK[:60] + [dict(presentation_seconds='20000001/10000000')] + CLOCK[61:]
        for bad in (dict(pictures=CLOCK[:-1], rate=30), dict(pictures=bad_clock, rate=30),
                    dict(pictures=CLOCK, rate=Fraction(30000, 1001))):
            for recipes in ([bad, checked[1]], [checked[0], bad]):
                self.assertEqual(native.test_tape_order([a, b], recipes, COUNTS), (None, None))

    def test_replay_rejects_forged_tape_maps(self):
        hashes = tape_hashes('pan')
        pairs = expected_pairs('pan')
        alignment = dict(testTape='pan', pairs=pairs, reference_count=120, candidate_count=120,
                         times_us=TIMES_US)
        replay = dict(source_sha256=hashes, alignment=alignment)
        self.assertEqual(native.replay_pairs(replay, hashes, COUNTS, TIMES_US, 'pan', pairs), pairs)
        for change in (dict(testTape='finegrid'), dict(pairs=expected_pairs('finegrid')),
                       dict(pairs=pairs[1:]), dict(pairs=[[0, 1], *pairs[1:]]),
                       dict(pairs=[[False, 0], *pairs[1:]]),
                       dict(pairs=[[a, b, 0] for a, b in pairs]), dict(times_us=[[], []])):
            with self.subTest(fields=list(change)):
                forged = dict(replay, alignment=dict(alignment, **change))
                with self.assertRaises(native.Failure):
                    native.replay_pairs(forged, hashes, COUNTS, TIMES_US, 'pan', pairs)
        for kind, proved in (('pan', pairs), (None, None)):
            with self.assertRaises(native.Failure):
                native.replay_pairs(dict(replay, source_sha256=hashes[::-1]),
                                    hashes, COUNTS, TIMES_US, kind, proved)
        with self.assertRaises(native.Failure):
            native.replay_pairs(replay, hashes, COUNTS, TIMES_US, None, None)
        ordinary = deepcopy(replay)
        del ordinary['alignment']['testTape']
        ordinary['alignment']['pairs'] = [[0, 0, 2], [1, 3, 5]]
        self.assertEqual(native.replay_pairs(ordinary, hashes, COUNTS, TIMES_US, None, None),
                         ordinary['alignment']['pairs'])


class NativeTapeVMAF(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        brew = Path('/opt/homebrew' if platform.machine() == 'arm64' else '/usr/local')
        paths = dict(
            ffmpeg='opt/ffmpeg/bin/ffmpeg',
            ffprobe='opt/ffmpeg/bin/ffprobe',
            framealign='opt/framealign/bin/framealign',
            patched='opt/ffmpeg-phalign/bin/ffmpeg-phalign',
            model='opt/libvmaf/share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json',
        )
        cls.commands = {name: (brew / path).resolve(strict=True) for name, path in paths.items()}
        cls.python = (brew / 'bin/python3').resolve(strict=True)

    def test_native_source_clocks_for_other_tapes(self):
        media = native.Media(self.commands)
        with TemporaryDirectory(dir=ROOT) as temp:
            for kind in sorted(TAPES.keys() - {'finegrid', 'pan'}):
                with self.subTest(kind=kind):
                    recipes = []
                    for side, clip in zip('AB', tape_clips(kind)):
                        path = Path(temp) / f'{side}.mp4'
                        path.write_bytes(clip)
                        recipes.append(native.inspect(media, path, native.DEFAULT, False, side))
                    counts = [len(recipe['pictures']) for recipe in recipes]
                    self.assertEqual(native.test_tape_order(tape_hashes(kind), recipes, counts),
                                     (kind, expected_pairs(kind)))

    def check_native_default_score(self, kind):
        with TemporaryDirectory(dir=ROOT) as temp:
            job = Path(temp)
            inputs = [job / 'reference.mp4', job / 'candidate.mp4']
            clips = tape_clips(kind)
            for path, clip in zip(inputs, clips):
                path.write_bytes(clip)
            (job / 'settings.json').write_text('{}', encoding='ascii')
            env = dict(PATH=temp, TMPDIR=temp, HOME=temp, LC_ALL='C',
                       **{'VB_' + name.upper(): str(path) for name, path in self.commands.items()})
            run = subprocess.run([self.python, '-IB', ROOT / 'tools/scaled_vmaf.py', *inputs],
                                 cwd=job, env=env, capture_output=True, text=True, timeout=120)
            self.assertEqual(run.returncode, 0, run.stderr)
            report = json.loads((job / 'quality.json').read_bytes())

        self.assertEqual(report['source_sha256'], [sha256(clip).hexdigest() for clip in clips])
        mapping = report['alignment']
        self.assertEqual(mapping['testTape'], kind)
        self.assertIsNone(report['working']['regional_recovery'])
        self.assertEqual([mapping['reference_count'], mapping['candidate_count']], [120, 120])
        pairs = expected_pairs(kind)
        self.assertEqual(mapping['pairs'], pairs)
        self.assertEqual(mapping['times_us'], TIMES_US)
        self.assertEqual(report['working']['target'], [640, 360])
        self.assertEqual(report['working']['scoring_format'], 'yuv420p')
        self.assertEqual(report['working']['assumed709'], [False, False])
        self.assertEqual(report['vmaf_alias'], 'neg')
        self.assertEqual([frame['frameNum'] for frame in report['frames']], list(range(len(pairs))))
        for frame in report['frames']:
            self.assertTrue(math.isfinite(frame['metrics']['neg']))
            self.assertEqual(frame['metrics']['vmaf'], frame['metrics']['neg'])

    def test_native_fine_grid(self):
        self.check_native_default_score('finegrid')

    def test_native_pan(self):
        self.check_native_default_score('pan')

    def test_native_modified_file_uses_matcher(self):
        with TemporaryDirectory(dir=ROOT) as temp:
            job = Path(temp)
            inputs = [job / 'reference.mp4', job / 'candidate.mp4']
            a, b = tape_clips('finegrid')
            inputs[0].write_bytes(a)
            inputs[1].write_bytes(b + b'\x00\x00\x00\x08free')
            with patch.object(native, 'match', side_effect=native.Failure('unmatched')) as match:
                with self.assertRaisesRegex(native.Failure, '^unmatched$'):
                    native.score(inputs, {}, self.commands, job)
                match.assert_called_once()


if __name__ == '__main__':
    unittest.main()
