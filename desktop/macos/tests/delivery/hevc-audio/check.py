# SPDX-License-Identifier: LGPL-2.1-or-later
"""Verify stereo selection on each saved Mac HEVC HLS fragment."""
import array
import hashlib
import json
import math
import platform
import subprocess
import tempfile
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[2]
PLAYER = MAC.parents[1] / 'lab/videobench/bench.js'
SOURCES = ('StaticServer', 'SelectedFile', 'VMAFJob', 'MovieReader', 'QuickEncodes',
           'PlaybackCopy', 'AV1ReviewFile', 'DeliveryEncode')
PAIRS = ((440, 660), (880, 1100))
RATE = 48000
# At 50 ms each marker completes whole cycles. A longer window can
# dilute an incorrect final AAC packet below the energy threshold.
WINDOW = RATE // 20


@dataclass(frozen=True)
class Fixture:
    fps: str
    gop: int
    segments: int

    @property
    def segment_seconds(self):
        return self.gop / Fraction(self.fps)

    @property
    def samples(self):
        count = self.segments * self.segment_seconds * RATE
        require(count.denominator == 1, 'Fixture needs a whole number of audio samples')
        return int(count)


STEADY = Fixture('24', 24, 6)
FRACTIONAL = Fixture('30000/1001', 60, 3)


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


def check_tones(movie, index, pair, fixture, *, joined=False, packets=None):
    samples = array.array('h', ffmpeg('-protocol_whitelist', 'file', '-i', movie, '-map',
                                      f'0:a:{index}', '-f', 's16le', '-'))
    # An isolated AAC fragment lacks the preceding overlap. Check its center.
    # Include the final window even if the duration is not a multiple of 50 ms.
    length = len(samples) // 2
    if joined:
        end = 1024 + fixture.samples
        require(end <= length < end + 1024, 'Incomplete or extra AAC')
        starts = [*range(1024, end - WINDOW, WINDOW), end - WINDOW]
    else:
        expected = fixture.samples if packets is None else packets * 1024
        require(length == expected and length >= WINDOW, f'{movie.name} incomplete audio')
        starts = [(length - WINDOW) // 2]
    for channel, hz in enumerate(pair):
        # Each 50 ms window holds whole cycles. Measure the fraction of signal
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


def inputs(tmp, language, fixture):
    duration = fixture.samples / RATE
    first, reverse = tmp / f'{language}-first.mov', tmp / f'{language}-reverse.mov'

    def stereo(left, right):
        return f'aevalsrc=0.25*sin(2*PI*{left}*t)|0.25*sin(2*PI*{right}*t):s={RATE}:d={duration}'

    ffmpeg('-f', 'lavfi', '-i', f'testsrc2=s=320x180:r={fixture.fps}:d={duration}',
           '-f', 'lavfi', '-i', stereo(*PAIRS[0]), '-f', 'lavfi', '-i', stereo(*PAIRS[1]),
           '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-threads:v', '2',
           '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le',
           '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', f'language={language}', first)
    ffmpeg('-i', first, '-map', '0:v', '-map', '0:a:1', '-map', '0:a:0', '-c', 'copy', reverse)
    for movie, order in ((first, (0, 1)), (reverse, (1, 0))):
        video, a, b = probe(movie, 'stream=nb_frames,avg_frame_rate,channels,sample_rate:'
                            'stream_tags=language')['streams']
        require(int(video['nb_frames']) == fixture.gop * fixture.segments and
                Fraction(video['avg_frame_rate']) == Fraction(fixture.fps),
                f'{movie.name} wrong source frame count or rate')
        for index, track in enumerate((a, b)):
            identity = order[index]
            check_layout(track, ('eng', language)[identity])
            check_tones(movie, index, PAIRS[identity], fixture)
        # Keep both same-label choices and switch languages on the fractional input.
        choices = (1, 0) if language == 'eng' or fixture == FRACTIONAL else (1,)
        for identity in choices:
            yield movie, order.index(identity), PAIRS[identity], ('eng', language)[identity]


def check_layout(track, language):
    require((track['channels'], track['sample_rate'], track['tags']['language']) == (2, str(RATE), language),
            f'Expected stereo {language} at 48 kHz')


def video_bytes(movie, count):
    pixels = ffmpeg('-protocol_whitelist', 'file', '-threads', '2', '-i', movie, '-map', '0:v:0',
                    '-fps_mode', 'passthrough', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-')
    require(len(pixels) == count * 320 * 180 * 3 // 2, f'{movie.name} decoded picture count')
    return pixels


def inspect_fragment(movie, pair, language, pictures, audio, fixture):
    data = probe(movie, 'stream=codec_name,width,height,channels,sample_rate,time_base:'
                 'stream_tags=language:packet=stream_index,pts,dts,duration,flags')
    v, a = data['streams']
    require((v['codec_name'], v['width'], v['height'], a['codec_name']) == ('hevc', 320, 180, 'aac'),
            f'{movie.name} wrong streams')
    check_layout(a, language)
    frames = [p for p in data['packets'] if p['stream_index'] == 0]
    sound = [p for p in data['packets'] if p['stream_index'] == 1]
    require(len(frames) == fixture.gop and 'K' in frames[0]['flags'] and sound, f'{movie.name} incomplete')
    check_tones(movie, 0, pair, fixture, packets=len(sound))
    # HEVC may reorder pictures within a GOP. Preserve the actual fragment order.
    tick = Fraction(v['time_base'])
    require(a['time_base'] == '1/48000', 'Unexpected AAC clock')
    require(frames[0]['pts'] == min(frame['pts'] for frame in frames) and
            all(frame['duration'] * tick == 1 / Fraction(fixture.fps) for frame in frames),
            f'{movie.name} unexpected first picture or frame duration')
    if pictures:
        # The muxer cuts on the next keyframe's decode time, ahead of its
        # presentation time. Allow one AAC block and edit-list rounding.
        offset = sound[0]['pts'] - frames[0]['dts'] * tick * RATE
        require(-RATE // 1000 <= offset < 1024 + RATE // 1000, f'{movie.name} AAC on wrong side of cut')
    pictures.extend(t * tick for t in sorted(p['pts'] for p in frames))
    audio.extend((p['pts'], p['duration']) for p in sound)


def inspect(folder, tmp, pair, language, fixture):
    parts = [f'output-{i:05d}.m4s' for i in range(fixture.segments)]
    require({p.name for p in folder.iterdir()} == {'output.m3u8', 'output-init.mp4', *parts},
            'Unexpected folder contents')
    lines = (folder / 'output.m3u8').read_text().splitlines()
    require(lines[0] == '#EXTM3U' and lines[-1] == '#EXT-X-ENDLIST' and
            '#EXT-X-PLAYLIST-TYPE:VOD' in lines and '#EXT-X-INDEPENDENT-SEGMENTS' in lines and
            [s for s in lines if s.startswith('#EXT-X-MAP:')] == ['#EXT-X-MAP:URI="output-init.mp4"'] and
            [s for s in lines if not s.startswith('#')] == parts and
            [Fraction(s[8:].split(',')[0]) for s in lines if s.startswith('#EXTINF:')]
            == [fixture.segment_seconds] * fixture.segments,
            'Wrong VOD fragment list or duration')
    # Only open known local files. Never pass playlist URIs to a decoder.
    init = (folder / 'output-init.mp4').read_bytes()
    joined = tmp / 'joined.mp4'
    pictures, audio = [], []
    digest = hashlib.sha256()
    with joined.open('wb') as out:
        out.write(init)
        for name in parts:
            payload = (folder / name).read_bytes()
            out.write(payload)
            movie = tmp / (name + '.mp4')
            movie.write_bytes(init + payload)
            inspect_fragment(movie, pair, language, pictures, audio, fixture)
            digest.update(video_bytes(movie, fixture.gop))

    require(all(t - pictures[0] == i / Fraction(fixture.fps) for i, t in enumerate(pictures)),
            'Gap or repeat in HEVC presentation times')
    require(all(duration == 1024 and pts == audio[0][0] + i * 1024
                for i, (pts, duration) in enumerate(audio[:-1])), 'Discontinuous AAC')
    full, tail = divmod(fixture.samples + 1024, 1024)
    require(len(audio) == full + 1 and audio[-1] == (audio[0][0] + full * 1024, tail),
            'Expected the input audio span plus one priming packet')
    # The MP4 edit list can round the audio lead to the nearest millisecond.
    require(abs(pictures[0] * RATE - audio[0][0] - 1024) <= RATE // 1000, 'Unexpected audio lead')
    picture_end = (pictures[0] + fixture.segments * fixture.segment_seconds) * RATE
    last_pts, last_duration = audio[-1]
    require(abs(last_pts + last_duration - picture_end) <= RATE // 1000, 'AAC end differs from picture end')
    require(digest.digest() == hashlib.sha256(video_bytes(joined, len(pictures))).digest(),
            'Independent and continuous video decodes differ')
    check_tones(joined, 0, pair, fixture, joined=True)
    return len(audio), last_duration


def run(tmp):
    driver = tmp / 'driver'
    subprocess.run(['xcrun', 'swiftc', '-j', '3', '-target', platform.machine() + '-apple-macos14.0',
                    '-module-cache-path', tmp / 'cache', *(MAC / 'Sources' / (s + '.swift') for s in SOURCES),
                    HERE / 'main.swift', '-o', driver], check=True, timeout=180)
    for fixture, language in ((STEADY, 'eng'), (STEADY, 'spa'), (FRACTIONAL, 'spa')):
        case = tmp / f'{fixture.gop}-{language}'
        case.mkdir()
        for source, index, pair, selected in inputs(case, language, fixture):
            original = hashlib.sha256(source.read_bytes()).digest()
            parent = case / f'{source.stem}-{index}'
            parent.mkdir()
            subprocess.run([driver, PLAYER, source, parent, str(index), fixture.fps], check=True, timeout=120)
            require(hashlib.sha256(source.read_bytes()).digest() == original, 'Source changed')
            folder, = parent.iterdir()
            packets, tail = inspect(folder, case, pair, selected, fixture)
            print(f'PASS {fixture.fps} fps {source.name} index {index}, {selected} AAC '
                  f'{pair[0]}/{pair[1]} Hz, {fixture.segments} independent segments, '
                  f'{fixture.gop * fixture.segments} identical pictures on rejoin, '
                  f'{packets} AAC packets, {tail} samples in the last packet', flush=True)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='hevc-audio-') as work:
        run(Path(work))
