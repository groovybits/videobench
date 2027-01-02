# SPDX-License-Identifier: LGPL-2.1-or-later
"""Compare native reviews with the selected elementary streams."""
import array
import json
import subprocess
import sys
from pathlib import Path

src, out = map(Path, sys.argv[1:3])


def probe(path, selector):
    report = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', selector, '-show_entries',
        'stream=codec_name,display_aspect_ratio,field_order,r_frame_rate:packet=pts_time',
        '-of', 'json', str(path)]))
    return report['streams'][0], sorted(float(p['pts_time']) for p in report['packets'])


def decode(path, selector, *args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-threads', '2',
                                    '-i', str(path), '-map', '0:' + selector, *args, '-'])


def pictures(path, selector, filters=''):
    return decode(path, selector, '-vf', filters + 'scale=160:90:flags=area,format=gray',
                  '-fps_mode', 'passthrough', '-f', 'rawvideo')


def verify(name):
    multi = name.startswith('service')
    ts = src/'multiprogram.ts' if multi else out/(name + '.ts')
    mp4 = out/(name + '.mp4')
    sel = 'p:' + name[7:] + ':' if multi else ''
    video, pts = probe(ts, sel + 'v:0')
    review, times = probe(mp4, 'v:0')
    order = video['field_order']
    fields = order != 'progressive'
    if fields:
        assert order == ('bb' if name == '480i-bff' else 'tt'), order
    rate = '60000/1001' if name == '480i-bff' else '50/1' if fields else '25/1'
    assert review['r_frame_rate'] == rate and review['field_order'] == 'progressive'
    assert review['display_aspect_ratio'] == video['display_aspect_ratio']
    expected = [t + dt for t in pts for dt in (
        [0, 1001/60000 if order == 'bb' else 1/50] if fields else [0])]
    assert len(times) == len(expected)
    assert all(abs(t-times[0] - (p-pts[0])) < .000008 for t, p in zip(times, expected))
    rendered = json.loads((out/(name + '.json')).read_text())
    assert len(rendered) == len(times)
    assert all(abs(us - t*1e6) <= 2 for us, t in zip(rendered, times))
    parity = 'bff' if order == 'bb' else 'tff'
    ref = pictures(ts, sel + 'v:0', f'bwdif=send_field:{parity}:all,' if fields else '')
    actual = pictures(mp4, 'v:0')
    size = 160*90
    assert len(ref) == len(actual) == len(times)*size
    error = sum(abs(a-b) for a, b in zip(ref, actual))
    assert error < len(ref)*3
    if fields:
        swapped = pictures(ts, sel + 'v:0', 'bwdif=send_field:' +
                           ('tff' if parity == 'bff' else 'bff') + ':all,')
        assert error < sum(abs(a-b) for a, b in zip(swapped, actual))
    if name == 'limited':
        assert not subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'a',
            '-show_entries', 'stream=index', '-of', 'csv=p=0', str(mp4)])
        return
    audio, original = probe(ts, sel + 'a:0')
    sound, copied = probe(mp4, 'a:0')
    if name == 'mp2':
        assert sound['codec_name'] == 'aac'
        # First AAC packet primes the encoder. The next packet carries sample zero.
        expected_audio = [original[0] + (i-1)*1024/48000 for i in range(len(copied))]
        assert len(copied) == 1 + (len(original)*1152 + 1023)//1024
    else:
        assert sound['codec_name'] == audio['codec_name']
        fmt = 'ac3' if name == 'ac3' else 'adts'
        args = ['-c:a', 'copy', '-f', fmt]
        assert decode(ts, sel + 'a:0', *args) == decode(mp4, 'a:0', *args)
        expected_audio = original
    assert len(copied) == len(expected_audio)
    assert all(abs(t-times[0] - (p-pts[0])) < .001 for t, p in zip(copied, expected_audio))
    pcm = array.array('h', decode(mp4, 'a:0', '-ac', '1', '-ar', '48000', '-f', 's16le'))
    tone = 2 * sum(a <= 0 < b for a, b in zip(pcm[12000:36000], pcm[12001:36001]))
    assert abs(tone - (880 if name == 'service202' else 660 if name in ('mp2','ac3') else 440)) <= 4
    print(name, rate, len(times), 'pictures', tone, 'Hz')


for case in sys.argv[3:]:
    verify(case)
