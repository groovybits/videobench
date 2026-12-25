#!/usr/bin/env python3
"""Build one or both silent field reel pairs from exact local USGS downloads.

Requires Python 3.9+, FFmpeg with libx264, ffprobe and cwebp. No network.
Each -master.js is A. The other module is B, encoded directly from decoded A.
"""
import argparse
import base64
import hashlib
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

SCENES = {
    "river": {
        "sha256": "8155b9e23f415bfe2f398bbf2f08625a8632152d624c39892613508e657120f5",
        "selection": "trim=start_frame=570:end_frame=690",
        "thumb": 63,
        "credit": "U.S. Geological Survey, Fort Collins Science Center. Silent excerpt, resized and retimed. https://www.usgs.gov/media/videos/aerial-footage-green-river-ouray-national-wildlife-refuge",
    },
    "avocets": {
        "sha256": "1ac8d5df6b3e377275e1139adc21cfe4021123586c63dc228e8cdb2757c028ca",
        "selection": "trim=start_frame=780:end_frame=1020,framestep=2,crop=1504:846:224:36",
        "thumb": 73,
        "credit": "Peter Pearsal, U.S. Geological Survey. Silent excerpt, cropped, resized and retimed. https://www.usgs.gov/media/videos/american-avocets-ash-meadows-national-wildlife-refuge",
    },
}
SCALE = ("settb=1/30,setpts=N,scale=640:360:flags=lanczos+accurate_rnd+bitexact"
         ":in_color_matrix=bt709:out_color_matrix=bt709:in_range=tv:out_range=tv,setsar=1,"
         "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709")
MODULE_LIMIT = 3 * 1024 * 1024


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for buf in iter(lambda: f.read(1024 * 1024), b""):
            h.update(buf)
    return h.hexdigest()


def ffmpeg(src, *args):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-y",
                    "-filter_threads", "1", "-threads", "4", "-protocol_whitelist", "file",
                    "-i", src, "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1",
                    "-map_chapters", "-1", *args], check=True)


def encode(src, dst, info, master):
    filters = ["-vf", info["selection"] + "," + SCALE] if master else []
    ffmpeg(src, *filters, "-frames:v", "120", "-r", "30", "-fps_mode", "cfr",
           "-c:v", "libx264", "-preset", "slow", "-threads", "1",
           "-crf", "18" if master else "34", "-g", "60", "-sc_threshold", "0",
           "-bf", "0", "-pix_fmt", "yuv420p", "-color_range", "tv",
           "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
           "-metadata", "comment=" + info["credit"], "-video_track_timescale", "30000",
           "-movflags", "+faststart", "-fflags", "+bitexact", dst)
    verify(dst)


def verify(path):
    result = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_frames", "-of", "json", path,
    ]))
    expected = {
        "codec_type": "video", "codec_name": "h264", "width": 640, "height": 360,
        "sample_aspect_ratio": "1:1", "field_order": "progressive", "pix_fmt": "yuv420p",
        "color_range": "tv", "color_space": "bt709", "color_transfer": "bt709",
        "color_primaries": "bt709", "avg_frame_rate": "30/1", "r_frame_rate": "30/1",
        "time_base": "1/30000", "duration_ts": 120000, "nb_frames": "120",
    }
    if len(result["streams"]) != 1:
        raise ValueError(f"{path}: expected only the video stream")
    stream = result["streams"][0]
    for key, value in expected.items():
        if stream.get(key) != value:
            raise ValueError(f"{path}: unexpected {key} {stream.get(key)!r}, wanted {value!r}")
    if [f["pts"] for f in result["frames"]] != list(range(0, 120000, 1000)):
        raise ValueError(f"{path}: unexpected frame count or presentation timestamps")


def build(tmp, key, src):
    info = SCENES[key]
    master = tmp / f"demo-{key}-master.mp4"
    variant = tmp / f"demo-{key}.mp4"
    encode(src, master, info, True)
    encode(master, variant, info, False)
    if variant.stat().st_size >= master.stat().st_size:
        raise ValueError(f"{key}: variant is no smaller than master")
    for path in [master, variant]:
        module = b"export default '" + base64.b64encode(path.read_bytes()) + b"';\n"
        path.with_suffix(".js").write_bytes(module)
    png = tmp / f"{key}.png"
    ffmpeg(master, "-vf", f"select=eq(n\\,{info['thumb']}),scale=224:126:flags=lanczos",
           "-frames:v", "1", "-threads", "1", png)
    subprocess.run(["cwebp", "-quiet", "-m", "6", "-q", "88", png,
                    "-o", tmp / f"{key}.webp"], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in SCENES:
        parser.add_argument("--" + key, type=Path, help="original local USGS MP4")
    parser.add_argument("--out", type=Path, required=True, help="output directory")
    args = parser.parse_args()
    selected = {key: getattr(args, key) for key in SCENES if getattr(args, key)}
    if not selected:
        parser.error("supply --river and/or --avocets")
    for key, path in selected.items():
        if not path.is_file() or digest(path) != SCENES[key]["sha256"]:
            parser.error(f"{key}: missing file or SHA-256 mismatch")
    args.out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.out) as work:
        tmp = Path(work).resolve()
        for key, path in selected.items():
            build(tmp, key, path.resolve())
        modules = sorted(tmp.glob("*.js"))
        total = sum(path.stat().st_size for path in modules)
        if total >= MODULE_LIMIT:
            raise ValueError(f"module budget exceeded ({total} bytes)")
        for path in modules + sorted(tmp.glob("*.webp")):
            dst = args.out / path.name
            path.replace(dst)
            print(f"{dst.name}  {dst.stat().st_size} bytes  {digest(dst)}")
        print(f"Combined module size {total} bytes")


if __name__ == "__main__":
    main()
