#!/usr/bin/env python3
"""Generate two-program MPEG-TS controls and corrupt individual PSI/SI sections."""
import argparse
import json
from pathlib import Path
import runpy
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
read = runpy.run_path(str(ROOT / "examples/table_checks.py"))["table_checks"]
# The bitwise generator is independent of the table-driven reader.
section = runpy.run_path(str(ROOT / "prove_cues.py"))["section"]
BUDGET = 2*1024**2


def packet(pid, cc, data, start=True):
    assert 1 <= len(data) <= 184
    head = bytes((0x47, pid >> 8 | (0x40 if start else 0), pid & 255))
    pad = 184-len(data)
    if not pad:
        return head + bytes((0x10 | cc,)) + data
    return head + bytes((0x30 | cc, pad-1)) + bytes(pad-1) + data


def corrupt(data):
    return data[:-1] + bytes([data[-1] ^ 1])


def controls(folder):
    pat = section(b"\0\xb0\0\0\x01\xc1\0\0\0\x07\xf0\0\0\x0b\xf0\x01")
    pmt = section(b"\x02\xb0\0\0\x07\xc1\0\0\xe1\0\xf0\0\x02\xe1\0\xf0\0")
    other = section(b"\x02\xb0\0\0\x0b\xc1\0\0\xe1\x01\xf0\0")
    sdt = section(b"\x42\xf0\0\0\x01\xc1\0\0\0\x01\xff\0\x07\xfc\x80\0")
    sdt_other = section(b"\x46" + sdt[1:-4])
    bat = section(b"\x4a" + sdt[1:-4])
    future = section(pat[:5] + b"\xc2" + pat[6:11] + b"\x01" + pat[12:-4])
    moved = section(future[:5] + b"\xc3" + future[6:-4])
    wrong = section(b"\x7f" + pmt[1:-4])
    short = section(sdt[:-5] + b"\x01")
    path = folder / "sections.ts"

    # After a bad PAT, the next PMT must still be associated with the last
    # known-good table. Neither BAT nor a future version changes that state.
    path.write_bytes(b"".join([
        packet(0, 14, b"\0" + pat[:2]),
        packet(17, 0, b"\0" + bat + sdt + sdt_other),
        packet(0, 15, bytes([len(pat)-2]) + pat[2:] + pat),
        packet(4097, 0, b"\0" + other),
        packet(4096, 0, b"\0" + pmt),
        packet(0, 0, b"\0" + corrupt(moved)),
        packet(0, 1, b"\0" + future),
        packet(4096, 1, b"\0" + corrupt(pmt)),
        packet(4096, 2, b"\0" + wrong),
        packet(0, 2, b"\0" + moved),
        packet(4096, 3, b"\0" + pmt),
        packet(4097, 1, b"\0" + pmt[:5]),
        packet(4097, 2, pmt[5:], False),
        packet(17, 1, b"\0" + corrupt(sdt) + short),
        packet(0, 3, b"\0" + pat[:6]),
        packet(0, 5, pat[6:], False),
        packet(17, 2, b"\0" + sdt[:4]),
        packet(0, 6, b"\0" + pat),
        packet(0, 6, b"\0" + pat),  # duplicate TS packet without a new section
        packet(4096, 3, b"\xff"),   # pointer outside the packet
        packet(4096, 4, b"\0\x02\xbf\xff"),
    ]))
    expected = [
        [1, 1, 17, 66, 0, "ok", [7]], [1, 1, 17, 70, 0, "ok", [7]],
        [0, 2, 0, 0, 0, "ok", [7, 11]], [2, 2, 0, 0, 0, "ok", [7, 11]],
        [4, 4, 4096, 2, 0, "ok", [7]], [5, 5, 0, 0, None, "crc", []],
        [7, 7, 4096, 2, None, "crc", []], [8, 8, 4096, 127, None, "invalid", []],
        [9, 9, 0, 0, 1, "ok", [7, 11]], [11, 12, 4097, 2, 0, "ok", [7]],
        [13, 13, 17, 66, None, "crc", []], [13, 13, 17, 66, None, "invalid", []],
        [14, 15, 0, 0, None, "continuity", []], [16, 16, 17, 66, None, "incomplete", []],
        [17, 17, 0, 0, 0, "ok", [7, 11]], [19, 19, 4096, None, None, "invalid", []],
        [20, 20, 4096, 2, None, "invalid", []],
    ]
    observed = read(path, 7, BUDGET)
    assert observed == expected, observed
    size = len(json.dumps(expected, separators=(",", ":")))
    assert read(path, 7, size) == expected
    try:
        read(path, 7, size-1)
    except ValueError as error:
        assert "2 MiB" in str(error)
    else:
        raise AssertionError("Over-budget table observations accepted")
    print("PASS 17 exact section rows, split headers, pointer, CRC, continuity, EOF, PMT move and JSON budget")


def recording(folder):
    path = folder / "programs.ts"
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-n", "-f", "lavfi", "-i",
        "testsrc2=size=160x96:rate=25:duration=1", "-map", "0:v", "-map", "0:v",
        "-c:v", "mpeg2video", "-threads", "1", "-program", "program_num=7:st=0",
        "-program", "program_num=11:st=1", "-mpegts_pmt_start_pid", "4096",
        "-f", "mpegts", path], check=True, timeout=20)
    programs = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "program=program_id,pmt_pid",
        "-of", "json", path], timeout=15))["programs"]
    mapping = {p["program_id"]: p["pmt_pid"] for p in programs}
    assert mapping == {7: 4096, 11: 4097}
    for number, pid in mapping.items():
        rows = read(path, number, BUDGET)
        assert all(a <= b and s == "ok" and v == 0 for a, b, _, _, v, s, _ in rows)
        assert {(p, t, tuple(services)) for _, _, p, t, _, _, services in rows} == {
            (0, 0, (7, 11)), (17, 66, (7, 11)), (pid, 2, (number,))}
        assert sum(row[2] == pid for row in rows) >= 2
        print("PASS program", number, "PMT PID", pid, len(rows), "sections with FFprobe program map")


def prove(directory):
    controls(directory)
    recording(directory)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Enable Python assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--save", type=Path, help="Keep generated controls in a new directory")
    args = parser.parse_args()
    if args.save:
        args.save.mkdir(parents=True)
        prove(args.save.resolve())
    else:
        with tempfile.TemporaryDirectory() as tmp:
            prove(Path(tmp))
