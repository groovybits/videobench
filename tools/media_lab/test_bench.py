"""Local host integration tests. Use Python 3.11+ and FFmpeg with lavfi and FFV1."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

CLI = Path(__file__).with_name('bench.py')


class MediaLab(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.output = Path(tmp.name) / 'result'

    def invoke(self, *args):
        return subprocess.run([sys.executable, '-B', CLI, *args], capture_output=True,
                              timeout=180 if "av2" in args else 45, text=True)

    def test_list(self):
        run = self.invoke('list')
        self.assertEqual(run.returncode, 0, run.stderr)
        report = json.loads(run.stdout)
        self.assertEqual(report['status'], 'listed')
        self.assertIn('ffv1', report['encoders'])
        self.assertIn('ffv1', report['decoders'])

    def test_video(self):
        run = self.invoke('video','--out',self.output,'--encoder','ffv1','--decoder','ffv1')
        self.assertEqual(run.returncode, 0, run.stderr)
        result = json.loads(run.stdout)
        self.assertEqual(result['status'], 'passed')
        self.assertEqual(result['decoded']['normalized_frames'], 24)
        self.assertEqual(result['input']['sha256'], result['decoded']['sha256'])
        self.assertNotIn(str(self.output), run.stdout)

    def test_encode_only_and_overwrite_refused(self):
        args = ['video','--out',self.output,'--encoder','ffv1']
        run = self.invoke(*args)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(json.loads(run.stdout)['status'], 'encoded')
        self.assertNotEqual(self.invoke(*args).returncode, 0)
        self.assertEqual((self.output/'report.json').read_text(), run.stdout)

    def test_missing_encoder_is_not_substituted(self):
        run = self.invoke('video','--out',self.output,'--encoder','videobench_absent_encoder')
        self.assertEqual(run.returncode, 2)
        self.assertEqual(json.loads(run.stdout)['status'], 'unavailable')
        self.assertEqual([x.name for x in self.output.iterdir()], ['report.json'])

    def test_wrong_decoder_is_not_success(self):
        run = self.invoke('video','--out',self.output,'--encoder','ffv1','--decoder','h264')
        self.assertEqual(run.returncode, 1)
        self.assertEqual(json.loads(run.stdout)['stage'], 'decode')
        self.assertEqual(json.loads(run.stdout)['status'], 'failed')

    def test_av2_requires_reference_tools(self):
        args = ['av2', '--avm', self.output.parent, '--out', self.output]
        for qp in ('-1', '256'):
            self.assertEqual(self.invoke(*args, '--qp', qp).returncode, 2)
            self.assertFalse(self.output.exists())
        run = self.invoke(*args)
        self.assertEqual(run.returncode, 2)
        result = json.loads(run.stdout)
        self.assertEqual(result['status'], 'unavailable')
        self.assertEqual(result['stage'], 'reference')
        self.assertNotIn('encoded', result)
        self.assertNotIn(str(self.output.parent), run.stdout)

    @unittest.skipUnless(os.environ.get('AVM_BIN'), 'Set AVM_BIN to run the reference codec')
    def test_av2_round_trip(self):
        run = self.invoke('av2', '--avm', os.environ['AVM_BIN'], '--out', self.output)
        self.assertEqual(run.returncode, 0, run.stdout)
        result = json.loads(run.stdout)
        self.assertEqual(result['status'], 'passed')
        self.assertTrue(result['experimental'])
        self.assertEqual(result['decoded']['frames'], 6)
        self.assertEqual(result['encoded']['fourcc'], 'AV02')
        self.assertEqual((self.output/'encoded.ivf').read_bytes()[8:12], b'AV02')
        self.assertNotIn('preview', result)
        self.assertFalse((self.output/'preview.mp4').exists())

    def test_input_limits(self):
        for args in (['--encoder','ffv1 -i'], ['--encoder','ffv1','--preview'],
                     ['--encoder','ffv1','--kbps','0'], ['--encoder','ffv1','--container','tee']):
            self.assertEqual(self.invoke('video','--out',self.output,*args).returncode, 2)
            self.assertFalse(self.output.exists())
        self.assertEqual(self.invoke('loopback','https://example.invalid/').returncode, 2)


if __name__ == '__main__':
    unittest.main()
