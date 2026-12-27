# SPDX-License-Identifier: LGPL-2.1-or-later
"""Opt-in local transport checks. FFmpeg only sees generated video and pipes."""

import errno
import secrets
import socket
import struct
import subprocess
import time


_HOST = "127.0.0.1"
_FRAMES = 12
_LIMIT = 512 * 1024
_CHUNK = 7 * 188
_RTP = struct.Struct("!BBHII")


def _exchange(source, wrap, unwrap):
    """Send one datagram at a time between two private IPv4 loopback ports."""
    received = bytearray()
    deadline = time.monotonic() + 2
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as tx, \
            socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as rx:
        for endpoint in (tx, rx):
            endpoint.bind((_HOST, 0))
        tx.connect(rx.getsockname())
        rx.connect(tx.getsockname())
        for index, offset in enumerate(range(0, len(source), _CHUNK)):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError
            tx.settimeout(min(remaining, 0.5))
            rx.settimeout(min(remaining, 0.5))
            payload = source[offset:offset + _CHUNK]
            wire = wrap(payload, index)
            if tx.send(wire) != len(wire):
                raise ValueError("short datagram")
            packet = rx.recv(len(wire) + 1)
            if len(packet) != len(wire):
                raise ValueError("wrong datagram size")
            received.extend(unwrap(packet, index))
    return bytes(received), {"datagrams": index + 1}


def _udp(source):
    def plain(data, index):
        return data

    return _exchange(source, plain, plain)


def _rtp(source):
    # Fixed MP2T profile. The 90 kHz transport clock tracks send time.
    ssrc, first, origin = secrets.randbits(32), secrets.randbits(16), secrets.randbits(32)
    start = time.monotonic_ns()
    stamp = origin

    def wrap(payload, index):
        nonlocal stamp
        stamp = (origin + (time.monotonic_ns() - start) * 90000 // 10**9) & 0xffffffff
        return _RTP.pack(0x80, 33, (first + index) & 0xffff, stamp, ssrc) + payload

    def unwrap(packet, index):
        version, kind, seq, timestamp, sender = _RTP.unpack_from(packet)
        if (version != 0x80 or kind != 33 or sender != ssrc or
                (seq - first) % 65536 != index or timestamp != stamp):
            raise ValueError("unexpected RTP header")
        return packet[_RTP.size:]

    data, stats = _exchange(source, wrap, unwrap)
    return data, {**stats, "rtp_payload_type": 33, "rtp_clock_hz": 90000}


# Adapters accept a complete TS and return (received bytes, public counters).
# The shared runner owns the fixture, byte validation and decoding.
PROTOCOLS = {"udp": _udp, "rtp": _rtp}


def _media(ffmpeg, args, data=b""):
    return subprocess.run(
        [ffmpeg, "-nostdin", "-v", "error", *args, "-fs", str(_LIMIT), "pipe:1"],
        input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        timeout=10, check=True,
    ).stdout


def run(ffmpeg: str, protocol: str) -> dict:
    """Run a single generated clip through a named, loopback-only adapter."""
    if not isinstance(protocol, str) or protocol not in PROTOCOLS:
        return {"status": "unavailable", "detail": "Unknown local protocol"}
    info = {"protocol": protocol, "host": _HOST, "codec": "h264",
            "container": "mpegts", "expected_frames": _FRAMES}
    stage = "generate"
    try:
        source = _media(ffmpeg, [
            "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=12:duration=1",
            "-an", "-frames:v", str(_FRAMES), "-c:v", "libx264", "-threads:v", "1",
            "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-bf", "0", "-f", "mpegts",
        ])
        if not 0 < len(source) <= _LIMIT or len(source) % 188 or set(source[::188]) != {0x47}:
            raise ValueError("invalid generated TS")
        stage = "transport"
        received, counters = PROTOCOLS[protocol](source)
        info.update(counters, ts_packets=len(source) // 188, bytes_received=len(received))
        info["payload_equal"] = received == source
        if not info["payload_equal"]:
            return {**info, "status": "failed", "detail": "Received bytes differ"}
        stage = "decode"
        pixels = _media(ffmpeg, [
            "-xerror", "-protocol_whitelist", "pipe", "-f", "mpegts", "-i", "pipe:0",
            "-map", "0:v:0", "-frames:v", str(_FRAMES + 1), "-fps_mode", "passthrough",
            "-threads:v", "1", "-pix_fmt", "gray", "-f", "rawvideo",
        ], received)
        frames, partial = divmod(len(pixels), 160 * 90)
        info["frames"] = frames
        if partial or frames != _FRAMES:
            return {**info, "status": "failed", "detail": "Unexpected decoded frame count"}
        return {**info, "status": "passed", "detail": "Exact TS payload and decoded frame count"}
    except (TimeoutError, subprocess.TimeoutExpired):
        return {**info, "status": "failed", "detail": stage + " timed out"}
    except subprocess.CalledProcessError:
        if stage == "generate":
            return {**info, "status": "unavailable", "detail": "FFmpeg could not generate the libx264 fixture"}
        return {**info, "status": "failed", "detail": "FFmpeg could not decode the received TS"}
    except OSError as error:
        unavailable = error.errno in (errno.ENOENT, errno.EACCES, errno.EPERM, errno.EAFNOSUPPORT,
                                      errno.EADDRNOTAVAIL, errno.ENETUNREACH)
        return {**info, "status": "unavailable" if unavailable else "failed",
                "detail": stage + " unavailable" if unavailable else stage + " I/O error"}
    except (ValueError, struct.error):
        return {**info, "status": "failed", "detail": stage + " validation failed"}
