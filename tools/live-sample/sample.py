#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Opt-in local sampling of MPEG-TS. Endpoints enter on stdin only."""
import argparse
import ctypes as c
import ctypes.util
from decimal import Decimal
import getpass
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import shutil
import socket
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


def hls(u, seconds, limit):
    # Fetch once. Never give an untrusted manifest or its URLs to FFmpeg.
    def fetch(path, cap):
        cls = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
        conn = cls(u.hostname, u.port, timeout=3)
        try:
            conn.request('GET', path, headers={'Connection': 'close'})
            r = conn.getresponse()
            require(r.status == 200 and not r.getheader('Content-Encoding'), 4)
            length = r.getheader('Content-Length')
            if length is not None:
                require(length.isdecimal() and not r.getheader('Transfer-Encoding'), 4)
                require(int(length) <= cap, 7)
            data = r.read(cap + 1)
            require(len(data) <= cap, 7)
            require(length is None or len(data) == int(length), 8)
            return data
        finally:
            conn.close()

    lines = fetch(u.path, 65536).decode('ascii').splitlines()
    require(lines and lines[0] == '#EXTM3U', 4)
    parts, duration = [], None
    for line in lines[1:]:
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
            parts.append((duration, line))
            duration = None
    require(parts and duration is None, 4)
    chosen = []
    for duration, name in reversed(parts):
        if duration > seconds or len(chosen) == 16:
            break
        seconds -= duration
        chosen.append(name)
    require(chosen, 4)
    for name in reversed(chosen):
        data = fetch(u.path.rpartition('/')[0] + '/' + name, limit)
        require(data and len(data) % 188 == 0, 6)
        limit -= len(data)
        yield data


def rtsp(u, seconds):
    # A single checked connection. RTSP redirect and arbitrary SDP control URLs
    # must not cause the client to open a second destination.
    with socket.create_connection((u.hostname, u.port or 554), 3) as sock, sock.makefile('rb') as f:
        uri = u.geturl()

        def request(n, method, target, extra):
            sock.sendall(f'{method} {target} RTSP/1.0\r\nCSeq: {n}\r\n{extra}\r\n\r\n'.encode('ascii'))
            require(f.readline(1024).startswith(b'RTSP/1.0 200 '), 5)
            fields = {}
            for _ in range(48):
                raw = f.readline(2048)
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
            require(len(data) == length, 8)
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
        request(3, 'PLAY', uri, 'Session: ' + session)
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
                return
            require(len(header) == 4 and header[0] == 36 and header[1] in (0, 1), 5)
            size = int.from_bytes(header[2:], 'big')
            raw = f.read(size)
            require(len(raw) == size, 8)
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
            if (now - stamp) % 2**32 >= seconds * 90000:
                return
            yield raw[pos:size]


def avio():
    lib = ctypes.util.find_library('avformat')
    require(lib, 3)
    av = c.CDLL(lib)
    av.avio_find_protocol_name.argtypes = [c.c_char_p]
    av.avio_find_protocol_name.restype = c.c_char_p
    require(av.avio_find_protocol_name(b'srt://127.0.0.1:1') == b'srt', 3)
    return av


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
    try:
        url = u.geturl() + '?mode=caller&transtype=live&connect_timeout=2500&timeout=2000000'
        require(av.av_dict_set(c.byref(opts), b'protocol_whitelist', b'srt', 0) == 0, 3)
        require(av.avio_open2(c.byref(ctx), url.encode('ascii'), 1, None, c.byref(opts)) >= 0, 8)
        end = time.monotonic() + seconds
        buf = c.create_string_buffer(4096)
        while time.monotonic() < end:
            n = av.avio_read_partial(ctx, buf, len(buf))
            if n == -541478725 or time.monotonic() >= end:  # AVERROR_EOF or duration.
                break
            require(n > 0, 8)
            yield buf.raw[:n]
    finally:
        av.avio_closep(c.byref(ctx))
        av.av_dict_free(c.byref(opts))
        av.avformat_network_deinit()


def receive():
    try:
        _, _, kind, seconds, cap = sys.argv
        u = endpoint(kind, sys.stdin.buffer.readline(2049).decode('ascii'))
        seconds, cap = int(seconds), int(cap)
        if kind == 'hls':
            source = hls(u, seconds, cap)
        else:
            source = (rtsp if kind == 'rtsp' else srt)(u, seconds)
        count = 0
        for chunk in source:
            count += len(chunk)
            require(count <= cap, 7)
            sys.stdout.buffer.write(chunk)
        return 0
    except Stop as e:
        return e.args[0]
    except Exception:
        return 8


def sample(kind, text, output, seconds, cap):
    require(1 <= seconds <= 30 and MIB <= cap <= 32*MIB, 2)
    require(output.suffix == '.ts' and output.parent.is_dir() and not os.path.lexists(output), 10)
    endpoint(kind, text)
    # Worker deadline includes DNS, connect, all I/O and native library calls.
    env = {'PATH': os.environ.get('PATH', os.defpath), 'LC_ALL': 'C'}
    cmd = [sys.executable, '-IB', '-c',
           "import runpy,sys; sys.exit(runpy.run_path(sys.argv[1])['receive']())",
           str(Path(__file__).resolve()), kind, str(seconds), str(cap)]
    got = subprocess.run(cmd, input=text.encode('ascii'), stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, env=env, timeout=seconds+5)
    require(got.returncode == 0, got.returncode if got.returncode in ERRORS else 8)
    data = got.stdout
    require(188*3 <= len(data) <= cap and len(data) % 188 == 0 and
            data[::188] == b'\x47' * (len(data)//188), 6)
    # Seekable fd 0 is the sole allowed input. Avoid filenames, auto-detection,
    # network protocols and playback. Check actual duration as well as EXTINF.
    try:
        with tempfile.NamedTemporaryFile(dir=output.parent) as tmp:
            tmp.write(data)
            tmp.seek(0)
            probe = subprocess.run(['ffprobe', '-v', 'quiet', '-protocol_whitelist', 'fd',
                '-f', 'mpegts', '-probesize', '1048576', '-analyzeduration', '1000000', '-i', 'fd:',
                '-show_entries', 'stream=codec_type:format=duration', '-of', 'json'], stdin=tmp,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env, timeout=4)
            require(probe.returncode == 0, 9)
            info = json.loads(probe.stdout)
            require(any(t.get('codec_type') in ('audio', 'video') for t in info.get('streams', [])), 9)
            duration = float(info.get('format', {}).get('duration', 0))
            require(0 < duration <= seconds, 11)
            os.link(tmp.name, output)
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
    cli.add_argument('--output', type=Path, required=True)
    cli.add_argument('--seconds', type=int, choices=range(1,31), metavar='1..30', default=6)
    cli.add_argument('--max-mib', type=int, choices=range(1,33), metavar='1..32', default=16)
    args = cli.parse_args()
    try:
        if sys.stdin.isatty():
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                text = getpass.getpass('Endpoint (hidden): ')
        else:
            text = sys.stdin.buffer.readline(2050).decode('ascii').removesuffix('\n')
        print(json.dumps(sample(args.protocol, text, args.output, args.seconds, args.max_mib*MIB)))
        return 0
    except Stop as e:
        status = e.args[0]
    except (OSError, subprocess.TimeoutExpired, KeyboardInterrupt, EOFError):
        status = 8
    except Exception:
        status = 2
    print(ERRORS[status], file=sys.stderr)
    return status


if __name__ == '__main__':
    sys.exit(main())
