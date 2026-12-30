# SPDX-License-Identifier: LGPL-2.1-or-later
"""Verify stereo selection on each saved Mac HEVC HLS fragment."""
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
           'PlaybackCopy', 'AV1ReviewFile', 'DeliveryEncode')
PAIRS = ((440, 660), (880, 1100))
RATE = 48000
WINDOW = RATE // 10
PARTS = [f'output-{i:05d}.m4s' for i in range(6)]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def ffmpeg(*args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n',
                                    '-filter_threads', '1', *args], timeout=60)


def probe(movie, entries):
    return json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-show_entries', entries,
        '-of', 'json', movie], timeout=30))


def check_tones(movie, index, pair, *, joined=False, packets=None):
    samples = array.array('h', ffmpeg('-protocol_whitelist', 'file', '-i', movie, '-map',
                                      f'0:a:{index}', '-f', 's16le', '-'))
    # An isolated AAC fragment lacks the preceding overlap. Check its center.
    # On continuous decode cover all six seconds after the AAC priming block.
    length = len(samples) // 2
    if joined:
        require(1024 + 6 * RATE <= length < 2048 + 6 * RATE, 'Incomplete or extra AAC')
        starts = range(1024, 1024 + 6 * RATE, WINDOW)
    else:
        expected = 6 * RATE if packets is None else packets * 1024
        require(length == expected and length >= WINDOW, f'{movie.name} incomplete audio')
        starts = [(length - WINDOW) // 2]
    for channel, hz in enumerate(pair):
        # Each 100 ms window holds whole cycles. Measure the fraction of signal
        # energy in the expected tone, independent of its starting phase.
        phase = [math.tau * hz * i / RATE for i in range(WINDOW)]
        sine, cosine = list(map(math.sin, phase)), list(map(math.cos, phase))
        for start in starts:
            block = samples[2 * start + channel:2 * (start + WINDOW):2]
            energy = sum(x * x for x in block)
            a = sum(x * y for x, y in zip(block, sine))
            b = sum(x * y for x, y in zip(block, cosine))
            require(energy > WINDOW * 1000**2 and 2 * (a * a + b * b) > 0.95 * WINDOW * energy,
                    f'{movie.name} track {index} channel {channel} missing clean {hz} Hz at {start}')


def inputs(tmp, language):
    first, reverse = tmp / f'{language}-first.mov', tmp / f'{language}-reverse.mov'
    def stereo(left, right):
        return f'aevalsrc=0.25*sin(2*PI*{left}*t)|0.25*sin(2*PI*{right}*t):s={RATE}:d=6'

    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=6',
           '-f', 'lavfi', '-i', stereo(*PAIRS[0]), '-f', 'lavfi', '-i', stereo(*PAIRS[1]),
           '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-threads:v', '2',
           '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le',
           '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', f'language={language}', first)
    ffmpeg('-i', first, '-map', '0:v', '-map', '0:a:1', '-map', '0:a:0', '-c', 'copy', reverse)
    for movie, order in ((first, (0, 1)), (reverse, (1, 0))):
        _, a, b = probe(movie, 'stream=channels,sample_rate:stream_tags=language')['streams']
        for index, track in enumerate((a, b)):
            identity = order[index]
            check_layout(track, ('eng', language)[identity])
            check_tones(movie, index, PAIRS[identity])
        # Exercise both explicit choices when the labels alone are ambiguous.
        for identity in ((1, 0) if language == 'eng' else (1,)):
            yield movie, order.index(identity), PAIRS[identity]


def check_layout(track, language):
    require((track['channels'], track['sample_rate'], track['tags']['language']) == (2, str(RATE), language),
            f'Expected stereo {language} at 48 kHz')


def video_bytes(movie, count):
    pixels = ffmpeg('-protocol_whitelist', 'file', '-threads', '2', '-i', movie, '-map', '0:v:0',
                    '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-')
    require(len(pixels) == count * 320 * 180 * 3 // 2, f'{movie.name} decoded picture count')
    return pixels


def inspect_fragment(movie, pair, language, pictures, audio):
    data = probe(movie, 'stream=codec_name,width,height,channels,sample_rate,time_base:'
                 'stream_tags=language:packet=stream_index,pts,dts,duration,flags')
    v, a = data['streams']
    require((v['codec_name'], v['width'], v['height'], a['codec_name']) == ('hevc', 320, 180, 'aac'),
            f'{movie.name} wrong streams')
    check_layout(a, language)
    frames = [p for p in data['packets'] if p['stream_index'] == 0]
    sound = [p for p in data['packets'] if p['stream_index'] == 1]
    require(len(frames) == 24 and 'K' in frames[0]['flags'] and sound, f'{movie.name} incomplete')
    check_tones(movie, 0, pair, packets=len(sound))
    # HEVC may reorder pictures within a GOP. Preserve the actual fragment order.
    tick = Fraction(v['time_base'])
    require(a['time_base'] == '1/48000', 'Unexpected AAC clock')
    if pictures:
        # The muxer cuts on the next keyframe's decode time, ahead of its
        # presentation time. Allow one AAC block and edit-list rounding.
        offset = sound[0]['pts'] - frames[0]['dts'] * tick * RATE
        require(-RATE // 1000 <= offset < 1024 + RATE // 1000, f'{movie.name} AAC on wrong side of cut')
    pictures.extend(t * tick for t in sorted(p['pts'] for p in frames))
    audio.extend((p['pts'], p['duration']) for p in sound)


def inspect(folder, tmp, pair, language):
    require({p.name for p in folder.iterdir()} == {'output.m3u8', 'output-init.mp4', *PARTS},
            'Unexpected folder contents')
    lines = (folder / 'output.m3u8').read_text().splitlines()
    require(lines[0] == '#EXTM3U' and lines[-1] == '#EXT-X-ENDLIST' and
            '#EXT-X-PLAYLIST-TYPE:VOD' in lines and '#EXT-X-INDEPENDENT-SEGMENTS' in lines and
            [s for s in lines if s.startswith('#EXT-X-MAP:')] == ['#EXT-X-MAP:URI="output-init.mp4"'] and
            [s for s in lines if not s.startswith('#')] == PARTS and
            [float(s[8:].split(',')[0]) for s in lines if s.startswith('#EXTINF:')] == [1.0] * 6,
            'Expected six consecutive one-second VOD fragments')
    # Only open known local files. Never pass playlist URIs to a decoder.
    init = (folder / 'output-init.mp4').read_bytes()
    joined = tmp / 'joined.mp4'
    pictures, audio = [], []
    digest = hashlib.sha256()
    with joined.open('wb') as out:
        out.write(init)
        for name in PARTS:
            payload = (folder / name).read_bytes()
            out.write(payload)
            movie = tmp / (name + '.mp4')
            movie.write_bytes(init + payload)
            inspect_fragment(movie, pair, language, pictures, audio)
            digest.update(video_bytes(movie, 24))

    require(all(t - pictures[0] == Fraction(i, 24) for i, t in enumerate(pictures)),
            'Gap or repeat in HEVC presentation times')
    require(all(duration == 1024 and pts == audio[0][0] + i * 1024
                for i, (pts, duration) in enumerate(audio[:-1])), 'Discontinuous AAC')
    full, tail = divmod(6 * RATE + 1024, 1024)
    require(len(audio) == full + 1 and audio[-1] == (audio[0][0] + full * 1024, tail),
            'Expected six seconds of AAC plus one priming packet')
    # The MP4 edit list can round the audio lead to the nearest millisecond.
    require(abs(pictures[0] * RATE - audio[0][0] - 1024) <= RATE // 1000, 'Unexpected audio lead')
    require(digest.digest() == hashlib.sha256(video_bytes(joined, 144)).digest(),
            'Independent and continuous video decodes differ')
    check_tones(joined, 0, pair, joined=True)


def run(tmp):
    driver = tmp / 'driver'
    subprocess.run(['xcrun', 'swiftc', '-j', '3', '-target', platform.machine() + '-apple-macos14.0',
                    '-module-cache-path', tmp / 'cache', *(MAC / 'Sources' / (s + '.swift') for s in SOURCES),
                    HERE / 'main.swift', '-o', driver], check=True, timeout=180)
    for language in ('eng', 'spa'):
        for source, index, pair in inputs(tmp, language):
            original = hashlib.sha256(source.read_bytes()).digest()
            parent = tmp / f'{source.stem}-{index}'
            parent.mkdir()
            subprocess.run([driver, PLAYER, source, parent, str(index)], check=True, timeout=120)
            require(hashlib.sha256(source.read_bytes()).digest() == original, 'Source changed')
            folder, = parent.iterdir()
            inspect(folder, tmp, pair, language)
            print(f'PASS {source.name} index {index}, {language} AAC {pair[0]}/{pair[1]} Hz, '
                  '6 independent segments, 144 identical pictures on rejoin, 283 AAC packets', flush=True)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='hevc-audio-') as work:
        run(Path(work))
