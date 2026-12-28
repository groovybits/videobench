#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline controls for the local sequential encoder. Needs FFmpeg with libx264."""
import argparse
from array import array
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

TOOL = Path(__file__).resolve().parents[2] / 'tools' / 'encode-variants.py'
AVC = runpy.run_path(str(TOOL))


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

    def test_packet_duration_requires_a_full_regular_grid(self):
        duration = AVC['source_packet_duration']
        picture = dict(time_base='1/24000', r_frame_rate='24000/1001',
                       window_pts_us=[0, 41708, 83417], window_duration_us=125125)
        resample = AVC['resample_filter']
        picture.update(window_pictures=3, window_tick_step=1001)
        self.assertEqual(resample('24000/1001', picture), '')
        self.assertEqual(resample('24', picture), 'fps=fps=24:round=near')
        self.assertEqual(resample('24', dict(picture, r_frame_rate='0/0')), 'fps=fps=24:round=near')
        shifted = dict(time_base='1/1000000', r_frame_rate='25/1', window_pictures=3,
                       window_pts_us=[0, 40001, 80000], window_duration_us=120000)
        self.assertEqual(resample('25', shifted), 'fps=fps=25:round=near')
        self.assertEqual(duration(picture), ['-bsf:v', 'setts=pts=PTS:dts=DTS:duration=1001'])
        for change in [dict(time_base='1/600'), dict(window_duration_us=100000),
                       dict(window_pts_us=[0, 83417]), dict(window_pts_us=[0, 40000, 83417])]:
            altered = dict(picture, window_pictures=len(change.get('window_pts_us', picture['window_pts_us'])), **change)
            self.assertEqual(duration(altered), [])
            self.assertEqual(resample('24000/1001', altered), 'fps=fps=24000/1001:round=near')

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
            receipt = row['receipt']
            self.assertEqual(receipt['schema'], 'videobench.encode-check.v1')
            self.assertEqual([r['option'] for r in receipt['rows']],
                             ['Video', 'Rate', 'Preset', 'Pixel format', 'Size', 'Timing', 'GOP', 'Audio'])
            for item in receipt['rows']:
                self.assertEqual(set(item), {'option', 'requested', 'resolved', 'observed', 'status'})
                for text in item.values():
                    self.assertRegex(text, r'^[ -~]{1,128}$')
            video, rate, preset, pixel, size, timing, gop, audio = receipt['rows']
            self.assertEqual([r['status'] for r in receipt['rows']],
                             ['match', 'info', 'info', 'match', 'match', 'match', 'info', 'match'])
            self.assertEqual((video['requested'], video['resolved']), ('libx264', '-c:v libx264'))
            self.assertTrue(video['observed'].startswith('h264'))
            self.assertIn(row['profile'], video['observed'])
            self.assertEqual(rate['resolved'], '-b:v 800k' if i == 5 else f'-crf {17+i}')
            self.assertEqual(rate['requested'], '800 kb/s' if i == 5 else f'CRF {17+i}')
            self.assertEqual(rate['observed'], f"{row['measured_file_kbps']:.1f} kb/s file average")
            self.assertEqual(preset['resolved'], '-preset fast')
            self.assertEqual(pixel['observed'], 'yuv420p')
            self.assertEqual((size['requested'], size['observed']), ('Source size', '96x64'))
            self.assertIn('source timestamps match', timing['observed'])
            if limits[i] is not None:
                self.assertIn(f'-bf {limits[i]}', gop['resolved'])
            self.assertEqual(audio['resolved'], '-an')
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

    def test_scale_preserves_gap_and_fps_resamples(self):
        out = self.root / 'transforms'
        self.invoke(self.source, out, '--seconds', '1', '--variant', '22:fast:::::64x48',
                    '--variant', '22:fast:48:0:libx264:yuv420p:128x80:30000/1001:128', success=True)
        data = json.loads((out/'manifest.json').read_text())
        scaled, converted = data['variants']
        self.assertTrue(data['audio'])
        self.assertEqual(data['source']['window_pictures'], 11)
        self.assertEqual(scaled['window_pts_us'], data['source']['window_pts_us'])
        self.assertTrue(scaled['same_window_pts'])
        self.assertIsNone(scaled['audio_codec'])
        self.assertEqual((scaled['width'], scaled['height']), (64, 48))
        self.assertEqual((converted['requested_width'], converted['requested_height']), (128, 80))
        self.assertEqual((converted['width'], converted['height']), (128, 80))
        self.assertEqual((converted['fps'], converted['avg_frame_rate']), ('30000/1001', '30000/1001'))
        self.assertEqual(converted['window_pts_us'], [round(i * 1001000 / 30) for i in range(30)])
        self.assertFalse(converted['same_window_pts'])
        self.assertEqual((converted['audio_codec'], converted['audio_kbps']), ('aac', 128))
        checks = {item['option']:item for item in converted['receipt']['rows']}
        self.assertEqual(checks['Size']['resolved'], "scale='clip(2*round(80*dar/2),2,128)':'clip(2*round(128/dar/2),2,80)'"
                         ":flags=lanczos,setsar=1,pad=128:80:-1:-1")
        self.assertEqual(checks['Timing']['status'], 'match')
        self.assertIn('fps=fps=30000/1001:round=near', checks['Timing']['resolved'])
        self.assertIn('30 frames', checks['Timing']['observed'])
        self.assertEqual(checks['Audio']['resolved'], '-c:a aac -b:a 128k')
        self.assertIn('AAC, 44100 Hz, mono, ', checks['Audio']['observed'])
        self.assertNotIn('source', checks['Audio']['observed'])
        self.assertGreater(converted['measured_audio_kbps'], 0)
        self.assertLessEqual(converted['audio_duration_us'], 1000000)
        spec = AVC['variant']('22:fast:48:0:libx264:yuv420p:128x80:30000/1001:128')
        # Keep the correct average while perturbing just one presentation timestamp.
        converted['window_pts_us'][2] += 50
        with self.assertRaisesRegex(argparse.ArgumentTypeError, 'Output frame timestamps'):
            AVC['encode_receipt'](spec, data['source'], converted, 0, 1)
        rejected = self.root / 'missing-audio'
        self.invoke(out/scaled['file'], rejected, '--variant', '20:fast', '--variant', '20:fast:::::::128')
        self.assertFalse(rejected.exists())

    def test_aac_receipt_reports_resampling_and_replays_old_manifests(self):
        source = self.root / 'high-rate.mov'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=25:duration=0.4', '-f', 'lavfi', '-i',
                        'sine=frequency=997:sample_rate=192000:duration=0.4', '-ac', '2',
                        '-c:a', 'pcm_s24le', '-c:v', 'libx264', '-threads:v', '1', str(source)],
                       check=True, timeout=15)
        spec = AVC['variant']('22:fast:::::::128')
        record = AVC['encode'](source, self.root / 'resampled', 'end', [spec])
        master, (output,) = record['source'], record['variants']
        self.assertEqual((master['audio_sample_rate'], output['audio_sample_rate']), (192000, 96000))
        audio = output['receipt']['rows'][-1]
        self.assertEqual(audio['requested'], 'AAC 128 kb/s')
        self.assertIn('AAC, 96000 Hz (source 192000 Hz), stereo, ', audio['observed'])
        self.assertEqual(output['audio_channel_layout'], 'stereo')
        verify = AVC['encode_receipt']
        for label in ('/private/name', '5.1', None):
            unknown = dict(output, audio_channel_layout=label)
            observed = verify(spec, master, unknown, 0, 'end')['rows'][-1]['observed']
            self.assertIn(', 2 channels, ', observed)
            self.assertNotIn('/private', observed)
        with self.assertRaisesRegex(argparse.ArgumentTypeError, 'channel count'):
            verify(spec, master, dict(output, audio_channels=0), 0, 'end')
        # Older jobs verify their stored receipt by recomputing the original text.
        del output['audio_channel_layout']
        del master['audio_channel_layout']
        legacy = verify(spec, master, output, 0, 'end')['rows'][-1]
        self.assertEqual(legacy['observed'], f"AAC, {output['measured_audio_kbps']:.1f} kb/s average")

    def test_fragmented_full_range_take(self):
        source = self.root / 'camera.mp4'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-i', str(self.source),
                        '-an', '-vf', 'scale=out_range=full', '-color_range', 'pc',
                        '-fps_mode', 'passthrough', '-c:v', 'libx264', '-threads', '1', '-bf', '0',
                        '-g', '8', '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
                        str(source)], check=True, timeout=15)
        spec = AVC['variant']('22:fast:48')
        record = AVC['encode'](source, self.root / 'full-range', 'end', [spec])
        original, (variant,) = record['source'], record['variants']
        self.assertEqual((original['color_range'], variant['color_range']), ('pc', 'pc'))
        self.assertEqual(variant['window_pts_us'], original['window_pts_us'])
        self.assertEqual(variant['window_pictures'], 23)
        pixel = variant['receipt']['rows'][3]
        self.assertEqual(pixel['requested'], 'yuv420p')
        self.assertEqual(pixel['observed'], variant['pixel_format'] + ' (full range)')
        verify = AVC['encode_receipt']
        alias = dict(variant, pixel_format='yuvj420p')
        self.assertEqual(verify(spec, original, alias, 0, 'end')['rows'][3]['status'], 'match')
        for master, output in [(dict(original, color_range='tv'), alias),
                               (original, dict(alias, color_range=None)),
                               (original, dict(alias, pixel_format='yuvj422p'))]:
            with self.assertRaisesRegex(argparse.ArgumentTypeError, 'Output pixel format differs'):
                verify(spec, master, output, 0, 'end')

    def test_unsupported_format_and_mismatched_output_never_publish(self):
        encode = AVC['encode']
        spec = AVC['variant']('28:ultrafast')
        out = self.root / 'unsupported'
        with patch.dict(encode.__globals__, formats_for=lambda codec: ['yuv444p']):
            with self.assertRaisesRegex(argparse.ArgumentTypeError, 'does not support yuv420p'):
                encode(self.source, out, 1, [spec])
        self.assertFalse(out.exists())
        measure = AVC['measure']

        def different_format(path, *args, **kwargs):
            measured = measure(path, *args, **kwargs)
            if path != self.source:
                measured['pixel_format'] = 'yuv444p'
            return measured

        out = self.root / 'substituted-format'
        with patch.dict(encode.__globals__, measure=different_format):
            with self.assertRaisesRegex(argparse.ArgumentTypeError, 'Output pixel format differs'):
                encode(self.source, out, 1, [spec])
        self.assertFalse((out/'manifest.json').exists())

    def test_receipt_flags_clock_changes_and_rejects_wrong_arguments(self):
        out = self.root / 'clock-check'
        self.invoke(self.source, out, '--seconds', '1', '--start-seconds', '1',
                    '--variant', '28:ultrafast', success=True)
        record = json.loads((out/'manifest.json').read_bytes())
        variant, = record['variants']
        spec = AVC['variant']('28:ultrafast')
        args = (spec, record['source'], variant, 1, 1)
        self.assertEqual(AVC['encode_receipt'](*args), variant['receipt'])
        variant['window_pts_us'][3] += 1
        variant['same_window_pts'] = False
        timing = AVC['encode_receipt'](*args)['rows'][5]
        self.assertEqual(timing['status'], 'warning')
        self.assertIn('source timestamps differ', timing['observed'])
        self.assertIn('trim=start=1:end=2', timing['resolved'])
        with self.assertRaisesRegex(argparse.ArgumentTypeError, 'Output dimensions'):
            AVC['encode_receipt'](spec, dict(record['source'], width='/private/sensitive'),
                                  dict(variant, width='/private/sensitive'), 1, 1)
        argv = variant['encode_argv']
        argv[argv.index('-crf')+1] = '30'
        with self.assertRaisesRegex(argparse.ArgumentTypeError, 'FFmpeg -crf differs'):
            AVC['encode_receipt'](*args)

    def test_delayed_audio_preserves_offset_at_late_start(self):
        master = self.root / 'delayed.mov'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=12:duration=2', '-f', 'lavfi', '-i',
                        'sine=frequency=440:sample_rate=48000:duration=2',
                        '-vf', "select='not(eq(n,23))',setpts=PTS+1/TB", '-af', 'asetpts=PTS+2.25/TB',
                        '-fps_mode', 'passthrough', '-c:v', 'libx264', '-threads', '1',
                        '-c:a', 'pcm_s16le', str(master)], check=True, timeout=15)
        out = self.root / 'late-audio'
        self.invoke(master, out, '--start-seconds', '1', '--seconds', 'end',
                    '--variant', '22:fast:::::::128', success=True)
        row = json.loads((out/'manifest.json').read_text())['variants'][0]
        self.assertTrue(row['same_window_pts'])
        self.assertEqual((row['audio_sample_rate'], row['audio_channels']), (48000, 1))
        self.assertLessEqual(row['audio_start_us'] + row['audio_duration_us'], row['duration_us'] + 22)
        # AAC priming may precede the first audible sample. Decode against the movie clock.
        pcm = subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-copyts', '-i', str(out/row['file']),
                                       '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0',
                                       '-f', 's16le', 'pipe:1'], timeout=5)
        samples = array('h', pcm)
        if sys.byteorder != 'little':
            samples.byteswap()
        onset = next(i for i, value in enumerate(samples) if abs(value) > 1000)
        self.assertAlmostEqual(onset / 48000, 0.25, delta=0.003)

    def test_transform_limits(self):
        for settings in [dict(width=16), dict(height=64), dict(width=True, height=16),
                         dict(width=15, height=32), dict(width=3841, height=32),
                         dict(width=32, height=15), dict(width=32, height=2161),
                         dict(fps=30), dict(fps='29.97'), dict(fps='25,reverse'),
                         dict(audio_kbps=True), dict(audio_kbps=96.0), dict(audio_kbps=64)]:
            with self.subTest(settings=settings), self.assertRaises(argparse.ArgumentTypeError):
                AVC['recipe'](crf=22, preset='fast', **settings)
        with self.assertRaisesRegex(argparse.ArgumentTypeError, '100,000'):
            AVC['check_formats']([AVC['variant']('22:fast::::::60')],
                                 dict(width=96, height=64, window_duration_us=2000000000))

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
