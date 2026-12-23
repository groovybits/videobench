#!/usr/bin/env python3
"""Generated audio anchor checks. Run with python3 -IB prove_tracks.py [--save DIR]."""
import argparse
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
CODE = runpy.run_path(str(ROOT / "examples/tracks.py"))
TRACKS = CODE["tracks"]


def generate(folder):
    a, b, silent = [folder / name for name in ("reference.ts", "candidate.ts", "silent.ts")]
    ff = ["ffmpeg", "-nostdin", "-v", "error", "-n"]
    subprocess.run([*ff, "-f", "lavfi", "-i", "testsrc2=size=192x112:rate=25:duration=1",
                    "-f", "lavfi", "-i", "sine=f=432:r=48000:d=1",
                    "-f", "lavfi", "-i", "sine=f=256:r=44100:d=1",
                    "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "mpeg2video",
                    "-bf", "2", "-g", "12", "-threads", "1", "-c:a", "mp2", "-b:a", "128k",
                    "-ac:a:1", "2", "-streamid", "0:256", "-streamid", "1:300", "-streamid", "2:301",
                    "-mpegts_service_id", "7", "-f", "mpegts", a], check=True, timeout=30)
    # Preserve all clocks while shifting B's program by 2 s and only its audio
    # by a further 120 ms. Compare raw anchors after removing the program shift.
    subprocess.run([*ff, "-copyts", "-i", a, "-itsoffset", "0.12", "-i", a,
                    "-map", "0:v", "-map", "1:a", "-c", "copy", "-output_ts_offset", "2",
                    "-mpegts_copyts", "1", "-streamid", "0:600", "-streamid", "1:630",
                    "-streamid", "2:640", "-mpegts_service_id", "9", "-f", "mpegts", b],
                   check=True, timeout=30)
    subprocess.run([*ff, "-i", a, "-map", "0:v", "-c", "copy", "-streamid", "0:600",
                    "-mpegts_service_id", "9", "-f", "mpegts", silent], check=True, timeout=30)
    return a, b, silent


def compare(left, right):
    return subprocess.check_output([sys.executable, "-IB", ROOT / "examples/compare.py", "--json",
                                    left, right], timeout=60)


def decoded(path, pid):
    # The reader inspects codec packets. Verify independently against decoded
    # frame positions. Multiple frames share each PES; only the first has a position.
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", "mpegts",
        "-select_streams", f"i:{pid}", "-show_entries", "frame=pts,pkt_pos", "-of", "json", path],
        timeout=30)
    frames = json.loads(raw)["frames"]
    located = [[int(f["pkt_pos"]) // 188, int(f["pts"]) % (1 << 33)] for f in frames if "pkt_pos" in f]
    assert 0 < len(located) < len(frames)
    return located


def reject_unsound(path, deck):
    pid, codec, rate, channels, anchors = deck["audio"][0]
    packet, pts = anchors[0]
    offset = 188 * packet
    data = bytearray(path.read_bytes()[offset:offset+188])
    header = 5 + data[4] if data[3] & 32 else 4
    assert CODE["_pts"](data, pid) == pts and CODE["_pts"](data, pid + 1) is None

    def read(packets, values):
        rows = b"".join(f"packet|stream_index=1|pts={n}|pos={pos}|\n".encode()
                        for pos, n in values)
        audio = [pid, codec, rate, channels, []]
        CODE["_anchors"](io.BytesIO(rows), io.BytesIO(packets), len(packets), {1: audio})
        return audio[4]

    assert read(data, [(0, pts - (1 << 33))]) == [[0, pts]]
    assert not read(data, [(0, pts + 1)])
    assert not read(data, [(0, "N/A"), ("N/A", pts)])
    assert not read(data, [(0, pts), (0, pts)])
    assert not read(data * 2, [(0, pts), (188, pts)])
    assert not read(data * 2, [(1, pts), (376, pts)])
    for pos, mask in [(0, 1), (1, 128), (1, 64), (3, 16), (3, 64), (header+7, 128), (header+9, 1)]:
        damaged = data.copy()
        damaged[pos] ^= mask
        assert not read(damaged, [(0, pts)])
    print("PASS wrap, missing or ambiguous positions and clocks, bad PID, TS flags and PES markers")


def prove(folder):
    a, b, silent = generate(folder)
    raw = compare(a, b)
    report = json.loads(raw)
    assert report["pairs"] == [[i, i] for i in range(25)]
    first, second = report["decks"]
    count = 0
    for source, deck, pids in ((a, first, [300, 301]), (b, second, [630, 640])):
        rows = deck["audio"]
        assert [t[:4] for t in rows] == [[pids[0], "mp2", 48000, 1], [pids[1], "mp2", 44100, 2]]
        for track in rows:
            assert track[4] == decoded(source, track[0])
            count += len(track[4])
        size = len(json.dumps(rows, separators=(",", ":")))
        assert TRACKS(source, deck["program"], size) == rows
        try:
            TRACKS(source, deck["program"], size - 1)
        except ValueError as err:
            assert str(err) == CODE["LIMIT"]
        else:
            raise AssertionError("audio JSON budget ignored")
    shift = second["frames"][0][0] - first["frames"][0][0]
    assert shift == 2 * 90000
    for a_track, b_track in zip(first["audio"], second["audio"]):
        assert b_track[4][0][1] - a_track[4][0][1] - shift == 10800
    print(f"PASS 25 pairs, {count} exact packet positions and PTS, 48 kHz mono and 44.1 kHz stereo, "
          "new PIDs, 2 s clock shift and 120 ms audio offset")
    reject_unsound(a, first)
    quiet = json.loads(compare(a, silent))
    assert quiet["pairs"] == report["pairs"]
    assert quiet["decks"][0]["audio"] == first["audio"]
    assert quiet["decks"][1]["audio"] == []
    print("PASS silent candidate retains all 25 pairs, exact audio JSON budget")
    (folder / "tracks.json").write_bytes(raw)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Enable Python assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save", type=Path, help="retain generated recordings and report in a new directory")
    args = parser.parse_args()
    if args.save:
        args.save.mkdir(parents=True)
        prove(args.save.resolve())
    else:
        with tempfile.TemporaryDirectory() as tmp:
            prove(Path(tmp))
