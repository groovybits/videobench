# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/package_delivery.py · offline H.264/AAC delivery round trip."""
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

TOOLS = Path(__file__).resolve().parents[2] / 'tools'
QUEUE = [sys.executable, '-IB', TOOLS / 'variant-queue.py']
SWEEP = [sys.executable, '-IB', TOOLS / 'encode-variants.py']
PACKAGE = [sys.executable, '-IB', TOOLS / 'package-variants.py']
FFMPEG = ['ffmpeg', '-nostdin', '-v', 'error', '-xerror']
SIZES = {'VB01': (256, 144), 'VB02': (128, 72)}


def run(*args, reject=False):
    result = subprocess.run(args, capture_output=True, timeout=60)
    if (result.returncode != 0) != reject or result.returncode < 0 or b'Traceback' in result.stderr:
        raise AssertionError((args, result.returncode, result.stderr.decode(errors='replace')))
    return result.stderr if reject else result.stdout


def snapshot(root):
    return {p.relative_to(root): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob('*') if p.is_file()}


def pictures(path):
    output = run(*FFMPEG, '-protocol_whitelist', 'file', '-i', path, '-map', '0:v:0',
                 '-fps_mode', 'passthrough', '-threads:v', '1', '-f', 'framemd5', '-')
    return [line.rsplit(b',', 1)[1].strip() for line in output.splitlines() if not line.startswith(b'#')]


def uris(lines):
    return [line for line in lines if line and not line.startswith('#')]


class Delivery(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.master = self.root / 'source.mp4'
        run(*FFMPEG, '-f', 'lavfi', '-i', 'testsrc2=s=256x144:r=24:d=5',
            '-f', 'lavfi', '-i', 'sine=frequency=350:sample_rate=48000:duration=5',
            '-c:v', 'libx264', '-preset', 'ultrafast', '-threads:v', '1', '-c:a', 'aac', '-n', self.master)

    def inspect_media(self, path, size, with_audio):
        entries = 'stream=index,codec_name,time_base,width,height,sample_rate:packet=stream_index,pts,flags'
        info = json.loads(run('ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-show_entries',
                              entries, '-of', 'json', path))
        self.assertEqual(len(info['streams']), 2 if with_audio else 1)
        video = info['streams'][0]
        self.assertEqual((video['codec_name'], video['width'], video['height']), ('h264', *size))
        if path.suffix != '.mp4':
            for stream in info['streams']:
                self.assertEqual(stream['time_base'], '1/90000')

        def times(stream, keys=False):
            return [p['pts'] * Fraction(stream['time_base']) for p in info['packets']
                    if p['stream_index'] == stream['index'] and (not keys or 'K' in p['flags'])]

        # Remuxing can shift the origin. Keep the original audio lead and every PTS.
        # With B-frames the packet order differs from the presentation order.
        start = min(times(video))
        self.assertEqual(sorted(t - start for t in times(video)), [Fraction(i, 24) for i in range(120)])
        self.assertEqual([t - start for t in times(video, keys=True)], [0, 2, 4])
        frames = pictures(path)
        self.assertEqual(len(frames), 120)
        if not with_audio:
            return start, (frames, [], None)
        audio = info['streams'][1]
        self.assertEqual((audio['codec_name'], audio['sample_rate']), ('aac', '48000'))
        aac = run(*FFMPEG, '-protocol_whitelist', 'file', '-i', path, '-map', '0:a:0',
                  '-c:a', 'copy', '-f', 'adts', '-')
        self.assertTrue(aac)
        return start, (frames, [t - start for t in times(audio)], hashlib.sha256(aac).hexdigest())

    def check_delivery(self, flag, folder, originals, *, with_audio=True):
        output = self.root / 'delivery'
        command = [*PACKAGE, flag, folder, '--output', output, '--segment-seconds', '2']
        before = snapshot(folder)
        run(*command)
        self.assertEqual(snapshot(folder), before)
        master = (output / 'master.m3u8').read_text().splitlines()
        self.assertEqual(master[0], '#EXTM3U')
        self.assertEqual(sum(line.startswith('#EXT-X-STREAM-INF:') for line in master), 2)
        self.assertCountEqual(uris(master), [slot + '/index.m3u8' for slot in SIZES])
        self.assertEqual(sum('mp4a.40.2' in line for line in master), 2 if with_audio else 0)
        receipt = json.loads((output / 'receipt.json').read_text())
        self.assertEqual(receipt['schema'], 'videobench.delivery.v1')
        self.assertNotIn(str(self.root), json.dumps(receipt))
        delivered = snapshot(output)
        files = {name.as_posix(): dict(bytes=(output / name).stat().st_size, sha256=digest)
                 for name, digest in delivered.items() if name != Path('receipt.json')}
        self.assertEqual(receipt['files'], files)
        self.assertCountEqual([row['id'] for row in receipt['variants']], SIZES)
        origins = set()
        for slot, size in SIZES.items():
            with self.subTest(slot=slot):
                _, original = self.inspect_media(originals[slot], size, with_audio)
                row = next(v for v in receipt['variants'] if v['id'] == slot)
                self.assertIs(row['audio'], with_audio)
                self.assertEqual((row['pictures'], row['audio_packets']), (120, len(original[1])))
                ts_start, continuous = self.inspect_media(output / (slot + '.ts'), size, with_audio)
                self.assertEqual(continuous, original)
                playlist = output / slot / 'index.m3u8'
                lines = playlist.read_text().splitlines()
                self.assertEqual(lines[0], '#EXTM3U')
                self.assertEqual(lines[-1], '#EXT-X-ENDLIST')
                self.assertEqual([Fraction(line.split(':')[1].split(',')[0]) for line in lines
                                  if line.startswith('#EXTINF:')], [2, 2, 1])
                segments = uris(lines)
                self.assertEqual(len(segments), 3)
                for i, name in enumerate(segments):
                    self.assertRegex(name, r'^[A-Za-z0-9_-]+\.ts$')
                    self.assertEqual(pictures(playlist.parent / name), original[0][48*i:48*(i+1)])
                hls_start, segmented = self.inspect_media(playlist, size, with_audio)
                self.assertEqual(segmented, original)
                # Recover this particular service from its HLS track, not
                # the independent continuous copy or an auto-selected variant.
                restored = self.root / f'recovered-{slot}.ts'
                run(*FFMPEG, '-protocol_whitelist', 'file', '-copyts', '-i', playlist,
                    '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-muxdelay', '0',
                    '-mpegts_copyts', '1', '-n', restored)
                self.assertEqual(self.inspect_media(restored, size, with_audio), (hls_start, original))
                origins.add((ts_start, hls_start))
        self.assertEqual(len(origins), 1, 'Renditions must use the same presentation clock.')
        run(*command, reject=True)
        self.assertEqual(snapshot(output), delivered)

    def test_queue(self):
        queue = self.root / 'queue'
        recipe = self.root / 'recipe.json'
        variants = [dict(crf=22, preset='fast', max_gop=48, max_b_frames=0, width=w, height=h,
                         audio_kbps=96) for w, h in SIZES.values()]
        recipe.write_text(json.dumps(dict(schema='videobench.sweep.v1', seconds='end', variants=variants)))
        run(*QUEUE, 'init', queue, self.master, recipe)
        refused = self.root / 'refused'
        command = [*PACKAGE, '--queue', queue, '--output', refused, '--segment-seconds', '2']
        run(*command, reject=True)
        self.assertFalse(refused.exists())
        run(*QUEUE, 'worker', queue, '--name', 'local-test')
        originals = {slot: queue / slot / (slot + '.mp4') for slot in SIZES}
        self.check_delivery('--queue', queue, originals)
        # Change a minor version byte without changing the movie length or pictures.
        movie = originals['VB02']
        data = bytearray(movie.read_bytes())
        data[11] ^= 1
        movie.write_bytes(data)
        run(*command, reject=True)
        self.assertFalse(refused.exists())

    def test_sweep_with_b_frames(self):
        sweep = self.root / 'sweep'
        run(*SWEEP, self.master, sweep, '--seconds', 'end', '--variant', '22:fast:48:2:::256x144::96',
            '--variant', '22:fast:48:2:::128x72::96')
        manifest = json.loads((sweep / 'manifest.json').read_text())
        originals = {item['id']: sweep / item['file'] for item in manifest['variants']}
        self.check_delivery('--sweep', sweep, originals)
        originals['VB02'].unlink()
        refused = self.root / 'refused'
        run(*PACKAGE, '--sweep', sweep, '--output', refused, '--segment-seconds', '2', reject=True)
        self.assertFalse(refused.exists())

    def test_misaligned_keyframes(self):
        # Both files are valid, but the second has no keyframe at the first switch.
        sweep = self.root / 'sweep'
        run(*SWEEP, self.master, sweep, '--seconds', 'end', '--variant', '22:fast:48:0',
            '--variant', '28:fast:72:0')
        refused = self.root / 'refused'
        before = snapshot(self.root)
        run(*PACKAGE, '--sweep', sweep, '--output', refused, '--segment-seconds', '2', reject=True)
        self.assertFalse(refused.exists())
        self.assertEqual(snapshot(self.root), before)

    def test_video_only_sweep(self):
        sweep = self.root / 'sweep'
        run(*SWEEP, self.master, sweep, '--seconds', 'end', '--variant', '22:fast:48:0:::256x144',
            '--variant', '22:fast:48:0:::128x72')
        manifest = json.loads((sweep / 'manifest.json').read_text())
        originals = {item['id']: sweep / item['file'] for item in manifest['variants']}
        self.check_delivery('--sweep', sweep, originals, with_audio=False)

    def test_matching_keyframe_pts_but_different_decode_clocks(self):
        sweep = self.root / 'sweep'
        run(*SWEEP, self.master, sweep, '--seconds', 'end', '--variant', '22:fast:48:2:::256x144::96',
            '--variant', '22:fast:48:0:::128x72::96')
        # Observe the mismatch in the encoded packets independently of the recipe.
        decode_times = []
        for movie in sorted(sweep.glob('*.mp4')):
            info = json.loads(run('ffprobe', '-v', 'error', '-protocol_whitelist', 'file',
                                  '-show_entries', 'stream=codec_name,time_base:packet=stream_index,pts,dts,flags',
                                  '-of', 'json', movie))
            video, audio = info['streams']
            self.assertEqual(audio['codec_name'], 'aac')
            base = Fraction(video['time_base'])
            keys = [p for p in info['packets'] if p['stream_index'] == 0 and 'K' in p['flags']]
            self.assertEqual([p['pts'] * base for p in keys], [0, 2, 4])
            decode_times.append([p['dts'] * base for p in keys])
        self.assertNotEqual(decode_times[0][1], decode_times[1][1])
        refused = self.root / 'refused'
        before = snapshot(self.root)
        error = run(*PACKAGE, '--sweep', sweep, '--output', refused, '--segment-seconds', '2', reject=True)
        self.assertIn(b'VB02 does not switch cleanly', error)
        self.assertFalse(refused.exists())
        self.assertEqual(snapshot(self.root), before)


if __name__ == '__main__':
    unittest.main()
