# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise the real Mac playback grant with distinguishable audio tracks."""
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
    'split-aac': ('eng', 'spa'),
    'spanish-first': ('spa', 'eng'),
    'same': ('eng', 'eng'),
    'missing': ('und', 'spa'),
    'conflict': ('eng', 'spa'),
    'ac3-first': ('fra', 'ita'),
    'eac3-first': ('ita', 'fra'),
    'aac-first': ('eng', 'ita'),
    'delayed': ('fra', 'ita'),
    'fine-clock': ('fra', 'ita'),
}
CODECS = {
    'split-aac': ('aac', 'aac'),
    'ac3-first': ('ac3', 'eac3'),
    'eac3-first': ('eac3', 'ac3'),
    'aac-first': ('aac', 'eac3'),
    'delayed': ('ac3', 'eac3'),
    'fine-clock': ('ac3', 'eac3'),
}


def ffmpeg(*args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n', *args], timeout=30)


# These generated fixtures use 32-bit boxes and exactly one video track first.
def children(data, start, end, kind):
    while start < end:
        size = struct.unpack_from('>I', data, start)[0]
        assert 8 <= size <= end - start
        if data[start + 4:start + 8] == kind:
            yield start, start + size
        start += size


def audio_clock(movie, index):
    # A codec parser may expand the last AC-3 frame to 1536 samples.
    # Read the original sample table and the movie edit independently.
    data = movie.read_bytes()

    def box(parent, kind):
        child, = children(data, parent[0] + 8, parent[1], kind)
        return child

    moov, = children(data, 0, len(data), b'moov')
    mvhd = box(moov, b'mvhd')
    assert data[mvhd[0] + 8] == 0
    scale, = struct.unpack_from('>I', data, mvhd[0] + 20)
    track = list(children(data, moov[0] + 8, moov[1], b'trak'))[index + 1]
    edit = box(box(track, b'edts'), b'elst')
    media = box(track, b'mdia')
    stts = box(box(box(media, b'minf'), b'stbl'), b'stts')
    entries = list(struct.iter_unpack('>II', data[stts[0] + 16:stts[1]]))
    assert entries and 0 < entries[-1][1] < 1536, (movie, index, entries)
    return scale, data[edit[0] + 8:edit[1]], entries


def conflict(movie):
    # This fixture has ordinary 32-bit boxes and a trailing moov. Inserting
    # a contradictory extended language there leaves every sample offset intact.
    data = bytearray(movie.read_bytes())

    moov, = children(data, 0, len(data), b'moov')
    assert moov[1] == len(data)
    video, first, second = children(data, moov[0] + 8, moov[1], b'trak')
    media, = children(data, first[0] + 8, first[1], b'mdia')
    header, = children(data, media[0] + 8, media[1], b'mdhd')
    extra = struct.pack('>I4sI4s', 16, b'elng', 0, b'fra\0')
    for start, end in (moov, first, media):
        struct.pack_into('>I', data, start, end - start + len(extra))
    data[header[1]:header[1]] = extra
    movie.write_bytes(data)


def inspect(movie, labels, tones, codecs, original):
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
        assert track['codec_name'] == codecs[i]
        tag = track.get('tags', {}).get('language', 'und')
        if labels[i] is not None:
            assert tag == labels[i], (movie, i, tag, labels[i])
        packets = [(p['pts'], p['dts'], p['duration'], p['data_hash']) for p in probe['packets']
                   if p['stream_index'] == track['index']]
        assert packets, (movie, i)
        result.append((track['time_base'], track['disposition']['default'], packets))
        if movie.stem in ('delayed', 'delayed-copy'):
            # At 44.1 kHz the 244 ms and 34 ms empty edits round down
            # to samples just before the corresponding movie ticks.
            assert track['start_pts'] == (10760, 1499)[i], (movie, i, track['start_pts'])
        if movie.stem in ('fine-clock', 'fine-clock-copy') and i == 0:
            # A 48 kHz movie clock is slightly faster than the audio clock.
            # Reusing this start unmodified loses another sample on remux.
            assert track['start_pts'] == 10503, (movie, track['start_pts'])
        if codecs[i] in ('ac3', 'eac3'):
            result.append((track['start_pts'], track['duration_ts'], audio_clock(movie, i)))
        # Count positive crossings over half a second, clear of priming and padding.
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
    codecs = CODECS.get(name, ('aac', 'aac'))
    tones = (1000, 500) if name in ('spanish-first', 'eac3-first') else (500, 1000)
    rates = [44100 if codec == 'ac3' else 48000 for codec in codecs]
    # End on opposite sides of the one-second picture, both within an AAC packet.
    lengths = (0.89, 2.31) if name == 'split-aac' else (1, 1)
    delayed = name in ('delayed', 'fine-clock')
    fine_clock = name == 'fine-clock'
    if delayed:
        rates = [44100, 44100]
    ffmpeg('-i', ROOT / 'delivery.mp4',
           *(['-itsoffset', '0.244' if fine_clock else '0.25'] if delayed else []),
           '-f', 'lavfi', '-i', f'sine=f={tones[0]}:r={rates[0]}:d={lengths[0]}',
           *(['-itsoffset', '0.040001'] if delayed else []),
           '-f', 'lavfi', '-i', f'sine=f={tones[1]}:r={rates[1]}:d={lengths[1]}',
           '-map', '0:v:0', '-map', '1:a', '-map', '2:a', '-c:v', 'copy',
           '-c:a:0', codecs[0], '-c:a:1', codecs[1], *(['-ac:a', '2'] if name in CODECS else []),
           '-movie_timescale', '48000' if fine_clock else '1000',
           '-metadata:s:a:0', 'language=' + labels[0], '-metadata:s:a:1', 'language=' + labels[1],
           '-metadata', 'title=private-title', '-metadata', 'comment=private-comment',
           '-metadata:s:a:0', 'handler_name=private-handler', movie)
    if name == 'conflict':
        conflict(movie)
        labels = (None, 'spa')  # Demuxers may resolve mdhd and elng differently.
    inputs[name] = (digest(movie), inspect(movie, labels, tones, codecs, True), tones, codecs)

subprocess.run([ROOT / 'check', ROOT, *PAIRS], check=True, timeout=120)
converted = (ROOT / 'verified.mp4').exists()
for name, (source_hash, packets, tones, codecs) in inputs.items():
    assert digest(ROOT / (name + '.mp4')) == source_hash
    if converted:
        copy = ROOT / (name + '-copy.mp4')
        assert (ROOT / (name + '.sha256')).read_text().splitlines() == [source_hash, digest(copy)]
        expected = ('und', 'spa') if name == 'conflict' else PAIRS[name]
        assert inspect(copy, expected, tones, codecs, False) == packets, name
if converted:
    print('PASS short AC-3 and E-AC-3 sample durations and presented ends in both orders and with AAC')
    print('PASS ordered, repeated, missing and conflicting AAC labels, tones, packet hashes, timestamps and metadata isolation')
else:
    print('PASS paired AV1 originals played natively. No H.264 conversion exercised.')
