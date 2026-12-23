#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated luma controls for the optional motion observations. No media or decoder needed."""
from array import array
from fractions import Fraction
import importlib.util
from io import BytesIO
import json
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[2]/'tools'
Motion = runpy.run_path(str(TOOLS/'motion_evidence.py'))['Motion']
W, H, N = 96, 64, 9


def decks(depths=(8, 8)):
    return {side:dict(working=dict(target=[W,H], depth=d, format='yuv420p'+('10le' if d == 10 else ''),
                                 output_range='limited'),
                      pictures=[dict(presentation_seconds=str(Fraction(t+offset, 25))) for t in range(N+1)])
            for side, d, offset in zip('ab', depths, (3, 11))}


def edge(i, mode, axis='right'):
    # A step moves one pixel per picture. The old side is still 40 in front.
    # The ideal new value behind the edge is 200.
    values = bytearray()
    if mode == 'still':
        i = 0
    for x in range(W if axis in ('right', 'left') else H):
        z = (x-21 if axis in ('right', 'down') else 21-x)-i
        value = 200 if z < 0 else 40
        if mode == 'soft':
            value = {-1:160, 0:80}.get(z, value)
        elif mode == 'lag' or (mode == 'once' and i == 4):
            value = {-1:160}.get(z, value)
        elif mode == 'delay':
            value = {-1:40}.get(z, value)
        elif mode == 'faint':
            value = 40+value//10
        elif mode == 'cut' and i >= 4:
            value = 240-value
        values.append(value)
    if axis in ('right', 'left'):
        return bytes(values)*H
    return b''.join(bytes([v])*W for v in values)


def run(a, b, axis='right', setup=None, pairs=None, depths=(8, 8)):
    d = decks(depths)
    if setup:
        setup(d)
    m = Motion(d)
    for x, y in (pairs if pairs is not None else [(n,n) for n in range(N)]):
        values = [v if depth == 8 else array('H', [4*c for c in v])
                  for v, depth in zip((edge(x, a, axis), edge(y, b, axis)), depths)]
        m.begin(x, y)
        for offset in range(0, W*H, 113):
            m.feed(*(v[offset:offset+113] for v in values))
        m.end()
    return m.finish()


class MotionEvidence(unittest.TestCase):
    def test_direction_and_depth(self):
        for axis in ('right', 'left', 'up', 'down'):
            for mode, flag, detail, trail in (('clean','.',0,0), ('soft','D',7,0), ('lag','T',0,7)):
                with self.subTest(axis=axis, mode=mode):
                    report = run('clean', mode, axis, depths=(8,10))
                    self.assertEqual(report, run('clean', mode, axis, depths=(10,8)))
                    self.assertEqual(report['trace'], '-'+flag*7+'-')
                    self.assertEqual((report['evaluated'], report['detail_loss'], report['trailing']),
                                     (7,detail,trail))
                    self.assertEqual(report, json.loads(json.dumps(report)))

    def test_controls(self):
        for mode in ('still','faint','soft','lag'):
            report = run(mode, mode)
            self.assertEqual(report['evaluated'], 0)
        for mode in ('once','delay'):
            report = run('clean', mode)
            self.assertEqual((report['detail_loss'], report['trailing']), (0,0))
        for a, b in (('cut','lag'), ('clean','cut')):
            self.assertEqual(run(a,b)['trace'][3:5], 'cc')

    def test_adjacency_and_timing(self):
        for side in 'ab':
            pairs = [(i+(side=='a' and i>=4), i+(side=='b' and i>=4)) for i in range(N)]
            self.assertEqual(run('clean','lag',pairs=pairs)['trace'][3:5], 'gg')
            def jump(d):
                for p in d[side]['pictures'][4:]:
                    p['presentation_seconds'] = str(Fraction(p['presentation_seconds']) + 1)
            self.assertEqual(run('clean','lag',setup=jump)['trace'], '-TTttTTT-')
        def missing(d):
            d['a']['pictures'] = range(N)
        self.assertEqual(run('clean','lag',setup=missing)['trace'], '-ttttttt-')

    def test_narrow_motion_on_larger_pictures(self):
        for width, height, step in [(640,360,4), (1920,1080,2), (1920,1080,8)]:
            d = decks()
            for side in 'ab':
                d[side]['working']['target'] = [width,height]
            m = Motion(d)
            for i in range(N):
                x = 100+i*step
                a = bytes([200])*x + bytes([40])*(width-x)
                b = bytes([200])*(x-step) + bytes([160])*step + bytes([40])*(width-x)
                m.begin(i,i)
                for _ in range(height//20):
                    m.feed(a*20, b*20)
                m.end()
            self.assertEqual(m.finish()['trace'], '-TTTTTTT-')

    def test_stream_and_space_limits(self):
        d = decks()
        for side in 'ab':
            d[side]['working']['target'] = [3840, 2160]
        m = Motion(d)
        self.assertLessEqual(len(m.offsets), 24*16*9+4*1024)
        self.assertEqual(m.window.maxlen, 3)
        m.begin(0,0)
        with self.assertRaises(ValueError):
            m.feed(b'123', b'12')
        with self.assertRaises(ValueError):
            m.end()

    def test_same_replay_without_extra_decoding(self):
        spec = importlib.util.spec_from_file_location('precision', TOOLS/'precision_evidence.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        pairs = [[i,i,0] for i in range(N)]
        def stream(name, *args):
            uv = bytes([128])*(W*H//2)
            return BytesIO(b''.join(edge(i,name)+uv for i in range(N+1)))
        def score():
            with patch.object(module, 'decode', side_effect=stream) as decoder:
                result = module.replay(('clean','lag'), ([], []), decks(), pairs, 30)
                self.assertEqual(decoder.call_count, 2)
                return result
        with patch.object(module, 'BLOCK', 113), patch.object(module, 'np', None):
            measured = score()
            self.assertEqual(measured.pop('motion'), run('clean','lag'))
            with patch.object(module, 'motion_probe', return_value=None):
                self.assertEqual(measured, score())


if __name__ == '__main__':
    unittest.main()
