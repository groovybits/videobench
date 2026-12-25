"""Generate four original A/B signal pairs. Requires FFmpeg with libx264 and cwebp.
Run python3 -IB tests/ui/build-diagnostic-reels.py NEW_DIRECTORY
"""
import argparse
from base64 import b64encode
from math import cos, sin, tau
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory

practice = runpy.run_path(str(Path(__file__).with_name('build-practice-reels.py')))
W, H, rect, disc, FFMPEG = (practice[k] for k in ('W', 'H', 'rect', 'disc', 'FFMPEG'))
INK, PAPER, GOLD, CORAL, MINT = '0c192d', 'fff5db', 'ffbe47', 'fe583f', '59e1cd'


def sky(top, base):
    start, end = bytes.fromhex(top), bytes.fromhex(base)
    pic = bytearray()
    for y in range(H):
        pic.extend(bytes((a*(H-y)+b*y)//H for a,b in zip(start,end))*W)
    return pic


def express(n):
    """24 fps. A fast electric train against a slower sunset skyline."""
    pic = sky('462479', 'ff853b')
    disc(pic, 460-n//2, 137, 93, 'ffed8c')
    for i in range(9):
        rect(pic, 350-n//2, 143+10*i, 210, 2+i//2, 'fa8561')
    for layer, speed in enumerate([1, 3]):
        for i in range(33):
            x = 33*i - n*speed
            y = 103 + (i*37+layer*71)%94 + layer*59
            rect(pic, x, y, 31, 238, ['80315d',INK][layer])
            rect(pic, x+11, y-9, 4, 10, INK)
            for j in range(7):
                rect(pic, x+6+(i+j)%3*7, y+8+j*11, 5, 3, 'ffba6a')
    rect(pic, 0, 282, W, 78, INK)
    for i in range(3):
        x = 8*n-115-i*261
        for center in [x+20,x+193]:
            disc(pic, center, 279, 15, '040b1a')
            disc(pic, center, 279, 6, '8a99ac')
        rect(pic, x, 205, 228, 71, PAPER)
        rect(pic, x, 247, 228, 10, CORAL)
        rect(pic, x, 259, 228, 4, CORAL)
        for j in range(7):
            rect(pic, x+10+30*j, 215, 23, 24, '1f3b57')
            rect(pic, x+13+30*j, 217, 2, 19, MINT)
        if not i:
            for j in range(71):
                rect(pic, x+228, 205+j, min(56, j), 1, INK if 10<j<34 else PAPER)
            rect(pic, x+252, 247, 18, 7, GOLD)
        else:
            rect(pic, x+228, 222, 33, 48, '314357')
    for i in range(2):
        rect(pic, 0, 294+39*i, W, 5, 'b76272')
    for x in range(-80, W, 80):
        rect(pic, x+(-11*n)%80, 300, 10, 31, '633859')
    return pic


def lanterns(n):
    """Low light, slow vertical motion and crushed shadows on B."""
    pic = sky('10102a', '45629b')
    disc(pic, 481, 82, 40, 'ffdfac')
    disc(pic, 495, 74, 39, '1d2146')
    for k in range(95):
        rect(pic, k*151%640, (k*k*11+19)%248, 2, 2, '9795b9')
    for y in range(190, H):
        span = (y-190)*2
        for x in (-35, 270, 645):
            rect(pic, x-span, y, span*2, 1, '232846')
    for i in range(13):
        r = 8 + 6*(i%4)
        x = 28+47*i+round(11*sin(0.04*n+i))
        y = (71*i+340-n*(i%3+1))%445-38
        for size, color in [(r+3,'3b243c'), (r,CORAL), (r*3//4,'ff8435'), (r//2,'ffdc80')]:
            disc(pic,x,y,size,color)
        for dy in (-r,r):
            rect(pic, x-r//2, y+dy-2, r, 5, '542544')
        rect(pic, x-1, y+r, 2, r//2+5, GOLD)
    for i in range(24):
        x = i*28 - 5
        y = 285 + 41*i%52
        rect(pic, x, y, 28, 100, '0b1129')
        for j in range(i%4):
            rect(pic,x+6, y+7+9*j, 8, 3, '977466')
    return pic


def pulse(n):
    """Four alternating one-second channel identifiers with moving meters."""
    pic = sky('0a1c30','142b3a')
    for x in range(0,W,20):
        rect(pic,x,0,1,H,'254050')
    for y in range(0,H,20):
        rect(pic,0,y,W,1,'254050')
    for side, symbol, color in [(0,'L',MINT),(1,'R',GOLD)]:
        center = 162+316*side
        active = side == (n//30)%2
        disc(pic, center, 159, 111, color if active else '486076')
        disc(pic, center, 159, 106, INK)
        for k in range(46):
            angle = tau*k/46
            r = 93 if active else 89
            disc(pic,center+round(r*cos(angle)),159+round(r*sin(angle)),3 if active else 1, color)
        for y, row in enumerate(practice['GLYPHS'][symbol]):
            for x in range(5):
                if row & (16 >> x):
                    rect(pic,center-40+x*16,103+y*16,16,16,color if active else '597285')
        for j in range(20):
            rect(pic,center-120+12*j,297,10,21,
                 color if active and j<20-abs(n%30-15) else '354c5c')
    rect(pic,14+5*n,338,12,8,PAPER)
    return pic


def orbit(n):
    """A constant-velocity sweep and two satellites identify a 12-frame hold."""
    pic = sky('0c1131','462858')
    for i in range(166):
        x = (i*i*13+79*i-n*(1+i%3))%W
        y = (i*113+8)%H
        rect(pic,x,y,2+i%2,2,PAPER if i%4 else 'ab86be')
    for r in range(125,0,-5):
        disc(pic,319,182,r,['e34255','fa6642','ff8550','ffa960','ffd780'][(125-r)//25])
    for k in range(9):
        rect(pic,201,204+k*11,238,2+k,'391f57')
    for i in (0,1):
        t = tau*(n/100+i*0.5)
        x,y = 320+round(cos(t)*218),180+round(sin(t)*132)
        disc(pic,x,y,26,INK)
        disc(pic,x,y,22,[MINT,PAPER][i])
        disc(pic,x+6,y-6,8,'6782ae')
    rect(pic,0,340, W, 9, INK)
    rect(pic,0,340, 5*n+15, 9, MINT)
    return pic


def generate(kind, out, tmp):
    fps = 24 if kind == express else 30
    name = kind.__name__
    a, b = (Path(tmp)/('demo-'+name+s+'.mp4') for s in ('-master',''))
    video = ['-c:v','libx264','-preset','fast','-threads:v','1','-pix_fmt','yuv420p',
             '-g',str(fps),'-color_range','tv','-colorspace','bt709','-color_primaries','bt709',
             '-color_trc','bt709','-video_track_timescale','120000','-movflags','+faststart']
    channels = ['0.08*sin(2*PI*440*t)', '0.08*sin(2*PI*880*t)']
    if kind == pulse:
        channels = [f'{tone}*eq(mod(floor(t)\\,2)\\,{i})*min(1\\,100*abs(t-round(t)))'
                    for i,tone in enumerate(channels)]
    sound = 'aevalsrc='+'|'.join(channels)+':s=48000:d=4,afade=t=in:d=0.01,afade=t=out:st=3.99:d=0.01'
    args = ['-f','rawvideo','-pixel_format','rgb24','-s','640x360','-r',str(fps),'-i','pipe:0',
            '-f','lavfi','-i',sound,'-vf','scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709,setsar=1',
            *video,'-crf','15','-c:a','aac','-b:a','96k',a]
    with subprocess.Popen(FFMPEG+args,stdin=subprocess.PIPE) as proc:
        for n in range(4*fps):
            proc.stdin.write(kind(n))
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError(a)
    # One controlled fault per copy. The freeze replaces 60..71 with frame 59.
    filters = {express:'fps=30',lanterns:'lutyuv=y=max(16\\,val-24)',
               orbit:"loop=loop=12:size=1:start=60,select='not(between(n,72,83))',setpts=N/(30*TB)"}
    spec = ['-c:v','copy','-af','pan=stereo|c0=c1|c1=c0','-c:a','aac','-b:a','96k',
            '-movflags','+faststart'] if kind == pulse else ['-vf',filters[kind],*video,'-crf','17','-c:a','copy']
    subprocess.run(FFMPEG+['-i',a,*spec,b],check=True)
    practice['thumbnail'](a,out/f'signal-{name}.webp')
    for movie in (a,b):
        raw=movie.read_bytes()
        (out/movie.with_suffix('.js').name).write_bytes(b"export default '"+b64encode(raw)+b"';\n")
    print(name, a.stat().st_size+b.stat().st_size, flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out', type=Path)
    options=parser.parse_args()
    options.out.mkdir(parents=True)
    with TemporaryDirectory() as tmp:
        for scene in (express, lanterns, pulse, orbit):
            generate(scene,options.out,tmp)
