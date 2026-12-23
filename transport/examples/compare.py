"""Compare two short, single-program MPEG-2 transport recordings. See COMPARE.md."""
import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys

TIMELINE = Path(__file__).resolve().parents[1] / "target/debug/examples/timeline"
FIELDS = ("frame", "pid", "frame_pts", "packet", "byte", "pes_pts", "pes_dts", "anchor")
HEADER = ["relation"] + [f"{side}_{name}" for side in ("a", "b") for name in FIELDS]
ABSENT = ["-"] * len(FIELDS)


def probe(path):
    # Never request packet positions, DTS or inferred best-effort timestamps here.
    data = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", "mpegts", "-select_streams", "v",
        "-show_entries", "program=program_id:stream=id,codec_name,time_base:frame=pts",
        "-of", "json", path], timeout=30))
    if len(data["streams"]) != 1 or len(data["programs"]) != 1:
        raise ValueError("expected one program with one video PID")
    stream = data["streams"][0]
    if stream["codec_name"] != "mpeg2video" or stream["time_base"] != "1/90000":
        raise ValueError("expected MPEG-2 video with 90 kHz presentation times")
    pid = int(stream["id"], 0)
    program = data["programs"][0]["program_id"]
    return program, pid, [f.get("pts", "-") for f in data["frames"]]


def locate(path, program, pid, timestamps):
    # Only the decoded, original per-deck PTS enters the Rust PES lookup.
    text = "".join(f"0 {pid} {pts}\n" for pts in timestamps)
    lines = subprocess.check_output([TIMELINE, path, str(program), str(pid)],
                                    input=text, text=True, timeout=30).splitlines()
    pes, anchors = {}, {}
    selection = []
    for line in lines:
        tag, *fields = line.split("\t")
        if tag in ("video", "inactive"):
            selection.append(fields[1:])
        elif tag == "pes":
            segment, stream, packet, offset, pts, dts = fields
            if segment != "0" or int(stream) != pid:
                raise ValueError("multiple segments need a segment-aware decoder")
            pes[packet] = [packet, offset, pts, dts, "Packet"]
        elif tag == "frame":
            frame, packet, offset = fields
            if pes[packet][1] != offset:
                raise ValueError("inconsistent PES anchor")
            anchors[int(frame)] = pes[packet]
        elif tag == "unresolved":
            frame, reason = fields
            anchors[int(frame)] = ["-", "-", "-", "-", reason]
    if selection != [[str(program), str(pid), "2", "0"]]:
        raise ValueError("expected a single uninterrupted MPEG-2 selection")
    return [[i, pid, pts, *anchors[i]] for i, pts in enumerate(timestamps)]


def rows(report, a, b):
    if report["format"] != "framealign/1" or (report["left_count"], report["right_count"]) != (len(a), len(b)):
        raise ValueError("FrameAlign and FFprobe must describe the same decoded frames")
    used_a, used_b = set(), set()
    for i, j, _distance in report["pairs"]:
        if not (0 <= i < len(a) and 0 <= j < len(b)) or i in used_a or j in used_b:
            raise ValueError("invalid or repeated frame ID")
        used_a.add(i)
        used_b.add(j)
        kind = "paired" if a[i][-1] == b[j][-1] == "Packet" else "paired_unresolved"
        yield [kind, *a[i], *b[j]]
    for name, deck, used in (("a", a, used_a), ("b", b, used_b)):
        for i, frame in enumerate(deck):
            if i not in used:
                kind = "unpaired_" + name + ("_unresolved" if frame[-1] != "Packet" else "")
                yield [kind, *(frame + ABSENT if name == "a" else ABSENT + frame)]


def compare(left, right):
    paths = [p.resolve(strict=True) for p in (left, right)]
    if any(not p.is_file() for p in paths):
        raise ValueError("expected two local recordings")
    def signature(path):
        st = path.stat()
        return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns

    start = list(map(signature, paths))
    decks = [locate(path, *probe(path)) for path in paths]
    job = subprocess.run(["framealign", "--sadd", "--", *paths], stdout=subprocess.PIPE,
                         stdin=subprocess.DEVNULL, timeout=60)
    if job.returncode not in (0, 2):
        job.check_returncode()
    report = json.loads(job.stdout)
    count = len(report["pairs"])
    expected = "unresolved" if not count else "complete" if count == len(decks[0]) == len(decks[1]) else "partial"
    if (report["matched_count"] != count or job.returncode != (0 if count else 2)
            or report["status"] != expected):
        raise ValueError("inconsistent FrameAlign result")
    if list(map(signature, paths)) != start:
        raise ValueError("recording changed during analysis")
    return list(rows(report, *decks))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    result = compare(args.reference, args.candidate)
    writer = csv.writer(sys.stdout, delimiter="\t", lineterminator="\n")
    writer.writerow(HEADER)
    writer.writerows(result)
