# SPDX-License-Identifier: LGPL-2.1-or-later
"""Compare source-rate folder delivery with an explicit 30 fps conversion."""
import argparse
import array
import hashlib
import json
import math
import platform
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[2]
PLAYER = MAC.parents[1] / 'lab/videobench/bench.js'
SOURCES = ('StaticServer', 'SelectedFile', 'VMAFJob', 'MovieReader', 'QuickEncodes',
           'PlaybackCopy', 'AV1ReviewFile', 'DeliveryEncode', 'TransportMovie')
WIDTH, HEIGHT = 320, 180
CLOCK = 90000


def require(ok, message):
    if not ok:
        raise ValueError(message)


def ffmpeg(*args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-cpucount', '3',
                                    '-filter_threads', '1', '-threads', '2', *args], timeout=60)


def generate(path, rates):
    # Each section lasts one second. Mark each frame with eight pairs of
    # complementary bits before changing its presentation timestamp.
    ticks = [i * CLOCK + j * CLOCK // rate for i, rate in enumerate(rates) for j in range(rate)]
    pts = '0'
    for i, rate in enumerate(rates):
        start = sum(rates[:i])
        pts = f'if(gte(N,{start}),{i * CLOCK}+(N-{start})*{CLOCK // rate},{pts})'
    video = f'testsrc2=size={WIDTH}x{HEIGHT}:rate=30:duration=5,drawbox=x=0:y=32:w=320:h=116:color=black:t=fill'
    for bit in range(8):
        on = f'mod(floor(n/{1 << bit}),2)'
        for y, enabled in [(48, on), (100, '1-' + on)]:
            video += f",drawbox=x={8 + 40 * bit}:y={y}:w=24:h=32:color=white:t=fill:enable='{enabled}'"
    video += f",settb=expr=1/{CLOCK},setpts='{pts}'"
    ffmpeg('-f', 'lavfi', '-i', video,
           '-f', 'lavfi', '-i', 'aevalsrc=0.2*sin(2*PI*440*t)|0.2*sin(2*PI*660*t):s=48000:d=5',
           '-f', 'lavfi', '-i', 'aevalsrc=0.2*sin(2*PI*880*t)|0.2*sin(2*PI*1100*t):s=48000:d=5',
           '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-threads:v', '2',
           '-pix_fmt', 'yuv420p', '-g', '30', '-bf', '0', '-crf', '17', '-preset', 'veryfast',
           '-fps_mode:v', 'passthrough', '-enc_time_base:v', f'1/{CLOCK}', '-video_track_timescale', str(CLOCK),
           '-c:a', 'aac', '-threads:a', '1', '-b:a', '192k', '-metadata:s:a:0', 'language=eng',
           '-metadata:s:a:1', 'language=spa', path)
    return [Fraction(t, CLOCK) for t in ticks]


def pictures(path, languages):
    info = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_packets', '-show_entries',
        'stream=codec_name,width,height,time_base,duration_ts,channels,sample_rate:stream_tags=language:'
        'packet=stream_index,pts', '-of', 'json', path], timeout=30))
    video, *audio = info['streams']
    require((video['codec_name'], video['width'], video['height']) == ('h264', WIDTH, HEIGHT), 'Unexpected video')
    require([a['tags']['language'] for a in audio] == languages, 'Unexpected audio selection')
    require(all((a['codec_name'], a['channels'], a['sample_rate']) == ('aac', 2, '48000') for a in audio),
            'Expected 48 kHz stereo AAC')
    clock = Fraction(video['time_base'])
    pts = sorted(pkt['pts'] * clock for pkt in info['packets'] if pkt['stream_index'] == 0)
    require(pts and len(pts) == len(set(pts)), 'Missing or repeated picture times')
    # Keep the demux clock during inspection. A rawvideo output at the
    # average rate could itself round timestamps in the 50 fps section.
    raw = ffmpeg('-i', path, '-map', '0:v', '-fps_mode', 'passthrough', '-enc_time_base:v', 'demux',
                 '-pix_fmt', 'gray', '-f', 'rawvideo', '-')
    size = WIDTH * HEIGHT
    require(len(raw) == len(pts) * size, 'Picture and packet counts differ')
    ids = []
    for offset in range(0, len(raw), size):
        number = 0
        for bit in range(8):
            center = offset + 20 + 40 * bit
            delta = raw[center + WIDTH * 64] - raw[center + WIDTH * 116]
            require(abs(delta) > 150, 'Unreadable picture marker')
            number |= int(delta > 0) << bit
        ids.append(number)
    require(ids == sorted(ids) and max(ids) < 150, 'Unexpected picture order or marker')
    return ids, pts, video['duration_ts'] * clock


def stereo(path):
    data = array.array('f', ffmpeg('-i', path, '-map', '0:a:0', '-f', 'f32le', '-'))
    for ch, hz in enumerate((880, 1100)):
        # Check the selected track by content as well as its language tag.
        samples = data[96000 + ch:105600:2]
        require(len(samples) == 4800, 'Short stereo window')
        step = math.tau * hz / 48000
        power = sum(s*s for s in samples)
        tone = sum(sum(s * trig(i*step) for i, s in enumerate(samples))**2 for trig in (math.cos, math.sin))
        require(power > 0 and 2*tone > 0.95 * power * len(samples), f'Missing {hz} Hz in channel {ch}')


def run(tmp):
    driver = tmp / 'driver'
    subprocess.run(['xcrun', 'swiftc', '-j', '2', '-target', platform.machine() + '-apple-macos14.0',
                    '-module-cache-path', tmp / 'cache', *(MAC / 'Sources' / (s + '.swift') for s in SOURCES),
                    HERE / 'main.swift', '-o', driver], check=True, timeout=180)
    preserved = False
    for name, rates in [('even', [30]*5), ('variable', [30, 20, 50, 20, 30])]:
        source = tmp / (name + '.mp4')
        expected = generate(source, rates)
        original = hashlib.sha256(source.read_bytes()).digest()
        require(pictures(source, ['eng', 'spa']) == (list(range(150)), expected, 5), 'Unexpected fixture')
        for fps in (['source'] if name == 'even' else ['source', '30']):
            parent = tmp / (name + '-' + fps)
            parent.mkdir()
            subprocess.run([driver, PLAYER, source, parent, fps], check=True, timeout=90)
            require(hashlib.sha256(source.read_bytes()).digest() == original, 'Input changed')
            folder, = parent.iterdir()
            output = folder / 'output.mp4'
            ids, pts, duration = pictures(output, ['spa'])
            stereo(output)
            missing = sorted(set(range(150)) - set(ids))
            repeats = len(ids) - len(set(ids))
            shifted = sum(t != expected[i] for i, t in zip(ids, pts))
            print(f'{name} fps={fps}: {len(ids)} pictures, {len(missing)} missing, {repeats} repeats, '
                  f'{shifted} timestamps changed, {float(duration):.6f} s, spa 880/1100 Hz', flush=True)
            if name == 'variable' and fps == 'source':
                preserved = not missing and not repeats and not shifted and duration == 5
                print('Source cadence preserved' if preserved else f'Source cadence changed. Missing IDs: {missing}')
            else:
                require(pts == [Fraction(i, 30) for i in range(150)] and duration == 5, 'Unexpected 30 fps control')
                if name == 'even':
                    require(not missing and not repeats, 'Constant-rate pictures changed')
    return preserved


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--require-preserved', action='store_true', help='Fail on any source-rate picture or timing change')
    strict = parser.parse_args().require_preserved
    with tempfile.TemporaryDirectory(prefix='source-fps-') as work:
        result = run(Path(work).resolve())
        if strict and not result:
            raise SystemExit('Source-rate output changed the variable cadence')
