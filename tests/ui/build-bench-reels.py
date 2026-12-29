"""Make the fifteen 4-second diagnostic pairs. Needs Pillow, FFmpeg with x264 and ffprobe.

Run with a new output directory. No input footage, network, fonts or music.
All intervals use the presentation clock, with the upper endpoint excluded.
"""
import argparse
from array import array
from base64 import b64encode
from math import pi, sin
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from PIL import Image, ImageDraw, ImageOps

W, H, FPS, RATE = 640, 360, 30, 48000
NAMES = ("hardcuts cutburst dissolve dipblack spotlight pillar letterbox chroma "
         "highlights finegrid pan beacon audiosides dropout levelstep").split()
INK, PAPER, ICE, GOLD, PINK = "#102039", "#fff5df", "#66eedb", "#ffc15a", "#ff6173"


def landscape(frame, dark=False):
    """Two visually distinct graphic plates with a slow-moving horizon marker."""
    im = Image.new("RGB", (W, H), "#f4ae74")
    d = ImageDraw.Draw(im)
    d.ellipse((408, 24, 544, 160), fill=PAPER)
    d.polygon([(0, 154), (112, 47), (190, 121), (251, 82), (473, 241), (0, 241)], fill="#a34b63")
    d.polygon([(0, 132), (96, 187), (205, 143), (337, 199), (473, 139),
               (522, 159), (640, 70), (640, 278), (0, 278)], fill="#443758")
    d.rectangle((0, 225, W, H), "#285673")
    for i in range(12):
        x = 439 + round(38*sin(i*4.7)) + (frame//5)
        d.rectangle((x, 229+i*11, x+32+i*3, 232+i*11), fill=GOLD)
    x = 86+frame//2
    d.polygon([(x, 267), (x+96, 267), (x+75, 282), (x+15, 282)], fill=INK)
    d.polygon([(x+46, 182), (x+46, 261), (x+5, 261)], fill=PAPER)
    d.polygon([(x+51, 203), (x+51, 261), (x+88, 261)], fill=PINK)
    return ImageOps.invert(im) if dark else im


def plate(name, n, copy):
    if name in NAMES[:5]:
        a = landscape(n)
        if name == "hardcuts":
            return landscape(n, 30 <= n < 90)
        if name == "cutburst":
            return landscape(n, bool((n//30) % 2))
        if name == "dissolve":
            return Image.blend(a, ImageOps.mirror(landscape(n, True)), max(0, min(1, (n-45)/30)))
        if name == "dipblack":
            fade = max(0, min(1, (abs(n-60)-6)/12))
            return Image.blend(Image.new("RGB", (W, H)), landscape(n, n>=60), fade)
        return Image.blend(a, Image.new("RGB", (W, H), "white"), .62) if 60 <= n < 63 else a

    im = Image.new("RGB", (W, H), INK)
    d = ImageDraw.Draw(im)
    if name in ("pillar", "letterbox"):
        # Keep the same raster. Only the matte changes. A circular target exposes stretch.
        bounds = (219, 0, 421, 360) if name=="pillar" else (0, 46, 640, 314)
        x, y, right, bottom = bounds
        im.paste((0, 0, 0), (0, 0, W, H))
        im.paste(landscape(n).crop(bounds), (x, y))
        d.rectangle((x+3, y+3, right-4, bottom-4), outline=PAPER, width=2)
        d.ellipse((230, 90, 410, 270), outline=ICE, width=7)
        d.line((320, 78, 320, 282), fill=PAPER, width=2)
        d.line((222, 180, 418, 180), fill=PAPER, width=2)
        if copy:
            # 10% horizontal and vertical overscan.
            return im.crop((32,18,608,342)).resize((W,H), Image.Resampling.BICUBIC)
    elif name=="chroma":
        for i, (a, b) in enumerate([(PINK,ICE), ("#f63619","#1932fe"), (GOLD,"#8d4ffc"), (PAPER,INK)]):
            y = 16+84*i
            for j, w in enumerate([16, 8, 4, 2, 1]):
                for k in range(120):
                    x = 16+122*j+k
                    d.line((x,y,x,y+74), fill=(a,b)[((k+n)//w)%2])
    elif name=="highlights":
        for i in range(16):
            v = 195+4*i
            if copy:
                v = min(235, v)
            d.rectangle((16+38*i, 45, 51+38*i, 314), (v,v,v))
        x = 16+5*n
        d.polygon([(x,320), (x-9,337), (x+9,337)], fill=GOLD)
    elif name=="finegrid":
        for j in range(2):
            for i in range(4):
                step = 1 << i
                x,y = 16+154*i, 32+154*j
                for k in range(144):
                    if (k+n)%(step*2)<step:
                        d.line((x+k,y,x+k,y+143) if not j else (x,y+k,x+143,y+k), fill=PAPER)
        if copy:
            return im.resize((320,180), Image.Resampling.BOX).resize((W,H), Image.Resampling.BILINEAR)
    elif name=="pan":
        p = n//3*3 if copy else n
        for i in range(-1,12):
            x = 80*i - (p*4)%240
            d.rectangle((x,65,x+65,293),fill=(ICE,PINK,GOLD)[i%3])
            d.ellipse((x+8,146,x+57,195),fill=INK)
        x = 80+4*p
        d.polygon([(x,305),(x-13,323),(x+13,323)],fill=PAPER)
    else:
        for ch in range(2):
            x = 180+280*ch
            v = gain(name,n/FPS,ch,False)
            color = (ICE,GOLD)[ch]
            d.ellipse((x-103,51,x+103,257),outline=color,width=4)
            r = int(86*v)
            if r:
                d.ellipse((x-r,154-r,x+r,154+r),fill=color)
            # One tick for L and two for R.
            for i in range(ch+1):
                left = x-ch*11+22*i
                d.rectangle((left-5,274,left+5,297),fill=color)
        d.rectangle((60,319,580,325),fill="#40536b")
        d.rectangle((60,319,60+int(n*520/120),325),fill=PAPER)
    return im


def gain(name, t, ch, copy):
    if name=="beacon":
        return 1 if .50 <= (t - (.10 if copy else 0))%1 < .60 else 0
    if name=="audiosides":
        return int(ch==int(t)%2 and not (copy and ch==1))
    if name=="dropout":
        return 0 if copy and 1.5 <= t < 2 else 1
    if name=="levelstep":
        return (1 if copy else (1,.5,.25,.125)[int(t)])
    return .35


def sound(name, copy):
    # Reference tones, -18 dBFS peak at full marker amplitude. No musical content.
    data = array('h')
    for i in range(4*RATE):
        t = i/RATE
        for ch, hz in enumerate((440,880)):
            data.append(round(4125*gain(name,t,ch,copy)*sin(2*pi*hz*t)))
    if sys.byteorder != "little":
        data.byteswap()
    return data.tobytes()


def build(out):
    out.mkdir(parents=True)
    with TemporaryDirectory() as temp:
        for name in NAMES:
            for copy in (False,True):
                key = name if copy else name+'-master'
                raw = Path(temp)/'audio.pcm'
                raw.write_bytes(sound(name,copy))
                mp4 = Path(temp)/(key+'.mp4')
                cmd = ["ffmpeg","-loglevel","error","-nostdin","-n","-f","rawvideo","-pix_fmt","rgb24",
                       "-video_size","640x360","-framerate","30","-i","pipe:0","-f","s16le","-ar","48000",
                       "-ac","2","-i",raw,"-vf","scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,"
                       "setparams=color_primaries=bt709:color_trc=bt709,setsar=1",
                       "-color_range","tv","-colorspace","bt709","-color_primaries","bt709","-color_trc","bt709",
                       "-c:v","libx264","-threads","2","-bf","0","-g","30","-video_track_timescale","30000",
                       "-crf","36" if copy and name in NAMES[:5]+["chroma"] else "16",
                       "-c:a","aac","-b:a","128k","-movflags","+faststart",mp4]
                with subprocess.Popen(cmd, stdin=subprocess.PIPE) as process:
                    for n in range(120):
                        process.stdin.write(plate(name,n,copy).tobytes())
                    process.stdin.close()
                    if process.wait():
                        raise RuntimeError(key)
                data = mp4.read_bytes()
                (out/f"demo-{key}.js").write_bytes(b"export default '" + b64encode(data) + b"';\n")
                print(key,len(data),flush=True)
            thumb = plate(name, {"beacon":16, "levelstep":40, "dropout":54}.get(name,26), False)
            if name in NAMES[:5]:
                for i,n in enumerate([15,60,106] if name!="cutburst" else [35,65,95]):
                    x = i*W//3
                    thumb.paste(plate(name,n,False).crop((x,0,(i+1)*W//3,H)), (x,0))
                    if i:
                        ImageDraw.Draw(thumb).rectangle((x-2,0,x+1,H),fill=INK)
            thumb.resize((224,126),Image.Resampling.LANCZOS).save(out/f"signal-{name}.webp",quality=90)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out",type=Path)
    build(parser.parse_args().out)
