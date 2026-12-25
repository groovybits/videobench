# SPDX-License-Identifier: LGPL-2.1-or-later
"""Send a bundled five-second transport stream to one local transport-iat socket."""
import base64
import hashlib
import json
from pathlib import Path
import secrets
import socket
import struct
import subprocess
import tempfile
import threading
import time


LOOPBACK = '127.0.0.1'
GROUP = '239.255.41.17'
PAYLOAD = 7 * 188
SECONDS = 5
DEMOS = {'spts': '/videobench/demo-spts.js', 'mpts': '/videobench/demo-mpts.js'}


def demo_bytes(module):
    prefix, suffix = b"export default '", b"';"
    module = module.rstrip()
    if len(module) > 2 * 1024 * 1024 or not module.startswith(prefix) or not module.endswith(suffix):
        raise ValueError
    data = base64.b64decode(module[len(prefix):-len(suffix)], validate=True)
    if not data or len(data) % 188 or any(sync != 0x47 for sync in data[::188]):
        raise ValueError
    return data


def wait_ready(child, log, mode):
    # The first progress row is emitted only after bind and multicast join.
    # Use a private file so subsequent snapshots cannot fill a pipe mid-send.
    deadline = time.monotonic() + 2
    with log.open('rb') as stream:
        while child.poll() is None:
            stream.seek(0)
            line = stream.readline(8192)
            if line.endswith(b'\n'):
                row = json.loads(line)
                if row['schema'] != 'transport-iat/1' or row['mode'] != mode or row['stop'] != 'progress':
                    raise ValueError
                return
            if time.monotonic() >= deadline:
                raise TimeoutError
            time.sleep(.01)
    raise OSError


def transmit(sender, target, data, mode, child):
    count = (len(data) + PAYLOAD - 1) // PAYLOAD
    seq, clock, ssrc = secrets.randbits(16), secrets.randbits(32), secrets.randbits(32)
    start = time.monotonic()
    for index in range(count):
        delay = start + index * SECONDS / count - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        if time.monotonic() >= start + SECONDS + .25:
            raise TimeoutError
        if child.poll() is not None:
            raise OSError
        packet = data[index * PAYLOAD:(index + 1) * PAYLOAD]
        if mode == 'rtp':
            timestamp = clock + index * SECONDS * 90000 // count
            packet = struct.pack('!BBHII', 128, 33, (seq + index) & 65535, timestamp & 0xffffffff, ssrc) + packet
        if sender.sendto(packet, target) != len(packet):
            raise OSError
    return count


class LoopbackSignal:
    def __init__(self, binary, directory=None):
        self.binary = binary
        self.directory = directory
        self.busy = threading.Lock()

    def capture(self, assets, signal, mode, multicast):
        data = demo_bytes(assets[DEMOS[signal]][1])
        address = GROUP if multicast else LOOPBACK
        with tempfile.TemporaryDirectory(dir=self.directory) as folder, socket.socket(
                socket.AF_INET, socket.SOCK_DGRAM) as sender:
            sender.bind((LOOPBACK, 0))
            sender.settimeout(.2)
            if multicast:
                sender.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(LOOPBACK))
                sender.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 0)
                sender.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as reserve:
                reserve.bind((LOOPBACK, 0))
                port = reserve.getsockname()[1]
            sample = Path(folder) / 'capture.ts'
            log = Path(folder) / 'arrivals.jsonl'
            # Leave time around the five-second transmission for the first
            # readiness snapshot and the last datagram before the deadline.
            args = [self.binary, '--mode', mode, '--listen', f'{address}:{port}',
                    '--source', '%s:%d' % sender.getsockname(), '--seconds', str(SECONDS + 1),
                    '--sample', sample, '--progress', 'yes']
            if multicast:
                args += ['--interface', LOOPBACK]
            deadline = time.monotonic() + SECONDS + 4
            with log.open('xb') as output, subprocess.Popen(
                    args, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.DEVNULL, env={}) as child:
                try:
                    wait_ready(child, log, mode)
                    sent = transmit(sender, (address, port), data, mode, child)
                    if child.wait(timeout=max(0, deadline - time.monotonic())):
                        raise OSError
                finally:
                    if child.poll() is None:
                        child.kill()  # Popen's context manager reaps it before folder cleanup.
            if log.stat().st_size > 256 * 1024 or not 0 < sample.stat().st_size <= len(data):
                raise ValueError
            report = json.loads(log.read_bytes().splitlines()[-1])
            captured = sample.read_bytes()
            if (report['schema'] != 'transport-iat/1' or report['stop'] != 'deadline'
                    or report['mode'] != mode or not 0 < report['accepted'] <= sent
                    or report['sample_bytes'] != len(captured) or report['ts_packets'] * 188 != len(captured)
                    or ('sample_sha256' in report and report['sample_sha256'] != hashlib.sha256(captured).hexdigest())):
                raise ValueError
            # Some systems lack the receiver's optional external checksum tool.
            report.setdefault('sample_sha256', hashlib.sha256(captured).hexdigest())
            return {'report': report, 'sample': base64.b64encode(captured).decode('ascii'), 'sent': sent}
