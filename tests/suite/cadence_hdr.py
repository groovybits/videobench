#!/usr/bin/env python3
"""Validate native VideoBench timestamps, color tags and 10-bit levels.

Run with Python 3, FFmpeg with v210 and ffprobe on PATH. Use --require-hdr
for the additional Gallery-style display conversion. HDR_FFMPEG may point
to a separate FFmpeg binary with zscale and tonemap. No input media needed.
"""
import argparse
from itertools import accumulate
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory


TOOL = Path(__file__).resolve().parents[2] / 'tools/inspect_video.py'
W, H = 256, 144
LEVELS = (64, 148, 232, 320, 420, 520, 650, 896)
# 24 fps, 30 fps, 15 fps, an explicit half-second interruption, then 30 fps.
TICKS = list(accumulate([5]*12 + [4]*15 + [8]*8 + [60] + [4]*8, initial=0))
TRANSFERS = ('smpte2084', 'arib-std-b67')


def run(command, data=None):
    return subprocess.run(command, input=data, stdout=subprocess.PIPE,
                          timeout=60, check=True).stdout


def chart():
    # Neutral stair steps plus a moving marker below the measurement line.
    row = b''.join(struct.pack('<H', y) * (W//len(LEVELS)) for y in LEVELS)
    chroma = struct.pack('<H', 512) * (W*H)
    frames = []
    for i in range(len(TICKS)):
        y = bytearray(row * H)
        for j in range(70, 86):
            start = 2*(j*W + 5*i)
            y[start:start+32] = struct.pack('<H', 768) * 16
        frames.append(y + chroma)
    return b''.join(frames)


def encode(path, transfer, raw):
    # An exact 120 Hz time base represents all three rates, including the gap.
    pts = "setpts='if(lte(N,12),5*N,if(lte(N,27),60+4*(N-12),if(lte(N,35),120+8*(N-27),244+4*(N-36))))'"
    run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'rawvideo', '-s', f'{W}x{H}',
         '-pix_fmt', 'yuv422p10le', '-framerate', '120', '-i', '-',
         '-vf', pts + f',setparams=range=tv:color_primaries=bt2020:color_trc={transfer}:colorspace=bt2020nc',
         '-video_track_timescale', '12000', '-output_ts_offset', '2', '-fps_mode', 'passthrough',
         '-threads', '1', '-c:v', 'v210', '-movflags', '+write_colr', path], raw)


def check_deck(deck, transfer, raw):
    assert (deck['format'], deck['bits'], deck['truncated']) == ('yuv422p10le', 10, False)
    assert (deck['color_transfer'], deck['color_primaries'], deck['color_space']) == (
        transfer, 'bt2020', 'bt2020nc')
    assert len(deck['frames']) == len(TICKS)
    assert deck['nonpositive_deltas'] == 0
    previous = None
    for i, (frame, tick) in enumerate(zip(deck['frames'], TICKS)):
        expected_us = round((2 + tick/120) * 1_000_000)
        assert round(frame['pts_ms']*1000) == expected_us
        assert round(frame['time_ms']*1000) == expected_us - 2_000_000
        if previous is None:
            assert frame['delta_ms'] is None
        else:
            assert round(frame['delta_ms']*1000) == expected_us - previous
        gap = {0: 'first', 36: 'interval'}.get(i)
        assert frame['activity_gap'] == gap
        for key in ('activity', 'activity_peak'):
            bits, pct = frame[key + '_bits'], frame[key + '_pct']
            if gap:
                assert bits is None and pct is None
            else:
                assert 0 <= bits <= 64 and pct == 100*bits/64
        previous = expected_us
        avg = sum(struct.unpack_from(f'<{W*H}H', raw, i*4*W*H)) / (W*H)
        assert abs(frame['y']-avg) < .01 and frame['u'] == frame['v'] == 512
    assert deck['frames'][36]['delta_ms'] == 500
    print(f'{transfer}: {len(TICKS)} original 10-bit samples, 24/30/15/30 fps, '
          '2 s origin, 500 ms step, all timestamps and YUV means verified.')


def display(binary, source, transfer, explicit=False):
    # Same transfer steps as the Gallery common BT.709 display conversion.
    # A nominal 100-nit scale and explicit 100x ceiling cover this generated
    # stress ramp. Real material needs its own peak policy and display target.
    peak = ':peak=100' if explicit else ''
    graph = (f'zscale=pin=bt2020:tin={transfer}:min=bt2020nc:rin=limited:t=linear:npl=100,'
             f'format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:desat=2{peak},'
             'zscale=t=bt709:m=bt709:r=tv,format=yuv420p')
    pixels = run([binary, '-nostdin', '-v', 'error', '-xerror', '-threads', '1',
                  '-filter_threads', '1', '-i', source, '-vf', graph, '-fps_mode', 'passthrough',
                  '-threads', '1', '-f', 'rawvideo', '-'])
    size = W*H*3//2
    assert len(pixels) == len(TICKS)*size
    highest = 0
    for i in range(len(TICKS)):
        luma = pixels[i*size:i*size + W*H]
        highest = max(highest, max(luma))
        if explicit:
            assert min(luma) >= 16 and max(luma) <= 235, 'Explicit peak left nominal TV range'
        base = i*size + W*20
        values = pixels[base+16:base+W:32]
        assert len(values) == len(LEVELS)
        assert list(values) == sorted(values) and len(set(values)) >= 5, list(values)
        assert 14 <= values[0] <= 18 and values[-1] >= 180, list(values)
    print(f'{transfer} to BT.709 ({peak.lstrip(":") or "automatic peak"}): '
          f'{len(TICKS)} frames, final luma steps {list(values)}.')
    if highest > 235:
        print(f'Advisory: automatic peak reached Y={highest} above nominal TV white (235).')
    return pixels


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--require-hdr', action='store_true',
                        help='Fail if HDR-to-SDR conversion cannot be exercised')
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run with assertions enabled')
    raw = chart()
    with TemporaryDirectory() as folder:
        sources = [Path(folder)/f'{tr}.mov' for tr in TRANSFERS]
        for path, transfer in zip(sources, TRANSFERS):
            encode(path, transfer, raw)
        result = json.loads(run([sys.executable, '-B', TOOL, *sources]))
        assert len(result['decks']) == 2
        for deck, transfer in zip(result['decks'], TRANSFERS):
            check_deck(deck, transfer, raw)
        binary = os.environ.get('HDR_FFMPEG', 'ffmpeg')
        filters = run([binary, '-hide_banner', '-filters'])
        if not all(b' '+name+b' ' in filters for name in (b'zscale', b'tonemap')):
            if args.require_hdr:
                parser.error('FFmpeg needs zscale and tonemap for HDR display conversion')
            print('SKIP HDR display conversion only. Choose HDR_FFMPEG with zscale and tonemap.')
            return
        for explicit in (False, True):
            pq, hlg = [display(binary, f, t, explicit) for f, t in zip(sources, TRANSFERS)]
            assert pq[20*W:21*W] != hlg[20*W:21*W], 'Transfer function had no effect'


if __name__ == '__main__':
    main()
