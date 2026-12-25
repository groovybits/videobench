# SPDX-License-Identifier: LGPL-2.1-or-later
"""Local loopback tests only. Generate one small MPEG-TS recording in memory."""
import contextlib
import errno
import http.server
import json
from pathlib import Path
import runpy
import select
import signal
import socketserver
import struct
import subprocess as sp
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

APP = Path(__file__).with_name('sample.py').resolve()
HOST = '127.0.0.1'
RETRY = ('--connect', '--retry-once')


@contextlib.contextmanager
def serve(handler):
    with socketserver.TCPServer((HOST, 0), handler) as server:
        server.calls = []
        thread = threading.Thread(target=server.serve_forever, args=(.01,), daemon=True)
        thread.start()
        try:
            yield f'{HOST}:{server.server_address[1]}', server.calls
        finally:
            server.shutdown()
            thread.join()


class Media(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.calls.append(self.path)
        paths = {'/first.ts': TS[:188*40], '/second.ts': TS[188*40:],
                 '/index.m3u8': b'#EXTM3U\n#EXTINF:4,\nold.ts\n#EXTINF:0.5,\nfirst.ts\n#EXTINF:0.5,\nsecond.ts\n',
                 '/large.m3u8': b'#EXTM3U\n#EXTINF:1,\nlarge.ts\n', '/large.ts': b'',
                 '/lie.m3u8': b'#EXTM3U\n#EXTINF:0.1,\nlong.ts\n', '/long.ts': LONG,
                 '/invalid.m3u8': b'#EXTM3U\n#EXTINF:0.1,\nbad.ts\n', '/bad.ts': bytes(188*5),
                 '/nested.m3u8': b'#EXTM3U\n#EXTINF:1,\nchild.m3u8\n',
                 '/unsafe.m3u8': b'#EXTM3U\n#EXTINF:1,\n../outside.ts\n',
                 '/key.m3u8': b'#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:1,\npart.ts\n'}
        if self.path == '/redirect.m3u8':
            self.send_response(302)
            self.send_header('Location', '/index.m3u8')
            self.end_headers()
            return
        body = paths.get(self.path, b'')
        self.send_response(200)
        self.send_header('Content-Length', str(2**21 if self.path == '/large.ts' else len(body)))
        self.end_headers()
        self.wfile.write(body)


class Camera(socketserver.StreamRequestHandler):
    def handle(self):
        for seq, method in enumerate(['DESCRIBE', 'SETUP', 'PLAY'], 1):
            first = self.rfile.readline()
            self.server.calls.append(method)
            assert first.startswith(method.encode()+b' rtsp://127.0.0.1:')
            while self.rfile.readline() not in (b'',b'\r\n'):
                pass
            headers = 'Session: test\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n'
            body = b''
            if seq == 1 and b'/short-header' in first and len(self.server.calls) == 1:
                self.wfile.write(b'RTSP/1.0 200 OK\r\nCSeq: 1\r\n')
                return
            if seq == 1:
                if b'/redirect' in first:
                    self.wfile.write(b'RTSP/1.0 302 Found\r\nLocation: rtsp://127.0.0.1:1/other\r\n\r\n')
                    return
                body = b'v=0\r\nm=video 0 RTP/AVP 33\r\na=control:trackID=0\r\n'
                if b'/live' in first:
                    body += b'a=range:npt=now-\r\n'
                if b'/other' in first:
                    body = body.replace(b'trackID=0', b'rtsp://127.0.0.1:1/other')
                headers = 'Content-Type: application/sdp\r\n'
            response = f'RTSP/1.0 200 OK\r\nCSeq: {seq}\r\n{headers}Content-Length: {len(body)}\r\n\r\n'
            self.wfile.write(response.encode()+body)
            if b'/other' in first:
                return
        self.wfile.write(b'$\x01\x00\x04RTCP')
        if b'/live-monitor' in first:
            # Cross the RTP clock wrap and keep sending until the caller
            # explicitly stops. No second connection or terminal timestamp.
            try:
                n = 0
                media = self.monitor_media
                group = 1316 * max(1, len(media) // (1316 * 400))
                for start in range(0, len(media), group):
                    for pos in range(start, min(start + group, len(media)), 1316):
                        stamp = (2**32 - 9000 + n * 500) % 2**32
                        rtp = struct.pack('!BBHII',128,33,n % 65536,stamp,123) + media[pos:pos+1316]
                        self.wfile.write(struct.pack('!BBH',36,0,len(rtp)) + rtp)
                        n += 1
                    time.sleep(.1)
            except ConnectionError:
                return
            return
        for n, pos in enumerate(range(0, len(TS), 1316)):
            stamp = n*500
            if b'/clock-reset' in first and n == 1:
                stamp = 2**32 - 1
            rtp = struct.pack('!BBHII',128,33,n,stamp,123) + TS[pos:pos+1316]
            self.wfile.write(struct.pack('!BBH',36,0,len(rtp)) + rtp)
            if n == 1 and b'/clock-reset' in first:
                return
            if pos == 0 and b'/live' in first and (len(self.server.calls) == 3 or b'/live-twice' in first):
                return
            if pos == 0 and b'/drop' in first and len(self.server.calls) == 3:
                self.wfile.write(b'$\x00\x00\x20partial')
                return
        if b'/live' in first:
            # Packet at the end marker is outside the capture window.
            rtp = struct.pack('!BBHII',128,33,n+1,90000,123) + TS[:188]
            self.wfile.write(struct.pack('!BBH',36,0,len(rtp)) + rtp)


class Unstable(Media):
    full = False

    def do_GET(self):
        calls = self.server.calls
        status = {'/busy.m3u8': 429, '/slow.m3u8': 504}.get(self.path)
        if status:
            calls.append(self.path)
            self.send_response(status)
            self.end_headers()
        elif self.path == '/second.ts' and self.path not in calls:
            # A successful first segment followed by a truncated response.
            calls.append(self.path)
            self.send_response(200)
            self.send_header('Content-Length', '188')
            self.end_headers()
            self.wfile.write(b'partial')
        elif self.path == '/first.ts' and self.path not in calls:
            calls.append(self.path)
            self.send_response(200)
            self.end_headers()
            count = (2**20 // 188 - 20) if self.full else 10
            self.wfile.write(TS[:188] * count)
        else:
            super().do_GET()


class Stalled(Media):
    def do_GET(self):
        self.server.calls.append(self.path)
        # Each byte arrives within the socket timeout. The supervisor still
        # has to stop the worker at the overall receive deadline.
        try:
            for b in b'HTTP/1.1 200 OK':
                self.wfile.write(bytes([b]))
                time.sleep(.5)
        except ConnectionError:
            pass


def generated(seconds):
    return sp.check_output(['ffmpeg','-nostdin','-v','error','-f','lavfi','-i',
        f'testsrc2=s=160x96:r=25:d={seconds}','-c:v','mpeg2video','-threads','1','-g','8','-f','mpegts','pipe:1'])


class MonitorTests(unittest.TestCase):
    def test_live_totals_and_retention(self):
        app = runpy.run_path(str(APP))
        stats = app['Monitor'](1, 188 * 4 + 17)
        packet = bytes.fromhex('47010010') + bytes(184)
        gap = bytes.fromhex('47010014') + bytes(184)
        reset = bytes.fromhex('470100370180') + bytes(182)
        error = bytes.fromhex('4781001a') + bytes(184)
        null = bytes.fromhex('471fff10') + bytes(184)
        stats.add(packet[:150], 0)
        stats.add(packet[150:] + packet + gap + reset + error + packet + null, .1)
        self.assertEqual((stats.packets, stats.continuity_errors, stats.transport_errors), (7, 1, 1))
        self.assertEqual(len(stats.previous), 1)
        self.assertEqual(stats.size, 188 * 4)
        self.assertEqual(bytes(stats.buckets[0][1]), reset + error + packet + null)
        stats.add(null, 31)
        self.assertEqual((stats.packets, stats.size), (8, 188))
        # Two simulated days of quiet and active periods, with no growing log.
        for t in range(32, 2 * 86400, 3):
            stats.add(null * 8, t)
        self.assertEqual((len(stats.buckets), stats.size), (1, 188 * 4))
        with self.assertRaises(app['Stop']):
            stats.add(bytes(188), 2 * 86400)

    def check_stop(self, by_eof, seconds=2):
        class LiveCamera(Camera):
            monitor_media = generated(40)

        with serve(LiveCamera) as (host, calls), tempfile.TemporaryDirectory() as folder:
            out = Path(folder)/'tail.ts'
            flags = ['--stop-on-eof'] if by_eof else []
            cmd = [sys.executable,'-IB',APP,'rtsp','--connect','--monitor',*flags,
                   '--seconds','1','--max-mib','1','--output',out]
            with sp.Popen(cmd, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.PIPE, bufsize=0) as child:
                try:
                    child.stdin.write(f'rtsp://{host}/live-monitor\n'.encode())
                    packets = elapsed = 0
                    while elapsed < seconds * 1000:
                        self.assertTrue(select.select([child.stdout], [], [], 5)[0])
                        line = child.stdout.readline()
                        self.assertNotIn(HOST.encode(), line)
                        self.assertLessEqual(len(line), 4096)
                        progress = json.loads(line)
                        self.assertEqual(progress['schema'], 'live-monitor/1')
                        self.assertEqual(progress['protocol'], 'rtsp')
                        self.assertEqual(progress['stop'], 'progress')
                        self.assertIsNone(progress['network_iat'])
                        self.assertGreaterEqual(progress['packets'], packets)
                        self.assertLessEqual(progress['sample_bytes'], 1024**2)
                        self.assertLessEqual(progress['sample_bytes'], 188 * progress['packets'])
                        self.assertFalse(out.exists())
                        elapsed, packets = progress['elapsed_ms'], progress['packets']
                    self.assertGreater(progress['pids'], 1)
                    self.assertGreater(progress['bitrate_bps'], 0)
                    self.assertGreater(packets * 188, progress['sample_bytes'])
                    if not by_eof:
                        child.send_signal(signal.SIGINT)
                    stdout, stderr = child.communicate(timeout=6)  # Closes the endpoint pipe.
                finally:
                    if child.poll() is None:
                        child.kill()
                self.assertNotIn(HOST.encode(), stdout + stderr)
                self.assertEqual(child.returncode, 0, stdout + stderr)
                receipt = json.loads(stdout.splitlines()[-1])
                self.assertEqual((receipt['schema'], receipt['stop']), ('live-sample/1', 'saved'))
                self.assertEqual(receipt['bytes'], out.stat().st_size)
                self.assertLessEqual(receipt['duration'], 1)
                self.assertEqual(out.stat().st_mode & 0o777, 0o600)
                self.assertTrue(out.read_bytes() in LiveCamera.monitor_media)
                self.assertEqual(calls, ['DESCRIBE','SETUP','PLAY'])

    def test_rtsp_monitor(self):
        self.check_stop(True)
        self.check_stop(False)

    def test_trim_monitor_burst(self):
        app = runpy.run_path(str(APP))
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)/'tail.ts'
            result = app['verify_and_save']('hls', LONG, out, 1, app['MIB'], None, time.monotonic()+4, trims=2)
            self.assertTrue(0 < result['duration'] <= 1)
            self.assertTrue(LONG.endswith(out.read_bytes()))
            self.assertEqual(result['packets'] * 188, out.stat().st_size)

    def test_hls_monitor(self):
        class Edge(Media):
            def do_GET(self):
                self.server.calls.append(self.path)
                if self.path == '/rolling.m3u8':
                    n = self.server.calls.count(self.path)
                    first = 10 if n == 1 else 11
                    lines = ['#EXTM3U', f'#EXT-X-MEDIA-SEQUENCE:{first}',
                             '#EXTINF:0.5,', f'{first}.ts', '#EXTINF:0.5,', f'{first+1}.ts']
                    if n == 3:
                        lines.append('#EXT-X-ENDLIST')
                    body = '\n'.join(lines).encode()
                else:
                    body = {'/11.ts': LONG[:188*40], '/12.ts': LONG[188*40:]}[self.path]
                self.send_response(200)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        with serve(Edge) as (host, calls), tempfile.TemporaryDirectory() as folder:
            out = Path(folder)/'tail.ts'
            p = sp.run([sys.executable,'-IB',APP,'hls','--connect','--monitor','--seconds','3','--output',out],
                       input=f'http://{host}/rolling.m3u8\n'.encode(), capture_output=True, timeout=8)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            self.assertNotIn(HOST.encode(), p.stdout + p.stderr)
            self.assertEqual(calls, ['/rolling.m3u8', '/11.ts', '/rolling.m3u8', '/12.ts', '/rolling.m3u8'])
            self.assertEqual(out.read_bytes(), LONG)
            lines = [json.loads(line) for line in p.stdout.splitlines()]
            self.assertEqual(lines[-2]['packets'], len(LONG)//188)
            self.assertEqual(lines[-1]['stop'], 'saved')

    def test_hls_monitor_limits(self):
        with serve(Unstable) as (host, calls), tempfile.TemporaryDirectory() as folder:
            out = Path(folder)/'tail.ts'
            for path, expected in [('busy',8), ('large',7), ('nested',4), ('invalid',6), ('redirect',4)]:
                calls.clear()
                p = sp.run([sys.executable,'-IB',APP,'hls',*RETRY,'--monitor','--max-mib','1','--output',out],
                           input=f'http://{host}/{path}.m3u8\n'.encode(), capture_output=True, timeout=5)
                self.assertEqual(p.returncode, expected, p.stdout + p.stderr)
                self.assertFalse(out.exists())
                self.assertEqual(calls.count('/'+path+'.m3u8'), 1)


class Tests(unittest.TestCase):
    def test_srt_disconnect_requires_established_media(self):
        app = runpy.run_path(str(APP))
        endpoint = app['urlsplit']('srt://127.0.0.1:4567')
        packet = b'\x47' + bytes(187)
        def read(chunks, *, opened=0, after=False, terminal=-errno.EIO):
            av = mock.Mock()
            av.avformat_network_init.return_value = 0
            av.av_dict_set.return_value = 0
            av.avio_open2.return_value = opened
            def receive(ctx, buf, size):
                if not chunks:
                    return terminal
                data = chunks.pop(0)
                buf[:len(data)] = data
                return len(data)
            av.avio_read_partial.side_effect = receive
            # One time to form the deadline, then two checks per read.
            clock = [0] * (2 + 2 * len(chunks)) + [5 if after else 1]
            with mock.patch.dict(app['srt'].__globals__, avio=lambda: av,
                                 time=mock.Mock(monotonic=mock.Mock(side_effect=clock))):
                return list(app['srt'](endpoint, 4))

        for data, opened, expected in [
            ([], -errno.EIO, 8),
            ([], 0, 8),
            ([packet * 2], 0, 8),
            ([packet + bytes(188) + packet], 0, 8),
            ([packet * 7], 0, app['DISCONNECT']),
            ([packet[:17], packet[17:] + packet * 2], 0, app['DISCONNECT']),
        ]:
            with self.subTest(chunks=len(data), opened=opened), self.assertRaises(app['Stop']) as error:
                read(data, opened=opened)
            self.assertEqual(error.exception.args[0], expected)
        for code in (-541478725, -errno.EIO, -errno.ETIMEDOUT):
            with self.subTest(terminal=code):
                # A late read cannot invalidate a completed window.
                self.assertEqual(read([packet * 7], after=True, terminal=code), [packet * 7])
                with self.assertRaises(app['Stop']) as error:
                    read([packet * 7], terminal=code)
                expected = 'TIMEOUT' if code == -errno.ETIMEDOUT else 'DISCONNECT'
                self.assertEqual(error.exception.args[0], app[expected])

    def test_srt_retry_can_finish_one_native_read_within_a_fixed_budget(self):
        app = runpy.run_path(str(APP))
        collect = app['collect']
        # Four requested seconds. The first SRT attempt takes 3.5 s and
        # the reconnect waits 250 ms. One blocking read can return after
        # the new session's last packet and after the original 9 s budget.
        def capture(kind, first_time, retry_time):
            now = 0.0
            clock = mock.Mock()
            clock.monotonic.side_effect = lambda: now
            def advance(dt):
                nonlocal now
                now += dt
            clock.sleep.side_effect = advance
            attempts, budgets = [], []
            def dispatch(cmd, **kwargs):
                budgets.append(kwargs['timeout'])
                elapsed = first_time if len(budgets) == 1 else retry_time
                if elapsed > kwargs['timeout']:
                    raise sp.TimeoutExpired(cmd, kwargs['timeout'], output=b'partial')
                advance(elapsed)
                if len(budgets) == 1:
                    return sp.CompletedProcess(cmd, app['TIMEOUT'], b'first')
                return sp.CompletedProcess(cmd, 0, b'replacement')
            with mock.patch.dict(collect.__globals__, time=clock), mock.patch.object(sp, 'run', side_effect=dispatch):
                try:
                    result = collect(kind, 'unused', 4, app['MIB'], {}, True, attempts)
                except app['Stop'] as error:
                    self.assertEqual(error.args[0], 8)
                    result = None
            return result, attempts, budgets

        self.assertEqual(capture('srt', 3.5, 6),
                         ((b'replacement', b'first'), ['timeout', 'received'], [9, 7.25]))
        # Never promote a killed worker's stdout or the earlier prefix on
        # a hard deadline. A slow initial attempt cannot buy another try.
        self.assertEqual(capture('srt', 3.5, 7.5),
                         (None, ['timeout', 'deadline'], [9, 7.25]))
        self.assertEqual(capture('srt', 5, 0), ((None, b'first'), ['timeout'], [9]))
        for kind in ('hls', 'rtsp'):
            self.assertEqual(capture(kind, 3.5, 6),
                             (None, ['timeout', 'deadline'], [9, 5.25]))

    def test_srt_timeout_preserves_only_verified_recordings(self):
        app = runpy.run_path(str(APP))
        first = sp.CompletedProcess([], app['TIMEOUT'], TS)
        probe = sp.run
        cap = app['MIB']
        noise = (b'G' + bytes(187)) * 7

        def run(calls, attempts, output, kind='srt'):
            def dispatch(cmd, **kwargs):
                if cmd[0] == 'ffprobe':
                    self.assertGreater(kwargs['timeout'], 0)
                    self.assertLessEqual(kwargs['timeout'], 4)
                    return probe(cmd, **kwargs)
                self.assertEqual(int(cmd[-1]), cap - (len(TS) if attempts else 0))
                item = calls.pop(0)
                if isinstance(item, BaseException):
                    raise item
                return item
            with mock.patch.object(sp, 'run', side_effect=dispatch), mock.patch.object(time, 'sleep'):
                url = {'srt': 'srt://127.0.0.1:4567', 'rtsp': 'rtsp://127.0.0.1:4567/live',
                       'hls': 'http://127.0.0.1:4567/live.m3u8'}[kind]
                return app['sample'](kind, url, output, 4, cap,
                                     retry_once=len(calls) == 2, attempts=attempts)

        for code, payload, outcome in [
            (None, None, None), (app['TIMEOUT'], LONG, 'timeout'),
            (app['DISCONNECT'], LONG, 'disconnected'), (8, b'', 'receive-error'),
            (0, b'', 'transport-data'), (0, TS[:-1], 'transport-data'),
            (0, noise, 'verification'), (0, LONG, 'received')
        ]:
            with self.subTest(outcome=outcome), tempfile.TemporaryDirectory() as folder:
                attempts, output = [], Path(folder) / 'capture.ts'
                calls = [first] if code is None else [first, sp.CompletedProcess([], code, payload)]
                result = run(calls, attempts, output)
                self.assertEqual(attempts, ['timeout'] + ([outcome] if outcome else []))
                replaced = outcome == 'received'
                self.assertEqual(result.get('retained_attempt'), None if replaced else 1)
                self.assertEqual(output.read_bytes(), LONG if replaced else TS)
                self.assertEqual(result['bytes'], output.stat().st_size)
                self.assertEqual(list(Path(folder).iterdir()), [output])

        # A prefix just below the cap can fit even if a retry cannot.
        stuffing = bytes.fromhex('471fff10') + bytes(184)
        near = TS + stuffing * ((cap - len(TS)) // 188)
        with tempfile.TemporaryDirectory() as folder:
            attempts, output = [], Path(folder) / 'capture.ts'
            calls = [sp.CompletedProcess([], app['TIMEOUT'], near), AssertionError('Unexpected retry')]
            result = run(calls, attempts, output)
            self.assertEqual(attempts, ['timeout'])
            self.assertEqual(result['retained_attempt'], 1)
            self.assertEqual(output.read_bytes(), near)

        for calls, kind, error in [
            ([first, sp.CompletedProcess([], 7, b'')], 'srt', 7),
            ([first, sp.CompletedProcess([], 0, bytes(cap))], 'srt', 7),
            ([first, sp.TimeoutExpired([], 1)], 'srt', 8),
            ([first, sp.CompletedProcess([], -15, b'')], 'srt', 8),
            ([sp.CompletedProcess([], app['TIMEOUT'], TS[:-1])], 'srt', 6),
            ([sp.CompletedProcess([], app['TIMEOUT'], noise)], 'srt', 9),
            ([sp.CompletedProcess([], app['TIMEOUT'], b'')], 'srt', 8),
            ([first], 'rtsp', 8), ([first], 'hls', 8)
        ]:
            with self.subTest(error=error, kind=kind), tempfile.TemporaryDirectory() as folder:
                with self.assertRaises(app['Stop']) as fault:
                    run(calls, [], Path(folder) / 'capture.ts', kind)
                self.assertEqual(fault.exception.args[0], error)
                self.assertEqual(list(Path(folder).iterdir()), [])

    def test_srt_library_selection(self):
        app = runpy.run_path(str(APP))
        full = Path('/opt/homebrew/Cellar/ffmpeg-full/9/lib/libavformat.63.1.101.dylib')
        basic = Path(str(full).replace('ffmpeg-full', 'ffmpeg'))
        preferred = Path('/opt/homebrew/opt/ffmpeg-full/lib/libavformat.dylib')
        fallback = Path('/opt/homebrew/opt/ffmpeg/lib/libavformat.dylib')
        # The receiver also resolves its own location to detect an app bundle.
        # Keep that lookup independent of the two Homebrew library choices.
        links = {preferred: full, fallback: basic}

        def resolve(path, *, strict=False):
            if path == APP:
                return APP
            self.assertTrue(strict)
            return links[path]

        supported = mock.Mock()
        supported.avio_find_protocol_name.return_value = b'srt'
        with (mock.patch.object(sys, 'platform', 'darwin'),
              mock.patch.object(app['os'], 'uname', return_value=mock.Mock(machine='arm64')),
              mock.patch.object(Path, 'resolve', resolve),
              mock.patch.object(Path, 'is_file', return_value=True),
              mock.patch.object(app['c'], 'CDLL') as load):
            load.return_value = supported
            self.assertIs(app['avio'](), supported)
            load.assert_called_once_with(str(full))

            load.reset_mock()
            load.side_effect = [OSError(), supported]
            self.assertIs(app['avio'](), supported)
            self.assertEqual(load.call_args_list, [mock.call(str(full)), mock.call(str(basic))])

            # Refuse a link escaping its formula even if the library exists.
            # An unloadable final choice must be classified as unavailable.
            links[preferred] = Path('/tmp/libavformat.dylib')
            load.reset_mock()
            load.side_effect = OSError()
            with self.assertRaises(app['Stop']) as fault:
                app['avio']()
            load.assert_called_once_with(str(basic))
            self.assertEqual(fault.exception.args, (3,))

    def test_mac_bundle_uses_only_its_own_srt_library(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(sys, 'platform', 'darwin'):
            contents = Path(folder).resolve() / 'Test.app/Contents'
            script = contents / 'Resources/Receivers/sample.py'
            script.parent.mkdir(parents=True)
            script.write_bytes(APP.read_bytes())
            libraries = runpy.run_path(str(script))['avformat_libraries']
            self.assertEqual(list(libraries()), [])
            lib = contents / 'Frameworks/libgvbavformat.dylib'
            lib.parent.mkdir()
            lib.touch()
            self.assertEqual(list(libraries()), [str(lib)])
            lib.rename(lib.with_suffix('.other'))
            lib.symlink_to(lib.with_suffix('.other'))
            self.assertEqual(list(libraries()), [])

    def request(self, kind, source, code, flags=('--connect',), existing=False):
        with tempfile.TemporaryDirectory() as folder:
            out = Path(folder)/'sample.ts'
            if existing:
                out.write_bytes(b'original')
            p = sp.run([sys.executable,'-IB',APP,kind,*flags,'--seconds','1','--max-mib','1','--output',out],
                input=source.encode()+b'\n',capture_output=True,timeout=13)
            self.assertNotIn(HOST.encode(),p.stdout+p.stderr)
            self.assertNotIn(b'private',p.stdout+p.stderr)
            self.assertNotIn(str(out).encode(),p.stdout+p.stderr)
            self.assertEqual(p.returncode,code,p.stderr)
            if existing:
                self.assertEqual(out.read_bytes(),b'original')
            elif code:
                self.assertEqual(list(Path(folder).iterdir()),[])
            else:
                self.assertEqual(out.read_bytes(),TS)
                self.assertEqual(out.stat().st_mode & 0o777,0o600)
                receipt = json.loads(p.stdout)
                self.assertEqual(receipt['duration'],1)
                self.assertFalse(receipt['remux'])
                self.assertIsNone(receipt['network_iat'])
            if '--connect' in flags:
                receipt = json.loads(p.stdout)
                self.assertEqual(receipt['schema'], 'live-sample/1')
                self.assertEqual(receipt['status'], code)
                self.assertEqual(receipt['protocol'], kind)
                self.assertEqual(receipt['retries'], max(0, len(receipt['attempts'])-1))
                if code:
                    self.assertNotIn('bytes', receipt)
                else:
                    self.assertEqual(receipt['stop'], 'saved')
                return receipt

    def test_retry_restarts_and_discards_partial_frames(self):
        with serve(Camera) as (host,calls):
            receipt = self.request('rtsp', f'rtsp://{host}/drop', 0, RETRY)
            self.assertEqual(calls, ['DESCRIBE','SETUP','PLAY']*2)
            self.assertEqual(receipt['attempts'], ['disconnected','received'])
        with serve(Unstable) as (host,calls):
            source = f'http://{host}/index.m3u8'
            chain = ['/index.m3u8','/first.ts','/second.ts']
            receipt = self.request('hls', source, 8)
            self.assertEqual(calls, chain)
            self.assertEqual(receipt['attempts'], ['disconnected'])
            calls.clear()
            receipt = self.request('hls', source, 0, RETRY)
            self.assertEqual(calls, chain*2)
            self.assertEqual(receipt['attempts'], ['disconnected','received'])
            self.assertEqual(receipt['retries'], 1)

    def test_overload_and_deadline(self):
        class NearLimit(Unstable):
            full = True

        with serve(NearLimit) as (host,calls):
            receipt = self.request('hls',f'http://{host}/index.m3u8',7,RETRY)
            self.assertEqual(receipt['attempts'], ['disconnected','byte-limit'])
            self.assertTrue(receipt['overload'])
            self.assertEqual(calls.count('/second.ts'), 1)
        with serve(Unstable) as (host,calls):
            for path,code,reason in [('busy',8,'server-busy'), ('large',7,'byte-limit'),
                                     ('slow',8,'timeout'), ('redirect',4,'hls-profile')]:
                calls.clear()
                receipt = self.request('hls',f'http://{host}/{path}.m3u8',code,RETRY)
                self.assertEqual(receipt['stop'], reason)
                self.assertEqual(receipt['overload'], path in ('busy','large'))
                self.assertEqual(receipt['timeouts'], 2 if path == 'slow' else 0)
                self.assertEqual(calls.count('/'+path+'.m3u8'), 2 if path == 'slow' else 1)
        with serve(Stalled) as (host,calls):
            start = time.monotonic()
            receipt = self.request('hls',f'http://{host}/index.m3u8',8,RETRY)
            self.assertEqual(receipt['stop'], 'deadline')
            self.assertEqual(receipt['timeouts'], 1)
            self.assertEqual(calls, ['/index.m3u8'])
            self.assertLess(time.monotonic()-start, 9)

    def test_hls_expired_segment(self):
        class Rolling(Media):
            code = 404
            def do_GET(self):
                if self.path == '/rolling.m3u8':
                    self.server.calls.append(self.path)
                    updated = self.server.calls.count(self.path) > 1
                    number = 2 if updated else 0
                    parts = ['first.ts', 'second.ts' if updated else 'expired.ts']
                    text = f'#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:{number}\n'
                    data = (text + ''.join('#EXTINF:0.5,\n' + part + '\n' for part in parts)).encode()
                    self.send_response(200)
                    self.send_header('Content-Length', str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                elif self.path == '/expired.ts':
                    self.server.calls.append(self.path)
                    self.send_response(self.code)
                    self.end_headers()
                else:
                    super().do_GET()

        for code in (404, 410):
            Rolling.code = code
            with serve(Rolling) as (host, calls):
                index = '/rolling.m3u8'
                result = self.request('hls', f'http://{host}{index}', 0, RETRY)
                self.assertEqual(calls, [index, '/first.ts', '/expired.ts', index, '/first.ts', '/second.ts'])
                self.assertEqual(result['attempts'], ['disconnected', 'received'])

    def test_hls(self):
        with serve(Media) as (host,calls):
            self.request('hls',f'http://{host}/index.m3u8',0)
            self.assertEqual(calls,['/index.m3u8','/first.ts','/second.ts'])
            for path,code in [('unsafe',4),('nested',4),('key',4),('redirect',4),
                              ('large',7),('invalid',6),('lie',11)]:
                calls.clear()
                self.request('hls',f'http://{host}/{path}.m3u8',code)
                if code == 4:
                    self.assertEqual(calls,['/'+path+'.m3u8'])

    def test_rtsp(self):
        with serve(Camera) as (host,calls):
            self.request('rtsp',f'rtsp://{host}/feed',0)
            self.assertEqual(calls,['DESCRIBE','SETUP','PLAY'])
            for path in ('redirect','other'):
                calls.clear()
                self.request('rtsp',f'rtsp://{host}/{path}',5)
                self.assertEqual(calls,['DESCRIBE'])

    def test_rtsp_live_eof_and_clock(self):
        with serve(Camera) as (host,calls):
            for path, code, attempts in [
                ('live', 0, ['disconnected', 'received']),
                ('live-twice', 8, ['disconnected', 'disconnected']),
                ('short-header', 0, ['disconnected', 'received']),
                ('clock-reset', 5, ['rtsp-profile']),
            ]:
                with self.subTest(path=path):
                    calls.clear()
                    receipt = self.request('rtsp', f'rtsp://{host}/{path}', code, RETRY)
                    self.assertEqual(receipt['attempts'], attempts)
                    self.assertEqual(calls.count('DESCRIBE'), len(attempts))

    def test_preflight(self):
        with serve(Media) as (host,calls):
            self.request('hls',f'http://{host}/index.m3u8',10,existing=True)
            self.request('hls',f'http://{host}/index.m3u8',2,flags=())
            self.request('hls','',2,flags=('http://private@'+host+'/index.m3u8',))
            for kind, text in [('rtsp',f'rtsp://private@{host}/feed'),
                               ('srt',f'srt://{host}?mode=listener'),
                               ('hls','file:///private/test.m3u8'),
                               ('hls',f'http://{host}/index.m3u8?private=value')]:
                self.request(kind,text,2)
            self.assertFalse(calls)


def setUpModule():
    global TS, LONG
    TS, LONG = generated(1), generated(2)


if __name__ == '__main__':
    unittest.main()
