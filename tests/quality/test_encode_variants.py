#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline controls for the local sequential encoder. Needs FFmpeg with libx264."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

TOOL = Path(__file__).resolve().parents[2] / 'tools' / 'encode-variants.py'


class Variants(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        scratch = TemporaryDirectory()
        cls.addClassCleanup(scratch.cleanup)
        cls.root = Path(scratch.name)
        cls.source = cls.root / 'private test & take.mov'
        # One missing presentation at 250 ms must remain missing in every encode.
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n',
                        '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=12:duration=2',
                        '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2',
                        '-vf', "select='not(eq(n,3))'", '-fps_mode', 'passthrough',
                        '-c:v', 'libx264', '-threads', '1', '-c:a', 'aac',
                        '-metadata', 'title=do-not-copy', str(cls.source)], check=True, timeout=15)

    def invoke(self, source, out, *args, success=False):
        run = subprocess.run([sys.executable, '-IB', str(TOOL), str(source), str(out), *args],
                             capture_output=True, text=True, timeout=30)
        self.assertEqual(run.returncode, 0 if success else 2, run.stdout + run.stderr)
        self.assertNotIn(self.source.name, run.stdout + run.stderr)
        return run

    def test_six_preserve_clocks_and_strip_metadata(self):
        out = self.root / 'suite'
        options = ['--seconds', '1']
        limits = (None, None, 0, 2, 16, 0)
        for i, suffix in enumerate(('', ':6', '::0', ':6:2', '::16')):
            options += ['--variant', f'{17+i}:fast{suffix}']
        options += ['--variant', '800k:fast:48:0:libx264:yuv420p']
        result = self.invoke(self.source, out, *options, success=True)
        text = (out / 'manifest.json').read_text()
        for secret in [self.source.name, str(self.root), 'do-not-copy']:
            self.assertNotIn(secret, text)
        manifest = json.loads(text)
        self.assertEqual(manifest['schema'], 'videobench.variants.v1')
        self.assertTrue(manifest['ffmpeg_version'] and manifest['ffprobe_version'] and manifest['tool_version'])
        source = manifest['source']
        expected = [round(n * 1000000 / 12) for n in range(12) if n != 3]
        self.assertEqual(source['window_pts_us'], expected)
        self.assertEqual(source['indexed_pictures'], 23)
        self.assertEqual(source['duration_us'], 2000000)
        self.assertEqual(source['sha256'], hashlib.sha256(self.source.read_bytes()).hexdigest())
        self.assertEqual(len(manifest['variants']), 6)
        labels = [f'VB{n:02d}' for n in range(1, 7)]
        self.assertEqual([line.split()[0] for line in result.stdout.splitlines()], labels)
        for i, row in enumerate(manifest['variants']):
            self.assertEqual(row['id'], labels[i])
            self.assertTrue(row['file'].startswith(row['id'] + '-'))
            self.assertEqual(row['preset'], 'fast')
            self.assertEqual(row['max_b_frames'], limits[i])
            argv = row['encode_argv']
            if i == 5:
                self.assertEqual((row['crf'], row['bitrate_kbps'], row['max_gop']), (None, 800, 48))
                self.assertEqual(argv[argv.index('-b:v')+1], '800k')
                self.assertNotIn('-crf', argv)
            else:
                self.assertEqual((row['crf'], row['bitrate_kbps'], row['max_gop']), (17+i, None, 6 if i % 2 else None))
                self.assertEqual(argv[argv.index('-crf')+1], str(17+i))
                self.assertNotIn('-b:v', argv)
            self.assertEqual([argv[j+1] for j, flag in enumerate(argv) if flag == '-bf'],
                             [] if limits[i] is None else [str(limits[i])])
            self.assertEqual(row['encoder'], 'libx264')
            self.assertEqual((row['codec'], row['pixel_format']), ('h264', 'yuv420p'))
            self.assertTrue(row['encoder_core'])
            self.assertTrue(row['same_window_pts'])
            self.assertEqual(row['window_pts_us'], expected)
            self.assertEqual((row['window_pictures'], row['indexed_pictures']), (11, 11))
            self.assertEqual(row['duration_us'], 1000000)
            self.assertGreaterEqual(row['elapsed_ms'], 0)
            data = (out / row['file']).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), row['sha256'])
            self.assertEqual(len(data), row['bytes'])
            self.assertNotIn(b'do-not-copy', data)
            probe = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
                                             'stream=codec_name,pix_fmt,has_b_frames', '-of', 'json',
                                             str(out / row['file'])], timeout=5)
            streams = json.loads(probe)['streams']
            self.assertEqual([s['codec_name'] for s in streams], ['h264'])
            self.assertEqual(streams[0]['pix_fmt'], 'yuv420p')
            if limits[i] == 0:
                self.assertEqual(streams[0]['has_b_frames'], 0)

    def test_duration_is_a_ceiling(self):
        out = self.root / 'full'
        self.invoke(self.source, out, '--variant', '24:veryfast', success=True)
        manifest = json.loads((out / 'manifest.json').read_text())
        self.assertEqual(manifest['seconds'], 8)
        row = manifest['variants'][0]
        self.assertEqual(row['duration_us'], 2000000)
        self.assertEqual(row['window_pictures'], 23)
        self.assertTrue(row['same_window_pts'])

    def test_encode_to_end_rebases_only_the_selected_interval(self):
        for start, count in [(0, 23), (1, 12)]:
            with self.subTest(start=start):
                out = self.root / f'from-{start}'
                self.invoke(self.source, out, '--variant', '18:fast', '--start-seconds', str(start),
                            '--seconds', 'end', success=True)
                manifest = json.loads((out / 'manifest.json').read_text())
                self.assertEqual((manifest['start_seconds'], manifest['seconds']), (start, 'end'))
                row = manifest['variants'][0]
                expected = [round((n - 12*start) * 1000000 / 12) for n in range(12*start, 24) if n != 3]
                for stream in (manifest['source'], row):
                    self.assertEqual(stream['window_pictures'], count)
                    self.assertEqual(stream['window_pts_us'], expected)
                self.assertEqual((row['indexed_pictures'], row['first_pts_us']), (count, 0))
                self.assertTrue(row['same_window_pts'])

    def test_refuse_unsafe_input(self):
        alias = self.root / 'alias.mov'
        alias.symlink_to(self.source)
        playlist = self.root / 'renamed.mp4'
        playlist.write_text('#EXTM3U\n#EXTINF:1,\nhttps://example.invalid/clip.mp4\n')
        script = self.root / 'concat.mp4'
        script.write_text('ffconcat version 1.0\nfile "another.mp4"\n')
        for item in [alias, playlist, script, self.root, 'https://example.invalid/name.mp4',
                     self.source.as_uri(), 'pipe:0', 'concat:one.mp4|two.mp4']:
            with self.subTest(source=item):
                out = self.root / 'rejected'
                self.invoke(item, out, '--variant', '18:fast')
                self.assertFalse(out.exists())

    def test_input_limits_and_no_overwrite(self):
        out = self.root / 'bounds'
        good = ['--variant', '18:fast']
        for args in [[], good*7, [*good, '--seconds', '0'], [*good, '--seconds', '2147483648'],
                     *[[*good, '--start-seconds', s] for s in ['-1', '0.5', '2', '2147483648']],
                     *[['--variant',s] for s in ['52:fast', '18:invalid', '18:fast:0', '18:fast:601',
                                                 '18:medium;touch bad', '18:medium:-1', '18:fast::-1',
                                                 '18:fast:6:17', '18:fast::true', '18:fast::2.0',
                                                 '18:fast:6:', '18:fast::1:2', '0k:fast', '1000001k:fast',
                                                 '1.5k:fast', '800:fast', '1M:fast',
                                                 '22:fast:48:0:copy:yuv420p', '22:fast:48:0:libx265:rgb24']]]:
            with self.subTest(args=args):
                self.invoke(self.source, out, *args)
                self.assertFalse(out.exists())
        out.mkdir()
        existing = out / 'VB01-crf18-fast.mp4'
        existing.write_bytes(b'preserved')
        self.invoke(self.source, out, *good)
        self.assertEqual(list(out.iterdir()), [existing])
        self.assertEqual(existing.read_bytes(), b'preserved')


if __name__ == '__main__':
    unittest.main()
