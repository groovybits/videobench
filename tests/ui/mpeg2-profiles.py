#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Synthetic MPEG-2 transport challenges and review-copy checks.

Run: python3 tests/ui/mpeg2-profiles.py exercise
     python3 tests/ui/mpeg2-profiles.py generate
     python3 tests/ui/mpeg2-profiles.py verify .scratch/mpeg2-profiles/reference.json CASE review.mp4

For 2.1: python3 tests/ui/mpeg2-profiles.py exercise --matrix acceptance
         python3 tests/ui/mpeg2-profiles.py generate --matrix anamorphic
Both modes write into a new output directory. The default six-case exercise
writes review copies. The acceptance matrix checks transport sources directly.
Requires ffmpeg and ffprobe on PATH.
"""
import argparse
from array import array
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, replace
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import threading
import time

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '.scratch' / 'mpeg2-profiles'
PROFILES = {
    'progressive': ('640x360', '25', '1:1', 0, None, 440),
    'progressive-b': ('640x360', '25', '1:1', 2, None, 440),
    '480i-bff': ('720x480', '30000/1001', '8:9', 2, 'bff', 440),
    '576i-tff': ('720x576', '25', '16:15', 2, 'tff', 440),
    '1080i50': ('1920x1080', '25', '1:1', 2, 'tff', 440),
    'multiprogram': ('640x360', '25', '1:1', 2, None, 880),
}

ACCEPTANCE_OUT = OUT.with_name('mpeg2-playback-21')
DURATION = Fraction(6, 5)
STRIP_WIDTH, STRIP_HEIGHT, STRIP_Y = 256, 64, 64
TONES = {1: (440,), 2: (440, 660), 6: (440, 660, 550, 70, 770, 990)}
MAX_BYTES = 2_000_000_000


@dataclass(frozen=True)
class Profile:
    size: str
    rate: str
    sar: str = '1:1'
    field: str = ''
    audio: str = 'aac'
    channels: int = 2
    offset_ms: int = 0
    b_frames: int = 2
    two_programs: bool = False
    video: str = 'mpeg2video'

    @property
    def raster(self):
        return tuple(map(int, self.size.split('x')))

    @property
    def frame_count(self):
        return round(DURATION * Fraction(self.rate))

    @property
    def sample_count(self):
        return self.frame_count * (2 if self.field else 1)

    @property
    def displayed_width(self):
        return self.raster[0] * Fraction(self.sar.replace(':', '/'))

    @property
    def square_width(self):
        return round(32 * STRIP_WIDTH / self.displayed_width)


ACCEPTANCE = {
    '480i-bff-4x3-aac': Profile('720x480', '30000/1001', '8:9', 'bff'),
    '480i-tff-4x3-mp2': Profile('720x480', '30000/1001', '8:9', 'tff', 'mp2', offset_ms=120),
    '480i-bff-16x9-ac3': Profile('720x480', '30000/1001', '32:27', 'bff', 'ac3', 6),
    '480i-tff-16x9-silent': Profile('720x480', '30000/1001', '32:27', 'tff', audio=''),
    '576i-bff-4x3-mp2': Profile('720x576', '25', '16:15', 'bff', 'mp2'),
    '576i-tff-4x3-ac3': Profile('720x576', '25', '16:15', 'tff', 'ac3', offset_ms=-120),
    '576i-bff-16x9-aac': Profile('720x576', '25', '64:45', 'bff', offset_ms=160),
    '576i-tff-16x9-silent': Profile('720x576', '25', '64:45', 'tff', audio=''),
    '1080i50-tff-ac3': Profile('1920x1080', '25', field='tff', audio='ac3', channels=6),
    '1080i50-bff-aac': Profile('1920x1080', '25', field='bff'),
    '1080i5994-tff-mp2': Profile('1920x1080', '30000/1001', field='tff', audio='mp2'),
    '1080i5994-bff-silent': Profile('1920x1080', '30000/1001', field='bff', audio=''),
    '480p-4x3-mono': Profile('720x480', '30000/1001', '8:9', channels=1),
    '480p-16x9-mp2': Profile('720x480', '30000/1001', '32:27', audio='mp2'),
    '576p-4x3-aac-lead': Profile('720x576', '25', '16:15', offset_ms=-160),
    '576p-16x9-ac3': Profile('720x576', '25', '64:45', audio='ac3'),
    '720p-film-b': Profile('1280x720', '24000/1001'),
    '720p30-no-b': Profile('1280x720', '30000/1001', b_frames=0),
    '720p50-silent-b': Profile('1280x720', '50', audio=''),
    '1080p25-mp2-b': Profile('1920x1080', '25', audio='mp2'),
    '202-progressive-aac': Profile('640x360', '25', offset_ms=120, two_programs=True),
    '202-480i-bff-ac3': Profile('720x480', '30000/1001', '32:27', 'bff', 'ac3', 6, -120, two_programs=True),
    '202-576i-tff-mp2': Profile('720x576', '25', '16:15', 'tff', 'mp2', two_programs=True),
    'reject-mpeg1-ts': Profile('640x360', '25', video='mpeg1video'),
}


ANAMORPHIC = {
    '1440x1080i25-tff': Profile('1440x1080', '25', '4:3', 'tff', audio=''),
    '1440x1080i25-bff': Profile('1440x1080', '25', '4:3', 'bff', audio=''),
    '1440x1080i2997-tff': Profile('1440x1080', '30000/1001', '4:3', 'tff', audio=''),
    '1440x1080i2997-bff': Profile('1440x1080', '30000/1001', '4:3', 'bff', audio=''),
    '704x480i-4x3-bff': Profile('704x480', '30000/1001', '10:11', 'bff', audio=''),
    '704x576i-16x9-tff': Profile('704x576', '25', '16:11', 'tff', audio=''),
}


def run(args, binary=False, data=None):
    p = subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    if p.returncode:
        raise RuntimeError(f"{args[0]} failed: {p.stderr.decode(errors='replace')[-3000:]}")
    return p.stdout if binary else p.stdout.decode()


def probe(path, *args):
    return json.loads(run(['ffprobe', '-v', 'error', *args, '-of', 'json', str(path)]))


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for part in iter(lambda: f.read(1024 * 1024), b''):
            h.update(part)
    return h.hexdigest()


def generate_one(name):
    size, rate, sar, bf, field, hz = PROFILES[name]
    path = OUT / (name + '.ts')
    input_rate = {'30000/1001': '60000/1001', '25': '50'}.get(rate, rate) if field else rate
    video = f'testsrc2=size={size}:rate={input_rate}:duration=1.2'
    cmd = ['ffmpeg', '-nostdin', '-v', 'error', '-filter_threads', '1', '-f', 'lavfi', '-i', video,
           '-f', 'lavfi', '-i', f'sine=frequency={hz}:sample_rate=48000:duration=1.2']
    if name == 'multiprogram':
        cmd += ['-f', 'lavfi', '-i', 'color=black:size=640x360:rate=25:duration=1.2',
                '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1.2',
                '-map', '2:v', '-map', '3:a', '-map', '0:v', '-map', '1:a',
                '-program', 'program_num=101:st=0:st=1', '-program', 'program_num=202:st=2:st=3',
                '-streamid', '0:256', '-streamid', '1:257', '-streamid', '2:512', '-streamid', '3:513']
    else:
        cmd += ['-map', '0:v', '-map', '1:a']
    filt = 'setsar=' + sar.replace(':', '/')
    if field:
        filt += ',tinterlace=interleave_' + ('top' if field == 'tff' else 'bottom') + ',setfield=' + field
    cmd += ['-vf', filt, '-c:v', 'mpeg2video', '-threads:v', '1', '-bf', str(bf), '-g', '12', '-q:v', '4',
            '-pix_fmt', 'yuv420p']
    if field:
        cmd += ['-flags:v', '+ilme+ildct', '-top', '1' if field == 'tff' else '0']
    cmd += ['-c:a', 'aac', '-threads:a', '1', '-b:a', '96k', '-f', 'mpegts', str(path)]
    run(cmd)
    meta = probe(path, '-show_programs', '-show_streams')
    selector = 'p:202:v:0' if name == 'multiprogram' else 'v:0'
    streams = probe(path, '-select_streams', selector, '-show_streams')['streams']
    if len(streams) != 1:
        raise RuntimeError('selected video missing: ' + name)
    video_stream = streams[0]
    types = probe(path, '-select_streams', selector, '-show_frames', '-show_entries',
                  'frame=pict_type,interlaced_frame,top_field_first')['frames']
    if (bf > 0 and not any(f.get('pict_type') == 'B' for f in types)) or (bf == 0 and any(f.get('pict_type') == 'B' for f in types)):
        raise RuntimeError('unexpected picture types: ' + name)
    if field and not all(f.get('interlaced_frame') == 1 and f.get('top_field_first') == (field == 'tff') for f in types):
        raise RuntimeError('unexpected field order: ' + name)
    if video_stream.get('sample_aspect_ratio') != sar:
        raise RuntimeError('unexpected sample aspect ratio: ' + name)
    if name == 'multiprogram':
        programs = {p['program_id']: [s['id'] for s in p['streams']] for p in meta['programs']}
        if programs != {101: ['0x100', '0x101'], 202: ['0x200', '0x201']}:
            raise RuntimeError(f'unexpected program PIDs: {programs}')
    return {'file': path.name, 'sha256': sha(path), 'selected_program': 202 if name == 'multiprogram' else None,
            'audio_hz': hz, 'width': video_stream['width'], 'height': video_stream['height'],
            'sample_aspect_ratio': sar, 'display_aspect_ratio': video_stream['display_aspect_ratio'],
            'field_order': field or 'progressive', 'has_b_frames': bool(bf),
            'programs': [{'program_id': p['program_id'], 'streams': [{'index': s['index'], 'pid': s['id'], 'codec': s['codec_name']} for s in p['streams']]} for p in meta['programs']],
            'video_pts': timestamps(path, selector), 'audio_pts': timestamps(path, 'p:202:a:0' if name == 'multiprogram' else 'a:0')}


def timestamps(path, selector):
    data = probe(path, '-select_streams', selector, '-show_frames', '-show_entries', 'frame=best_effort_timestamp_time')
    return [float(f['best_effort_timestamp_time']) for f in data['frames'] if 'best_effort_timestamp_time' in f]


def frames(path, selector):
    return run(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-i', str(path), '-map', '0:' + selector,
                '-vf', 'fps=10,scale=64:36:flags=area,format=gray', '-threads:v', '1', '-f', 'rawvideo', '-'], True)


def frequency(path, selector):
    raw = run(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-i', str(path), '-map', '0:' + selector,
               '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], True)
    samples = array('h'); samples.frombytes(raw)
    if sys.byteorder != 'little': samples.byteswap()
    samples = samples[4800: min(len(samples), 48000)]
    if len(samples) < 24000 or max(map(abs, samples), default=0) < 100:
        raise ValueError('audio missing, short or silent')
    return sum(a <= 0 < b for a, b in zip(samples, samples[1:])) * 48000 / len(samples)


def ratio(value):
    a, b = value.split(':')
    return int(a) / int(b)


def verify(refpath, name, candidate):
    refpath, candidate = Path(refpath), Path(candidate)
    ref = json.loads(refpath.read_text())['cases'][name]
    source = refpath.parent / ref['file']
    before = sha(source)
    try:
        if before != ref['sha256']: raise ValueError('source hash differs from reference')
        stream = probe(candidate, '-select_streams', 'v:0', '-show_streams')['streams'][0]
        if abs(ratio(stream['display_aspect_ratio']) / ratio(ref['display_aspect_ratio']) - 1) > .02:
            raise ValueError('display aspect ratio differs')
        vp, ap = timestamps(candidate, 'v:0'), timestamps(candidate, 'a:0')
        for label, pts, expected in [('video', vp, ref['video_pts']), ('audio', ap, ref['audio_pts'])]:
            if len(pts) < 2 or any(b <= a for a, b in zip(pts, pts[1:])):
                raise ValueError(label + ' timestamps missing or non-monotonic')
            if abs((pts[-1]-pts[0]) - (expected[-1]-expected[0])) > .16:
                raise ValueError(label + ' duration differs')
            if max(b-a for a, b in zip(pts, pts[1:])) > .15:
                raise ValueError(label + ' timestamp gap')
        if abs((ap[0]-vp[0]) - (ref['audio_pts'][0]-ref['video_pts'][0])) > .16:
            raise ValueError('audio/video start offset differs')
        sel = 'p:202:' if ref['selected_program'] else ''
        original, actual = frames(source, sel + 'v:0'), frames(candidate, 'v:0')
        unit = 64*36
        if len(original) < unit*8 or abs(len(original)-len(actual)) > unit:
            raise ValueError('decoded picture count differs')
        n = min(len(original), len(actual))
        mae = sum(abs(a-b) for a,b in zip(original[:n], actual[:n])) / n
        if mae > 18: raise ValueError(f'picture differs (mean absolute error {mae:.2f})')
        hz = frequency(candidate, 'a:0')
        if abs(hz-ref['audio_hz']) > 8: raise ValueError(f'wrong audio frequency: {hz:.1f} Hz')
        return {'case': name, 'picture_mae': round(mae, 2), 'audio_hz': round(hz, 2),
                'video_frames': len(vp), 'source_sha256': before, 'candidate_sha256': sha(candidate)}
    finally:
        if sha(source) != before: raise ValueError('source changed during verification')


def review(name):
    source = OUT / (name + '.ts')
    dest = OUT / (name + '-review.mp4')
    sel = '0:p:202:' if name == 'multiprogram' else '0:'
    cmd = ['ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-i', str(source), '-map', sel+'v:0', '-map', sel+'a:0']
    if PROFILES[name][4]: cmd += ['-vf', 'yadif=mode=send_frame']
    cmd += ['-c:v', 'libx264', '-threads:v', '1', '-preset', 'ultrafast', '-crf', '18', '-c:a', 'aac', '-threads:a', '1', str(dest)]
    run(cmd)
    return verify(OUT/'reference.json', name, dest)


def strip(profile):
    blank = bytes([24]) * STRIP_WIDTH
    square = bytearray(blank)
    start = (STRIP_WIDTH - profile.square_width) // 2
    square[start:start + profile.square_width] = bytes([240]) * profile.square_width
    bottom = blank * 4 + square * 32 + blank * 4
    samples = bytearray()
    for number in range(profile.sample_count):
        row = bytearray(blank)
        x = 8 + 3 * number
        row[x:x + 10] = bytes([240]) * 10
        samples.extend(row * 24 + bottom)
    return samples


def tone_source(tones):
    layout = {1: 'mono', 2: 'stereo', 6: '5.1'}[len(tones)]
    channels = '|'.join(f'0.25*sin(2*PI*{hz}*t)' for hz in tones)
    return f'aevalsrc={channels}:s=48000:d=1.2:c={layout}'


def encode_transport(path, profile):
    rate = Fraction(profile.rate)
    input_rate = rate * (2 if profile.field else 1)
    cmd = ['ffmpeg', '-nostdin', '-n', '-v', 'error', '-filter_threads', '1',
           '-filter_complex_threads', '1', '-f', 'lavfi', '-i',
           f'testsrc2=size={profile.size}:rate={input_rate}:duration=1.3',
           '-f', 'rawvideo', '-pixel_format', 'gray', '-video_size', f'{STRIP_WIDTH}x{STRIP_HEIGHT}',
           '-framerate', str(input_rate), '-i', 'pipe:0']
    if profile.audio:
        cmd += ['-itsoffset', str(profile.offset_ms / 1000), '-f', 'lavfi',
                '-i', tone_source(TONES[profile.channels])]
    filters = (f'[1:v]scale={profile.raster[0]}:{STRIP_HEIGHT}:flags=neighbor[strip];'
               f'[0:v][strip]overlay=y={STRIP_Y}:shortest=1,setsar={profile.sar.replace(":", "/")}')
    if profile.field:
        mode = 'top' if profile.field == 'tff' else 'bottom'
        filters += f',tinterlace=interleave_{mode},setfield={profile.field}'
    if profile.two_programs:
        cmd += ['-f', 'lavfi', '-i', f'color=black:size={profile.size}:rate={rate}:duration=1.2',
                '-f', 'lavfi', '-i', tone_source((1100, 1320)),
                '-filter_complex', filters + '[target]',
                '-map', '3:v', '-map', '4:a', '-map', '[target]', '-map', '2:a',
                '-program', 'program_num=101:st=0:st=1', '-program', 'program_num=202:st=2:st=3',
                '-streamid', '0:256', '-streamid', '1:257', '-streamid', '2:512', '-streamid', '3:513']
    else:
        cmd += ['-filter_complex', filters + '[target]', '-map', '[target]']
        if profile.audio:
            cmd += ['-map', '2:a']
    cmd += ['-c:v', profile.video, '-threads:v', '1', '-bf', str(profile.b_frames),
            '-g', '12', '-q:v', '4', '-pix_fmt', 'yuv420p']
    if profile.field:
        # The first video in a two-program transport is the progressive decoy.
        target = 'v:1' if profile.two_programs else 'v:0'
        cmd += [f'-flags:{target}', '+ilme+ildct', f'-top:{target}', str(int(profile.field == 'tff'))]
    if profile.audio:
        cmd += ['-c:a', profile.audio, '-threads:a', '1', '-b:a', '384k' if profile.channels == 6 else '192k']
    cmd += ['-f', 'mpegts', str(path)]
    run(cmd, data=strip(profile))


def selected_selector(program, kind):
    return f'p:{program}:{kind}:0'


def inspect_picture(path, selector, profile):
    # Keep the original raster lines intact. Decode both parities directly
    # instead of letting a deinterlacer choose field order from stream flags.
    filt = f'crop=iw:{STRIP_HEIGHT}:0:{STRIP_Y},scale={STRIP_WIDTH}:{STRIP_HEIGHT}:flags=neighbor,format=gray'
    raw = run(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-filter_threads', '1', '-i', str(path),
               '-map', f'0:{selector}', '-vf', filt, '-fps_mode', 'passthrough',
               '-threads:v', '1', '-f', 'rawvideo', '-'], binary=True)
    unit = STRIP_WIDTH * STRIP_HEIGHT
    if len(raw) != unit * profile.frame_count:
        raise ValueError('decoded frame count differs')
    positions = []
    for index in range(profile.frame_count):
        pixels = raw[index * unit:(index + 1) * unit]
        if profile.field == 'tff':
            rows = (10, 11)
        elif profile.field == 'bff':
            rows = (11, 10)
        else:
            rows = (10,)
        for row in rows:
            scanline = pixels[row * STRIP_WIDTH:(row + 1) * STRIP_WIDTH]
            lit = [x for x, value in enumerate(scanline) if value > 160]
            expected = 12.5 + 3 * len(positions)
            if len(lit) not in range(8, 13) or abs(sum(lit) / len(lit) - expected) > 1:
                raise ValueError(f'decoded motion differs at frame {index}, row {row}, expected center {expected}')
            positions.append(round(sum(lit) / len(lit), 2))
        square_rows = [pixels[y * STRIP_WIDTH:(y + 1) * STRIP_WIDTH] for y in range(24, 64)]
        lit_y = [y for y, row in enumerate(square_rows) if max(row) > 160]
        lit_x = [x for x, value in enumerate(square_rows[20]) if value > 160]
        # One strip column maps to multiple display pixels at larger rasters.
        display_step = float(profile.displayed_width / STRIP_WIDTH)
        if (len(lit_y) != 32 or abs(len(lit_x) - profile.square_width) > 1
                or abs(len(lit_x) * display_step - 32) > 1.5 * display_step):
            raise ValueError(f'decoded display square differs at frame {index}')
    return positions


def inspect_audio(path, selector, tones):
    raw = run(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-i', str(path),
               '-map', f'0:{selector}', '-ar', '48000', '-f', 's16le', '-'], binary=True)
    samples = array('h')
    samples.frombytes(raw)
    if sys.byteorder != 'little':
        samples.byteswap()
    channels = len(tones)
    measured = []
    for index, tone in enumerate(tones):
        channel = samples[4800 * channels + index:48000 * channels:channels]
        if len(channel) < 40000 or max(map(abs, channel)) < 100:
            raise ValueError(f'audio channel {index + 1} is short or silent')
        hz = sum(a <= 0 < b for a, b in zip(channel, channel[1:])) * 48000 / len(channel)
        if abs(hz - tone) > 5:
            raise ValueError(f'wrong audio tone on channel {index + 1}: {hz:.1f} Hz, expected {tone}')
        measured.append(round(hz, 2))
    return measured


def check_format(format_name, codec):
    if format_name != 'mpegts' or codec != 'mpeg2video':
        raise ValueError(f'unsupported playback fixture format: {format_name}/{codec}')


def check_video_stream(stream, profile):
    width, height = profile.raster
    expected_dar = profile.displayed_width / height
    if (stream['width'], stream['height']) != (width, height) or stream['sample_aspect_ratio'] != profile.sar:
        raise ValueError('coded raster or sample aspect ratio differs')
    if Fraction(stream['display_aspect_ratio'].replace(':', '/')) != expected_dar:
        raise ValueError('display aspect ratio differs')


def decoded_frames(path, selector):
    return probe(path, '-threads', '1', '-select_streams', selector, '-show_frames', '-show_entries',
                 'frame=best_effort_timestamp_time,pict_type,interlaced_frame,top_field_first')['frames']


def checked_pts(frames, interval, tolerance):
    pts = [float(frame['best_effort_timestamp_time']) for frame in frames]
    if len(pts) < 2 or any(abs(b - a - interval) > tolerance for a, b in zip(pts, pts[1:])):
        raise ValueError('decoded presentation timestamp cadence differs')
    return pts


def inspect_transport(path, profile):
    meta = probe(path, '-threads', '1', '-show_format', '-show_programs')
    program_id = 202 if profile.two_programs else 1
    programs = {p['program_id']: p for p in meta['programs']}
    expected_pids = {101: [0x100, 0x101], 202: [0x200, 0x201]} if profile.two_programs else {
        1: [0x100, 0x101] if profile.audio else [0x100]}
    actual_pids = {key: [int(s['id'], 16) for s in p['streams']] for key, p in programs.items()}
    if actual_pids != expected_pids:
        raise ValueError(f'program or PID layout differs: {actual_pids}')
    streams = programs[program_id]['streams']
    video = streams[0]
    codec = video['codec_name']
    if codec != profile.video:
        raise ValueError(f'wrong video codec: {codec}')
    video_selector = selected_selector(program_id, 'v')
    audio_selector = selected_selector(program_id, 'a') if profile.audio else None
    entry = {
        'file': path.name, 'sha256': sha(path), 'bytes': path.stat().st_size,
        'format': meta['format']['format_name'], 'video_codec': codec,
        'selected_program': program_id, 'selected_video_pid': video['id'],
        'selected_audio_pid': streams[1]['id'] if profile.audio else None,
        'video_selector': video_selector, 'audio_selector': audio_selector,
        'container_audio_offset_ms': round((float(streams[1]['start_time']) - float(video['start_time'])) * 1000, 3)
        if profile.audio else None,
        'programs': [{'program_id': key, 'pmt_pid': p['pmt_pid'], 'pcr_pid': p['pcr_pid'],
                      'streams': [{'index': s['index'], 'pid': s['id'], 'codec': s['codec_name'],
                                   'start_pts': s['start_pts'], 'time_base': s['time_base']}
                                  for s in p['streams']]} for key, p in programs.items()],
    }
    try:
        check_format(entry['format'], codec)
    except ValueError as exc:
        if profile.video == 'mpeg2video':
            raise
        return dict(entry, expected='reject', rejection=str(exc))
    if profile.video != 'mpeg2video':
        raise ValueError('negative format was accepted')
    check_video_stream(video, profile)
    frames = decoded_frames(path, video_selector)
    if len(frames) != profile.frame_count or any(
        frame['interlaced_frame'] != int(bool(profile.field))
        or (profile.field and frame['top_field_first'] != int(profile.field == 'tff'))
        for frame in frames
    ):
        raise ValueError('decoded frame count or field flags differ')
    packets = probe(path, '-threads', '1', '-select_streams', video_selector,
                    '-show_packets', '-show_entries', 'packet=pts')['packets']
    packet_pts = [int(packet['pts']) for packet in packets]
    reordered = any(b < a for a, b in zip(packet_pts, packet_pts[1:]))
    if reordered != bool(profile.b_frames) or any(f['pict_type'] == 'B' for f in frames) != reordered:
        raise ValueError('decode versus presentation order differs')
    vp = checked_pts(frames, 1 / float(Fraction(profile.rate)), .0001)
    positions = inspect_picture(path, video_selector, profile)
    ap, tones, measured = [], (), []
    if audio_selector:
        audio = streams[1]
        if audio['codec_name'] != profile.audio or audio['channels'] != profile.channels:
            raise ValueError('audio codec or channel count differs')
        samples_per_frame = {'aac': 1024, 'mp2': 1152, 'ac3': 1536}[profile.audio]
        ap = checked_pts(decoded_frames(path, audio_selector), samples_per_frame / 48000, .0001)
        if abs(ap[0] - vp[0] - profile.offset_ms / 1000) > .04:
            raise ValueError('audio/video start offset differs')
        tones = TONES[profile.channels]
        measured = inspect_audio(path, audio_selector, tones)
    return dict(entry, expected='play', width=video['width'], height=video['height'],
                rate=profile.rate, sample_aspect_ratio=profile.sar, display_aspect_ratio=video['display_aspect_ratio'],
                field_order=profile.field or 'progressive', has_b_frames=reordered, video_pts=vp, audio_pts=ap,
                audio_codec=profile.audio or None, audio_channels=len(tones), audio_tones_hz=tones,
                decoded_tones_hz=measured, expected_audio_offset_ms=profile.offset_ms if ap else None,
                decoded_audio_offset_ms=round((ap[0] - vp[0]) * 1000, 3) if ap else None,
                decoded_motion_centers=positions)


def generate_acceptance(out, name):
    return inspect_generated(out, name, ACCEPTANCE[name])


def inspect_generated(out, name, profile):
    path = out / (name + '.ts')
    try:
        encode_transport(path, profile)
        return inspect_transport(path, profile)
    except (RuntimeError, ValueError, KeyError) as exc:
        raise ValueError(f'{name}: {exc}') from exc


def negative_controls(out, cases):
    name = '202-progressive-aac'
    path = out / cases[name]['file']
    profile = ACCEPTANCE[name]
    field_name = '480i-bff-4x3-aac'
    field_path = out / cases[field_name]['file']
    field_profile = ACCEPTANCE[field_name]
    controls = [
        ('program_101_picture', 'decoded motion differs', inspect_picture, (path, 'p:101:v:0', profile)),
        ('program_101_audio', 'wrong audio tone', inspect_audio, (path, 'p:101:a:0', TONES[2])),
        ('swapped_stereo', 'wrong audio tone', inspect_audio, (path, 'p:202:a:0', TONES[2][::-1])),
        ('swapped_field_order', 'decoded motion differs', inspect_picture,
         (field_path, cases[field_name]['video_selector'], replace(field_profile, field='tff'))),
        ('wrong_sample_aspect_ratio', 'coded raster or sample aspect ratio differs', check_video_stream,
         (probe(field_path, '-select_streams', 'v:0', '-show_streams')['streams'][0],
          replace(field_profile, sar='32:27'))),
    ]
    rejected = {}
    for label, reason, check, args in controls:
        try:
            check(*args)
        except ValueError as exc:
            if not str(exc).startswith(reason):
                raise
            rejected[label] = str(exc)
        else:
            raise ValueError(f'negative control accepted: {label}')
    return rejected


def batch(label, fn, names=PROFILES, jobs=None, stats=None):
    started = time.monotonic()
    lock = threading.Lock()
    active = peak = 0
    def measured(name):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        try:
            return fn(name)
        finally:
            with lock: active -= 1
    workers = min(jobs or len(names), len(names))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(measured, name): name for name in names}
        completed = {futures[f]: f.result() for f in as_completed(futures)}
    result = {name: completed[name] for name in names}
    elapsed = time.monotonic() - started
    if stats is not None:
        stats.update(jobs=len(result), worker_limit=workers, peak_concurrency=peak, wall_seconds=round(elapsed, 3))
    print(f'{label}: {len(result)} jobs, observed concurrency {peak}, wall {elapsed:.2f}s', flush=True)
    return result


def main():
    global OUT
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    for command in ('generate', 'exercise'):
        build = sub.add_parser(command)
        build.add_argument('--matrix', choices=('legacy', 'acceptance', 'anamorphic'), default='legacy')
        build.add_argument('--output', type=Path, help='new output directory')
        build.add_argument('--jobs', type=int, choices=range(1, 25), metavar='1..24')
    v = sub.add_parser('verify'); v.add_argument('reference'); v.add_argument('case', choices=PROFILES); v.add_argument('candidate')
    args = parser.parse_args()
    if args.command == 'verify':
        print(json.dumps(verify(args.reference, args.case, args.candidate), indent=2)); return
    OUT = args.output or ({'acceptance': ACCEPTANCE_OUT, 'anamorphic': ROOT / '.scratch' / 'anamorphic'}.get(args.matrix, OUT))
    OUT.mkdir(parents=True, exist_ok=False)
    (OUT/'.gitignore').write_text('*\n')
    if args.matrix in ('acceptance', 'anamorphic'):
        stats = {}
        profiles = ACCEPTANCE if args.matrix == 'acceptance' else ANAMORPHIC
        cases = batch('generate and decode',
                      lambda name: generate_acceptance(OUT, name) if args.matrix == 'acceptance'
                      else inspect_generated(OUT, name, profiles[name]), profiles, args.jobs, stats)
        total = sum(case['bytes'] for case in cases.values())
        if total >= MAX_BYTES:
            raise ValueError(f'fixture media exceeds 2 GB: {total} bytes')
        manifest = {'schema': 'videobench.mpeg2-playback.v1', 'media_bytes': total, 'build': stats, 'cases': cases}
        if args.command == 'exercise' and args.matrix == 'acceptance':
            manifest['negative_controls'] = negative_controls(OUT, cases)
            print(f"Rejected {len(manifest['negative_controls'])} negative controls")
        (OUT/'reference.json').write_text(json.dumps(manifest, indent=2) + '\n')
        print(f'Generated {total} media bytes in {OUT}')
        return
    cases = batch('generate', generate_one, jobs=args.jobs)
    (OUT/'reference.json').write_text(json.dumps({'schema': 'videobench.mpeg2-profiles.v1', 'cases': cases}, indent=2)+'\n')
    if args.command == 'exercise':
        results = batch('review and verify', review, jobs=args.jobs)
        print(json.dumps(results, indent=2))
        # Both a wrong soundtrack and wrong picture must be rejected independently.
        bad = OUT/'wrong-program.mp4'
        run(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '1', '-i', str(OUT/'multiprogram.ts'),
             '-map', '0:p:101:v:0', '-map', '0:p:101:a:0', '-c:v', 'libx264', '-threads:v', '1',
             '-preset', 'ultrafast', '-c:a', 'aac', '-threads:a', '1', str(bad)])
        for label, candidate in [('wrong program', bad), ('wrong audio', OUT/'progressive-review.mp4'),
                                 ('wrong geometry', OUT/'576i-tff-review.mp4')]:
            try:
                verify(OUT/'reference.json', 'multiprogram', candidate)
            except ValueError as exc:
                print(f'negative check {label}: rejected ({exc})')
            else:
                raise ValueError('negative check accepted: ' + label)
    print(f'Generated {sum(p.stat().st_size for p in OUT.iterdir())} bytes in {OUT}')


if __name__ == '__main__':
    try: main()
    except (OSError, RuntimeError, ValueError, KeyError, IndexError, subprocess.TimeoutExpired) as exc:
        print(f'error: {exc}', file=sys.stderr); sys.exit(1)
