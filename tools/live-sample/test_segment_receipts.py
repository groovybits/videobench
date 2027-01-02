# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated HLS responses; no sockets, media files, or external services."""
import io
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import time
import unittest
from unittest import mock

APP = Path(__file__).with_name('sample.py')
M = runpy.run_path(str(APP))
PACKETS = [bytes([0x47, n, 0, 0x10]) + bytes(184) for n in range(2)]


class Response:
    status = 200

    def __init__(self, body):
        self.body = body

    def getheader(self, name):
        return str(len(self.body)) if name == 'Content-Length' else None

    def read(self, size):
        return self.body[:size]


class Connection:
    calls = []
    polls = 0
    mp4 = False

    def __init__(self, *args, **kwargs):
        pass

    def request(self, method, path, **kwargs):
        self.path = path
        self.calls.append(path)

    def getresponse(self):
        if self.path == '/live.m3u8':
            type(self).polls += 1
            if self.mp4:
                body = b'#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:1,\na.m4s\n'
            elif self.polls == 1:
                body = b'#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:40\n#EXTINF:1,\na.ts\n'
            else:
                body = (b'#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:40\n#EXTINF:1,\na.ts\n'
                        b'#EXT-X-DISCONTINUITY\n#EXTINF:1.25,\nb.ts\n#EXT-X-ENDLIST\n')
        else:
            body = {'/a.ts': PACKETS[0]*3, '/b.ts': PACKETS[1]*4}[self.path]
        return Response(body)

    def close(self):
        pass


class Input:
    buffer = io.BytesIO(b'http://127.0.0.1/live.m3u8')


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        Connection.calls, Connection.polls, Connection.mp4 = [], 0, False
        Input.buffer = io.BytesIO(b'http://127.0.0.1/live.m3u8')

    def run_worker(self, *, full=False, stalled=False):
        r, w = os.pipe()
        if full:
            os.set_blocking(w, False)
            try:
                while True:
                    os.write(w, b'x'*512)
            except BlockingIOError:
                pass
        try:
            with tempfile.TemporaryFile() as out:
                args = ['python', 'worker', 'hls', '3', str(1024*1024), '--monitor', '--segment-fd', str(w)]
                with mock.patch.object(sys, 'argv', args), mock.patch.object(sys, 'stdin', Input()), \
                     mock.patch.object(sys, 'stdout', out), \
                     mock.patch('http.client.HTTPConnection', Connection), \
                     mock.patch('time.sleep', lambda _: None), \
                     mock.patch('signal.signal'), \
                     mock.patch('select.select', side_effect=(lambda *args: ([], [], [])) if stalled else __import__('select').select):
                    code = M['receive']()
                out.seek(0)
                data = out.read()
            os.close(w)
            w = -1
            raw = os.read(r, 65536)
            return code, data, raw
        finally:
            os.close(r)
            if w >= 0:
                os.close(w)

    def test_changing_playlist_and_fmp4(self):
        code, output, raw = self.run_worker()
        self.assertEqual(code, 0)
        self.assertEqual(output, PACKETS[0]*3 + PACKETS[1]*4)
        records = [json.loads(line) for line in raw.splitlines()]
        self.assertEqual([(r['offset'], r['length'], r['duration'], r['sequence'],
                           r['discontinuity'], r['discontinuity_sequence']) for r in records],
                         [(0, 564, '1', 40, False, 0), (564, 752, '1.25', 41, True, 1)])
        self.assertEqual(Connection.calls, ['/live.m3u8', '/a.ts', '/live.m3u8', '/b.ts'])
        Connection.mp4 = True
        Input.buffer = io.BytesIO(b'http://127.0.0.1/live.m3u8')
        self.assertEqual(self.run_worker(), (4, b'', b''))
        self.assertEqual(Connection.calls[-1], '/live.m3u8')

    def test_stalled_output_times_out(self):
        code, output, raw = self.run_worker(stalled=True)
        self.assertEqual((code, output, raw), (13, b'', b''))

    def test_full_receipt_pipe_fails_without_waiting(self):
        start = time.monotonic()
        code, output, _ = self.run_worker(full=True)
        self.assertEqual(code, 8)
        self.assertEqual(output, PACKETS[0]*3)
        self.assertLess(time.monotonic() - start, 2)


if __name__ == '__main__':
    unittest.main()
