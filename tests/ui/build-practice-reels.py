"""Rebuild the three synthetic Test Signals pairs and their thumbnails.

Run python3 -IB tests/ui/build-practice-reels.py NEW_DIR. Compare the six
demo-*.js files with lab/videobench/ before replacing any assets. The printed
lengths and SHA-256 hashes describe the MP4s inside those modules. Byte-for-byte
comparison requires matching encoders. Reference tools: Python 3.14.7, FFmpeg
and FFprobe 9.0.1, libx264 r3222, cwebp 1.6.0. No external media or fonts.
"""
import argparse
from base64 import b64encode
from hashlib import sha256
import json
from math import isqrt, sin, tau
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

W, H = 640, 360
FPS, FRAMES = 30, 120
FFMPEG = ["ffmpeg", "-nostdin", "-v", "error", "-cpuflags", "0",
          "-filter_threads", "1", "-threads", "1", "-fflags", "+bitexact"]


def rect(pic, x, y, w, h, color):
    """Fill a clipped RGB rectangle, including one-pixel scan lines."""
    left, right = max(0, x), min(W, x + w)
    if right <= left:
        return
    row = bytes.fromhex(color) * (right - left)
    for j in range(max(0, y), min(H, y + h)):
        start = (W * j + left) * 3
        pic[start:start + len(row)] = row


def disc(pic, x, y, radius, color):
    for dy in range(-radius, radius + 1):
        dx = isqrt(radius**2 - dy**2)
        rect(pic, x - dx, y + dy, 2*dx + 1, 1, color)


def lineart(n):
    """Harbor. The two sails test diagonal edges and moving fine hatching."""
    cream, ink, sea = "fff1cf", "102a48", "12989c"
    pic = bytearray(bytes.fromhex(cream) * W * H)
    disc(pic, 465, 149, 98, "ff683f")
    for y in range(147, 232, 7):
        rect(pic, 362, y, 207, 1 + (y - 147)//25, cream)
    for x, y, width in [(21, 68, 86), (98, 82, 61), (505, 35, 75), (560, 46, 45)]:
        rect(pic, x, y, width, 3, ink)
    # Headlands and a striped beacon.
    for x in range(W):
        y = min(244, 170 + x//2, 137 + (W - x)//2)
        rect(pic, x, y, 1, 245 - y, ink)
    for y in range(120, 211):
        w = 7 + (y - 120)//18
        rect(pic, 56 - w, y, 2*w, 1, ("ea4d28", ink)[(y//16) % 2])
    rect(pic, 44, 119, 24, 4, ink)
    rect(pic, 49, 103, 14, 16, ink)
    rect(pic, 53, 108, 6, 7, "ffb832")
    rect(pic, 54, 96, 4, 8, ink)
    rect(pic, 0, 244, W, 116, sea)
    for i in range(16):
        w = 12 + i*2
        for x in range(-60, W, 80):
            rect(pic, x + (i*23 - 2*n) % 80, 247 + 7*i, w, 1 + i//7,
                 (cream, "55ded1", ink)[i % 3])
    x, y = 207 + 2*n, 252 + round(4*sin(3*tau*n/FRAMES))
    rect(pic, x - 2, y - 221, 4, 222, ink)
    for i in range(17):
        rect(pic, x - 42 + 2*abs(i - 8), y - 219 + i, 40 - 2*abs(i - 8), 1, "fa4825")
    for i in range(182):
        w = i * 3//4
        rect(pic, x - w - 8, y - 193 + i, w, 1, ink)
        rect(pic, x + 8, y - 193 + i, w*2//3, 1,
             "ff5330" if i % 6 else cream)
        if i % 4 == 0:
            rect(pic, x - w - 8, y - 193 + i, w*2//3, 1, "80ded1")
    for i in range(27):
        rect(pic, x - 133 + i, y + i, 262 - 3*i, 1, cream if i in (5, 6) else ink)
    rect(pic, x - 158, y + 27, 288, 3, cream)
    return pic


def shadows(n):
    """An indigo sky, pin stars, dark ridges and a moving moon reflection."""
    pic = bytearray(W * H * 3)
    for y in range(240):
        rect(pic, 0, y, W, 1, bytes((6 + y*y//800, 8 + y//7, 29 + y//3)).hex())
    # Reuse an integer sequence to keep the sky fixed as the moon drifts.
    for i in range(280):
        x, y = (227*i + i*i//7) % W, (139*i + i*i//17) % 198
        color = ("7e91bc", "586598", "9ba2c2", "d9e1ef")[i % 4]
        rect(pic, x, y, 1, 1, color)
        if i % 19 == 0:
            rect(pic, x - 2, y, 5, 1, color)
            rect(pic, x, y - 2, 1, 5, color)
    x = 370 + n
    for dy in range(-43, 44):
        r = isqrt(43**2 - dy**2)
        edge = min(r + 1, 18 - isqrt(43**2 - (dy + 12)**2)) if dy <= 31 else r + 1
        rect(pic, x - r, 91 + dy, r + edge, 1, "ffe8b8")
    for base, phase, color in [(179, 0, "28254c"), (214, 28, "141931"),
                                (237, 92, "0b1024")]:
        for i in range(W):
            height = abs((i + phase) % 195 - 97)//3 + abs(i % 41 - 20)//3
            y = base - height
            rect(pic, i, y, 1, 240 - y, color)
    for i in range(120):
        level = 120 - i
        rect(pic, 0, 240 + i, W, 1, bytes((5 + level//4, 8 + level//6, 20 + level//3)).hex())
        width = 3 + (i*13) % 25
        ripple = x + round((10 + i/3)*sin((i*17 + n)*tau/40))
        rect(pic, ripple - width//2, 240 + i, width, 1, ("998494", "534565", "d7a884")[i % 3])
    for i in range(81):
        stem = (i*17) % 198
        center = W - stem if i % 2 else stem
        bottom = 326 - stem//3
        height = 10 + (i*41) % (120 - stem//2)
        for j in range(height):
            width = j//7 + (j % 7)//3
            rect(pic, center - width, bottom - height + j, 2*width + 1, 1, "050915")
        rect(pic, center - 8, bottom, 17, H - bottom, "050915")
    return pic


# Five-bit scan lines. Keep the narrowest lettering independent of host fonts.
GLYPHS = {
    "A": [14, 17, 17, 31, 17, 17, 17], "B": [30, 17, 17, 30, 17, 17, 30],
    "C": [15, 16, 16, 16, 16, 16, 15], "D": [30, 17, 17, 17, 17, 17, 30],
    "E": [31, 16, 16, 30, 16, 16, 31], "F": [31, 16, 16, 30, 16, 16, 16],
    "G": [15, 16, 16, 23, 17, 17, 14], "H": [17, 17, 17, 31, 17, 17, 17],
    "I": [31, 4, 4, 4, 4, 4, 31], "K": [17, 18, 20, 24, 20, 18, 17],
    "L": [16, 16, 16, 16, 16, 16, 31], "M": [17, 27, 21, 17, 17, 17, 17],
    "N": [17, 25, 21, 21, 19, 17, 17], "O": [14, 17, 17, 17, 17, 17, 14],
    "P": [30, 17, 17, 30, 16, 16, 16], "R": [30, 17, 17, 30, 20, 18, 17],
    "S": [15, 16, 16, 14, 1, 1, 30], "T": [31, 4, 4, 4, 4, 4, 4],
    "U": [17, 17, 17, 17, 17, 17, 14], "V": [17, 17, 17, 17, 17, 10, 4],
    "W": [17, 17, 17, 17, 21, 21, 10],
    ">": [16, 8, 4, 2, 4, 8, 16], "+": [0, 4, 4, 31, 4, 4, 0],
    " ": [0]*7,
}


def crawl(n):
    """Counter-scrolling titles and a moving ruler reveal ringing and smear."""
    ink, white, acid, blue = "090b16", "ffffff", "edff47", "4542ef"
    pic = bytearray(bytes.fromhex(ink) * W * H)

    def strip(title, offset, y, scale, color):
        stride = 6 * scale
        start = offset % (len(title) * stride) - len(title) * stride
        for x in range(start, W, stride):
            if x + stride <= 0:
                continue
            letter = title[((x - start)//stride) % len(title)]
            for row, bits in enumerate(GLYPHS[letter]):
                for col in range(5):
                    if bits & (16 >> col):
                        rect(pic, x + col*scale, y + row*scale, scale, scale, color)

    rect(pic, 0, 0, W, 61, blue)
    strip("PERCEPTION STUDIO   +   VIDEOBENCH   +   ", 2*n - 44, 17, 4, white)
    for i in range(0, W + 40, 8):
        x = i - n % 40
        rect(pic, x, 72, 1, 6 if i % 40 else 14, white)
    strip("SIGNAL   >>>   ", 65 - 5*(n - 30), 104, 15, white)
    rect(pic, 0, 232, W, 67, acid)
    strip("CRAWL  +  MOTION  +  DETAIL  +  ", 3*n - 60, 245, 6, ink)
    strip("EDGE CHECK   +   FINE LINES   +   ", -n, 326, 2, white)
    for i in range(-20, W + 10, 6):
        for j in range(9):
            rect(pic, i + j + n % 6, 302 + j, 2, 1, acid)
    return pic


def encode(draw, master, copy):
    # Convert RGB exactly once; compress B directly from the decoded A.
    common = ["-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709",
              "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264",
              "-threads:v", "1", "-x264-params", "asm=0", "-g", "60",
              "-video_track_timescale", "30000", "-movflags", "+faststart",
              "-fflags", "+bitexact", "-flags:v", "+bitexact"]
    # Channel IDs, left 440 Hz and right 880 Hz, with 10 ms fade in/out.
    tones = ("aevalsrc=0.1*sin(2*PI*440*t)|0.1*sin(2*PI*880*t):s=48000:d=4,"
             "afade=t=in:d=0.01,afade=t=out:st=3.99:d=0.01")
    cmd = FFMPEG + ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                    "-r", str(FPS), "-i", "pipe:0", "-f", "lavfi", "-i", tones,
                    "-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+bitexact,"
                    "setparams=color_primaries=bt709:color_trc=bt709,setsar=1",
                    "-c:a", "aac", "-b:a", "96k", "-flags:a", "+bitexact",
                    "-crf", "14", *common, master]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as process:
        for n in range(FRAMES):
            process.stdin.write(draw(n))
        process.stdin.close()
        if process.wait():
            raise subprocess.CalledProcessError(process.returncode, cmd)
    subprocess.run(FFMPEG + ["-i", master, "-c:a", "copy", "-crf", "42",
                             *common, copy], check=True)


def check(path):
    info = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-of", "json", "-show_streams", "-show_frames",
        "-show_entries", "frame=media_type,pts,interlaced_frame", path]))
    video, audio = info["streams"]
    frames = [f for f in info["frames"] if f["media_type"] == "video"]
    expected = dict(codec_name="h264", width=W, height=H, field_order="progressive",
                    pix_fmt="yuv420p", color_range="tv", color_space="bt709",
                    color_transfer="bt709", color_primaries="bt709", time_base="1/30000",
                    avg_frame_rate=f"{FPS}/1", duration="4.000000")
    sound = dict(codec_name="aac", sample_rate="48000", channel_layout="stereo",
                 start_time="0.000000", duration="4.000000")
    if (not expected.items() <= video.items() or not sound.items() <= audio.items()
            or [f["pts"] for f in frames] != list(range(0, 120000, 1000))
            or any(f["interlaced_frame"] for f in frames)):
        raise ValueError(f"Unexpected stream or picture timing in {path.name}")
    return subprocess.check_output(FFMPEG + ["-i", path, "-vn", "-c:a", "copy",
                                             "-f", "adts", "pipe:1"])


def thumbnail(master, output):
    png = subprocess.check_output(FFMPEG + [
        "-i", master, "-an", "-vf",
        r"select=eq(n\,30),scale=224:126:flags=lanczos+accurate_rnd+bitexact",
        "-frames:v", "1", "-c:v", "png", "-f", "image2pipe", "pipe:1"])
    subprocess.run(["cwebp", "-quiet", "-noasm", "-m", "6", "-sharp_yuv", "-q", "85",
                    "-metadata", "none", "-o", output, "--", "-"], input=png, check=True)


def generate(out):
    out.mkdir(parents=True)
    with TemporaryDirectory() as tmp:
        for draw in (lineart, shadows, crawl):
            name = draw.__name__
            master = Path(tmp) / f"demo-{name}-master.mp4"
            copy = Path(tmp) / f"demo-{name}.mp4"
            encode(draw, master, copy)
            if check(master) != check(copy):
                raise ValueError(f"Changed AAC in {name}")
            thumbnail(master, out / f"{name}.webp")
            for path in (master, copy):
                data = path.read_bytes()
                module = out / path.with_suffix(".js").name
                module.write_bytes(b"export default '" + b64encode(data) + b"';\n")
                print(path.name, len(data), sha256(data).hexdigest(), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    generate(parser.parse_args().out)
