#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise original-depth replay with generated FFV1 planes and the installed FrameAlign."""
from array import array
from fractions import Fraction
import json
import math
import os
from pathlib import Path
import random
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

LAB = Path(__file__).resolve().parents[2]/'tools/framealign-lab'
TOOLS = runpy.run_path(str(LAB))
P = TOOLS['load_tool']('precision', 'precision_evidence.py')
SCAN = TOOLS['load_tool']('scan', 'scan_prepare.py')
WIDTH, HEIGHT, FRAMES = 128, 64, 8


def samples(chroma):
    y = WIDTH*HEIGHT
    c = y//{420:4, 422:2, 444:1}[chroma]
    return dict(y=y, cb=c, cr=c)


def clip(path, chroma, depth, order=range(FRAMES), residuals=True, edit=None):
    # A different deterministic 8×8 pattern at every time. The three planes
    # contain different amounts of detail in the bottom two bits.
    fmt = f'yuv{chroma}p' + ('10le' if depth == 10 else '')
    raw = array('H' if depth == 10 else 'B')
    for frame in order:
        for i, size in enumerate(samples(chroma).values()):
            width = WIDTH//2 if i and chroma != 444 else WIDTH
            height = size//width
            rng = random.Random(1000*frame + i)
            codes = [rng.randint(20, 230) for _ in range(64)]
            for y in range(height):
                for x in range(width):
                    value = codes[(8*y//height)*8 + 8*x//width]
                    if depth == 10:
                        value *= 4
                        if residuals:
                            value += (x % 4, 1, 2)[i]
                    raw.append(value)
            if edit:
                plane = raw[-size:]
                edit(frame, i, plane)
                raw[-size:] = plane
    if depth == 10 and sys.byteorder != 'little':
        raw.byteswap()
    subprocess.run(['ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror', '-f', 'rawvideo',
                    '-pixel_format', fmt, '-video_size', f'{WIDTH}x{HEIGHT}', '-framerate', '25', '-i', '-',
                    '-vf', 'setpts=PTS+3,setsar=1', '-fps_mode', 'passthrough', '-c:v', 'ffv1',
                    '-pix_fmt', '+'+fmt, '-threads:v', '1', '-level', '3', path],
                   input=raw.tobytes(), check=True, timeout=20)
    return path


class Precision(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def compare(self, a, b, name):
        out = self.root/name
        run = subprocess.run([LAB, '--compare', '--picture', 'reference', '--range-a', 'limited',
                              '--range-b', 'limited', '--framealign', os.getenv('FRAMEALIGN_BIN', 'framealign'),
                              '--out', out, a, b], capture_output=True, text=True, timeout=20)
        self.assertEqual(run.returncode, 0, run.stderr)
        text = (out/'results.json').read_text()
        self.assertNotIn(str(self.root), text)
        return json.loads(text)

    def test_depth_orders(self):
        for chroma in (420, 422, 444):
            paths = {d:clip(self.root/f'{chroma}-{d}.nut', chroma, d) for d in (8,10)}
            for da, db in [(8,8),(10,10),(8,10),(10,8)]:
                with self.subTest(chroma=chroma, depths=(da, db)):
                    result = self.compare(paths[da], paths[db], f'run-{chroma}-{da}-{db}')
                    metrics = result['picture_metrics']
                    self.assertEqual(result['scoring'], 'psnr')
                    if (da,db) == (10,8):
                        self.assertEqual(set(result['source_precision_comparison']['planes'].values()),
                                         {'possible 10 to 8-bit loss'})
                    for row in metrics['source_events']['planes'].values():
                        self.assertEqual(row['precision'], ('D' if (da,db) == (10,8) else '?')*FRAMES)
                        self.assertEqual(row['below'], '.'*FRAMES)
                        self.assertEqual(row['above'], '.'*FRAMES)
                    self.assertEqual(metrics['pair_count'], FRAMES)
                    self.assertEqual([(a,b) for a,b,_ in result['alignment']['pairs']], [(i,i) for i in range(FRAMES)])
                    self.assertEqual((metrics['depth'], metrics['chroma']), (max(da, db), chroma))
                    for side, depth in [('a',da), ('b',db)]:
                        deck = result['scan'][side]
                        self.assertEqual(Fraction(deck['pictures'][0]['presentation_seconds']), Fraction(3,25))
                        source = deck['working']['source_precision']
                        for plane, size in samples(chroma).items():
                            row = source['planes'][plane]
                            self.assertEqual(row['samples'], size*FRAMES)
                            if depth == 10:
                                expected = dict(y=[1,1,1,1], cb=[0,4,0,0], cr=[0,0,4,0])[plane]
                                self.assertEqual(row['low_two_bits'], [n*size*FRAMES//4 for n in expected])
                                self.assertEqual(row['roundtrip_changed'], size*FRAMES*(.75 if plane=='y' else 1))
                                self.assertEqual(row['roundtrip_sse'], size*FRAMES*dict(y=1.5, cb=1, cr=4)[plane])
                            else:
                                self.assertNotIn('low_two_bits', row)
                    for plane, size in samples(chroma).items():
                        row = metrics['planes'][plane]
                        self.assertEqual(row['samples'], size*FRAMES)
                        mse = dict(y=3.5, cb=1, cr=4)[plane] if da != db else 0
                        self.assertEqual(row['sse'], mse*size*FRAMES)
                        self.assertEqual(row['mse'], mse)
                        self.assertEqual(row['exact'], not mse)
                        if mse:
                            self.assertAlmostEqual(row['psnr_db'], 10*math.log10(1023**2/mse))
                        else:
                            self.assertIsNone(row['psnr_db'])

    def test_map_and_ambiguity(self):
        # Simulate an ordered map with unrelated endpoints, an interior omission
        # and a candidate whose samples sit exactly on the 8-bit grid.
        left = clip(self.root/'left.nut', 422, 10)
        right = clip(self.root/'right.nut', 422, 10, [80,1,2,4,5,81], residuals=False)
        paths = [left, right]
        inputs = [SCAN.inputs(p, TOOLS['avc']) for p in paths]
        working = dict(format='yuv422p10le', source=[WIDTH,HEIGHT], target=[WIDTH,HEIGHT],
                       depth=10, range='limited', output_range='limited')
        decks = {k:dict(working=working, pictures=range(n)) for k,n in [('a',8),('b',6)]}
        pairs = [[1,1,0],[2,2,0],[4,3,0],[5,4,0]]
        def replay(ids):
            return P.replay(paths, inputs, decks, ids, 20)
        self.assertIsNone(replay([])['planes'])
        normal = replay(pairs)
        with patch.object(P, 'np', None), patch.object(P, 'BLOCK', 113):
            self.assertEqual(normal, replay(pairs))
            _, source = P.measure(right, inputs[1], working, 6, 20)
        for plane, size in samples(422).items():
            self.assertIn('inconclusive', source['planes'][plane]['evidence'])
            self.assertEqual(normal['planes'][plane]['samples'], size*len(pairs))
            self.assertEqual(normal['planes'][plane]['mse'], dict(y=3.5, cb=1, cr=4)[plane])
        with self.assertRaises(ValueError):
            replay(pairs[::-1])
        with self.assertRaises(ValueError):
            P.measure(left, inputs[0], working, FRAMES-1, 20)
        with self.assertRaisesRegex(ValueError, 'timed out'):
            P.measure(left, inputs[0], working, FRAMES, 1e-9)

    def test_precision_patterns(self):
        # A fixed low-bit grid suggests possible truncation, but cannot prove
        # how an encode was produced. A flat plane offers even less evidence.
        a = clip(self.root/'ten.nut', 444, 10)
        b = clip(self.root/'expanded.nut', 444, 10, residuals=False)
        result = self.compare(a, b, 'expanded')
        planes = result['source_precision_comparison']['planes']
        for p in P.PLANES:
            self.assertEqual(planes[p], 'possible 10 to 8 to 10-bit loss')
        result['scan']['b']['working']['source_precision']['planes']['cb']['distinct'] = 1
        self.assertIn('inconclusive', P.transitions(result['scan'])['planes']['cb'])
        full_grid = {round(x*1023/255):1 for x in range(256)}
        self.assertEqual(P.describe(full_grid, 10, 'full')['roundtrip_changed'], 0)
        self.assertGreater(P.describe(full_grid, 10, 'limited')['roundtrip_changed'], 0)

    def test_localized_source_events(self):
        def reference(frame, plane, values):
            if plane == 0 and frame == 1:
                values[0] = 63
            if plane == 0 and frame == 2:
                values[-1] = 941
            if plane == 1 and frame == 0:
                values[0], values[-1] = 64, 960  # inclusive chroma endpoints

        def candidate(frame, plane, values):
            if plane == 0 and frame == 1:
                values[-1] = 63
            if plane == 0 and frame == 3:
                values[0] = 941
            if plane == 0 and frame in (4, 5, 6):
                for i in range(len(values)):
                    values[i] &= ~3
                if frame == 6:
                    values[-1] += 1  # a single off-grid code makes loss inconclusive
            if plane == 1 and frame == 0:
                values[0], values[-1] = 63, 961
            if plane == 1 and frame == 1:
                values[:] = array('H', [512])*len(values)  # flat, not a loss signal

        a = clip(self.root/'a.nut', 422, 10, edit=reference)
        b = clip(self.root/'b.nut', 422, 10, edit=candidate)
        result = self.compare(a, b, 'local')
        decks, pairs = result['scan'], result['alignment']['pairs']
        self.assertEqual([(i,j) for i,j,_ in pairs], [(i,i) for i in range(FRAMES)])
        event = result['picture_metrics']['source_events']['planes']
        self.assertEqual(event['y'], dict(below='.=......', above='..AB....', precision='????GG??'))
        self.assertEqual(event['cb'], dict(below='B.......', above='B.......', precision='????????'))
        self.assertIn('inconclusive', result['source_precision_comparison']['planes']['y'])
        working = decks['b']['working']
        timeline = working['source_precision']['timeline']['planes']
        self.assertEqual(timeline['y'], dict(bounds=[64,940], levels='.<.>....',
                                            precision='++++GG++', below=1, above=1))
        self.assertEqual(timeline['cb'], dict(bounds=[64,960], levels='!.......',
                                             precision='+F++++++', below=1, above=1))
        self.assertEqual(working['source_luma']['below'], 1)
        i = event['y']['precision'].index('G')
        picture = decks['b']['pictures'][pairs[i][1]]
        self.assertEqual(timeline['y']['precision'][picture['source']], 'G')
        self.assertEqual(picture['source_pts']*Fraction(decks['b']['source_time_base']), Fraction(7,25))
        inputs = SCAN.inputs(b, TOOLS['avc'])
        with patch.object(P, 'np', None), patch.object(P, 'BLOCK', 113):
            self.assertEqual(P.measure(b, inputs, working, FRAMES, 20),
                             (working['source_luma'], working['source_precision']))
        # Keep an unmatched excursion visible on its own deck, never project
        # it onto the remaining pairs. Field outputs share one original.
        decks['b']['pictures'] = [p for p in decks['b']['pictures'] for _ in range(2)]
        chosen = [[1,2,0], [2,8,0], [3,9,0], [6,12,0]]
        joined = P.source_events(decks, chosen)['planes']
        self.assertEqual(joined['y'], dict(below='=...', above='.A..', precision='?GG?'))
        self.assertEqual(timeline['y']['levels'][3], '>')

    def test_range_grid_controls(self):
        # Store the 256 scaled full-range codes. The same bytes interpreted
        # as limited range have both excursions and between-grid levels.
        def grid(frame, plane, values):
            values[:] = array('H', (round((i%256)*1023/255) for i in range(len(values))))
        path = clip(self.root/'full.nut', 420, 10, order=[0], edit=grid)
        inputs = SCAN.inputs(path, TOOLS['avc'])
        for nominal, level, grid_mark in [('full', '.', 'G'), ('limited', '!', '+')]:
            working = dict(format='yuv420p10le', source=[WIDTH,HEIGHT], range=nominal)
            _, source = P.measure(path, inputs, working, 1, 20)
            for row in source['timeline']['planes'].values():
                self.assertEqual(row['levels'], level)
                self.assertEqual(row['precision'], grid_mark)

    def test_luma_seam_proxy(self):
        # A solid shape, clean ramp, single edge, thin repeated stripes and
        # high-frequency detail all have different reasons to stay clear.
        def picture(frame, x, y):
            if frame == 0:
                return 100
            if frame == 1:
                return 20+x+y
            if frame == 2:
                return 48 if x < 64 else 190
            if frame == 3:
                return 48 if (x//8)%2 else 190
            if frame == 4:
                return 80+40*((x+y)%2)
            if frame == 5:
                return 100+2*((x//8+y//8)%2)
            if frame == 6:
                return 100+3*((x//8+y//8)%2) if x < 64 else 100
            if frame == 7:
                return 100+8*((x//16+y//16)%2)
            if frame == 8:
                return 100+16*((x//8+y//8)%2)
            return 100+16*(((x+2)//8+(y+2)//8)%2)  # off the tested grid

        for depth in (8, 10):
            unit = 1 << (depth-8)
            def edit(frame, plane, values):
                if plane == 0:
                    for i in range(len(values)):
                        values[i] = unit*picture(frame, i%WIDTH, i//WIDTH)
            path = clip(self.root/f'blocks-{depth}.nut', 420, depth, order=range(10), edit=edit)
            fmt = 'yuv420p' + ('10le' if depth == 10 else '')
            working = dict(source=[WIDTH,HEIGHT], format=fmt, range='limited')
            inputs = SCAN.inputs(path, TOOLS['avc'])
            def measure():
                return P.measure(path, inputs, working, 10, 20)[1]['timeline']['blockiness']
            trace = measure()
            with patch.object(P, 'np', None), patch.object(P, 'BLOCK', 113):
                self.assertEqual(trace, measure())
            self.assertEqual(trace['thresholds'], [unit*k for k in (3,8,16)])
            self.assertEqual(trace['grades'], '......123.')
            self.assertEqual(trace['sampled_tiles'], 8)
            self.assertEqual(trace['affected_tiles'], [0]*6+[4,8,8,0])
            self.assertEqual(trace['hits_row_major'], [3,3,2,2]*2)
            self.assertEqual(trace['x'], [0,32,64,96])
            self.assertEqual(trace['y'], [0,32])
        # Source indices, not accepted pair numbers or working timestamps.
        # Leave unmatched positions on the original trace.
        deck = dict(working=dict(source_precision=dict(timeline=dict(
            blockiness=trace, planes={p:dict(precision='F'*10, levels='.'*10) for p in P.PLANES}))),
            pictures=[dict(source=i) for i in range(10)])
        pairs = [[0,0,0],[5,6,0],[6,7,0],[8,9,0]]
        events = P.source_events({'a':deck, 'b':deck}, pairs)
        self.assertEqual(events['blockiness'], '.B=A')

    def test_probe_limits_and_optional_motion(self):
        probe = P.SeamProbe([3840,2160], (64,940))
        self.assertLessEqual(len(probe.values), 4608)
        self.assertEqual(probe.report()['sampled_tiles'], 48)
        small = P.SeamProbe([30,32], (16,235))
        small.end()
        self.assertEqual(small.report()['sampled_tiles'], 0)
        self.assertEqual(small.report()['grades'], '')
        # A standalone precision helper must work without adjacent modules.
        with patch.object(P, '__file__', str(self.root/'precision_evidence.py')):
            self.assertIsNone(P.motion_probe({}))

    def test_mixed_chroma(self):
        a = clip(self.root/'a.nut', 420, 8)
        b = clip(self.root/'b.nut', 444, 10, residuals=False)
        result = self.compare(a, b, 'mixed')
        row = result['picture_metrics']
        self.assertEqual((row['depth'], row['chroma']), (10,444))
        self.assertEqual(row['pair_count'], FRAMES)
        for plane in P.PLANES:
            self.assertTrue(row['planes'][plane]['exact'])


if __name__ == '__main__':
    unittest.main()
