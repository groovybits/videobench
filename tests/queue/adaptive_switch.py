# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/adaptive_switch.py · force local HLS switches and recover TS."""
from fractions import Fraction
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

TOOLS = Path(__file__).resolve().parents[2] / 'tools'
FFMPEG = ['ffmpeg', '-nostdin', '-v', 'error', '-n']
LOCAL = ['-protocol_whitelist', 'file', '-copyts']
CLOCK = 90_000


def run(*args):
    return subprocess.check_output(args, timeout=60)


def fingerprints(path):
    # Switching between independent TS muxers can trip FFmpeg's continuity
    # counter check on the forced playlist. Fail on decode errors and check
    # every payload and PTS. Keep -xerror on the MP4s and recovered TS.
    strict = ['-err_detect', 'explode', '-max_error_rate', '0'] if path.suffix == '.m3u8' else ['-xerror']
    # Keep native picture sizes through decoder reconfiguration. Strip ADTS
    # headers so each compressed AAC packet can be compared with its MP4 source.
    data = run(*FFMPEG, *strict, *LOCAL, '-i', path, '-map', '0:v:0', '-map', '0:a:0',
               '-threads:v', '1', '-noautoscale', '-fps_mode', 'passthrough', '-enc_time_base:v', '1:90000',
               '-c:a', 'copy', '-bsf:a', 'aac_adtstoasc', '-f', 'framehash', '-')
    bases, tracks = {}, ([], [])
    offset = 0 if path.suffix == '.mp4' else 2 * CLOCK
    for line in data.decode().splitlines():
        if line.startswith('#tb '):
            _, index, base = line.split()
            bases[int(index.rstrip(':'))] = Fraction(base)
        elif not line.startswith('#'):
            stream, _, pts, _, _, digest, *_ = line.split(',')
            i = int(stream)
            tracks[i].append((int(pts) * bases[i] * CLOCK - offset, digest.strip()))
    return tracks


class AdaptiveSwitch(unittest.TestCase):
    def test_switch_and_recover(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        source, sweep, hls = root / 'source.mp4', root / 'sweep', root / 'hls'
        run(*FFMPEG, '-xerror', '-f', 'lavfi', '-i', 'testsrc2=s=256x144:r=24:d=5',
            '-f', 'lavfi', '-i', 'anoisesrc=seed=7:amplitude=0.1:sample_rate=48000:duration=5',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-threads:v', '1', '-c:a', 'aac', source)
        run(sys.executable, '-IB', TOOLS / 'encode-variants.py', source, sweep, '--seconds', 'end',
            '--variant', '22:fast:48:2:::256x144::160', '--variant', '30:fast:48:2:::128x72::96')
        run(sys.executable, '-IB', TOOLS / 'package-variants.py', '--sweep', sweep,
            '--output', hls, '--segment-seconds', '2')

        variants = json.loads((sweep / 'manifest.json').read_text())['variants']
        originals = {v['id']: fingerprints(sweep / v['file']) for v in variants}
        for video, audio in originals.values():
            self.assertEqual([pts for pts, _ in video], [i * 3750 for i in range(120)])
            # 48 kHz AAC, 1024 samples per packet, including encoder priming.
            self.assertEqual([pts for pts, _ in audio], [i * 1920 for i in range(-1, 235)])

        master = (hls / 'master.m3u8').read_text().splitlines()
        media = {Path(uri).parent.name: hls / uri for uri in master if not uri.startswith('#')}
        self.assertCountEqual(media, originals)
        # Both generated playlists use identical relative names and durations.
        lines = media['VB01'].read_text().splitlines()
        self.assertEqual(lines, media['VB02'].read_text().splitlines())
        segments = [line for line in lines if not line.startswith('#')]
        self.assertEqual(len(segments), 3)
        # With B-frames the AAC cut can precede the displayed picture boundary.
        # Read only the cut times from TS. All expected hashes come from MP4.
        cuts = [[t for t, _ in fingerprints(path.parent / segments[1])[1]] for path in media.values()]
        self.assertTrue(cuts[0])
        self.assertEqual(cuts[0], cuts[1])
        middle_pts = set(cuts[0])
        for first, middle in [('VB01', 'VB02'), ('VB02', 'VB01')]:
            with self.subTest(first=first):
                order = iter([first, middle, first])
                switched = hls / f'from-{first}.m3u8'
                switched.write_text(''.join((line if line.startswith('#') else f'{next(order)}/{line}')
                                            + '\n' for line in lines))
                a, sound_a = originals[first]
                b, sound_b = originals[middle]
                expected = a[:48] + b[48:96] + a[96:]
                audio = [y if x[0] in middle_pts else x for x, y in zip(sound_a, sound_b)]
                self.assertEqual(fingerprints(switched), (expected, audio))
                recovered = switched.with_suffix('.ts')
                copy = ['-c', 'copy', '-muxdelay', '0', '-mpegts_copyts', '1']
                run(*FFMPEG, *LOCAL, '-i', switched, '-map', '0:v:0', '-map', '0:a:0', *copy, recovered)
                self.assertEqual(fingerprints(recovered), (expected, audio))

                # Missing the switch leaves the picture clock intact.
                fixed, _ = fingerprints(media[first])
                self.assertEqual([t for t, _ in fixed], [t for t, _ in expected])
                self.assertEqual([i for i, frame in enumerate(fixed) if frame != expected[i]],
                                 list(range(48, 96)))

                # Switch only video. Both clocks still match, but the middle AAC payloads must fail.
                wrong = hls / f'wrong-audio-{first}.ts'
                run(*FFMPEG, *LOCAL, '-i', switched, '-protocol_whitelist', 'file', '-i', media[first],
                    '-map', '0:v:0', '-map', '1:a:0', *copy, wrong)
                pictures, sound = fingerprints(wrong)
                self.assertEqual(pictures, expected)
                self.assertEqual(sound, sound_a)
                self.assertEqual([x[0] for x, y in zip(sound, audio) if x != y], cuts[0])


if __name__ == '__main__':
    unittest.main()
