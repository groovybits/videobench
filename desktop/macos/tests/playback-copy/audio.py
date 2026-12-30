# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise the real Mac playback grant with equal-clock, distinguishable audio tracks."""
import array
import hashlib
import json
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
PAIRS = {
    'english-first': ('eng', 'spa'),
    'spanish-first': ('spa', 'eng'),
    'same': ('eng', 'eng'),
    'missing': ('und', 'spa'),
    'conflict': ('eng', 'spa'),
}


def ffmpeg(*args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n', *args], timeout=30)


def conflict(movie):
    # This fixture has ordinary 32-bit boxes and a trailing moov. Inserting
    # a contradictory extended language there leaves every sample offset intact.
    data = bytearray(movie.read_bytes())

    def children(start, end, kind):
        while start < end:
            size = struct.unpack_from('>I', data, start)[0]
            assert 8 <= size <= end - start
            if data[start + 4:start + 8] == kind:
                yield start, start + size
            start += size

    moov, = children(0, len(data), b'moov')
    assert moov[1] == len(data)
    video, first, second = children(moov[0] + 8, moov[1], b'trak')
    media, = children(first[0] + 8, first[1], b'mdia')
    header, = children(media[0] + 8, media[1], b'mdhd')
    extra = struct.pack('>I4sI4s', 16, b'elng', 0, b'fra\0')
    for start, end in (moov, first, media):
        struct.pack_into('>I', data, start, end - start + len(extra))
    data[header[1]:header[1]] = extra
    movie.write_bytes(data)


def inspect(movie, labels, tones, original):
    probe = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_streams', '-show_format', '-show_packets',
        '-show_data_hash', 'sha256', '-of', 'json', movie], timeout=30))
    video, *tracks = probe['streams']
    assert video['codec_name'] == ('av1' if original else 'h264') and len(tracks) == 2, movie
    metadata = json.dumps(probe)
    for marker in ('private-title', 'private-comment', 'private-handler'):
        assert (marker in metadata) == original, (movie, marker)
    picture_times = sorted(p['pts'] for p in probe['packets'] if p['stream_index'] == video['index'])
    assert len(picture_times) == 23, movie
    result = [(video['time_base'], picture_times)]
    for i, track in enumerate(tracks):
        assert track['codec_name'] == 'aac'
        tag = track.get('tags', {}).get('language', 'und')
        if labels[i] is not None:
            assert tag == labels[i], (movie, i, tag, labels[i])
        packets = [(p['pts'], p['dts'], p['duration'], p['data_hash']) for p in probe['packets']
                   if p['stream_index'] == track['index']]
        assert packets, (movie, i)
        result.append((track['time_base'], track['disposition']['default'], packets))
        # Count positive crossings over half a second, clear of AAC priming and padding.
        pcm = array.array('h', ffmpeg('-i', movie, '-map', f'0:a:{i}', '-ac', '1',
                                      '-ar', '48000', '-f', 's16le', '-'))[12000:36000]
        hz = 2 * sum(a <= 0 < b for a, b in zip(pcm, pcm[1:]))
        assert abs(hz - tones[i]) <= 4, (movie, i, hz)
    return result


def digest(movie):
    return hashlib.sha256(movie.read_bytes()).hexdigest()


inputs = {}
for name, labels in PAIRS.items():
    movie = ROOT / (name + '.mp4')
    tones = (1000, 500) if name == 'spanish-first' else (500, 1000)
    ffmpeg('-i', ROOT / 'delivery.mp4', '-f', 'lavfi', '-i', f'sine=f={tones[0]}:r=48000:d=1',
           '-f', 'lavfi', '-i', f'sine=f={tones[1]}:r=48000:d=1',
           '-map', '0:v:0', '-map', '1:a', '-map', '2:a', '-c:v', 'copy', '-c:a', 'aac',
           '-metadata:s:a:0', 'language=' + labels[0], '-metadata:s:a:1', 'language=' + labels[1],
           '-metadata', 'title=private-title', '-metadata', 'comment=private-comment',
           '-metadata:s:a:0', 'handler_name=private-handler', movie)
    if name == 'conflict':
        conflict(movie)
        labels = (None, 'spa')  # Demuxers may resolve mdhd and elng differently.
    inputs[name] = (digest(movie), inspect(movie, labels, tones, True), tones)

subprocess.run([ROOT / 'check', ROOT, *PAIRS], check=True, timeout=120)
converted = (ROOT / 'verified.mp4').exists()
for name, (source_hash, packets, tones) in inputs.items():
    assert digest(ROOT / (name + '.mp4')) == source_hash
    if converted:
        copy = ROOT / (name + '-copy.mp4')
        assert (ROOT / (name + '.sha256')).read_text().splitlines() == [source_hash, digest(copy)]
        expected = ('und', 'spa') if name == 'conflict' else PAIRS[name]
        assert inspect(copy, expected, tones, False) == packets, name
if converted:
    print('PASS ordered, repeated, missing and conflicting AAC labels, tones, packet hashes, timestamps and metadata isolation')
else:
    print('PASS paired AV1 originals played natively. No H.264 conversion exercised.')
