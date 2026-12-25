#!/usr/bin/env python3
"""Generate two recordings with the same pictures and a known caption offset."""
import argparse
import re
from pathlib import Path
import runpy
import subprocess
import tempfile

DIGITAL = runpy.run_path(str(Path(__file__).resolve().with_name("prove_digital.py")))
CAPTION = DIGITAL["CC"]
FLASHES = ((30, b"FIRST FLASH"), (120, b"NEXT FLASH"), (180, b"LAST FLASH"))
FRAMES = 240
FPS = 30


def pop_on(delay):
    """Load CC1 off screen, then show it and digital service 1 together."""
    data = {}

    def cc(frame, pair):
        # CEA-608 uses odd parity on seven-bit letters and commands.
        assert len(pair) == 2 and frame not in data
        data[frame] = bytes([0xfc] + [n | (0 if bin(n).count("1") % 2 else 128) for n in pair])

    def command(frame, pair):
        cc(frame, pair)
        cc(frame + 1, pair)

    for i, (start, text) in enumerate(FLASHES):
        start += delay
        command(start - 14, (0x14, 0x20))  # Resume caption loading.
        command(start - 12, (0x14, 0x2e))  # Erase non-displayed memory.
        command(start - 10, (0x14, 0x60))  # Row 15, white.
        line = text + b" " * (len(text) % 2)
        for j in range(0, len(line), 2):
            cc(start - 8 + j // 2, line[j:j+2])
        command(start, (0x14, 0x2f))  # End of caption.
        command(start + 36, (0x14, 0x2c))  # Clear displayed memory.
        window = DIGITAL["define"](0, 80, 15, text)
        data[start] += DIGITAL["packet"](2 * i % 4, (1, window))
        data[start + 36] += DIGITAL["packet"]((2 * i + 1) % 4, (1, b"\x8c\x01"))
    return data


def run(*args, cwd=None):
    return subprocess.check_output(["ffmpeg", "-nostdin", "-v", "error", "-n", *args], timeout=60, cwd=cwd)


def check_captions(path, delay):
    """Independently decode the in-band CC1 data and check all cue boundaries."""
    # Use only our fixed basename in the filter expression. The output
    # directory can include spaces and filter syntax.
    srt = run("-f", "lavfi", "-i", f"movie={path.name}[out0+subcc]",
              "-map", "0:s:0", "-f", "srt", "-", cwd=path.parent).decode()
    cues = []
    for cue in srt.strip().replace("\r", "").split("\n\n"):
        _, times, *lines = cue.splitlines()
        plain = re.sub(r"<[^>]+>|[{][^}]+[}]", "", " ".join(lines)).strip()
        cues.append((times, plain))

    def stamp(frame):
        ms = round(frame * 1000 / FPS)
        return f"00:00:{ms // 1000:02d},{ms % 1000:03d}"

    expected = [(f"{stamp(i + delay)} --> {stamp(i + delay + 36)}", text.decode())
                for i, text in FLASHES]
    if cues != expected:
        raise ValueError(f"Unexpected decoded caption timing or text for {path.name}")


def generate(folder):
    folder.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        master = Path(tmp) / "master.ts"
        marks = "+".join(f"between(n,{t},{t + 5})" for t, _ in FLASHES)
        tones = "+".join(f"between(t,{t/FPS},{t/FPS + .10})" for t, _ in FLASHES)
        run("-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=8",
            "-f", "lavfi", "-i", f"aevalsrc='0.075*sin(2*PI*1000*t)*({tones})':s=48000:d=8",
            "-vf", "scale=in_color_matrix=bt601:out_color_matrix=bt709,"
            "drawbox=x=0:y=0:w=iw:h=48:color=black:t=fill,"
            f"drawbox=x=0:y=0:w=iw:h=48:color=white:t=fill:enable='{marks}'",
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-color_range", "tv", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
            "-g", "30", "-bf", "2", "-x264-params", "b-adapt=0:repeat-headers=1",
            "-threads", "1", "-c:a", "aac", "-b:a", "96k", "-mpegts_service_id", "7",
            "-mpegts_start_pid", "256", "-f", "mpegts", master)
        reference = run("-i", master, "-map", "0:v", "-map", "0:a", "-f", "framemd5", "-")
        for side, delay in (("a", 0), ("b", 15)):
            target = folder / f"flash-{side}.ts"
            blocks = dict(sorted(pop_on(delay).items()))
            times = CAPTION["inject"](master, target, False, blocks, steps=FRAMES)
            DIGITAL["verify_carriage"](target, times, blocks)
            decoded = run("-i", target, "-map", "0:v", "-map", "0:a", "-f", "framemd5", "-")
            assert decoded == reference, "insertion changed decoded audio, pictures or timing"
            check_captions(target, delay)
            print(target.name, FRAMES, "pictures, caption delay", delay, "frames")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="new output directory")
    generate(parser.parse_args().folder)
