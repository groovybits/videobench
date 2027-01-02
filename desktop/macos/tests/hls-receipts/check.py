#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise real worker receipts with generated in-memory TS packets."""
import importlib.util
import array
import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest import mock

root = Path(__file__).resolve().parents[4]
fixture = root / 'tools/live-sample/test_segment_receipts.py'
spec = importlib.util.spec_from_file_location('receipt_fixture', fixture)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
test = m.ReceiptTests()
test.setUp()
code, media, discontinuous = test.run_worker()
assert code == 0
test.setUp()
original = m.Connection.getresponse
def continuous(self):
    response = original(self)
    response.body = response.body.replace(b'#EXT-X-DISCONTINUITY\n', b'')
    return response
with mock.patch.object(m.Connection, 'getresponse', continuous):
    code, same_media, receipts = test.run_worker()
assert code == 0 and same_media == media
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    for name, value in [('media', media), ('receipts', receipts), ('discontinuous', discontinuous)]:
        (tmp / name).write_bytes(value)
    mac = root / 'desktop/macos'
    # Keep the real worker and native spawn path. Replace only HTTP responses.
    for scenario in ('valid', 'gap', 'fmp4', 'partial', 'oversized', 'tail', 'bad-ts'):
        wrapper = tmp / (scenario + '.py')
        wrapper.write_text(f"""
import http.client
import os
from pathlib import Path
import runpy
import sys

fixture = runpy.run_path({str(fixture)!r})
Connection, Response = fixture['Connection'], fixture['Response']
scenario = {scenario!r}
directory = Path(__file__).parent

def getresponse(self):
    if self.path == '/live.m3u8':
        if scenario == 'fmp4':
            return Response(b'#EXTM3U\\n#EXT-X-MAP:URI="init.mp4"\\n#EXTINF:1,\\na.m4s\\n')
        gap = b'#EXT-X-DISCONTINUITY\\n' if scenario == 'gap' else b''
        return Response(b'#EXTM3U\\n#EXT-X-MEDIA-SEQUENCE:40\\n#EXTINF:1,\\na.ts\\n' +
                        gap + b'#EXTINF:1.25,\\nb.ts\\n#EXT-X-ENDLIST\\n')
    data = (directory / 'media').read_bytes()
    segment = {{'/a.ts': data[:564], '/b.ts': data[564:]}}[self.path] * 512
    return Response(b'X' + segment[1:] if scenario == 'bad-ts' else segment)

def receive():
    assert sys.argv[2:5] == ['hls', '3', '33554432']
    assert sys.argv[5] == '--segment-fd'
    Connection.getresponse = getresponse
    http.client.HTTPConnection = Connection
    status = fixture['M']['receive']()
    if scenario in ('partial', 'oversized', 'tail'):
        assert status == 0
        if scenario == 'tail':
            os.write(1, b'X' * 188)
        else:
            os.write(int(sys.argv[6]), b'X' * (512 if scenario == 'oversized' else 4))
    return status
""")
    (tmp / 'rolling.py').write_text(f"""
import http.client
import os
from pathlib import Path
import runpy
import select
import sys
import time

fixture = runpy.run_path({str(fixture)!r})
Connection, Response = fixture['Connection'], fixture['Response']
scenario = Path(__file__).stem
sleep = time.sleep

def getresponse(self):
    if self.path == '/live.m3u8':
        Connection.polls += 1
        seq = 39 + Connection.polls
        if scenario == 'rolling-gap' and seq == 42:
            deadline = time.monotonic() + 3
            while not Path('selected').exists():
                assert time.monotonic() < deadline
                sleep(.01)
            return Response(b'#EXTM3U\\n#EXT-X-MEDIA-SEQUENCE:42\\n'
                            b'#EXT-X-DISCONTINUITY-SEQUENCE:1\\n#EXTINF:2,\\n42.ts\\n')
        end = '#EXT-X-ENDLIST\\n' if seq == 60 or (scenario == 'rolling-stop' and seq == 41) else ''
        return Response(f'#EXTM3U\\n#EXT-X-MEDIA-SEQUENCE:{{seq}}\\n#EXTINF:2,\\n{{seq}}.ts\\n{{end}}'.encode())
    seq = int(self.path[1:-3])
    return Response((bytes([0x47, 0, 1, 0x10, seq]) + bytes(183)) * 128)

def receive():
    assert sys.argv[5:7] == ['--monitor', '--segment-fd']
    Connection.getresponse = getresponse
    http.client.HTTPSConnection = Connection
    time.sleep = lambda _: None
    if scenario == 'rolling-stop':
        write = os.write
        def with_tail(fd, data):
            if fd == int(sys.argv[7]) and b'"sequence":41,' in data:
                assert select.select([], [1], [], 3)[1]
                assert write(1, b'X' * 188) == 188
            return write(fd, data)
        os.write = with_tail
    status = fixture['M']['receive']()
    if scenario == 'rolling-stop':
        assert status == 0
        sleep(30)
    return status
""")
    for scenario in ('rolling-gap', 'rolling-stop'):
        (tmp / (scenario + '.py')).write_bytes((tmp / 'rolling.py').read_bytes())
    # Generate real transport streams locally; the mocked worker still controls ingest.
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
                    '-i', 'testsrc2=size=160x90:rate=10', '-f', 'lavfi',
                    '-i', 'sine=frequency=880:sample_rate=48000', '-t', '20',
                    '-c:v', 'mpeg2video', '-g', '10', '-c:a', 'mp2', '-f', 'hls',
                    '-hls_time', '1', '-hls_list_size', '0', '-hls_segment_filename',
                    str(tmp / 'generated-%02d.ts'), str(tmp / 'generated.m3u8')], check=True)
    generated = sorted(tmp.glob('generated-*.ts'))
    assert len(generated) == 20
    expected = hashlib.sha256(generated[0].read_bytes() + generated[1].read_bytes()).digest()
    packet_limit = 9500
    null_packet = bytes([0x47, 0x1f, 0xff, 0x10]) + bytes([0xff]) * 184
    archive_expected = hashlib.sha256()
    for asset in generated:
        data = asset.read_bytes()
        assert len(data) % 188 == 0 and len(data) < packet_limit * 188
        archive_expected.update(data)
        archive_expected.update(null_packet * (packet_limit - len(data) // 188))
    (tmp / 'rolling-media.py').write_text(f"""
import http.client
from pathlib import Path
import runpy
import sys
import time
fixture = runpy.run_path({str(fixture)!r})
Connection, Response = fixture['Connection'], fixture['Response']
def getresponse(self):
    if self.path == '/live.m3u8':
        Connection.polls += 1
        seq = 39 + Connection.polls
        end = '#EXT-X-ENDLIST\\n' if seq == 59 else ''
        return Response(f'#EXTM3U\\n#EXT-X-MEDIA-SEQUENCE:{{seq}}\\n#EXTINF:1,\\n{{seq}}.ts\\n{{end}}'.encode())
    seq = int(self.path[1:-3])
    data = (Path(__file__).parent / f'generated-{{seq - 40:02d}}.ts').read_bytes()
    if Path(__file__).stem == 'rolling-large':
        data += {null_packet!r} * ({packet_limit} - len(data) // 188)
    return Response(data)
def receive():
    Connection.getresponse = getresponse
    http.client.HTTPSConnection = Connection
    time.sleep = lambda _: None
    return fixture['M']['receive']()
""")
    (tmp / 'rolling-large.py').write_bytes((tmp / 'rolling-media.py').read_bytes())
    combined = tmp / 'main.swift'
    combined.write_text((mac / 'Sources/HLSSegmentReceipts.swift').read_text() +
                        (mac / 'tests/hls-receipts/main.swift').read_text())
    arch = subprocess.check_output(['uname', '-m'], text=True).strip()
    subprocess.run(['xcrun', 'swift', '-target', arch + '-apple-macos14.0',
                    '-module-cache-path', str(tmp / 'cache'), str(combined), str(tmp), sys.executable], check=True)
    archive = tmp / 'large.ts'
    assert archive.stat().st_size == len(generated) * packet_limit * 188 > 32 * 1024 * 1024
    with archive.open('rb') as stream:
        actual = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            actual.update(chunk)
    assert actual.digest() == archive_expected.digest()
    print('Full generated HLS archive: exact bytes past 32 MiB')
    # The worker has exited and its source assets are gone before independent decode.
    for asset in generated:
        asset.unlink()
    retained = tmp / 'retained.ts'
    assert hashlib.sha256(retained.read_bytes()).digest() == expected
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-xerror',
                    '-i', str(retained), '-map', '0:v:0', '-f', 'null', '-'], check=True)
    pcm = subprocess.check_output(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-xerror',
                                   '-i', str(retained), '-map', '0:a:0', '-f', 's16le', '-'])
    samples = array.array('h')
    samples.frombytes(pcm)
    assert len(samples) >= 48000 and sum(int(x) * x for x in samples) / len(samples) > 10000
    print('Retained generated HLS: exact bytes, video and audible audio decoded')
