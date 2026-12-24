"""Rebuild TapeDeck's two demo modules from the shipped master.

Run python3 tests/ui/build-transport-reels.py OUTPUT_DIR and compare before
replacing assets. Originals used FFmpeg 9.0.1 with libx264. Other versions may
produce different packet counts. The AAC is copied from the same 5 s windows.
"""
import base64
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", *args], check=True)


def generate(out):
    master = Path(__file__).resolve().parents[2] / "lab/videobench/demo-master.js"
    out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as folder:
        root = Path(folder)
        source = root / "master.mp4"
        source.write_bytes(base64.b64decode(master.read_text().split("'")[1], validate=True))
        first, second, both = (root / name for name in ("first.ts", "second.ts", "both.ts"))
        for start, dest in (("0", first), ("5", second)):
            # Output-side seek avoids carrying AAC pre-roll from the preceding GOP.
            ffmpeg("-i", source, "-ss", start, "-t", "5", "-map", "0:v", "-map", "0:a",
                   "-vf", "scale=640:360", "-c:v", "libx264", "-threads", "3",
                   "-preset", "medium", "-crf", "29", "-g", "24", "-bf", "0",
                   "-pix_fmt", "yuv420p", "-color_primaries", "bt709", "-color_trc",
                   "bt709", "-colorspace", "bt709", "-c:a", "copy",
                   "-mpegts_service_id", "101", "-streamid", "0:256", "-streamid", "1:257",
                   "-metadata", f"service_name=VideoBench {start}", dest)
        ffmpeg("-i", first, "-i", second, "-map", "0:v", "-map", "0:a",
               "-map", "1:v", "-map", "1:a", "-c", "copy", "-streamid", "0:256",
               "-streamid", "1:257", "-streamid", "2:512", "-streamid", "3:513",
               "-program", "program_num=101:title=VideoBench Night:st=0:st=1",
               "-program", "program_num=202:title=VideoBench Aurora:st=2:st=3", both)
        for kind, ts in (("spts", first), ("mpts", both)):
            encoded = base64.b64encode(ts.read_bytes()).decode("ascii")
            with (out / f"demo-{kind}.js").open("x", encoding="ascii") as module:
                module.write(f"export default '{encoded}';\n")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 tests/ui/build-transport-reels.py OUTPUT_DIR")
    generate(Path(sys.argv[1]))
