# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/delivery_playlist.py · local playlist and byte-count fixtures."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest

TOOL = Path(__file__).resolve().parents[2] / 'tools/delivery_playlist.py'
write_master = runpy.run_path(str(TOOL))['write_master']
VOD = """#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-INDEPENDENT-SEGMENTS
#EXTINF:2.000000,
seg-00000.ts
#EXTINF:2.000000,
seg-00001.ts
#EXTINF:0.250000,
seg-00002.ts
#EXT-X-ENDLIST
"""


class DeliveryPlaylist(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.master = self.folder / 'master.m3u8'
        self.first = self.variant('VB01')
        self.index = self.folder / 'VB01/index.m3u8'

    def variant(self, slot, scale=1):
        directory = self.folder / slot
        directory.mkdir()
        (directory / 'index.m3u8').write_text(VOD)
        for i, packets in enumerate([1, 3, 2]):
            (directory / f'seg-{i:05d}.ts').write_bytes(bytes(188 * packets * scale))
        return dict(id=slot, width=640, height=360, audio=True,
                    fps='30000/1001', codecs='avc1.64001F,mp4a.40.2')

    def test_measured_rates_and_order(self):
        second = self.variant('VB02', 2)
        second.update(width=1280, height=720, fps='60')
        report = write_master(self.folder, [second, self.first])
        self.assertNotIn(str(self.folder), json.dumps(report))
        self.assertEqual((report['master'], report['target_duration'], report['segments'],
                          report['duration_us']), ('master.m3u8', 2, 3, 4_250_000))
        # The peak includes the 250 ms tail with its neighbor, never the tail alone.
        self.assertEqual(report['variants'][0], dict(id='VB01', playlist='VB01/index.m3u8',
                                                     bandwidth=3343, average_bandwidth=2124, bytes=1128))
        self.assertEqual(self.master.read_text(), """#EXTM3U
#EXT-X-VERSION:6
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-STREAM-INF:BANDWIDTH=3343,AVERAGE-BANDWIDTH=2124,RESOLUTION=640x360,FRAME-RATE=29.970,CODECS="avc1.64001F,mp4a.40.2"
VB01/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6685,AVERAGE-BANDWIDTH=4247,RESOLUTION=1280x720,FRAME-RATE=60.000,CODECS="avc1.64001F,mp4a.40.2"
VB02/index.m3u8
""")

    def test_video_only_and_no_overwrite(self):
        row = dict(self.first, audio=False, codecs='avc1.42c01e')
        write_master(self.folder, [row])
        self.assertIn('CODECS="avc1.42c01e"', self.master.read_text())
        with self.assertRaises(FileExistsError):
            write_master(self.folder, [self.first])

    def reject(self, rows):
        with self.assertRaises(ValueError):
            write_master(self.folder, rows)
        self.assertFalse(self.master.exists())

    def test_invalid_rows(self):
        self.reject([])
        self.reject([self.first] * 2)
        self.reject([self.first] * 7)
        for change in [dict(id='../VB01'), dict(id='VB07'), dict(width=True), dict(fps='1/0'),
                       dict(audio=False), dict(codecs='avc1.64001F,mp4a.40.2"\nelsewhere')]:
            with self.subTest(change=change):
                self.reject([dict(self.first, **change)])

    def test_reject_nonlocal_or_malformed(self):
        for old, new in [('seg-00001.ts', '../seg-00001.ts'), ('seg-00000.ts', 'https://invalid/'),
                         ('seg-00000.ts', 'seg-00001.ts'), ('#EXT-X-ENDLIST', ''),
                         ('#EXT-X-INDEPENDENT-SEGMENTS', '#EXT-X-KEY:METHOD=AES-128,URI="key"'),
                         ('#EXTINF:', '#EXT-X-DISCONTINUITY\n#EXTINF:'),
                         ('DURATION:2', 'DURATION:0'), ('DURATION:2', 'DURATION:11'),
                         ('seg-00001.ts', 'seg-00001.ts\x0b'), ('2.000000', '0.010000'),
                         ('2.000000', '2.600000'), ('0.250000', '0.000000')]:
            with self.subTest(new=new):
                self.index.write_text(VOD.replace(old, new))
                self.reject([self.first])

    def test_clock_drift_and_mixed_audio(self):
        second = self.variant('VB02')
        self.reject([self.first, dict(second, audio=False, codecs='avc1.64001F')])
        for other in [VOD.replace('2.000000', '2.000600'),
                      VOD.replace('DURATION:2', 'DURATION:3'),
                      VOD.replace('#EXTINF:0.250000,\nseg-00002.ts\n', '')]:
            (self.folder / 'VB02/index.m3u8').write_text(other)
            self.reject([self.first, second])

    def test_short_single_segment(self):
        header = VOD.split('#EXTINF:')[0]
        self.index.write_text(header + '#EXTINF:0.250000,\nseg-00000.ts\n#EXT-X-ENDLIST\n')
        self.reject([self.first])

    def test_bad_files(self):
        for path in [self.index, self.index.parent / 'seg-00000.ts', self.index.parent]:
            with self.subTest(path=path):
                renamed = path.rename(self.folder / 'other')
                path.symlink_to(renamed)
                self.reject([self.first])
                path.unlink()
                renamed.rename(path)
        (self.index.parent / 'seg-00000.ts').write_bytes(b'')
        self.reject([self.first])


if __name__ == '__main__':
    unittest.main()
