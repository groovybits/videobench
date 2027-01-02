# SPDX-License-Identifier: LGPL-2.1-or-later
import array
import json
from pathlib import Path
import subprocess
import sys

root = Path(sys.argv[1])


def streams(name):
    return json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_streams', '-count_packets', '-of', 'json',
        root / name]))['streams']


def decode(name, track, *args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-i', root / name,
                                    '-map', '0:' + track, *args, '-'])


for name, pid, codec, language, hz in [('mp2', 514, 'aac', 'eng', 660),
                                       ('ac3', 513, 'ac3', 'spa', 990),
                                       ('silent', None, None, None, None)]:
    ts = 'both.ts' if pid else 'silent.ts'
    movie = name + '.mp4'
    source = {int(s['id'], 0): s for s in streams(ts)}
    video, *audio = streams(movie)
    assert video['codec_name'] == 'h264' and int(video['nb_read_packets']) == 25
    pixels = ['-vf', 'scale=32:18', '-pix_fmt', 'gray', '-f', 'rawvideo']
    expected = decode(ts, 'p:202:v', *pixels)
    actual = decode(movie, 'v', *pixels)
    assert len(expected) == len(actual) == 25 * 32 * 18
    assert sum(abs(a-b) for a, b in zip(expected, actual)) < 4 * len(actual)
    assert len(audio) == int(pid is not None)
    if pid:
        sound = audio[0]
        assert sound['codec_name'] == codec and sound['channels'] == 2
        assert sound['tags']['language'] == language
        offset = float(source[pid]['start_time']) - float(source[512]['start_time'])
        delay = float(sound['start_time']) - float(video['start_time'])
        # With a positive gap the first AAC packet precedes sample zero.
        if codec == 'aac':
            delay += 1024 / 48000
        assert abs(delay - offset) < .001, (name, delay, offset)
        pcm = array.array('h', decode(movie, 'a', '-ac', '1', '-ar', '48000', '-f', 's16le'))
        tone = 2 * sum(a <= 0 < b for a, b in zip(pcm[4800:28800], pcm[4801:28801]))
        assert abs(tone - hz) <= 4, (name, tone)
    print('PASS program 202', name)
