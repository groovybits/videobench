"""Generated comparisons and independent FFprobe position checks, run from this crate."""
import json
from pathlib import Path
import runpy
import subprocess
import tempfile

example = runpy.run_path("examples/compare.py")


def check(a, b, shift, label):
    rows = example["compare"](a, b)
    pairs = [(r[1], r[9]) for r in rows if r[0] == "paired"]
    assert pairs == [(i + shift, i) for i in range(50 - shift)]
    assert [r[1] for r in rows if r[0] == "unpaired_a"] == list(range(shift))
    assert len(rows) == 50 and all(r[8] == "Packet" for r in rows)
    for path, pid, offset in [(a, 256, 1), (b, 600, 9)]:
        # Read these positions after completing the comparison. They are never
        # arguments to FrameAlign, the timeline reader or the Python join.
        oracle = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
            "frame=pts,pkt_pos,pict_type", "-of", "json", path]))["frames"]
        assert any(f["pict_type"] == "B" for f in oracle)
        seen = set()
        for row in rows:
            i, stream, pts, packet, pos, raw_pts, dts, reason = row[offset:offset+8]
            if i == "-":
                assert row[0] == "unpaired_a" and offset == 9
                continue
            seen.add(i)
            assert reason == "Packet" and stream == pid
            assert int(pos) == int(packet)*188 == int(oracle[i]["pkt_pos"])
            assert pts == oracle[i]["pts"] and int(raw_pts) == pts % (1 << 33)
            if oracle[i]["pict_type"] == "B":
                assert dts == "-"
        assert seen == set(range(len(oracle)))
    assert rows[0][3] != rows[0][11]
    print(f"PASS {label}: {len(pairs)} pairs, {shift} unpaired, {100-shift} exact positions")
    return rows


with tempfile.TemporaryDirectory() as tmp:
    a, b, trim = [Path(tmp)/name for name in ("a.ts", "b.ts", "trim.ts")]
    ff = ["ffmpeg", "-nostdin", "-v", "error"]
    subprocess.run([*ff, "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=25:duration=2",
                    "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
                    "-map", "0:v", "-map", "1:a", "-c:v", "mpeg2video", "-g", "12",
                    "-bf", "2", "-threads", "1", "-c:a", "mp2", "-b:a", "96k",
                    "-mpegts_service_id", "7", "-mpegts_start_pid", "256", "-f", "mpegts", a], check=True)
    for path, seek in [(b, []), (trim, ["-ss", "0.24"])]:
        subprocess.run([*ff, "-i", a, *seek, "-map", "0", "-c", "copy",
                        "-mpegts_service_id", "9", "-mpegts_start_pid", "600",
                        "-output_ts_offset", "2", "-f", "mpegts", path], check=True)
    check(a, b, 0, "clock and PID shift")
    check(a, trim, 12, "leading gap")
    swapped = example["compare"](trim, a)
    assert [r[9] for r in swapped if r[0] == "unpaired_b"] == list(range(12))
    assert [(r[1], r[9]) for r in swapped if r[0] == "paired"] == [(i, i+12) for i in range(38)]

    # Inject missing, duplicate and unmatched display times without changing the pictures.
    program, pid, times = example["probe"](a)
    times[0], times[1], times[3] = "-", times[2], times[3]+1
    left = example["locate"](a, program, pid, times)
    right = example["locate"](b, *example["probe"](b))
    report = json.loads(subprocess.check_output(["framealign", "--sadd", a, b]))
    rows = list(example["rows"](report, left, right))
    assert [r[8] for r in rows[:4]] == ["MissingFramePts", "Ambiguous", "Ambiguous", "NoPes"]
    assert all(r[0] == "paired_unresolved" and r[4:8] == ["-"]*4 and r[16] == "Packet"
               for r in rows[:4])
    assert rows[0][3] == "-" and rows[4][0] == "paired"
    print("PASS reversed gap, missing, duplicate and unmatched PTS kept explicit")

    other = Path(tmp)/"unrelated.ts"
    subprocess.run([*ff, "-f", "lavfi", "-i", "color=blue:size=160x90:rate=25:duration=1",
                    "-c:v", "mpeg2video", "-threads", "1", "-f", "mpegts", other], check=True)
    unrelated = example["compare"](a, other)
    assert len(unrelated) == 75
    assert all(row[0].startswith("unpaired_") for row in unrelated)
    print("PASS unrelated video preserved 50 + 25 unmatched pictures")
