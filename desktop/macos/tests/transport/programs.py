# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generate and independently check two TS programs with same-language stereo tracks."""
import array
import json
from pathlib import Path
import subprocess
import sys

# (program number, picture PID, audio PIDs in PMT order)
FORWARD = [(101, 300, (301, 302)), (202, 600, (601, 602))]
REVERSE = [(202, 600, (602, 601)), (101, 300, (302, 301))]
TONES = {301: (440, 660), 302: (880, 1100), 601: (1320, 1540), 602: (1760, 1980)}


def ffmpeg(*args):
    return subprocess.check_output([
        'ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror', '-filter_threads', '1', *args])


def mux(programs, path):
    options = ['-metadata:s:a', 'language=eng']
    for i, (number, video, audio) in enumerate(programs):
        first = 3 * i
        for j, pid in enumerate((video, *audio), first):
            options += ['-streamid', f'{j}:{pid}']
        options += ['-program', f'program_num={number}:st={first}:st={first+1}:st={first+2}']
    return [*options, '-f', 'mpegts', path]


def generate(folder):
    source = folder / 'programs.ts'
    inputs = ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1']
    for left, right in TONES.values():
        signals = f'0.2*sin(2*PI*{left}*t)|0.2*sin(2*PI*{right}*t)'
        inputs += ['-f', 'lavfi', '-i', f'aevalsrc={signals}:s=48000:d=1:c=stereo']
    ffmpeg(*inputs, '-map', '0:v', '-map', '1:a', '-map', '2:a',
           '-map', '0:v', '-map', '3:a', '-map', '4:a', '-filter:v:1', 'negate',
           '-c:v', 'libx264', '-threads:v', '2', '-pix_fmt', 'yuv420p', '-bf', '0',
           '-c:a', 'aac', '-b:a', '192k', *mux(FORWARD, source))
    # Move both programs and both pairs of tracks without changing their PIDs.
    maps = [arg for _, video, audio in REVERSE for pid in (video, *audio)
            for arg in ('-map', f'0:i:{pid}')]
    ffmpeg('-i', source, *maps, '-c', 'copy', *mux(REVERSE, folder / 'programs-reversed.ts'))


def probe(path):
    return json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-count_frames', '-show_entries',
        'program=program_id:program_stream=id:program_stream_tags=language:'
        'stream=codec_name,nb_read_frames,channels,sample_rate:stream_tags=language',
        '-of', 'json', path]))


def pictures(path, selector):
    return ffmpeg('-threads', '2', '-i', path, '-map', selector, '-fps_mode', 'passthrough',
                  '-f', 'hash', '-hash', 'sha256', '-')


def audio_bytes(path, selector):
    # Put the short TS and MP4 streams in the same framing before comparing every AAC packet.
    return ffmpeg('-i', path, '-map', selector, '-c:a', 'copy', '-f', 'adts', '-')


def check(folder):
    images = {}
    for name, order in [('programs', FORWARD), ('programs-reversed', REVERSE)]:
        source = folder / (name + '.ts')
        programs = probe(source)['programs']
        assert [p['program_id'] for p in programs] == [n for n, _, _ in order], programs
        for program, (number, video, audio) in zip(programs, order):
            tracks = program['streams']
            assert [int(t['id'], 0) for t in tracks] == [video, *audio], tracks
            assert all(t['tags']['language'] == 'eng' for t in tracks[1:]), tracks
            digest = pictures(source, f'0:i:{video}')
            if number in images:
                assert images[number] == digest, (name, video)
            images[number] = digest
            for pid in audio:
                movie = folder / f'{name}-{pid}.mp4'
                v, a = probe(movie)['streams']
                assert v['codec_name'] == 'h264' and v['nb_read_frames'] == '24', v
                assert pictures(movie, '0:v:0') == digest, (name, video, pid)
                assert (a['codec_name'], a['channels'], a['sample_rate'], a['tags']['language']) == (
                    'aac', 2, '48000', 'eng'), a
                # Keep native stereo. Count crossings per channel away from AAC priming and padding.
                pcm = array.array('h', ffmpeg('-i', movie, '-map', '0:a:0', '-f', 's16le', '-'))
                for channel, expected in enumerate(TONES[pid]):
                    samples = pcm[24000 + channel:72002:2]
                    assert len(samples) == 24001
                    hz = 2 * sum(x <= 0 < y for x, y in zip(samples, samples[1:]))
                    assert abs(hz - expected) <= 4, (name, pid, channel, hz, expected)
                assert audio_bytes(source, f'0:i:{pid}') == audio_bytes(movie, '0:a:0'), (name, pid)
                print('PASS', name, 'program', number, 'video PID', video, 'audio PID', pid, TONES[pid], 'Hz')
    assert images[101] != images[202], 'The two programs must have different pictures'


if __name__ == '__main__':
    {'generate': generate, 'check': check}[sys.argv[1]](Path(sys.argv[2]))
