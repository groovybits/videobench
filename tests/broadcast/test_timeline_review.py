# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated rational clocks and accepted maps, with no decoder or media files."""
from copy import deepcopy
from fractions import Fraction as F
from pathlib import Path
import json
import runpy
import unittest

MODULE = Path(__file__).resolve().parents[2]/'tools/timeline_review.py'
TIMELINE = runpy.run_path(str(MODULE))
review = TIMELINE['review']
output_durations = TIMELINE['output_durations']


def deck(times, clock='1/90000'):
    return dict(source_time_base=clock,
                pictures=[dict(output=i, source=i, presentation_seconds=str(t)) for i,t in enumerate(times)])


def equal(n):
    return [[i,i,0] for i in range(n)]


class Timeline(unittest.TestCase):
    def test_24_to_30_and_back(self):
        slow = deck([F(i,24) for i in range(25)])
        fast = deck([F(i,30) for i in range(31)])
        for reverse in (False,True):
            a,b = (fast,slow) if reverse else (slow,fast)
            expected = [[i,round(F(5*i,4)),3] for i in range(25)]
            pairs = [[j,i,d] for i,j,d in expected] if reverse else expected
            decks = dict(a=a,b=b)
            durations = {k:[s['pictures'][1]['presentation_seconds']]*len(s['pictures']) for k,s in decks.items()}
            original = deepcopy((decks,pairs,durations))
            exact = review(decks,pairs,durations=durations)
            near = review(decks,pairs,mode='nearest',tolerance='1/48',durations=durations)
            self.assertEqual((decks,pairs,durations), original)
            self.assertEqual(sum(row['review_b'] is not None for row in exact['positions']),7)
            self.assertTrue(all(row['review_b'] is not None for row in near['positions']))
            self.assertEqual(near['reuse_count'], 6 if reverse else 0)
            quicker = 'a' if reverse else 'b'
            self.assertEqual(near[quicker]['stable_fps'],'30')
            self.assertEqual([r['reason'] for r in near[quicker]['unpaired']], ['expected_rate_omission']*6)
            self.assertEqual(near[quicker]['elapsed']['fraction'],'25/31')
            self.assertEqual(near['shared_elapsed'],exact['shared_elapsed'])
            self.assertEqual(near['scoring_map'],'alignment.pairs')
            self.assertTrue(near['review_only'])
            self.assertEqual(json.loads(json.dumps(near)),near)

    def test_repeat_flag_is_evidence_only(self):
        a = deck([F(i, 25) for i in range(5)])
        b = deck([F(i, 50) for i in range(9)])
        flags = TIMELINE['repeat_flags']([dict(repeat_pict=n) for n in (0, 0, 1, 0, 0)])
        result = review(dict(a=a, b=b), [[i, 2*i, 0] for i in range(5)], repeat_flags=dict(a=flags, b=[]),
                        durations=dict(a=['1/25']*5, b=['1/50']*9))
        self.assertEqual(result['a']['repeat_flags'], [dict(source=2, repeat_pict=1)])
        self.assertEqual([r['reason'] for r in result['b']['unpaired']], ['unverified']*4)
        self.assertEqual(result['reuse_count'], 0)

    def test_clock_gap_and_tails(self):
        # A's extra head and tail stay separate from B's middle hole.
        decks = dict(a=deck([F(i,25) for i in range(-1,7)]),b=deck([F(i,25) for i in [0,1,4,5]]))
        pairs = [[1,0,0],[2,1,1],[5,2,4],[6,3,1]]
        durations = dict(a=['1/25']*8,b=['1/25']*4)
        r = review(decks,pairs,mode='nearest',tolerance=1,durations=durations)
        self.assertEqual(r['b']['clock_gaps'],[dict(after=1,start='2/25',end='4/25')])
        self.assertEqual(r['b']['elapsed']['fraction'],'2/3')
        self.assertEqual(r['shared_elapsed'],dict(span='6/25',accepted_overlap='4/25',fraction='2/3'))
        self.assertEqual(r['a']['unpaired'],[dict(first=0,end=1,reason='leading_tail'),
                          dict(first=3,end=5,reason='other_clock_gap'),dict(first=7,end=8,reason='trailing_tail')])
        self.assertEqual([x['review_b'] for x in r['positions']],[None,0,1,None,None,2,3,None])

    def test_irregular_clock_and_rejected_pair(self):
        times = [F(x,100) for x in [0,4,8,12,14,16,18]]
        a = deck(times)
        # The slower interval is fully covered, and a failed match has
        # perfectly equal timestamps. Neither fact verifies image identity.
        pairs = equal(7)
        pairs.pop(2)
        timespan = ['1/25']*3+['1/50']*4
        r = review(dict(a=a,b=a),pairs,durations=dict(a=timespan,b=timespan))
        self.assertEqual(r['a']['rate_runs'],[dict(first=0,last=3,fps='25'),dict(first=3,last=6,fps='50')])
        self.assertIsNone(r['a']['stable_fps'])
        self.assertEqual(r['a']['clock_gaps'],[])
        self.assertEqual(r['a']['unpaired'],[dict(first=2,end=3,reason='unverified')])
        self.assertFalse(r['positions'][2]['agrees'])
        self.assertIsNone(r['positions'][2]['accepted_b'])
        self.assertEqual(r['positions'][2]['review_b'],2)
        self.assertEqual(r['a']['elapsed']['fraction'],'4/5')
        self.assertEqual(r['shared_elapsed']['fraction'],'4/5')

    def test_5994_tick_residual_is_not_a_missing_picture(self):
        a = deck([F(t,90000) for t in (0,1501,3003,4504,6006)])
        # The decoder reports 1501 ticks even before the two longer steps.
        r = review(dict(a=a,b=a), equal(5), durations=dict(a=['1501/90000']*5, b=['1501/90000']*5))
        self.assertEqual(r['a']['clock_gaps'], [])
        self.assertEqual(r['a']['stable_fps'], '60000/1001')
        self.assertEqual(r['a']['timing_residuals'], [
            dict(after=i, end_minus_next='-1/90000') for i in (1,3)])
        self.assertEqual(r['shared_elapsed']['fraction'], '7505/7507')

    def test_rational_field_phase_and_midpoint(self):
        base = F(1001,60000)
        a = deck([base*i for i in range(4)])
        for p in a['pictures']:
            p['source'] //= 2
        b = deck([2,2+2*base])
        frames = [dict(duration=3003)]*2
        durations = dict(a=output_durations(a,frames),b=output_durations(b,frames))
        self.assertEqual(durations['a'],['1001/60000']*4)
        pairs = [[0,0,0],[2,1,0]]
        decks = dict(a=a,b=b)
        miss = review(decks,pairs,durations=durations)
        self.assertEqual(miss['shared_elapsed'],dict(span='0',accepted_overlap='0',fraction=None))
        result=review(decks,pairs,mode='nearest',b_offset=2,tolerance=base,durations=durations)
        self.assertEqual([r['review_b'] for r in result['positions']],[0,0,1,1])
        self.assertEqual(result['positions'][1]['delta'],'-1001/60000')
        self.assertEqual(result['reuse_count'],2)
        self.assertEqual(result['shared_elapsed']['fraction'],'1/2')
        short=review(decks,pairs,mode='nearest',b_offset=2,tolerance='1/60',durations=durations)
        self.assertEqual([r['review_b'] for r in short['positions']],[0,None,1,None])

    def test_thin_evidence_and_bad_inputs(self):
        decks = dict(a=deck([0,1]), b=deck([0,1]))
        r = review(decks,[])
        self.assertEqual(r['a']['unpaired'],[dict(first=0,end=2,reason='no_anchor')])
        self.assertIsNone(r['shared_elapsed'])
        self.assertIsNone(r['a']['elapsed'])
        self.assertFalse(any(row['agrees'] for row in r['positions']))
        for params in [dict(mode='nearest'),dict(mode='nearest',tolerance=0.05),dict(mode='stretch'),
                       dict(mode='exact',tolerance='1/25'),dict(b_offset='1/0')]:
            with self.assertRaises(ValueError):
                review(decks,[],**params)
        for bad in [[[0,0,0],[1,0,0]], [[1,0,0],[0,1,0]], [[0,2,0]], [[True,1,1]]]:
            with self.assertRaises(ValueError):
                review(decks,bad)
        with self.assertRaises(ValueError):
            review(dict(a=deck([0,0]),b=deck([1,2])),[])


if __name__ == '__main__':
    unittest.main()
