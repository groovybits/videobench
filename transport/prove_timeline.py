"""Compare the integrated Rust timeline with held-out FFprobe packet positions."""
from pathlib import Path
import json
import subprocess
import tempfile


def run(path, frames="", number=7, video_pid=None, expect_success=True):
    command = ["target/debug/examples/timeline", path, str(number)]
    if video_pid is not None:
        command.append(str(video_pid))
    p = subprocess.run(command, input=frames, capture_output=True, text=True, timeout=10)
    if not expect_success:
        assert p.returncode == 1 and "no selected video PES" in p.stderr, p
        return
    assert p.returncode == 0, p.stderr
    return [row.split() for row in p.stdout.splitlines()]


def probe(path, kind, fields):
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0",
                      "-show_entries", fields, "-of", "json", path]))[kind]


def check(path):
    stream, = probe(path, "streams", "stream=id,time_base")
    pid = int(stream["id"], 0)
    assert stream["time_base"] == "1/90000"
    packets = probe(path, "packets", "packet=pts,dts,pos")
    frames = probe(path, "frames", "frame=pts,pkt_pos,pict_type")
    assert len(frames) == 50 and any(f["pict_type"] == "B" for f in frames)
    assert any(a["pts"] > b["pts"] for a, b in zip(packets, packets[1:]))
    assert all(a["pts"] < b["pts"] for a, b in zip(frames, frames[1:]))
    if path.stem == "wrap":
        assert frames[0]["pts"] < 0 < frames[-1]["pts"]
    # Exclude all packet positions, DTS and decode-order PTS from the join.
    rows = run(path, "".join(f"0 {pid} {f['pts']}\n" for f in frames))
    assert [r[2:] for r in rows if r[0] == "video"] == [["7", str(pid), "2", "0"]]
    # FFprobe can infer DTS on packets that never carried one. Inspect the
    # actual header presence flags before using FFprobe as the DTS oracle.
    data = path.read_bytes()
    expected = []
    explicit = 0
    for p in packets:
        pos = int(p["pos"])
        ts = data[pos:pos+188]
        start = 5 + ts[4] if ts[3] & 32 else 4
        assert ts[1] & 64 and ts[start:start+3] == bytes([0,0,1])
        flags = ts[start+7] >> 6
        assert flags in (2, 3)
        dts = str(p["dts"] % (1 << 33)) if flags == 3 else "-"
        explicit += int(flags == 3)
        expected.append(list(map(str, [0, pid, pos//188, pos, p["pts"] % (1 << 33), dts])))
    assert 0 < explicit < len(packets)
    assert [r[1:] for r in rows if r[0] == "pes"] == expected
    print(f"PASS {path.name}: {explicit} explicit DTS and {len(packets)-explicit} absent DTS")
    assert [list(map(int, r[1:])) for r in rows if r[0] == "frame"] == [
        [i, int(f["pkt_pos"])//188, int(f["pkt_pos"])] for i, f in enumerate(frames)]
    print(f"PASS {path.name}: {len(packets)} PES timestamps, {len(frames)} exact frame byte positions, "
          f"{sum(f['pict_type']=='B' for f in frames)} B-pictures, PTS {frames[0]['pts']} to {frames[-1]['pts']}")
    return frames


def continuous_join(a, b):
    # Continue counters across the splice so the PMT change alone selects the new video.
    out = bytearray(a)
    counters = {}
    for stream in (a, b):
        for i in range(0, len(stream), 188):
            p = bytearray(stream[i:i+188])
            pid = int.from_bytes(p[1:3], "big") & 8191
            if stream is b:
                if pid in counters and pid != 8191:
                    p[3] = (p[3] & 240) | ((counters[pid] + bool(p[3]&16)) % 16)
                out.extend(p)
            counters[pid] = p[3] & 15
    return out


with tempfile.TemporaryDirectory(dir="build") as tmp:
    path, wrap, newer, chain = [Path(tmp)/p for p in ["clean.ts","wrap.ts","new.ts","chain.ts"]]
    ff = ["ffmpeg", "-nostdin", "-v", "error"]
    subprocess.run([*ff, "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=25:duration=2",
         "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=2",
         "-map", "0:v", "-map", "1:a", "-c:v", "mpeg2video", "-g", "12", "-bf", "2",
         "-threads", "1", "-c:a", "mp2", "-b:a", "96k", "-mpegts_service_id", "7",
         "-mpegts_start_pid", "256", "-mpegts_pmt_start_pid", "4096", "-f", "mpegts", path], check=True)
    remux = [*ff, "-i", path, "-map", "0", "-c", "copy", "-mpegts_service_id", "7"]
    subprocess.run([*remux, "-output_ts_offset", "95441.27769", "-f", "mpegts", wrap], check=True)
    baseline = check(path)
    check(wrap)
    pts = baseline[0]["pts"]
    rows = run(path, f"0 256 -\n1 256 {pts}\n0 256 {pts}\n0 256 {pts}\n", video_pid=256)
    assert [r[2] for r in rows if r[0] == "unresolved"] == ["MissingFramePts","NoPes","Ambiguous","Ambiguous"]
    run(path, number=8, expect_success=False)
    run(path, video_pid=257, expect_success=False)
    print("PASS missing PTS, unknown segment, duplicate frame time, wrong program and audio PID")
    subprocess.run([*remux, "-mpegts_start_pid", "600", "-tables_version", "1", "-f", "mpegts", newer], check=True)
    expected = probe(newer, "frames", "frame=pts,pkt_pos")
    assert [f["pts"] for f in expected] == [f["pts"] for f in baseline]
    chain.write_bytes(continuous_join(path.read_bytes(), newer.read_bytes()))
    frames = "".join(f"{segment} {pid} {f['pts']}\n"
                     for segment,pid,items in [(0,256,baseline),(1,600,expected)] for f in items)
    rows = run(chain, frames)
    assert [r[2:] for r in rows if r[0] == "video"] == [["7","256","2","0"],["7","600","2","1"]]
    assert [int(r[3]) for r in rows if r[0] == "frame"] == (
        [int(f["pkt_pos"]) for f in baseline] + [path.stat().st_size + int(f["pkt_pos"]) for f in expected])
    print("PASS PMT remap PID 256 to 600, 100 exact frame positions across repeated presentation times")
    data = path.read_bytes()
    packets = [data[i:i+188] for i in range(0,len(data),188)]
    def video(p):
        return int.from_bytes(p[1:3], "big") & 8191 == 256
    drop = next(i for i in range(len(packets)//2, len(packets)-1)
                if video(packets[i]) and video(packets[i+1]) and not packets[i][1]&64
                and not packets[i][3]&32 and not packets[i+1][1]&64)
    damaged = Path(tmp)/"loss.ts"
    damaged.write_bytes(b"".join(packets[:drop]+packets[drop+1:]))
    rows = run(damaged)
    transitions = [r for r in rows if r[0] == "video"]
    assert len(transitions) == 2 and transitions[1][1:] == [str(drop*188), "7","256","2","1"]
    assert {r[1] for r in rows if r[0] == "pes"} == {"0","1"}
    print(f"PASS video continuity loss split the PES segment at byte {drop*188}")
