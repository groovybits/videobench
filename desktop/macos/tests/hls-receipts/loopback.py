#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run separately on macOS: python3 -IB desktop/macos/tests/hls-receipts/loopback.py.

Requires Swift, xcrun and FFmpeg. Binds only 127.0.0.1; all media is generated.
"""
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import signal
import subprocess
import sys
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[4]
MAC = ROOT / 'desktop/macos'
TEST = MAC / 'tests/hls-receipts'


def run():
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
                        '-i', 'testsrc2=size=160x90:rate=10', '-f', 'lavfi',
                        '-i', 'sine=frequency=880:sample_rate=48000', '-t', '8',
                        '-c:v', 'mpeg2video', '-g', '10', '-c:a', 'mp2', '-f', 'hls',
                        '-hls_time', '1', '-hls_list_size', '0', '-hls_segment_filename',
                        str(directory / 'segment-%02d.ts'), str(directory / 'generated.m3u8')],
                       check=True, timeout=20)
        segments = [path.read_bytes() for path in sorted(directory.glob('segment-*.ts'))]
        assert len(segments) == 8 and all(len(s) % 188 == 0 for s in segments)
        combined = directory / 'main.swift'
        combined.write_text((MAC / 'Sources/HLSSegmentReceipts.swift').read_text() +
                            (TEST / 'loopback.swift').read_text())
        arch = subprocess.check_output(['uname', '-m'], text=True, timeout=5).strip()
        executable = directory / 'capture'
        subprocess.run(['xcrun', 'swiftc', '-target', arch + '-apple-macos14.0',
                        '-module-cache-path', str(directory / 'cache'), str(combined),
                        '-o', str(executable)], check=True, timeout=30)

        class Handler(BaseHTTPRequestHandler):
            polls = 0
            requests = Counter()

            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.path == '/live.m3u8':
                    # Serve each window twice. Advance one segment at a time, keeping
                    # the previous two entries to exercise overlapping refreshes.
                    end = min(self.__class__.polls // 2 + 1, len(segments))
                    self.__class__.polls += 1
                    start = max(0, end - 3)
                    lines = ['#EXTM3U', '#EXT-X-TARGETDURATION:1',
                             f'#EXT-X-MEDIA-SEQUENCE:{start}']
                    for index in range(start, end):
                        lines += ['#EXTINF:1.0,', f'segment-{index:02d}.ts']
                    body = ('\n'.join(lines) + '\n').encode('ascii')
                    content_type = 'application/vnd.apple.mpegurl'
                else:
                    names = [f'/segment-{i:02d}.ts' for i in range(len(segments))]
                    if self.path not in names:
                        self.send_error(404)
                        return
                    index = names.index(self.path)
                    self.__class__.requests[index] += 1
                    body = segments[index]
                    content_type = 'video/mp2t'
                self.send_response(200)
                self.send_header('Content-Type', content_type)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            endpoint = f'http://127.0.0.1:{server.server_port}/live.m3u8'
            with subprocess.Popen([str(executable), str(directory), sys.executable,
                                   str(ROOT / 'tools/live-sample/sample.py'), endpoint],
                                  start_new_session=True) as process:
                try:
                    status = process.wait(timeout=20)
                    if status:
                        raise subprocess.CalledProcessError(status, process.args)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    process.wait()
                    raise
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=3)
        assert not thread.is_alive()
        assert Handler.polls >= 15, Handler.polls
        assert Handler.requests == Counter({i: 1 for i in range(8)}), Handler.requests
        archive = directory / 'archive.ts'
        assert archive.read_bytes() == b''.join(segments), 'archive differs from original segment bytes'
        # Confirm that the generated original and reopened archive contain both streams.
        for stream in ('v:0', 'a:0'):
            subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-xerror',
                            '-i', str(archive), '-map', '0:' + stream, '-f', 'null', '-'],
                           check=True, timeout=10)
        print('Loopback HLS: overlapping polls, exact A/V bytes and decode passed')


if __name__ == '__main__':
    run()
