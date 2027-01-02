#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Opt-in local sampling of MPEG-TS. Endpoints enter on stdin only."""
import argparse
from collections import deque
import ctypes as c
import ctypes.util
from decimal import Decimal
import errno
import getpass
import http.client
import ipaddress
import itertools
import json
import os
from pathlib import Path
import re
import select
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit
import warnings

MIB = 1024**2
ERRORS = {
    2: "Use an allowed endpoint without credentials, query parameters or path traversal.",
    3: "SRT caller support requires libavformat built with libsrt.",
    4: "Expected a direct, unencrypted HLS media playlist with local .ts segment names.",
    5: "Expected one MPEG-TS track over RTSP/1.0 interleaved TCP.",
    6: "The source did not supply complete 188-byte MPEG-TS packets.",
    7: "The sample exceeded its byte limit. Choose a shorter duration.",
    8: "The source did not respond in time or closed unexpectedly.",
    9: "FFprobe could not verify a local MPEG-TS audio or video stream.",
    10: "Choose a new .ts file in an existing writable local directory.",
    11: "The measured recording duration is unavailable or exceeds the requested duration.",
}
REASONS = {
    0: 'saved', 2: 'configuration', 3: 'srt-unavailable', 4: 'hls-profile',
    5: 'rtsp-profile', 6: 'transport-data', 7: 'byte-limit', 8: 'receive-error',
    9: 'verification', 10: 'destination', 11: 'duration',
}
# Internal worker codes map back to the existing public receive error (8).
DISCONNECT, TIMEOUT, BUSY = 12, 13, 14
REASONS.update({DISCONNECT: 'disconnected', TIMEOUT: 'timeout', BUSY: 'server-busy'})
RETRY_DELAY = 0.25
SRT_READ_SECONDS = 2
NETWORK_FAILURES = {errno.ECONNREFUSED, errno.ECONNRESET, errno.ECONNABORTED,
                    errno.EPIPE, errno.EHOSTUNREACH, errno.ENETUNREACH}


class Stop(Exception):
    pass


def require(test, code):
    if not test:
        raise Stop(code)


def endpoint(kind, text):
    require(kind in {"srt","rtsp","hls"}, 2)
    require(0 < len(text) <= 2048 and re.fullmatch(r'[a-zA-Z0-9./_:-]+', text), 2)
    u = urlsplit(text)
    try:
        ip = ipaddress.IPv4Address(u.hostname)
    except (ValueError, TypeError):
        ip = None
    require(u.hostname and (u.port is None or 0 < u.port < 65536) and not u.netloc.endswith(':'), 2)
    if ip:
        require(not (ip.is_unspecified or ip.is_multicast or ip.is_link_local or ip.is_reserved), 2)
    if kind == 'srt':
        require(u.scheme == 'srt' and ip and u.port and not u.path, 2)
    else:
        require(u.path.startswith('/') and all(x not in ('', '.', '..') for x in u.path[1:].split('/')), 2)
        if kind == 'rtsp':
            require(u.scheme == 'rtsp' and ip, 2)
        else:
            require(u.path.endswith('.m3u8') and
                    (u.scheme == 'https' or (u.scheme == 'http' and ip and ip.is_loopback)), 2)
    return u


def hls(u, seconds, limit, *, monitor=False, evidence=False):
    # Never give an untrusted manifest or its URLs to FFmpeg.
    def fetch(path, cap, *, rolling_segment=False):
        cls = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
        conn = cls(u.hostname, u.port, timeout=3)
        try:
            conn.request('GET', path, headers={'Connection': 'close'})
            r = conn.getresponse()
            # Respect throttling. Never follow a redirect or a retry URL.
            if r.status in (429, 503) or (r.status >= 400 and r.getheader('Retry-After') is not None):
                raise Stop(BUSY)
            # A listed segment may age out while we read a live window.
            # Let the existing retry policy reopen the playlist once.
            if rolling_segment and r.status in (404, 410):
                raise Stop(DISCONNECT)
            require(r.status not in (408, 504), TIMEOUT)
            require(r.status != 502, DISCONNECT)
            require(r.status == 200 and not r.getheader('Content-Encoding'), 4)
            length = r.getheader('Content-Length')
            if length is not None:
                require(length.isdecimal() and not r.getheader('Transfer-Encoding'), 4)
                require(int(length) <= cap, 7)
            data = r.read(cap + 1)
            require(len(data) <= cap, 7)
            require(length is None or len(data) == int(length), DISCONNECT)
            return data
        finally:
            conn.close()

    if monitor:
        # Follow only the live edge. Do not replay overlapping segments on
        # a refresh, splice across holes, or follow a reset sequence number.
        next_index = last_sequence = None
        while True:
            lines = fetch(u.path, 65536).decode('ascii').splitlines()
            parts = playlist(lines, evidence=evidence)
            sequences = [line.split(':')[1] for line in lines if line.startswith('#EXT-X-MEDIA-SEQUENCE:')]
            require(len(sequences) <= 1 and (not sequences or len(sequences[0]) <= 20), 4)
            sequence = int(sequences[0]) if sequences else 0
            end = sequence + len(parts)
            if next_index is None:
                next_index = end - 1
            require(sequence <= next_index <= end and
                    (last_sequence is None or sequence >= last_sequence), 4)
            last_sequence = sequence
            require(end - next_index <= 16, 4)
            for part in parts[next_index - sequence:]:
                duration, name = part[:2]
                data = fetch(u.path.rpartition('/')[0] + '/' + name, limit, rolling_segment=evidence)
                require(data and len(data) % 188 == 0, 6)
                yield (data, duration, next_index, part[2], part[3]) if evidence else data
                next_index += 1
            if '#EXT-X-ENDLIST' in lines:
                return
            time.sleep(max(.5, min(3., float(parts[-1][0]) / 2)))

    lines = fetch(u.path, 65536).decode('ascii').splitlines()
    parts = playlist(lines, evidence=evidence)
    sequence = 0
    if evidence:
        sequences = [line.split(':')[1] for line in lines if line.startswith('#EXT-X-MEDIA-SEQUENCE:')]
        require(len(sequences) <= 1 and (not sequences or len(sequences[0]) <= 20), 4)
        sequence = int(sequences[0]) if sequences else 0
    chosen = []
    for index in range(len(parts) - 1, -1, -1):
        duration, name = parts[index][:2]
        if duration > seconds or len(chosen) == 16:
            break
        seconds -= duration
        chosen.append(index)
    require(chosen, 4)
    rolling = not any(line == '#EXT-X-ENDLIST' or line.startswith('#EXT-X-PLAYLIST-TYPE:') for line in lines)
    for index in reversed(chosen):
        part = parts[index]
        duration, name = part[:2]
        data = fetch(u.path.rpartition('/')[0] + '/' + name, limit, rolling_segment=rolling)
        require(data and len(data) % 188 == 0, 6)
        limit -= len(data)
        yield (data, duration, sequence + index, part[2], part[3]) if evidence else data


def playlist(lines, *, evidence=False):
    require(lines and lines[0] == '#EXTM3U', 4)
    parts, duration = [], None
    discontinuity, discontinuity_sequence, saw_base = False, 0, False
    for line in lines[1:]:
        if evidence and line.startswith('#EXT-X-DISCONTINUITY-SEQUENCE:'):
            value = line.partition(':')[2]
            require(not saw_base and not parts and duration is None and not discontinuity and
                    re.fullmatch(r'\d{1,20}', value), 4)
            discontinuity_sequence, saw_base = int(value), True
            continue
        if evidence and line == '#EXT-X-DISCONTINUITY':
            require(not discontinuity and duration is None, 4)
            discontinuity = True
            discontinuity_sequence += 1
            continue
        if not line or re.fullmatch(r'#EXT-X-(?:VERSION:\d+|TARGETDURATION:\d+|MEDIA-SEQUENCE:\d+|'
                                    r'PLAYLIST-TYPE:(?:VOD|EVENT)|INDEPENDENT-SEGMENTS|ENDLIST)', line):
            continue
        match = re.fullmatch(r'#EXTINF:(\d{1,3}(?:\.\d{1,6})?),.*', line)
        if match:
            require(duration is None, 4)
            duration = Decimal(match[1])
        else:
            # A flat basename rules out alternate hosts, absolute paths, escapes and nested manifests.
            require(duration and re.fullmatch(r'[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,191}\.ts', line), 4)
            parts.append((duration, line, discontinuity, discontinuity_sequence) if evidence else (duration, line))
            duration, discontinuity = None, False
    require(parts and duration is None and not discontinuity, 4)
    return parts


def rtsp(u, seconds):
    # A single checked connection. RTSP redirect and arbitrary SDP control URLs
    # must not cause the client to open a second destination.
    with socket.create_connection((u.hostname, u.port or 554), 3) as sock, sock.makefile('rb') as f:
        uri = u.geturl()

        def request(n, method, target, extra):
            sock.sendall(f'{method} {target} RTSP/1.0\r\nCSeq: {n}\r\n{extra}\r\n\r\n'.encode('ascii'))
            status = f.readline(1024)
            require(status, DISCONNECT)
            require(not status.startswith(b'RTSP/1.0 503 '), BUSY)
            require(status.startswith(b'RTSP/1.0 200 '), 5)
            fields = {}
            for _ in range(48):
                raw = f.readline(2048)
                # A read shorter than the cap without a newline means EOF.
                require(raw and (len(raw) == 2048 or raw.endswith(b'\n')), DISCONNECT)
                if raw == b'\r\n':
                    break
                key, sep, val = raw.decode('ascii').partition(':')
                key = key.lower()
                require(sep and raw.endswith(b'\r\n') and key not in fields, 5)
                fields[key] = val.strip()
            else:
                raise Stop(5)
            length = int(fields.get('content-length', 0))
            require(fields.get('cseq') == str(n) and 0 <= length <= 16384 and
                    fields.get('content-base', uri) in (uri, uri + '/'), 5)
            data = f.read(length)
            require(len(data) == length, DISCONNECT)
            return fields, data

        _, desc = request(1, 'DESCRIBE', uri, 'Accept: application/sdp')
        lines = desc.decode('ascii').splitlines()
        tracks = [i for i, line in enumerate(lines) if line.startswith('m=')]
        require(len(tracks) == 1 and re.fullmatch(r'm=video \d+ RTP/AVP 33', lines[tracks[0]]), 5)
        controls = [x[10:] for x in lines[tracks[0]+1:] if x.startswith('a=control:')]
        require(len(controls) == 1, 5)
        control = controls[0].removeprefix(uri + '/')
        require(re.fullmatch(r'[a-zA-Z0-9_=-]{1,100}', control), 5)
        setup, _ = request(2, 'SETUP', uri + '/' + control, 'Transport: RTP/AVP/TCP;unicast;interleaved=0-1')
        params = setup.get('transport', '').lower().replace(' ', '').split(';')
        session = setup.get('session', '').partition(';')[0]
        require(params[0] == 'rtp/avp/tcp' and 'interleaved=0-1' in params and 'unicast' in params and
                re.fullmatch(r'[a-zA-Z0-9_.-]{1,128}', session), 5)
        play, _ = request(3, 'PLAY', uri, 'Session: ' + session)
        # Only an explicitly live, open-ended feed promises to keep sending.
        # Respect PLAY and track ranges ahead of a session-level default.
        advertised = next((line[8:] for line in reversed(lines) if line.startswith('a=range:')), '')
        live = play.get('range', advertised).strip().lower() == 'npt=now-'
        start, source, stamp = time.monotonic(), None, None
        while time.monotonic() < start + seconds:
            sock.settimeout(max(.001, min(3, start + seconds - time.monotonic())))
            try:
                header = f.read(4)
            except TimeoutError:
                if source and time.monotonic() >= start + seconds:
                    return
                raise
            if not header:
                require(source is not None and (not live or time.monotonic() >= start + seconds), DISCONNECT)
                return
            require(len(header) == 4, DISCONNECT)
            require(header[0] == 36 and header[1] in (0, 1), 5)
            size = int.from_bytes(header[2:], 'big')
            raw = f.read(size)
            require(len(raw) == size, DISCONNECT)
            if header[1] == 1:
                continue  # RTCP, not transport payload.
            require(size >= 12 and raw[0] >> 6 == 2 and raw[1] & 127 == 33, 5)
            pos = 12 + 4 * (raw[0] & 15)
            if raw[0] & 16:
                require(pos + 4 <= size, 5)
                pos += 4 + 4 * int.from_bytes(raw[pos+2:pos+4], 'big')
            if raw[0] & 32:
                require(raw[-1] > 0, 5)
                size -= raw[-1]
            require(pos < size and (size - pos) % 188 == 0, 6)
            now = int.from_bytes(raw[4:8], 'big')
            if source is None:
                source, stamp = raw[8:12], now
            require(raw[8:12] == source, 5)
            elapsed = (now - stamp) % 2**32
            # A backwards step before the start is not a completed sample.
            # A genuine 32-bit wrap still has a small forward delta.
            require(elapsed < 2**31, 5)
            if elapsed >= seconds * 90000:
                return
            if seconds == float('inf'):
                # Measure each step in an open-ended session. The first
                # timestamp becomes ambiguous after half a clock cycle.
                stamp = now
            yield raw[pos:size]


def avformat_libraries():
    if sys.platform != 'darwin':
        try:
            lib = ctypes.util.find_library('avformat')
        except OSError:
            return
        if lib:
            yield lib
        return
    # An installed app uses its own signed transport, regardless of Homebrew.
    script = Path(__file__).resolve()
    if script.parts[-4:] == ('Contents', 'Resources', 'Receivers', 'sample.py'):
        library = script.parents[2] / 'Frameworks' / 'libgvbavformat.dylib'
        if library.is_file() and not library.is_symlink() and not library.parent.is_symlink():
            yield str(library)
        return
    # The isolated worker does not inherit loader paths. Match the Mac
    # app's native Homebrew prefix and only accept these two formulae.
    brew = Path('/opt/homebrew' if os.uname().machine == 'arm64' else '/usr/local')
    for formula in ('ffmpeg-full', 'ffmpeg'):
        try:
            lib = (brew/'opt'/formula/'lib/libavformat.dylib').resolve(strict=True)
            parts = lib.relative_to(brew/'Cellar'/formula).parts
            if (len(parts) == 3 and parts[1] == 'lib' and
                    re.fullmatch(r'libavformat(?:\.\d+)*\.dylib', parts[2]) and lib.is_file()):
                yield str(lib)
        except (OSError, RuntimeError, ValueError):
            continue


def avio():
    for lib in avformat_libraries():
        try:
            av = c.CDLL(lib)
            av.avio_find_protocol_name.argtypes = [c.c_char_p]
            av.avio_find_protocol_name.restype = c.c_char_p
            if av.avio_find_protocol_name(b'srt://127.0.0.1:1') != b'srt':
                continue
            for name in ('av_log_set_level', 'avformat_network_init', 'avformat_network_deinit',
                         'av_dict_set', 'av_dict_free', 'avio_open2', 'avio_read_partial', 'avio_closep'):
                getattr(av, name)
            return av
        except (OSError, AttributeError):
            # Missing dependencies, unsupported architecture or missing APIs.
            continue
    raise Stop(3)


def srt(u, seconds):
    # AVIO reads the live payload directly, without demux/remux or an endpoint
    # in a command line. No listener, arbitrary options or protocol nesting.
    av = avio()
    av.av_log_set_level(-8)
    require(av.avformat_network_init() >= 0, 3)
    ctx, opts = c.c_void_p(), c.c_void_p()
    ptr = c.POINTER(c.c_void_p)
    av.av_dict_set.argtypes = [ptr, c.c_char_p, c.c_char_p, c.c_int]
    av.avio_open2.argtypes = [ptr, c.c_char_p, c.c_int, c.c_void_p, ptr]
    av.avio_read_partial.argtypes = [c.c_void_p, c.c_void_p, c.c_int]
    av.avio_closep.argtypes = av.av_dict_free.argtypes = [ptr]
    av.av_dict_free.restype = None

    def check(result):
        # Retry only recognized network failures. A generic AVIO error can
        # also indicate a configuration or protocol problem.
        require(result != -errno.ETIMEDOUT, TIMEOUT)
        require(-result not in NETWORK_FAILURES, DISCONNECT)
        require(result >= 0, 8)

    try:
        url = u.geturl() + f'?mode=caller&transtype=live&connect_timeout=2500&timeout={SRT_READ_SECONDS * 1_000_000}'
        require(av.av_dict_set(c.byref(opts), b'protocol_whitelist', b'srt', 0) == 0, 3)
        check(av.avio_open2(c.byref(ctx), url.encode('ascii'), 1, None, c.byref(opts)))
        end = time.monotonic() + seconds
        buf = c.create_string_buffer(4096)
        # A peer closing an established SRT stream can surface as EIO.
        # Only reclassify a read after a complete TS prefix. Configuration,
        # open errors and invalid input must not trigger another connection.
        prefix = bytearray()
        while time.monotonic() < end:
            n = av.avio_read_partial(ctx, buf, len(buf))
            if time.monotonic() >= end:
                break
            # AVERROR_EOF is an early end for this live-only receiver. The
            # socket timeout alone cannot distinguish inactivity from loss.
            if n in (-541478725, -errno.EIO) and len(prefix) == 3*188 and prefix[::188] == b'\x47'*3:
                raise Stop(DISCONNECT)
            check(n)
            require(n > 0, DISCONNECT)
            chunk = buf.raw[:n]
            if len(prefix) < 3*188:
                prefix.extend(chunk[:3*188-len(prefix)])
            yield chunk
    finally:
        av.avio_closep(c.byref(ctx))
        av.av_dict_free(c.byref(opts))
        av.avformat_network_deinit()


def receive():
    try:
        _, _, kind, seconds, cap, *mode = sys.argv
        evidence_fd = None
        if len(mode) >= 2 and mode[-2] == '--segment-fd':
            evidence_fd = int(mode[-1])
            mode = mode[:-2]
            require(kind == 'hls' and evidence_fd >= 3, 2)
            require(stat.S_ISFIFO(os.fstat(evidence_fd).st_mode), 2)
            os.set_blocking(evidence_fd, False)
            os.set_blocking(sys.stdout.fileno(), False)
        retry = mode == ['--monitor', '--retry-once'] and evidence_fd is not None
        require(retry or mode in ([], ['--monitor']), 2)
        monitor = '--monitor' in mode
        if monitor:
            signal.signal(signal.SIGINT, signal.SIG_IGN)
        u = endpoint(kind, sys.stdin.buffer.readline(2049).decode('ascii'))
        seconds, cap = int(seconds), int(cap)
        if evidence_fd is not None:
            require(1 <= seconds <= 30 and 188 <= cap <= 32*MIB, 2)
        if kind == 'hls':
            source = hls(u, seconds, cap, monitor=monitor, evidence=evidence_fd is not None)
            if retry:
                # Reopen only before the first segment. Receipt offsets and
                # sequence numbers always describe a single worker attempt.
                try:
                    first = next(source, None)
                except (TimeoutError, ConnectionError, http.client.IncompleteRead, Stop) as error:
                    if isinstance(error, Stop) and error.args[0] not in (DISCONNECT, TIMEOUT):
                        raise
                    time.sleep(RETRY_DELAY)
                    source = hls(u, seconds, cap, monitor=True, evidence=True)
                else:
                    source = itertools.chain((first,), source) if first is not None else ()
        else:
            source = (rtsp if kind == 'rtsp' else srt)(u, float('inf') if monitor else seconds)
        count = 0
        stats = Monitor(seconds, cap) if monitor and evidence_fd is not None else None
        for item in source:
            chunk = item[0] if evidence_fd is not None else item
            require(monitor or count + len(chunk) <= cap, 7)
            if evidence_fd is None:
                sys.stdout.buffer.write(chunk)
                if monitor:
                    sys.stdout.buffer.flush()
            else:
                if stats is not None:
                    now = time.monotonic()
                    stats.add(chunk, now, retain=False)
                    report = stats.report('hls', now)
                # A segment is committed only after its entire payload is in
                # the output pipe. Both pipes have bounded backpressure.
                view = memoryview(chunk)
                deadline = time.monotonic() + 3
                while view:
                    remaining = deadline - time.monotonic()
                    require(remaining > 0 and select.select([], [sys.stdout.fileno()], [], remaining)[1], TIMEOUT)
                    try:
                        n = os.write(sys.stdout.fileno(), view)
                    except BlockingIOError:
                        continue
                    require(n > 0, DISCONNECT)
                    view = view[n:]
                _, duration, sequence, discontinuity, discontinuity_sequence = item
                record = dict(schema='hls-segment/1', offset=count, length=len(chunk),
                              duration=str(duration), sequence=sequence,
                              discontinuity=discontinuity, discontinuity_sequence=discontinuity_sequence)
                if stats is not None:
                    record['metrics'] = [report[key] for key in ('elapsed_ms', 'packets', 'pids',
                                         'bitrate_bps', 'continuity_errors', 'transport_errors')]
                raw = (json.dumps(record, separators=(',', ':')) + '\n').encode('ascii')
                require(len(raw) <= 512, 8)
                try:
                    require(os.write(evidence_fd, raw) == len(raw), 8)
                except BlockingIOError:
                    raise Stop(8) from None
            count += len(chunk)
        return 0
    except Stop as e:
        return e.args[0]
    except TimeoutError:
        return TIMEOUT
    except (ConnectionError, http.client.IncompleteRead):
        return DISCONNECT
    except OSError as e:
        if e.errno in NETWORK_FAILURES or isinstance(e, socket.gaierror) and e.errno == socket.EAI_AGAIN:
            return DISCONNECT
        return 8
    except Exception:
        return 8


def worker(kind, seconds, cap):
    return [sys.executable, '-IB', '-c',
            "import runpy,sys; sys.exit(runpy.run_path(sys.argv[1])['receive']())",
            str(Path(__file__).resolve()), kind, str(seconds), str(cap)]


def collect(kind, text, seconds, cap, env, retry_once, attempts):
    # One wall-clock budget covers DNS, connections, backoff and native I/O.
    deadline = time.monotonic() + seconds + 5
    retained = None
    for index in range(2 if retry_once else 1):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise Stop(8, 'deadline')
        if index and kind == 'srt':
            # Only an admitted retry gets room for one native read that
            # straddles the end of the new session. The receive ceiling is
            # still measured from the first attempt (seconds + 7), and the
            # worker still rejects packets arriving past its capture window.
            remaining += SRT_READ_SECONDS
        try:
            got = subprocess.run(worker(kind, seconds, cap), input=text.encode('ascii'), stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, env=env, timeout=remaining)
        except subprocess.TimeoutExpired:
            attempts.append('deadline')
            raise Stop(8) from None
        code = got.returncode
        require(len(got.stdout) <= cap, 7)
        if code == 0:
            attempts.append('received')
            return got.stdout, retained
        attempts.append(REASONS.get(code, 'receive-error'))
        # Keep the original bytes until a retry succeeds. A quiet SRT
        # source may time out despite delivering a valid short recording.
        # Never join attempts. The usual packet and probe checks run below.
        if kind == 'srt' and code == TIMEOUT and index == 0 and got.stdout:
            retained = got.stdout
        # Keep the same TS byte budget even if a segment or RTP frame was
        # truncated after some data had already reached the supervisor.
        cap -= len(got.stdout)
        del got
        if (not retry_once or index or code not in (DISCONNECT, TIMEOUT)
                or time.monotonic() + RETRY_DELAY + seconds >= deadline):
            if retained and code in (TIMEOUT, DISCONNECT, 8):
                return None, retained
            raise Stop(code if code in ERRORS else 8)
        # Insufficient headroom to start a second recording is different
        # from actually exceeding the shared byte limit.
        if retained and cap < 188*3:
            return None, retained
        require(cap >= 188*3, 7)
        time.sleep(RETRY_DELAY)


class Monitor:
    """Session counters plus a bounded tail in quarter-second arrival buckets."""

    def __init__(self, seconds, cap):
        self.slots, self.cap = 4 * seconds, cap - cap % 188
        self.buckets = deque()
        self.partial = b''
        self.size = self.packets = self.transport_errors = self.continuity_errors = 0
        self.previous = {}
        self.started = self.last = time.monotonic()
        self.last_packets = 0

    def add(self, chunk, now, *, retain=True):
        data = self.partial + chunk
        end = len(data) // 188 * 188
        self.partial = data[end:]
        if not end:
            return
        for pos in range(0, end, 188):
            p = data[pos:pos + 188]
            control = p[3] >> 4 & 3
            require(p[0] == 0x47 and (control == 1 or control == 2 and p[4] == 183
                                      or control == 3 and p[4] <= 182), 6)
            self.packets += 1
            pid = (p[1] & 31) << 8 | p[2]
            error = p[1] & 128
            if error:
                self.transport_errors += 1
            if pid == 8191:
                continue
            # Match transport-iat's continuity rules, including one allowed
            # identical payload repeat. No history beyond the last TS per PID.
            if error:
                self.previous[pid] = None
                continue
            previous = self.previous.get(pid)
            if previous and not (control & 2 and p[4] and p[5] & 128):
                prior, repeated = previous
                payload = control & 1
                if payload and prior == p and not repeated:
                    self.previous[pid] = (prior, True)
                    continue
                if p[3] & 15 != (prior[3] + payload) & 15:
                    self.continuity_errors += 1
            self.previous[pid] = (p, False)

        if not retain:
            return
        slot = int(now * 4)
        if not self.buckets or self.buckets[-1][0] != slot:
            self.buckets.append((slot, bytearray()))
        self.buckets[-1][1].extend(data[:end])
        self.size += end
        while self.buckets[0][0] <= slot - self.slots or self.size - self.cap >= len(self.buckets[0][1]):
            self.size -= len(self.buckets.popleft()[1])
        if self.size > self.cap:
            del self.buckets[0][1][:self.size - self.cap]
            self.size = self.cap

    def report(self, kind, now):
        rate = round((self.packets - self.last_packets) * 188 * 8 / (now - self.last)) if now > self.last else 0
        report = dict(schema='live-monitor/1', protocol=kind, stop='progress', network_iat=None,
                      elapsed_ms=int((now - self.started) * 1000), packets=self.packets,
                      sample_bytes=self.size, pids=len(self.previous), bitrate_bps=rate,
                      transport_errors=self.transport_errors, continuity_errors=self.continuity_errors)
        self.last, self.last_packets = now, self.packets
        return report

    def progress(self, kind, now):
        report = self.report(kind, now)
        # Do not accumulate a history or block the receiver behind a slow UI.
        if select.select([], [sys.stdout], [], 0)[1]:
            print(json.dumps(report), flush=True)


def monitor(kind, text, seconds, cap, env, retry_once, attempts, stop_on_eof):
    stats = Monitor(seconds, cap)
    stopped = False

    def stop(*_):
        nonlocal stopped
        stopped = True

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    stats.progress(kind, stats.started)
    for index in range(2 if retry_once else 1):
        if stopped:
            break
        with subprocess.Popen([*worker(kind, seconds, cap), '--monitor'], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env) as child:
            try:
                child.stdin.write(text.encode('ascii'))
                child.stdin.close()
                inputs = [child.stdout] + ([sys.stdin] if stop_on_eof else [])
                # Bound a wedged resolver, slow HTTP trickle or native read.
                # A live HLS list may advance only every few seconds.
                idle_limit = 65 if kind == 'hls' else 8
                last_data = time.monotonic()
                while not stopped:
                    ready = select.select(inputs, [], [], .1)[0]
                    now = time.monotonic()
                    if sys.stdin in ready:
                        require(not os.read(sys.stdin.fileno(), 1), 2)
                        stop()
                        break
                    if child.stdout in ready:
                        chunk = os.read(child.stdout.fileno(), 65536)
                        if not chunk:
                            break
                        stats.add(chunk, now)
                        last_data = now
                    if now - stats.last >= 1:
                        stats.progress(kind, now)
                    if now - last_data >= idle_limit:
                        raise Stop(8, 'deadline')
                code = 0 if stopped else child.wait(timeout=1)
            finally:
                if child.poll() is None:
                    child.kill()
        if code == 0:
            require(stopped or not stats.partial, 6)
            attempts.append('received')
            break
        attempts.append(REASONS.get(code, 'receive-error'))
        if kind == 'srt' and code == TIMEOUT and not index and stats.packets and not stats.partial:
            break
        # Never silently join sessions. Retry only before receiving any TS.
        if not retry_once or index or code not in (DISCONNECT, TIMEOUT) or stats.packets or stats.partial:
            raise Stop(code if code in ERRORS else 8)
        time.sleep(RETRY_DELAY)
    stats.progress(kind, time.monotonic())
    require(stats.size >= 188 * 3, 6)
    return b''.join(bucket for _, bucket in stats.buckets)


def sample(kind, text, output, seconds, cap, *, retry_once=False, attempts=None,
           continuous=False, stop_on_eof=False):
    require(1 <= seconds <= 30 and MIB <= cap <= 32*MIB, 2)
    require(output.suffix == '.ts' and output.parent.is_dir() and not os.path.lexists(output), 10)
    endpoint(kind, text)
    env = {'PATH': os.environ.get('PATH', os.defpath), 'LC_ALL': 'C'}
    attempts = attempts if attempts is not None else []
    if continuous:
        data = monitor(kind, text, seconds, cap, env, retry_once, attempts, stop_on_eof)
        result = verify_and_save(kind, data, output, seconds, cap, env, time.monotonic() + 4, trims=2)
        if attempts == ['timeout']:
            result['retained_attempt'] = 1
        return result
    data, retained = collect(kind, text, seconds, cap, env, retry_once, attempts)
    # A failed replacement must never bury a usable first recording.
    # Share the original probe budget. Cancellation, deadlines, destination
    # errors and byte limits always stop the job.
    deadline = time.monotonic() + 4
    if data is not None:
        try:
            return verify_and_save(kind, data, output, seconds, cap, env, deadline)
        except Stop as error:
            if not retained or error.args not in ((6,), (9,), (11,)):
                raise
            attempts[-1] = REASONS[error.args[0]]
    result = verify_and_save(kind, retained, output, seconds, cap, env, deadline)
    result['retained_attempt'] = 1
    return result


def verify_and_save(kind, data, output, seconds, cap, env, deadline, *, trims=0):
    require(188*3 <= len(data) <= cap and len(data) % 188 == 0 and
            data[::188] == b'\x47' * (len(data)//188), 6)
    # Seekable fd 0 is the sole allowed input. Avoid filenames, auto-detection,
    # network protocols and playback. Check actual duration as well as EXTINF.
    try:
        with tempfile.NamedTemporaryFile(dir=output.parent) as tmp:
            while True:
                tmp.seek(0)
                tmp.truncate()
                tmp.write(data)
                tmp.seek(0)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise Stop(9, 'probe-timeout')
                probe = subprocess.run(['ffprobe', '-v', 'quiet', '-protocol_whitelist', 'fd',
                    '-f', 'mpegts', '-probesize', '1048576', '-analyzeduration', '1000000', '-i', 'fd:',
                    '-show_entries', 'stream=codec_type:format=duration', '-of', 'json'], stdin=tmp,
                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, timeout=remaining)
                require(probe.returncode == 0, 9)
                info = json.loads(probe.stdout)
                require(any(t.get('codec_type') in ('audio', 'video') for t in info.get('streams', [])), 9)
                duration = float(info.get('format', {}).get('duration', 0))
                if 0 < duration <= seconds:
                    break
                # A live burst can carry more media time than wall time.
                # Shorten only the monitor tail, preserving whole packets.
                require(trims and duration > seconds, 11)
                keep = int((len(data) // 188) * (seconds - .2) / duration)
                require(keep >= 3, 11)
                data = data[-keep * 188:]
                trims -= 1
            os.link(tmp.name, output)
    except subprocess.TimeoutExpired:
        raise Stop(9, 'probe-timeout') from None
    except (FileNotFoundError, ValueError):
        raise Stop(9) from None
    except OSError:
        raise Stop(10) from None
    return dict(protocol=kind, format='mpegts', preservation='original TS packets', remux=False,
                packets=len(data)//188, bytes=len(data), duration=duration, network_iat=None)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # Never echo an endpoint supplied to the wrong argument.
        self.exit(2, "Invalid arguments. See --help and enter the endpoint on stdin only.\n")


def main():
    cli = Parser(description=__doc__, allow_abbrev=False)
    cli.add_argument('protocol', choices=['hls','rtsp','srt'])
    cli.add_argument('--connect', action='store_true', required=True)
    cli.add_argument('--monitor', action='store_true',
                     help='Report live TS counters until Ctrl-C. Save only the latest bounded clip.')
    cli.add_argument('--stop-on-eof', action='store_true',
                     help='With --monitor, stop when the endpoint input pipe closes.')
    cli.add_argument('--retry-once', action='store_true',
                     help='Allow one fresh attempt after a transient failure within the original limits.')
    cli.add_argument('--output', type=Path, required=True)
    cli.add_argument('--seconds', type=int, choices=range(1,31), metavar='1..30', default=6)
    cli.add_argument('--max-mib', type=int, choices=range(1,33), metavar='1..32', default=16)
    args = cli.parse_args()
    if args.stop_on_eof and (not args.monitor or sys.stdin.isatty()):
        cli.error('Use --stop-on-eof with --monitor and piped input.')
    attempts = []
    receipt = dict(schema='live-sample/1', protocol=args.protocol, network_iat=None)
    status, reason = 0, None
    try:
        if sys.stdin.isatty():
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                text = getpass.getpass('Endpoint (hidden): ')
        else:
            text = sys.stdin.buffer.readline(2050).decode('ascii').removesuffix('\n')
        receipt.update(sample(args.protocol, text, args.output, args.seconds, args.max_mib*MIB,
                              retry_once=args.retry_once, attempts=attempts,
                              continuous=args.monitor, stop_on_eof=args.stop_on_eof))
    except Stop as e:
        status = e.args[0]
        if len(e.args) > 1:
            reason = e.args[1]
        elif status == 8 and attempts:
            reason = attempts[-1]
    except (OSError, subprocess.TimeoutExpired, KeyboardInterrupt, EOFError):
        status = 8
    except Exception:
        status = 2
    if args.protocol == 'srt' and not status:
        # The socket timeout may arrive after the receive window. A verified
        # sample proves playability, not that the peer stayed up throughout.
        receipt.update(requested_seconds=args.seconds,
                       shorter_than_window=receipt['duration'] < args.seconds)
    receipt.update(status=status, stop=reason or REASONS[status], attempts=attempts,
                   retries=max(0, len(attempts)-1),
                   timeouts=attempts.count('timeout') + int(reason in ('deadline', 'probe-timeout')),
                   overload=status == 7 or reason == 'server-busy')
    print(json.dumps(receipt))
    if status:
        detail = {'server-busy': 'Source busy. Try again later.',
                  'deadline': 'The receive deadline expired.',
                  'probe-timeout': 'Local recording verification timed out.'}
        print(detail.get(reason, ERRORS[status]), file=sys.stderr)
    return status


if __name__ == '__main__':
    sys.exit(main())
