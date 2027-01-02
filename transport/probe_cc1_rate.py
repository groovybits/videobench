#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Probe CC1 text and timing through FFmpeg frame rate conversion on generated AVC.

Run python3 -IB transport/probe_cc1_rate.py with FFmpeg and FFprobe on PATH.
The default reports observations across versions. Use --require-text or
--require-timing to fail on changes in the four 25 fps delivery cases.
Picture numbers start at zero. Keep the audio lead for the main cases.
Use --continuous-608 to vary the number of valid 608 words per picture
without moving the active CC1 pairs or changing picture or audio timing.
"""
import argparse
import json
from pathlib import Path
import re
import runpy
import subprocess
import tempfile

CC = runpy.run_path(str(Path(__file__).with_name('prove_captions.py')))
BWDIF = 'bwdif=mode=send_frame:parity=auto:deint=interlaced'
CHAIN = BWDIF + ',fps=25,format=yuv420p'
TIMES = '00:00:01,000 --> 00:00:03,000'


def ff(*args, cwd=None):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n',
                                    '-threads', '1', '-filter_threads', '1', *args], cwd=cwd, timeout=30)


def cue(path):
    # Measure relative to the first picture. Do not retime the input to the encode.
    graph = f'movie={path.name}:dec_threads=1,setpts=PTS-STARTPTS[out0+subcc]'
    srt = ff('-f', 'lavfi', '-i', graph, '-map', '0:s:0', '-f', 'srt', '-', cwd=path.parent)
    if not srt.strip():
        return 'no cue', ''
    index, times, text = srt.decode().strip().splitlines()
    assert index == '1'
    return times, re.sub(r'<[^>]+>|[{][^}]+[}]', '', text).strip()


def pairs(te, st):
    # CC1 pop-on. Duplicate the commands, then add odd parity to each seven-bit byte.
    data = {20: (0x14, 0x20), 21: (0x14, 0x20), 22: (0x11, 0x40), 23: (0x11, 0x40),
            te: b'TE', st: b'ST', 30: (0x14, 0x2f), 31: (0x14, 0x2f),
            90: (0x14, 0x2c), 91: (0x14, 0x2c)}
    return {i: b'\xfc' + bytes(n if bin(n).count('1') % 2 else n | 128 for n in pair)
            for i, pair in data.items()}


def probe(folder, args):
    master = folder / 'master.ts'
    ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=4',
       '-f', 'lavfi', '-i', 'anullsrc=r=48000:d=4', '-vf', CC['SDR_FILTER'],
       '-c:v', 'libx264', '-threads:v', '1', '-g', '60', '-bf', '2',
       '-x264-params', 'b-adapt=0:repeat-headers=1:scenecut=0:open-gop=0',
       '-c:a', 'aac', '-threads:a', '1', master)
    info = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
                                    'stream=codec_type,time_base,start_pts', '-of', 'json', master], timeout=30)
    video, audio = json.loads(info)['streams']
    assert (video['codec_type'], audio['codec_type']) == ('video', 'audio')
    assert video['time_base'] == audio['time_base'] == '1/90000'
    if video['start_pts'] - audio['start_pts'] != 1920:
        raise ValueError('Expected the first picture 1920 ticks after the first AAC packet at 90 kHz')

    if args.continuous_608:
        print('Continuous 608 control with two valid words per picture')
    failed = []
    for te, st in [(24, 25), (24, 26), (25, 26), (26, 27)]:
        src = folder / f'{te}-{st}.ts'
        data = pairs(te, st)
        if args.continuous_608:
            # Null pairs with odd parity occupy unused field 1 and field 2 slots.
            data = {i: data.get(i, b'\xfc\x80\x80') + b'\xfd\x80\x80' for i in range(120)}
        CC['inject'](master, src, False, data, steps=120)
        if cue(src) != (TIMES, 'TEST'):
            raise ValueError(f'Check input CC1 for pair positions {te}/{st}')
        print(f'{te}/{st} input', TIMES, 'TEST')
        filters = {'25fps': CHAIN}
        if (te, st) == (24, 25):
            filters.update(source=BWDIF + ',format=yuv420p', fixed30=CHAIN.replace('fps=25', 'fps=30'),
                           fps_only='fps=25', zero_start='setpts=PTS-STARTPTS,' + CHAIN)
        for label, vf in filters.items():
            out = folder / f'{te}-{st}-{label}.ts'
            # Leaving AAC unmapped can move the first picture to zero and mask the loss.
            ff('-i', src, '-map', '0:v:0', '-map', '0:a:0', '-vf', vf, '-c:v', 'libx264',
               '-threads:v', '1', '-c:a', 'copy', out)
            times, word = cue(out)
            print(f'{te}/{st} {label}', times, word or '[missing]')
            if label == '25fps':
                if args.require_text and word != 'TEST':
                    failed.append(f'{te}/{st} text')
                if args.require_timing and times != TIMES:
                    failed.append(f'{te}/{st} timing')
    if failed:
        raise SystemExit('CC1 changes at 25 fps in ' + ', '.join(failed))


if __name__ == '__main__':
    if not __debug__:
        raise SystemExit('Enable assertions for fixture verification')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--continuous-608', action='store_true',
                        help='include both 608 fields on every picture, filling unused slots with null pairs')
    parser.add_argument('--require-text', action='store_true', help='require TEST in every 25 fps delivery')
    parser.add_argument('--require-timing', action='store_true', help='require display at 1 s and clear at 3 s')
    with tempfile.TemporaryDirectory() as tmp:
        probe(Path(tmp), parser.parse_args())
