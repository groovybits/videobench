#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Test the native adapter with the generated loopback HLS and RTSP fixtures."""
import http.server
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile
import threading

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[1]
SAMPLER = MAC.parents[1] / "tools/live-sample"
sys.path.insert(0, str(SAMPLER))
import test_sample as fixtures


def run(executable, original, kind, url, expected):
    result = subprocess.run([executable, original, kind, expected], input=url+'\n',
                            capture_output=True, text=True, timeout=15)
    assert fixtures.HOST not in result.stdout + result.stderr
    assert 'private' not in result.stdout + result.stderr
    assert result.returncode == 0, result.stderr
    print(result.stdout.strip())


class Rolling(fixtures.Media):
    def do_GET(self):
        self.server.calls.append(self.path)
        body = fixtures.TS if self.path == "/tail.ts" else b"#EXTM3U\n#EXTINF:1,\ntail.ts\n"
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class Hang(http.server.BaseHTTPRequestHandler):
    connected = threading.Event()
    closed = threading.Event()

    def do_GET(self):
        # The protocol worker must close its connection promptly when the
        # Mac cancels the supervisor. A 3 s socket timeout would be too late.
        self.connected.set()
        self.connection.settimeout(2)
        if self.connection.recv(1) == b'':
            self.closed.set()


def verify(executable, original):
    fixtures.setUpModule()
    original.write_bytes(fixtures.TS)
    with fixtures.serve(Rolling) as (host, calls):
        run(executable, original, 'hls', 'http://'+host+'/live.m3u8', 'monitor')
        assert calls.count('/tail.ts') == 1 and calls.count('/live.m3u8') > 1
    with fixtures.serve(fixtures.Media) as (host, calls):
        base = 'http://' + host
        run(executable, original, 'hls', base+'/index.m3u8?private=1', 'rejected')
        assert not calls
        run(executable, original, 'hls', base+'/index.m3u8', 'saved')
        run(executable, original, 'hls', base+'/nested.m3u8', 'hls-profile')
    with fixtures.serve(fixtures.Camera) as (host, calls):
        run(executable, original, 'rtsp', 'rtsp://'+host+'/drop', 'recovered')
        assert calls == ['DESCRIBE', 'SETUP', 'PLAY'] * 2
    with fixtures.serve(fixtures.Unstable) as (host, calls):
        run(executable, original, 'hls', 'http://'+host+'/busy.m3u8', 'server-busy')
        run(executable, original, 'hls', 'http://'+host+'/slow.m3u8', 'timeout')
        assert calls == ['/busy.m3u8', '/slow.m3u8', '/slow.m3u8']
    with fixtures.serve(Hang) as (host, _):
        with subprocess.Popen([executable, original, 'hls', 'cancel'], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as child:
            child.stdin.write('http://'+host+'/index.m3u8\n')
            child.stdin.flush()
            assert Hang.connected.wait(5)
            out, err = child.communicate(input='cancel\n', timeout=3)
            assert child.returncode == 0 and fixtures.HOST not in out + err
            assert Hang.closed.wait(1), 'The protocol subprocess survived cancellation'
            print(out.strip())


with tempfile.TemporaryDirectory() as temp:
    root = Path(temp).resolve()
    contents = root / "StreamCheck.app/Contents"
    (contents / "MacOS").mkdir(parents=True)
    (contents / "Resources/Receivers").mkdir(parents=True)
    shutil.copyfile(SAMPLER / "sample.py", contents / "Resources/Receivers/sample.py")
    executable = contents / "MacOS/StreamCheck"
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleExecutable": "StreamCheck", "CFBundlePackageType": "APPL",
        "CFBundleIdentifier": "net.ensomnia.videobench.streamcheck",
    }))
    sources = ["ArrivalReceiver", "StreamReceiver", "VMAFJob", "SelectedFile"]
    subprocess.run(["xcrun", "swiftc", "-target", f"{platform.machine()}-apple-macos14.0",
                    "-module-cache-path", os.environ.get("SWIFT_MODULE_CACHE_PATH", root / "cache"),
                    *[MAC / f"Sources/{name}.swift" for name in sources],
                    HERE / "main.swift", "-o", executable], check=True)
    verify(executable, root / "original.ts")
