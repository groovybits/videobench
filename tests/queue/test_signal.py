"""Run python3 -B tests/queue/test_signal.py with rustc available. Loopback only."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[2] / 'tools'
sys.path.insert(0, str(TOOLS))
from serve import Handler, static_site
from udp_signal import LoopbackSignal

REQUEST = {'signal': 'spts', 'mode': 'udp', 'multicast': False}


class SignalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.assets = static_site(test_signal=True)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.job = LoopbackSignal(self.folder / 'transport-iat', self.folder)
        self.server = server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.addCleanup(server.server_close)
        server.assets = self.assets
        server.test_signal = self.job
        host = f'127.0.0.1:{server.server_port}'
        server.hosts = {host}
        self.headers = {'Origin': 'http://' + host, 'X-VideoBench': '1', 'Content-Type': 'application/json'}
        threading.Thread(target=server.serve_forever, args=(.01,), daemon=True).start()
        self.addCleanup(server.shutdown)

    def post(self, expected, data=REQUEST, **headers):
        conn = HTTPConnection('127.0.0.1', self.server.server_port, timeout=12)
        try:
            body = data if isinstance(data, bytes) else json.dumps(data).encode()
            conn.request('POST', '/api/test-signal', body, {**self.headers, **headers})
            response = conn.getresponse()
            self.assertEqual(response.status, expected)
            self.assertEqual(response.getheader('Cache-Control'), 'no-store')
            self.assertIsNone(response.getheader('Access-Control-Allow-Origin'))
            raw = response.read()
            self.assertNotIn(str(self.folder).encode(), raw)
            result = json.loads(raw)
            if expected != 200:
                self.assertEqual(set(result), {'error'})
                self.assertTrue(0 < len(result['error']) <= 100)
            return result
        finally:
            conn.close()

    def test_disabled_by_default(self):
        marker = b'<meta name="videobench-signal" content="1">'
        self.assertNotIn(marker, static_site()['/videobench/'][1])
        self.assertNotIn(marker, self.assets['/videobench/tools.html'][1])
        for player in ('/videobench/', '/videobench/index.html'):
            self.assertEqual(self.assets[player][1].count(marker), 1)
        self.server.test_signal = None
        self.post(404)

    def test_reject_before_launch(self):
        with patch.object(self.job, 'capture') as capture:
            for headers in ({'Host': 'outside.invalid', 'Origin': 'http://outside.invalid'},
                            {'Origin': 'null'}, {'X-VideoBench': '0'}, {'Sec-Fetch-Site': 'same-site'},
                            {'Sec-Fetch-Site': 'cross-site'}):
                self.post(403, **headers)
            for headers in ({'Content-Type': 'text/plain'}, {'Content-Encoding': 'gzip'},
                            {'Transfer-Encoding': 'chunked'}, {'Content-Length': '0'}):
                self.post(400, **headers)
            for fields in ({'signal': '../other'}, {'mode': 'srt'}, {'multicast': 1},
                           {'multicast': 'false'}, {'host': 'outside.invalid'}, {'port': 5000},
                           {'sample': '/tmp/local.ts'}, {'duration': 6}):
                self.post(400, {**REQUEST, **fields})
            for body in (b'\xff', b'{}', b'[]', b'null',
                         b'{"signal":"spts","mode":"udp","mode":"rtp","multicast":false}'):
                self.post(400, body)
            self.post(413, json.dumps(REQUEST).encode().ljust(129))
            capture.assert_not_called()

    def test_failed_or_stalled_receiver_is_reaped(self):
        self.post(503)  # Missing binary.
        self.assertFalse(self.job.busy.locked())
        self.assertEqual(list(self.folder.iterdir()), [])
        executable = self.job.binary
        executable.write_text('#!/bin/sh\nexec /bin/sleep 10\n')
        executable.chmod(0o700)
        with patch('udp_signal.transmit') as send:
            self.post(504)
            send.assert_not_called()
        self.assertFalse(self.job.busy.locked())
        self.assertEqual(list(self.folder.iterdir()), [executable])

    def test_loopback_socket_restrictions(self):
        # Inspect live sender sockets and the exact receiver arguments before
        # the first packet. Do not start a receiver or send traffic in this test.
        for multicast in (False, True):
            with patch('udp_signal.subprocess.Popen') as launch, patch('udp_signal.wait_ready'), \
                    patch('udp_signal.transmit') as send:
                def check(sender, target, *_):
                    local = socket.inet_aton('127.0.0.1')
                    self.assertEqual(sender.getsockname()[0], '127.0.0.1')
                    self.assertEqual(target[0], '239.255.41.17' if multicast else '127.0.0.1')
                    args = launch.call_args.args[0][1:]
                    opts = dict(zip(args[::2], args[1::2]))
                    self.assertEqual(opts['--source'], '%s:%d' % sender.getsockname())
                    self.assertEqual(opts['--listen'], '%s:%d' % target)
                    self.assertEqual(opts.get('--interface'), '127.0.0.1' if multicast else None)
                    if multicast:
                        self.assertEqual(sender.getsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, 4), local)
                        self.assertEqual(sender.getsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL), 0)
                    raise OSError

                send.side_effect = check
                with self.assertRaises(OSError):
                    self.job.capture(self.assets, 'spts', 'udp', multicast)
                send.assert_called_once()

    def test_real_loopback(self):
        subprocess.run(['rustc', '--edition=2021', '-O', TOOLS / 'transport-iat/main.rs',
                        '-o', self.job.binary], check=True, timeout=60)
        for name, mode, multicast in [('spts', 'udp', False), ('mpts', 'rtp', True),
                                      ('mpts', 'udp', True), ('spts', 'rtp', False)]:
            with self.subTest(signal=name, mode=mode, multicast=multicast):
                payload = {'signal': name, 'mode': mode, 'multicast': multicast}
                with ThreadPoolExecutor(1) as worker:
                    future = worker.submit(self.post, 200, json.dumps(payload).encode().ljust(128),
                                           **{'Sec-Fetch-Site': 'same-origin'})
                    deadline = time.monotonic() + 2
                    while not self.job.busy.locked() and not future.done() and time.monotonic() < deadline:
                        time.sleep(.01)
                    self.assertTrue(self.job.busy.locked())
                    self.post(409)
                    result = future.result()
                self.assertEqual(set(result), {'report', 'sent', 'sample'})
                source = self.assets[f'/videobench/demo-{name}.js'][1].split(b"'")[1]
                sample = base64.b64decode(result['sample'], validate=True)
                self.assertEqual(sample, base64.b64decode(source, validate=True))
                self.assertEqual(result['sent'], (len(sample) + 1315) // 1316)
                report = result['report']
                self.assertEqual(report['schema'], 'transport-iat/1')
                self.assertEqual(report['mode'], mode)
                self.assertEqual(report['stop'], 'deadline')
                self.assertEqual(report['accepted'], result['sent'])
                self.assertEqual(report['sample_sha256'], hashlib.sha256(sample).hexdigest())
                self.assertEqual(report['sample_bytes'], len(sample))
                self.assertEqual(report['ts_packets'] * 188, len(sample))
                self.assertEqual(report['invalid'] + report['filtered'] + report['continuity_errors'], 0)
                self.assertEqual(report['rtp'], {'gap_slots': 0, 'late_or_duplicate': 0} if mode == 'rtp' else None)
                bins = report['timeline']['bins']
                self.assertEqual(len(bins), 24)
                self.assertGreaterEqual(sum(row['datagrams'] > 0 for row in bins), 19)
                self.assertEqual(list(self.folder.iterdir()), [self.job.binary])


if __name__ == '__main__':
    unittest.main()
