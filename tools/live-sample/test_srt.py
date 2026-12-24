#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise the installed SRT caller with generated media on loopback only."""
import json
from pathlib import Path
import socket
import subprocess as sp
import sys
import tempfile
import threading
import time

APP = Path(__file__).resolve().with_name('sample.py')
HOST = '127.0.0.1'
PACKET = 188
PAYLOAD = PACKET * 7


def fixture():
    data = sp.check_output([
        'ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
        'testsrc2=s=160x96:r=25:d=1', '-c:v', 'libx264', '-threads', '1',
        '-g', '8', '-bf', '0', '-f', 'mpegts', 'pipe:1'
    ], timeout=15)
    assert data and len(data) % PACKET == 0
    # Keep the final live message full. Null packets do not extend the clip.
    null = b'\x47\x1f\xff\x10' + b'\xff' * 184
    return data + null * (-(len(data) // PACKET) % 7)


def main():
    data = fixture()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as reserve:
        reserve.bind((HOST, 0))
        endpoint = f'srt://{HOST}:{reserve.getsockname()[1]}'

    # Send bytes verbatim through FFmpeg's data muxer. Keep the input open
    # until the caller reaches its duration so SRT can drain the last message.
    args = ['ffmpeg', '-nostdin', '-v', 'error', '-f', 'data', '-raw_packet_size',
            str(PAYLOAD), '-i', 'pipe:0', '-map', '0:0', '-c', 'copy', '-f', 'data',
            '-flush_packets', '1', endpoint + '?mode=listener&transtype=live&listen_timeout=6000000&pkt_size=1316']
    with tempfile.TemporaryDirectory() as tmp, sp.Popen(
            args, stdin=sp.PIPE, stdout=sp.DEVNULL, stderr=sp.DEVNULL) as sender:
        out = Path(tmp) / 'sample.ts'

        def feed():
            try:
                for pos in range(0, len(data), PAYLOAD):
                    sender.stdin.write(data[pos:pos+PAYLOAD])
                    sender.stdin.flush()
                    time.sleep(.004)
            except BrokenPipeError:
                return  # The listener and caller checks below report failure.

        writer = threading.Thread(target=feed, daemon=True)
        writer.start()
        try:
            time.sleep(.3)
            assert sender.poll() is None, 'FFmpeg SRT listener unavailable'
            result = sp.run([sys.executable, '-IB', APP, 'srt', '--connect', '--seconds',
                             '2', '--max-mib', '1', '--output', out],
                            input=(endpoint + '\n').encode(), capture_output=True, timeout=14)
        finally:
            if sender.poll() is None:
                sender.kill()
            sender.wait(timeout=3)
            writer.join(timeout=2)
        assert HOST.encode() not in result.stdout + result.stderr
        assert str(out).encode() not in result.stdout + result.stderr
        report = json.loads(result.stdout)
        assert result.returncode == report['status'] == 0, report['stop']
        assert report['schema'] == 'live-sample/1' and report['protocol'] == 'srt'
        assert report['stop'] == 'saved' and report['attempts'] == ['received']
        assert report['timeouts'] == report['retries'] == 0 and not report['overload']
        assert report['network_iat'] is None and report['remux'] is False
        assert report['format'] == 'mpegts' and report['duration'] == 1
        assert report['requested_seconds'] == 2 and report['shorter_than_window'] is True
        assert report['packets'] * PACKET == report['bytes'] == len(data)
        assert out.stat().st_mode & 0o777 == 0o600 and out.read_bytes() == data
        print('PASS SRT loopback', report['packets'], 'packets,', len(data),
              'unchanged TS bytes, no network IAT, private recording')


if __name__ == '__main__':
    main()
