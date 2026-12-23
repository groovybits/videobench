#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build synthetic local playback pairs and verify decoded picture IDs and clocks."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess

MIB = 1024**2
FULL = list(range(32))


def ff(*args, raw=None):
    return subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', *args],
                          input=raw, capture_output=True, check=True, timeout=60).stdout


def pictures(size, rate):
    w, h = size
    frames = bytearray(ff('-f', 'lavfi', '-i', f'testsrc2=size={w}x{h}:rate={rate}:duration=2',
                          '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-'))
    for n in range(rate * 2):
        for y in range(10):
            start = n*w*h*3//2 + y*w
            for bit in range(8):
                frames[start+bit*10:start+bit*10+10] = bytes([235 if n & (1 << bit) else 16])*10
    return frames


def inspect(path, size, ids, pts, codec):
    data = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
        'stream=codec_name,width,height:frame=media_type,best_effort_timestamp_time', '-of', 'json',
        str(path)], timeout=20))
    video, audio = data['streams']
    times = [round(float(f['best_effort_timestamp_time'])*1e6)
             for f in data['frames'] if f['media_type'] == 'video']
    if (video['codec_name'] != codec or audio['codec_name'] != 'aac' or
            (video['width'],video['height']) != size or times != pts):
        raise ValueError('Unexpected stream layout or picture clock in ' + path.name)
    if ids is not None:
        strip = ff('-threads', '1', '-i', str(path), '-vf', 'crop=80:10:0:0', '-pix_fmt', 'gray',
                   '-fps_mode', 'passthrough', '-f', 'rawvideo', '-')
        found = [sum((strip[k+5*80+10*b+5] > 127) << b for b in range(8))
                 for k in range(0,len(strip),800)]
        if found != ids:
            raise ValueError('Decoded picture IDs changed in ' + path.name)
    return dict(file=path.name, bytes=path.stat().st_size, video=codec, pts_us=times)


def build(root, preset, delivery):
    if root.exists() or root.is_symlink():
        raise ValueError('Choose a new directory.')
    if shutil.disk_usage(root.parent).free < (16640+30)*MIB:
        raise ValueError('Insufficient free space above the local research reserve.')
    root.mkdir(mode=0o700)
    files, cases, skipped = {}, [], []
    landscape = (192,108)

    def write(name, ids, *, source=None, pattern=None, rate=16, size=landscape, hz=440,
              filtering='null', delay=0, vfr=False, codec='h264'):
        path = root / (name+'.mp4')
        raw = None
        if source:
            inputs = ['-threads','1','-i',str(root/files[source]['file'])]
        elif pattern:
            inputs = ['-f','lavfi','-i',pattern+':size=192x108:rate=16:duration=2']
        else:
            raw = pictures(size, rate)
            inputs = ['-f','rawvideo','-pixel_format','yuv420p','-video_size',f'{size[0]}x{size[1]}',
                      '-framerate',str(rate),'-i','-']
        count = len(ids) if ids is not None else 32
        duration = 2 if vfr else count/rate
        audio = (f'sine=frequency={hz}:sample_rate=48000:duration={duration}' if hz
                 else f'anullsrc=r=48000:cl=mono:d={duration}')
        if delay:
            audio = f"aevalsrc='0.125*sin(2*PI*{hz}*max(0,t-{delay}/1000))':s=48000:d={duration}"
        options = {'h264':['-c:v','libx264','-preset','veryfast','-crf','25' if source else '13'],
                   'hevc':['-c:v','libx265','-preset','ultrafast','-tag:v','hvc1',
                           '-x265-params','pools=none:frame-threads=1:log-level=error'],
                   'av1':['-c:v','libsvtav1','-preset','12','-svtav1-params','lp=1']}[codec]
        ff(*inputs, '-f','lavfi','-i',audio, '-map','0:v:0','-map','1:a:0','-vf',filtering,
           '-fps_mode','passthrough','-pix_fmt','yuv420p',*options,'-threads','1','-g',str(rate),
           '-c:a','aac','-b:a','64k','-movflags','+faststart','-fs',str(MIB),str(path),raw=raw)
        if path.stat().st_size >= MIB:
            raise ValueError('Fixture exceeds the 1 MiB file budget.')
        pts = [round(n*1e6/rate) for n in (ids if vfr else range(count))]
        files[name] = dict(**inspect(path,size,ids,pts,codec), tone_hz=hz, delay_ms=delay)

    def pair(name, a, b, ids, note):
        mapping = [files[a]['pts_us'][n] for n in ids] if ids is not None else [None]*len(files[b]['pts_us'])
        cases.append(dict(case=name, a=a, b=b, b_to_a_us=mapping, expect=note))

    write('master', FULL)
    write('copy', FULL, source='master', hz=880)
    pair('clean','master','copy',FULL,'Switch 440 Hz to 880 Hz. Same picture times.')
    write('other', None, pattern='testsrc=decimals=2', hz=880)
    pair('negative','master','other',None,'Unrelated content. Expect no accepted pairs.')
    if preset == 'full':
        for name, ids, filt, note in [
            ('gap', FULL[:11]+FULL[12:], 'select=not(eq(n\\,11))', 'Missing ID 11. Preserve the time hole.'),
            ('repeat', FULL[:11]+FULL[10:], 'loop=loop=1:size=1:start=11,setpts=N/(16*TB)',
             'ID 10 occurs twice. Neither copy is uniquely identifiable.'),
            ('cut', FULL[:11]+FULL[15:], 'select=not(between(n\\,11\\,14)),setpts=N/(16*TB)',
             'Remove IDs 11 through 14. Close 250 ms on B.')]:
            write(name, ids, source='master', filtering=filt, vfr=name=='gap', hz=0)
            pair(name,'master',name,ids,note+' Silent AAC on B.')
        write('delay', FULL, source='master', delay=125)
        pair('audio-offset','master','delay',FULL,'Same pictures. B tone starts 125 ms later.')
        high = list(range(120))
        write('portrait', high, rate=60, size=(108,192))
        write('portrait-copy', high, rate=60, size=(108,192), source='portrait', hz=880)
        pair('portrait-60','portrait','portrait-copy',high,'60 fps portrait. Check orientation and stepping.')
        write('flat', None, pattern='color=c=gray', hz=0)
        write('flat-copy', None, source='flat', hz=0)
        pair('flat','flat','flat-copy',None,'Uniform pictures provide no unique time anchors.')
    if delivery:
        encoders = ff('-hide_banner','-encoders').decode()
        for codec, lib in [('hevc','libx265'), ('av1','libsvtav1')]:
            if lib not in encoders:
                skipped.append(codec)
                continue
            write(codec, FULL, source='master', codec=codec, hz=880)
            pair(codec,'master',codec,FULL,'Optional delivery. Decoder support depends on the player.')
    with (root/'expectations.json').open('x') as handle:
        json.dump(dict(schema='videobench.playback.v1', preset=preset, files=files,
                       cases=cases, unavailable=skipped), handle, indent=2)
        handle.write('\n')
    print(len(cases), 'pairs verified,', sum(p.stat().st_size for p in root.iterdir()), 'bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--preset', choices=['smoke','full'], default='full')
    parser.add_argument('--delivery', action='store_true')
    args = parser.parse_args()
    try:
        build(args.directory, args.preset, args.delivery)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.error(error.stderr.decode()[:300] if isinstance(error, subprocess.CalledProcessError) else str(error))
