"""Generated comparisons and independent FFprobe position checks, run from this crate."""
import hashlib
import json
import sys
from pathlib import Path
import runpy
import subprocess
import tempfile
from unittest.mock import patch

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


def console(a, b, tsv, *, continuous=False):
    flags = ["--known-continuous"] if continuous else []
    raw = subprocess.check_output([sys.executable, "-IB", "examples/compare.py", "--json", *flags, a, b])
    result = json.loads(raw)
    assert len(raw) <= 2 * 1024**2
    assert set(result) == {"format", "decks", "pairs"} and result["format"] == "videobench.transport/1"
    assert result["pairs"] == [[r[1], r[9]] for r in tsv if r[0].startswith("paired")]
    assert len(result["decks"]) == 2
    for path, side, deck in zip((a, b), (1, 9), result["decks"]):
        assert set(deck) == {"sha256", "bytes", "program", "pid", "frames", "transport", "audio", "tables_detail"}
        tr = deck["transport"]
        assert sum(row[1] for row in tr["pids"]) == deck["bytes"] // 188
        assert tr["tables"][0][2] == deck["program"]
        assert bool(tr["window"]) == bool(tr["rates"]) == continuous
        if continuous:
            pid, start, end, duration = tr["window"]
            assert pid == deck["pid"] and sum(row[1] for row in tr["rates"]) == end-start
            assert sum(row[2] for row in tr["rates"]) == ((end-start)*188*8*27000000+duration//2)//duration
        assert deck["sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()
        assert deck["bytes"] == path.stat().st_size
        assert (deck["program"], deck["pid"]) == example["probe"](path)[:2]
        frames = sorted(r[side:side+8] for r in tsv if r[side] != "-")
        assert len(deck["frames"]) == len(frames)
        for i, anchor in enumerate(deck["frames"]):
            assert frames[i][0] == i
            expected = [None if n == "-" else int(n) for n in frames[i][2:7]]
            assert anchor == [*expected, frames[i][7]]
    return result


def rejects(message, f, *args):
    try:
        f(*args)
    except ValueError as exc:
        assert message in str(exc), exc
    else:
        raise AssertionError("expected rejection: " + message)


with tempfile.TemporaryDirectory() as tmp:
    a, b, trim = [Path(tmp)/name for name in ("a.ts", "b.ts", "trimmed.ts")]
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
    full_report = console(a, b, check(a, b, 0, "clock and PID shift"))
    cut_report = console(a, trim, check(a, trim, 12, "leading gap"), continuous=True)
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
    assert example["console_frame"](left[0]) == [None]*5 + ["MissingFramePts"]
    assert example["console_frame"](left[1]) == [times[1], None, None, None, None, "Ambiguous"]
    assert example["console_frame"](left[3]) == [times[3], None, None, None, None, "NoPes"]
    print("PASS reversed gap, missing, duplicate and unmatched PTS kept explicit")

    other = Path(tmp)/"unrelated.ts"
    subprocess.run([*ff, "-f", "lavfi", "-i", "color=blue:size=160x90:rate=25:duration=1",
                    "-c:v", "mpeg2video", "-threads", "1", "-f", "mpegts", other], check=True)
    unrelated = example["compare"](a, other)
    assert len(unrelated) == 75
    assert all(row[0].startswith("unpaired_") for row in unrelated)
    print("PASS unrelated video preserved 50 + 25 unmatched pictures")

    unrelated_report = console(a, other, unrelated)
    assert unrelated_report["pairs"] == []
    if sys.argv[1:] == ["--browser"]:
        for name, data in [("full", full_report), ("trimmed", cut_report), ("unrelated", unrelated_report)]:
            (Path(tmp)/(name + ".json")).write_text(json.dumps(data))
        cues = Path(tmp).resolve() / "cues"
        subprocess.run([sys.executable, "-IB", "prove_cues.py", "--save", cues], check=True)
        sei = Path(tmp).resolve() / "sei"
        subprocess.run([sys.executable, "-IB", "prove_sei_report.py", "--save", sei], check=True)
        subprocess.run(["node", "tests/ui/transport.cjs", str(Path(tmp).resolve()), cues, sei],
                       cwd=Path.cwd().parent, check=True)
    print("PASS exact original hashes and all TSV anchors in full, trimmed and zero-pair JSON")
    for invalid in ([1, 3], [3, 1], [2, 4], [4, 50], [False, 4]):
        broken = dict(report, pairs=[[2, 2, 0], [*invalid, 0]])
        rejects("strictly increasing", example["pair_ids"], broken, left, right)

    # Cross-check optional counters against the original bytes and injected damage.
    runpy.run_path("prove_counters.py")["main"](Path("target/debug/bench-transport"), Path(tmp))

    # Force limits with small inputs, without allocating large test recordings.
    compare = example["compare"]
    env = compare.__globals__
    with patch.dict(env, MAX_FRAMES=49):
        rejects("4096", compare, a, b, True)
    with patch.dict(env, MAX_BYTES=a.stat().st_size - 1):
        rejects("256 MiB", compare, a, b, True)
    with patch.dict(env, MAX_JSON=20):
        rejects("2 MiB", compare, a, b, True)

    # Change one byte between the analysis and final hash, leaving size intact.
    def mutate(path, size):
        if path == a.resolve() and mutate.seen:
            with path.open("r+b") as f:
                byte = f.read(1)[0]
                f.seek(0)
                f.write(bytes([byte ^ 1]))
        if path == a.resolve():
            mutate.seen = True
        return original_digest(path, size)

    original_digest = example["digest"]
    mutate.seen = False
    with patch.dict(env, digest=mutate):
        rejects("contents changed", compare, a, b, True)
    print("PASS invalid pairs, frame/file/report limits and same-size mutation rejected")
