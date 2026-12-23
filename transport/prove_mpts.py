"""Check independent program selections against generated multiplexes and original packet bytes."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

COMPARE = [sys.executable, "-IB", "examples/compare.py", "--json"]


def generate(folder):
    ff = ["ffmpeg", "-nostdin", "-v", "error"]
    moving, blue, a, b = [folder / name for name in ("moving.ts", "blue.ts", "a.ts", "b.ts")]
    # Equal frame counts prevent a wrong decoder selection from failing on length alone.
    for path, pattern, tone in [(moving, "testsrc2=", 440), (blue, "color=blue:", 880)]:
        subprocess.run([*ff, "-f", "lavfi", "-i", pattern + "size=160x90:rate=25:duration=2",
                        "-f", "lavfi", "-i", f"sine=frequency={tone}:sample_rate=48000:duration=2",
                        "-c:v", "mpeg2video", "-g", "12", "-bf", "2", "-threads", "1",
                        "-c:a", "mp2", "-b:a", "96k", "-f", "mpegts", path], check=True)
    for path, first, second, pid in [(a, moving, blue, 256), (b, blue, moving, 600)]:
        subprocess.run([*ff, "-i", first, "-itsoffset", "0.32", "-i", second,
                        "-map", "0:v", "-map", "0:a", "-map", "1:v", "-map", "1:a", "-c", "copy",
                        "-program", "program_num=101:st=0:st=1", "-program", "program_num=202:st=2:st=3",
                        "-mpegts_start_pid", str(pid), "-f", "mpegts", path], check=True)
    return moving, a, b


def oracle(path, pid):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", f"i:{pid}", "-show_entries",
        "frame=pts,pkt_pos,pict_type", "-of", "json", path]))["frames"]


def check(left, right, expected, explicit=False):
    args = []
    for side, (_, program, pid) in zip(("left", "right"), (left, right)):
        args.extend([f"--{side}-program", str(program)])
        if explicit:
            args.extend([f"--{side}-pid", hex(pid)])
    report = json.loads(subprocess.check_output([*COMPARE, *args, left[0], right[0]]))
    assert report["pairs"] == expected and len(report["decks"]) == 2
    starts = []
    for (path, program, pid), deck in zip((left, right), report["decks"]):
        data = path.read_bytes()
        assert deck["bytes"] == len(data) and deck["sha256"] == hashlib.sha256(data).hexdigest()
        assert (deck["program"], deck["pid"]) == (program, pid)
        assert [track[0] for track in deck["audio"]] == [pid + 1]
        counters = deck["transport"]
        assert [row[2] for row in counters["tables"]] == [program]
        assert sum(row[1] for row in counters["pids"]) * 188 == len(data)
        pictures = oracle(path, pid)
        assert len(pictures) == len(deck["frames"]) == 50
        assert any(frame["pict_type"] == "B" for frame in pictures)
        starts.append(pictures[0]["pts"])
        for frame, (pts, packet, pos, pes_pts, _, reason) in zip(pictures, deck["frames"]):
            assert reason == "Packet" and pts == frame["pts"] == pes_pts
            assert packet * 188 == pos == int(frame["pkt_pos"])
            assert data[pos] == 0x47 and int.from_bytes(data[pos+1:pos+3], "big") & 0x1fff == pid
    assert abs(starts[0] - starts[1]) == 28800
    return report


def reject(a, b, flags, hint):
    job = subprocess.run([*COMPARE, *flags, a, b], capture_output=True)
    assert job.returncode == 2 and not job.stdout and hint in job.stderr, (flags, job.stderr)


def check_tails(folder, a, b, flags, complete):
    # The truncated final packet is part of the file's identity but cannot
    # contribute to the observed packet count or to a picture's anchor.
    short, long = folder / "one.ts", folder / "187.ts"
    for src, dst, n in [(a, short, 1), (b, long, 187)]:
        original = src.read_bytes()
        dst.write_bytes(original + original[:n])
    job = subprocess.run([*COMPARE, *flags, short, long], capture_output=True, check=True)
    report = json.loads(job.stdout)
    assert report["pairs"] == complete["pairs"]
    for dst, n, deck, expected in zip((short, long), (1, 187), report["decks"], complete["decks"]):
        assert f"excluded {n} trailing bytes".encode() in job.stderr
        assert "tail_bytes" not in expected
        assert deck == dict(expected, bytes=dst.stat().st_size, tail_bytes=n,
                            sha256=hashlib.sha256(dst.read_bytes()).hexdigest())
    short.write_bytes(a.read_bytes() + b"junk")
    reject(short, b, flags, b"invalid trailing data")
    print("PASS 1 and 187 trailing bytes included in identity only, non-packet junk rejected")


def check_tracks(folder, a, moving, control):
    multi = folder / "tracks.ts"
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", a,
                    "-map", "0:i:258", "-map", "0:i:256", "-c", "copy",
                    "-program", "program_num=303:st=0:st=1", "-mpegts_start_pid", "800",
                    "-f", "mpegts", multi], check=True)
    flags = ["--left-program", "303"]
    reject(multi, moving, flags, b"--left-pid")
    for pid, expected in [(800, []), (801, control)]:
        raw = subprocess.check_output([*COMPARE, *flags, "--left-pid", str(pid), multi, moving])
        result = json.loads(raw)
        assert result["pairs"] == expected and result["decks"][0]["pid"] == pid
    print("PASS two videos in one program require a PID and select distinct pictures")


def main():
    with tempfile.TemporaryDirectory() as tmp:
        moving, a, b = generate(Path(tmp))
        control = json.loads(subprocess.check_output([*COMPARE, moving, moving]))["pairs"]
        assert control == [[i, i] for i in range(50)]
        first, second, other = (a, 101, 256), (b, 202, 602), (a, 202, 258)
        complete = check(first, second, control)
        check(second, first, control, explicit=True)
        print("PASS reordered services in both directions retained all 50 pairs and original packet positions")
        check(first, other, [], explicit=True)
        check(other, first, [])
        print("PASS distinct services from the same multiplex in both directions retained 50 + 50 unpaired pictures")
        selected = ["--left-program", "101", "--right-program", "202"]
        reject(a, b, [], b"--left-program")
        reject(a, b, ["--left-program", "101"], b"--right-program")
        reject(a, b, [*selected, "--left-pid", "0x102"], b"--left-pid")
        reject(a, b, [*selected, "--right-pid", "0x258"], b"--right-pid")
        print("PASS ambiguous decks and video PIDs from another service rejected without partial JSON")
        check_tails(Path(tmp), a, b, selected, complete)
        check_tracks(Path(tmp), a, moving, control)


if __name__ == "__main__":
    main()
