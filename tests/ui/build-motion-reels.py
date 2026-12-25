"""Build two four-second Test Signals pairs from local sources and generated frames."""
import argparse
from base64 import b64decode, b64encode
from math import sin
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parents[2] / 'lab/videobench'
art = runpy.run_path(str(Path(__file__).with_name('build-diagnostic-reels.py')))
sky, rect, disc, ffmpeg = (art[k] for k in ('sky', 'rect', 'disc', 'FFMPEG'))
video = ['-c:v', 'libx264', '-preset', 'fast', '-threads:v', '1', '-pix_fmt', 'yuv420p',
         '-g', '30', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709',
         '-color_trc', 'bt709', '-video_track_timescale', '120000', '-movflags', '+faststart']


def nightdrive(n):
    """Neon markers and stripes moving from the vanishing point to the foreground."""
    pic = sky('080924', 'a03374')
    center = 320 + round(49*sin(n/26))
    disc(pic, 424+n//4, 106, 54, 'ffae77')
    for j in range(7):
        rect(pic, 360+n//4, 103+8*j, 130, j+1, '96295f')
    for j in range(46):
        x = (17*j+n//3) % 700 - 28
        y = 159-(53*j%76)
        rect(pic, x, y, 15, 166-y, '211437')
        for k in range(4):
            rect(pic, x+4+k%2*5, y+5+9*k, 3, 3, 'cf547a')
    rect(pic, 0, 166, 640, 194, '131332')
    for y in range(194):
        w = 16 + 2*y
        cx = center + (320-center)*y//194
        rect(pic, cx-w, 166+y, w*2, 1, '262040')
        for side in (-1, 1):
            rect(pic, cx+side*w, 166+y, 2+y//22, 1, '67ebde')
            if (4200//(y+12)+n*2) % 40 < 18:
                rect(pic, cx+side*w//3, 166+y, 1+y//20, 1, 'ffc384')
    for j in range(16):
        d = (j*19+n*4) % 304
        y = 3 + d*d//400
        cx = center + (320-center)*y//194
        for side, tint in [(-1, 'ff427e'), (1, '67ebde')]:
            x = cx + side*(32+y*3)
            rect(pic, x, 166-y//2, 1+y//16, 3*y//2, '5d4178')
            rect(pic, x-y//9, 166-y//2, 3+y//3, 1+y//10, tint)
    return pic


def render(name, tmp, out):
    a, b = [tmp/f'demo-{name}{suffix}.mp4' for suffix in ('-master', '')]
    if name == 'estuary':
        # Public domain USGS excerpts already distributed in the player. See DEMO.md.
        inputs = []
        for key in ('river', 'avocets'):
            module = (HERE/f'demo-{key}-master.js').read_bytes()
            file = tmp/f'{key}.mp4'
            file.write_bytes(b64decode(module.removeprefix(b"export default '").removesuffix(b"';\n"), validate=True))
            inputs.extend(['-i', file])
        cut = ''.join(f'[{i}:v]trim=end_frame=60,setpts=PTS-STARTPTS[v{i}];' for i in range(2))
        subprocess.run(ffmpeg+inputs+['-filter_complex', cut+'[v0][v1]concat=n=2:v=1:a=0',
                                      '-r', '30', '-an', *video, '-crf', '18', a], check=True)
        # Keep exactly source frames 0, 2, ... 118 at their original timestamps.
        spec = ['-vf', r'select=not(mod(n\,2))', '-r', '15', '-an', '-crf', '23']
    else:
        args = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '640x360', '-r', '30', '-i', 'pipe:0',
                '-f', 'lavfi', '-i', 'aevalsrc=0.06*sin(2*PI*440*t)|0.06*sin(2*PI*880*t):s=48000:d=4,afade=in:d=0.01,afade=out:st=3.99:d=0.01',
                '-vf', 'scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709,setsar=1',
                *video, '-crf', '15', '-c:a', 'aac', '-b:a', '96k', a]
        with subprocess.Popen(ffmpeg+args, stdin=subprocess.PIPE) as proc:
            for n in range(120):
                proc.stdin.write(nightdrive(n))
            proc.stdin.close()
            if proc.wait():
                raise RuntimeError(a)
        spec = ['-crf', '39', '-c:a', 'copy']
    subprocess.run(ffmpeg+['-i', a, *spec, *video, b], check=True)
    art['practice']['thumbnail'](a, out/f'signal-{name}.webp')
    for movie in (a, b):
        (out/movie.with_suffix('.js').name).write_bytes(b"export default '"+b64encode(movie.read_bytes())+b"';\n")
    print(name, a.stat().st_size+b.stat().st_size)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    folder = parser.parse_args().out
    folder.mkdir(parents=True)
    with TemporaryDirectory() as scratch:
        for reel in ('estuary', 'nightdrive'):
            render(reel, Path(scratch), folder)
