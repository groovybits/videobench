# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/stream_language.py · synthetic AAC language through both TS muxers."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

TOOLS = Path(__file__).resolve().parents[2] / 'tools'


def run(*args):
    return subprocess.check_output(args, stdin=subprocess.DEVNULL, timeout=60)


def probe(path):
    return json.loads(run('ffprobe', '-v', 'error', '-protocol_whitelist', 'file',
                          '-select_streams', 'a', '-show_entries', 'stream=codec_name:stream_tags:format_tags',
                          '-of', 'json', path))


def languages(info):
    # MP4 normally writes "und" for an unspecified language. TS may omit it.
    return [track.get('tags', {}).get('language', 'und') for track in info['streams']]


class StreamLanguage(unittest.TestCase):
    def check_delivery(self, language):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        source, sweep, delivery = root / 'source.mp4', root / 'sweep', root / 'delivery'
        tag = ['-metadata:s:a:0', f'language={language}'] if language else []
        # The worker selects a:0 even when the second track is the default.
        run('ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-f', 'lavfi', '-i', 'testsrc2=s=256x144:r=24:d=2',
            '-f', 'lavfi', '-i', 'sine=sample_rate=48000:d=2', '-map', '0:v', '-map', '1:a', '-map', '1:a',
            '-c:v', 'libx264', '-threads:v', '1', '-preset', 'ultrafast', '-c:a', 'aac',
            '-metadata', 'title=source-only-title', '-metadata:s:a:0', 'handler_name=source-only-handler',
            *tag, '-metadata:s:a:1', 'language=fra', '-disposition:a:0', '0', '-disposition:a:1', 'default',
            '-n', source)
        original = probe(source)
        expected = language or 'und'
        self.assertEqual(languages(original), [expected, 'fra'])
        self.assertEqual(original['streams'][0]['tags']['handler_name'], 'source-only-handler')
        self.assertEqual(original['format']['tags']['title'], 'source-only-title')

        run(sys.executable, '-IB', TOOLS / 'encode-variants.py', source, sweep, '--seconds', 'end',
            '--variant', '22:fast:24:2:::256x144::96', '--variant', '22:fast:24:2:::128x72::96')
        run(sys.executable, '-IB', TOOLS / 'package-variants.py', '--sweep', sweep, '--output', delivery,
            '--segment-seconds', '1')
        manifest = json.loads((sweep / 'manifest.json').read_text())
        variants = manifest['variants']
        self.assertEqual([row['id'] for row in variants], ['VB01', 'VB02'])
        self.assertNotIn('source-only-', json.dumps(manifest))
        for item in [manifest['source'], *variants]:
            with self.subTest(manifest=item.get('id', 'source')):
                if language:
                    self.assertEqual(item.get('audio_language'), language)
                else:
                    self.assertNotIn('audio_language', item)
        for row in variants:
            slot = row['id']
            segments = sorted((delivery / slot).glob('*.ts'))
            self.assertEqual(len(segments), 2)
            for path in [sweep / row['file'], delivery / (slot + '.ts'), *segments]:
                with self.subTest(output=path.relative_to(root)):
                    info = probe(path)
                    self.assertEqual([track['codec_name'] for track in info['streams']], ['aac'])
                    self.assertNotIn('source-only-', json.dumps(info))
                    self.assertEqual(languages(info), [expected])

        # A second, otherwise identical rendition with a different language
        # must not change the soundtrack when the player switches quality.
        second = variants[1]
        path = sweep / second['file']
        replacement = root / 'changed.mp4'
        run('ffmpeg', '-nostdin', '-v', 'error', '-i', path, '-map', '0', '-c', 'copy',
            '-metadata:s:a:0', 'language=fra', '-n', replacement)
        replacement.replace(path)
        self.assertEqual(languages(probe(path)), ['fra'])
        second.update(bytes=path.stat().st_size, sha256=hashlib.sha256(path.read_bytes()).hexdigest())
        (sweep / 'manifest.json').write_text(json.dumps(manifest))
        rejected = root / 'rejected'
        result = subprocess.run([sys.executable, '-IB', TOOLS / 'package-variants.py', '--sweep', sweep,
                                 '--output', rejected, '--segment-seconds', '1'], capture_output=True, timeout=60)
        self.assertEqual(result.returncode, 1)
        self.assertIn(b'audio language', result.stderr)
        self.assertFalse(rejected.exists())

    def test_selected_language(self):
        self.check_delivery('spa')

    def test_unspecified_language(self):
        self.check_delivery(None)


if __name__ == '__main__':
    unittest.main()
