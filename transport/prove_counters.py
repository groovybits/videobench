"""Run with Python 3, the reader binary and a directory of generated TS fixtures."""
import argparse
from collections import Counter
import json
from pathlib import Path
import runpy
import subprocess
import tempfile

read = runpy.run_path(str(Path(__file__).parent / "examples" / "transport_counters.py"))["transport_counters"]


def pid(packet):
    return int.from_bytes(packet[1:3], "big") & 8191


def check(source, number, binary):
    data = source.read_bytes()
    packets = [data[i:i + 188] for i in range(0, len(data), 188)]
    raw = []
    for i, p in enumerate(packets):
        if p[3] & 32 and p[4] >= 7 and p[5] & 16:
            ticks = (int.from_bytes(p[6:11], "big") >> 7) * 300 + (int.from_bytes(p[10:12], "big") & 511)
            raw.append([i, pid(p), ticks])
    first = read(source, number, binary=binary)
    assert first["window"] is None and not first["rates"]
    assert first["pcr"] == raw
    assert {r[0]: r[1] for r in first["pids"]} == Counter(map(pid, packets))
    assert {r[0]: r[3] for r in first["pids"] if r[3]} == Counter(r[1] for r in raw)
    chosen = read(source, number, binary=binary, known_continuous=True)
    for key in ("events", "pids", "tables", "pcr"):
        assert first[key] == chosen[key]
    clock, start, end, elapsed = chosen["window"]
    assert [r for r in chosen["tables"] if r[2] == number][-1][4] == clock
    ticks = {i: value for i, stream, value in raw if stream == clock}
    assert elapsed == ticks[end] - ticks[start]
    assert {row[0]: row[1] for row in chosen["rates"]} == Counter(map(pid, packets[start + 1:end + 1]))
    bps = sum(row[2] for row in chosen["rates"])
    assert bps == ((end - start) * 188 * 8 * 27000000 + elapsed // 2) // elapsed
    print(f"PASS {source.name} program {number}: {len(packets)} packets, {len(raw)} PCRs, "
          f"{len(chosen['events'])} events, ({start}, {end}] at {bps} bit/s only with opt-in")
    return chosen


def main(binary, fixtures):
    a = fixtures/"a.ts"
    clean = check(a, 7, binary)
    for name, number in (("b", 9), ("trimmed", 9), ("unrelated", 1)):
        check(fixtures/(name + ".ts"), number, binary)

    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)/"damage.ts"
        data = bytearray(a.read_bytes())
        clocks = [n for n, _, _ in clean["pcr"]]
        pat = next(i for i in range(clocks[7] + 1, len(data)//188) if pid(data[i*188:i*188+188]) == 0)
        # The generated fixture has a payload packet immediately after clock 5.
        drop = clocks[5] + 1
        for index, byte, mask in [(clocks[3], 5, 128), (clocks[5], 10, 2), (pat, 1, 128)]:
            data[index * 188 + byte] ^= mask
        del data[drop * 188:(drop + 1) * 188]
        path.write_bytes(data)
        damaged = check(path, 7, binary)
        assert damaged["events"] == [[clocks[3], 256, "discontinuity", 1], [clocks[5], 256, "invalid_pcr", 1],
                                     [drop, 256, "cc", 1], [pat - 1, 0, "tei", 1]]
        assert damaged["tables"][1] == [pat - 1, "Invalidated", None, None, None, None, None]
        assert damaged["window"][1] >= damaged["tables"][-1][0] > pat - 1
        assert sum(row[2] for row in damaged["pids"]) == sum(row[4] for row in damaged["pids"]) == 1
        compact = len(json.dumps(damaged, separators=(",", ":")))
        assert read(path, 7, binary=binary, known_continuous=True, budget=compact) == damaged
        for options, message in (({"known_continuous": True, "budget": compact - 1}, "Too many transport events"),
                                 ({"known_continuous": "yes"}, "boolean")):
            try:
                read(path, 7, binary=binary, **options)
            except ValueError as e:
                assert message in str(e)
            else:
                raise AssertionError(message)
        print("PASS table invalidation and recovery, exact compact JSON budget, strict boolean opt-in")

        two = Path(tmp)/"two.ts"
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", a, "-map", "0:v", "-map", "0:a",
                        "-map", "0:v", "-map", "0:a", "-c", "copy", "-program", "program_num=7:st=0:st=1",
                        "-program", "program_num=9:st=2:st=3", "-mpegts_start_pid", "500", "-muxrate", "2400000",
                        "-f", "mpegts", two], check=True)
        for number, clock in ((7, 500), (9, 502)):
            report = check(two, number, binary)
            assert report["window"][0] == clock and sum(r[2] for r in report["rates"]) == 2400000
            assert [row[2] for row in report["tables"]] == [number]


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("binary", type=Path)
    cli.add_argument("fixtures", type=Path)
    args = cli.parse_args()
    main(args.binary, args.fixtures)
