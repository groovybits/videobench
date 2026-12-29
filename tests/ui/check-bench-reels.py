"""Check each 4-second Test Tape against fixed picture and sound cues.

Run from any directory with Python 3.11+, FFmpeg and ffprobe. The only inputs
are the bundled JS and WebP files. Picture indices start at zero.
"""
from array import array
from base64 import b64decode
import json
from math import cos, hypot, pi, sin, sqrt
from pathlib import Path
import re
from statistics import fmean
import subprocess
import sys

PLAYER = Path(__file__).resolve().parents[2] / 'lab/videobench'
SCENES = ('hardcuts', 'cutburst', 'dissolve', 'dipblack', 'spotlight')
CHARTS = ('pillar', 'letterbox', 'chroma', 'highlights', 'finegrid', 'pan')
SOUND = ('beacon', 'audiosides', 'dropout', 'levelstep')
SAMPLES = 4 * 48000


def read(name):
    path = PLAYER / name
    if path.is_symlink() or getattr(path.lstat(), 'st_flags', 0) & 0x40000000:
        raise ValueError(f'Unavailable local asset {name}')
    return path.read_bytes()


def decode(data, *args):
    return subprocess.check_output([
        'ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-threads', '1', '-filter_threads', '1',
        '-protocol_whitelist', 'pipe', '-i', 'pipe:0', *args, 'pipe:1'
    ], input=data)


def check_clocks(data):
    probe = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-threads', '1', '-protocol_whitelist', 'pipe',
        '-show_streams', '-show_frames', '-show_entries', 'frame=media_type,pts,nb_samples',
        '-of', 'json', 'pipe:0'
    ], input=data))
    v, a = probe['streams']
    assert v['codec_name'] == 'h264' and v['pix_fmt'] == 'yuv420p' and v['field_order'] == 'progressive'
    assert (v['width'], v['height'], v['sample_aspect_ratio']) == (640, 360, '1:1')
    assert v['color_range'] == 'tv' and v['color_space'] == v['color_transfer'] == v['color_primaries'] == 'bt709'
    assert v['time_base'] == '1/30000' and v['duration_ts'] == 120000 and v['avg_frame_rate'] == '30/1'
    assert a['codec_name'] == 'aac' and a['sample_rate'] == '48000' and a['channel_layout'] == 'stereo'
    assert a['time_base'] == '1/48000' and a['duration_ts'] == SAMPLES and a['start_pts'] == v['start_pts'] == 0
    assert [f['pts'] for f in probe['frames'] if f['media_type'] == 'video'] == list(range(0, 120000, 1000))
    end = 0
    for frame in probe['frames']:
        if frame['media_type'] == 'audio':
            assert frame['pts'] == end and 0 < frame['nb_samples'] <= 1024
            end += frame['nb_samples']
    # Some AAC decoders return all samples in the last packet past the edit.
    assert SAMPLES <= end < SAMPLES + 1024


def scene(name, data):
    # Sample a fixed patch of sky. The original and inverted plates put it
    # near Y=175 and Y=76 respectively, in limited-range BT.709.
    sky = decode(data, '-an', '-vf', 'crop=120:2:32:10,extractplanes=y', '-f', 'rawvideo')
    assert len(sky) == 120 * 240
    y = [fmean(sky[i:i+240]) for i in range(0, len(sky), 240)]
    if name in ('hardcuts', 'cutburst'):
        cuts = [n for n in range(1, 120) if abs(y[n] - y[n-1]) > 70]
        assert cuts == ([30, 90] if name == 'hardcuts' else [30, 60, 90]), cuts
        assert all(abs(value - (76 if sum(n >= cut for cut in cuts) % 2 else 175)) < 5
                   for n, value in enumerate(y))
        return f'cuts {cuts}'
    if name == 'dissolve':
        assert all(abs(value - (175 - 99 * min(1, max(0, (n-45)/30)))) < 5 for n, value in enumerate(y))
        return f'fade at 45/60/75, Y {[round(y[n]) for n in (45, 60, 75)]}'
    if name == 'dipblack':
        black = [i for i, value in enumerate(y) if value < 19]
        assert black == list(range(54, 67)), black
        assert all(a > b for a, b in zip(y[42:54], y[43:55]))
        assert all(a < b for a, b in zip(y[66:78], y[67:79]))
        return f'black {black[0]}–{black[-1]}'
    bright = [i for i, value in enumerate(y) if value > 195]
    assert bright == [60, 61, 62] and all(abs(y[i] - 175) < 5 for i in range(120) if i not in bright)
    return f'flash {bright}'


def picture(name, copy, data):
    if name in SCENES:
        return scene(name, data)
    if name == 'chroma':
        # The second row alternates red and blue. One-pixel stripes collapse
        # around neutral-to-blue in the subsampled Cb plane.
        u = decode(data, '-an', '-vf', 'extractplanes=u', '-frames:v', '1', '-f', 'rawvideo')
        stripes = u[68*320+12:68*320+64]
        fine = u[68*320+256:68*320+308]
        spans = [max(row) - min(row) for row in (stripes, fine)]
        assert spans[0] > 105 and spans[1] < 10 and abs(fmean(fine) - 158) < 6, spans
        return f'16 px / 1 px Cb spans {spans}'

    count = 120 if name == 'pan' or name in SOUND else 1
    y = decode(data, '-an', '-vf', 'extractplanes=y', '-frames:v', str(count), '-f', 'rawvideo')
    assert len(y) == 640 * 360 * count

    def line(n, row):
        start = (360*n + row)*640
        return y[start:start+640]

    if name in ('pillar', 'letterbox'):
        if name == 'pillar':
            strip, margin = line(0, 135), 208 if copy else 219
        else:
            strip, margin = y[327::640], 31 if copy else 46
        active = [i for i, code in enumerate(strip) if code > 32]
        bars = [active[0], len(strip) - active[-1] - 1]
        assert all(abs(m - margin) <= 1 for m in bars), bars
        return f'matte widths {bars} px'
    if name == 'highlights':
        codes = [round(fmean(line(0, 150)[x:x+16])) for x in range(25, 608, 38)]
        assert all(abs(v - (16 + 219*min(195 + 4*i, 235 if copy else 255)/255)) <= 2
                   for i, v in enumerate(codes)), codes
        return f'top six steps {codes[-6:]}'
    if name == 'finegrid':
        strips = [line(0, 80)[24:152], y[200*640+80:320*640+80:640]]
        spans = [max(strip) - min(strip) for strip in strips]
        assert all((v < 10 if copy else v > 175) for v in spans), spans
        assert max(line(0, 80)[480:606]) - min(line(0, 80)[480:606]) > 170
        return f'1 px horizontal/vertical Y spans {spans}'
    if name == 'pan':
        centers = [fmean(i for i, v in enumerate(line(n, 318)) if v > 175) for n in range(120)]
        assert all(abs(x - (80 + (12*(n//3) if copy else 4*n))) <= 1 for n, x in enumerate(centers))
        return f'{len(set(map(round, centers)))} pan marker positions'

    # The visible channel cues always show the intended, undamaged sequence.
    for ch, x in enumerate((180, 460)):
        for n in range(120):
            width = sum(v > 100 for v in line(n, 154)[x-90:x+90])
            expected = {'beacon': 173 if 15 <= n % 30 < 18 else 0,
                        'audiosides': 173 if n//30 % 2 == ch else 0,
                        'levelstep': (173, 87, 43, 21)[n//30], 'dropout': 173}[name]
            assert abs(width - expected) <= 3, (ch, n, width, expected)
    return 'visual markers checked'


def rms(samples):
    return sqrt(sum(s*s for s in samples) / len(samples))


def channel(name, copy, ch, samples):
    # Measure every 10 ms. Each run is a half-open interval in these units.
    levels = [rms(samples[i:i+480]) for i in range(0, SAMPLES, 480)]
    active = [False] + [v > 200 for v in levels] + [False]
    edges = [i for i in range(401) if active[i] != active[i+1]]
    runs = list(zip(edges[::2], edges[1::2]))
    expected = [(0, 400)]
    if name == 'beacon':
        expected = [(i, i+10) for i in range(60 if copy else 50, 400, 100)]
    elif name == 'audiosides':
        expected = [] if copy and ch else [(i, i+100) for i in range(100*ch, 400, 200)]
    elif name == 'dropout' and copy:
        expected = [(0, 150), (200, 400)]
    assert runs == expected, (ch, runs, expected)

    # Project 50 ms inside each tone onto its expected frequency. This window
    # contains an integer number of cycles of both possible tones.
    hz = (440, 880)[ch]
    # Check each level separately so no projection straddles a gain change.
    windows = [(n, n+100) for n in range(0, 400, 100)] if name == 'levelstep' else runs
    for start, stop in windows:
        mid = (start + stop)*240
        window = samples[mid-1200:mid+1200]
        omega = 2*pi*hz/48000
        magnitude = hypot(*(sum(s*wave(i*omega) for i, s in enumerate(window)) for wave in (sin, cos)))
        assert magnitude * sqrt(2) / len(window) > .95*rms(window), (ch, hz, start)
    if name == 'levelstep':
        measured = [round(rms(samples[i+4800:i+43200])) for i in range(0, SAMPLES, 48000)]
        for second, level in enumerate(measured):
            target = 4125/sqrt(2) / (1 if copy else 2**second)
            assert abs(level/target - 1) < .08, (ch, measured)
        return f'RMS {measured}'
    return f'{hz} Hz {[(a*10, b*10) for a, b in runs]} ms' if runs else 'silent'


def check(name, copy):
    key = name if copy else name + '-master'
    module = read('demo-' + key + '.js')
    assert module.startswith(b"export default '") and module.endswith(b"';\n")
    data = b64decode(module.removeprefix(b"export default '").removesuffix(b"';\n"), validate=True)
    assert data[4:8] == b'ftyp'
    check_clocks(data)
    # Encoder metadata records the requested setting, not a quality score.
    crf = 36 if copy and name in (*SCENES, 'chroma') else 16
    assert re.search(rb'\bcrf=' + str(crf).encode() + rb'\.0\b', data)
    video = picture(name, copy, data)
    pcm = array('h', decode(data, '-vn', '-f', 's16le'))
    if sys.byteorder != 'little':
        pcm.byteswap()
    assert SAMPLES*2 <= len(pcm) < (SAMPLES + 1024)*2
    audio = [channel(name, copy, i, pcm[i:SAMPLES*2:2]) for i in range(2)]
    print(f'PASS {key} · CRF {crf} · {video} · L {audio[0]} · R {audio[1]}')


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Run with assertions enabled.')
    for name in SCENES + CHARTS + SOUND:
        thumbnail = read(f'signal-{name}.webp')
        assert thumbnail[:4] == b'RIFF' and thumbnail[8:12] == b'WEBP'
        pixels = decode(thumbnail, '-c:v', 'ppm', '-f', 'image2pipe')
        assert pixels.startswith(b'P6\n224 126\n255\n') and len(pixels.split(b'\n', 3)[-1]) == 224 * 126 * 3
        for copy in (False, True):
            try:
                check(name, copy)
            except Exception as error:
                raise RuntimeError(f"{name} {'copy' if copy else 'master'} failed") from error
    print('PASS 15 Test Tapes, 30 H.264/AAC movies, 15 thumbnails')
