"""Compare selected services in two short MPEG-TS recordings. See COMPARE.md."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from threading import Timer

transport_counters = runpy.run_path(str(Path(__file__).with_name("transport_counters.py")))["transport_counters"]
sei_report = runpy.run_path(str(Path(__file__).with_name("sei_report.py")))["sei_report"]
STREAM_TYPES = {"mpeg2video": 0x02, "h264": 0x1b, "hevc": 0x24}
TIMELINE = Path(__file__).resolve().parents[1] / "target/debug/examples/timeline"
FIELDS = ("frame", "pid", "frame_pts", "packet", "byte", "pes_pts", "pes_dts", "anchor")
HEADER = ["relation"] + [f"{side}_{name}" for side in ("a", "b") for name in FIELDS]
ABSENT = ["-"] * len(FIELDS)
MAX_FRAMES = 4096
MAX_BYTES = 256 * 1024 * 1024
MAX_JSON = 2 * 1024 * 1024


def read_streams(path, selector, entries):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", "mpegts",
        "-select_streams", selector, "-show_entries", entries,
        "-of", "json", path], timeout=30))


def select_video(path, side, program=None, pid=None):
    # Match FrameAlign's p:PROGRAM:V:ORDINAL, including the exclusion of cover art.
    # Resolve a PID within its own PMT before decoding any display timestamps.
    programs = read_streams(path, "V", "program=program_id:stream=id")["programs"]
    if program is None and len(programs) != 1:
        choices = ", ".join(str(p["program_id"]) for p in programs if p.get("streams"))
        raise ValueError(f"choose --{side}-program from the video services ({choices or 'none found'})")
    chosen = [p for p in programs if program is None or p["program_id"] == program]
    if len(chosen) != 1 or not 1 <= chosen[0]["program_id"] <= 65535:
        raise ValueError(f"no unique {side} program {program}")
    program = chosen[0]["program_id"]
    pids = [int(s["id"], 0) for s in chosen[0].get("streams", [])]
    if not pids:
        raise ValueError(f"{side} program {program} has no video")
    if pid is None and len(pids) == 1:
        pid = pids[0]
    if pids.count(pid) != 1 or not 1 <= pid <= 8190:
        raise ValueError(f"select --{side}-pid from program {program} video PIDs {pids}")
    return program, pid, pids.index(pid)


def probe(path, *, with_codec=False, selection=None):
    program, pid, ordinal = selection or select_video(path, "left")
    # Never request packet positions, DTS or inferred best-effort timestamps here.
    data = read_streams(path, f"p:{program}:V:{ordinal}", "stream=id,codec_name,time_base:frame=pts")
    if len(data["streams"]) != 1 or int(data["streams"][0]["id"], 0) != pid:
        raise ValueError("selected program and video PID changed during decode")
    stream = data["streams"][0]
    codec = stream.get("codec_name")
    if codec not in STREAM_TYPES or stream["time_base"] != "1/90000":
        raise ValueError("expected MPEG-2, AVC or HEVC video with 90 kHz presentation times")
    times = [f.get("pts", "-") for f in data.get("frames", [])]
    return (program, pid, times, codec) if with_codec else (program, pid, times)


def locate(path, program, pid, timestamps, codec="mpeg2video", *, pes_map=None):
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
    if selection != [[str(program), str(pid), str(STREAM_TYPES[codec]), "0"]]:
        raise ValueError("expected one uninterrupted PMT video selection matching the decoded codec")
    if pes_map is not None and codec != "mpeg2video":
        pes_map.update((int(k), None if row[2] == "-" else int(row[2])) for k, row in pes.items())
    return [[i, pid, pts, *anchors[i]] for i, pts in enumerate(timestamps)]


def pair_ids(report, a, b):
    if report["format"] != "framealign/1" or (report["left_count"], report["right_count"]) != (len(a), len(b)):
        raise ValueError("FrameAlign and FFprobe must describe the same decoded frames")
    previous_a = previous_b = -1
    pairs = []
    for i, j, _distance in report["pairs"]:
        if (type(i) is not int or type(j) is not int or
                not (previous_a < i < len(a) and previous_b < j < len(b))):
            raise ValueError("expected strictly increasing, in-range frame IDs")
        previous_a, previous_b = i, j
        pairs.append([i, j])
    return pairs


def rows(report, a, b):
    used_a, used_b = set(), set()
    for i, j in pair_ids(report, a, b):
        used_a.add(i)
        used_b.add(j)
        kind = "paired" if a[i][-1] == b[j][-1] == "Packet" else "paired_unresolved"
        yield [kind, *a[i], *b[j]]
    for name, deck, used in (("a", a, used_a), ("b", b, used_b)):
        for i, frame in enumerate(deck):
            if i not in used:
                kind = "unpaired_" + name + ("_unresolved" if frame[-1] != "Packet" else "")
                yield [kind, *(frame + ABSENT if name == "a" else ABSENT + frame)]


def signature(path):
    st = path.stat()
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def digest(path, size):
    # Hash the exact original bytes in bounded chunks, including null packets.
    if not 0 < size <= MAX_BYTES:
        raise ValueError("expected a non-empty file up to 256 MiB")
    h = hashlib.sha256()
    with path.open("rb") as source:
        remaining = size
        while remaining:
            chunk = source.read(min(remaining, 1024 * 1024))
            if not chunk:
                raise ValueError("recording truncated while hashing")
            h.update(chunk)
            remaining -= len(chunk)
        if source.read(1):
            raise ValueError("recording grew while hashing")
    return h.hexdigest()


def console_frame(frame):
    _, _, *numbers, reason = frame
    if reason not in ("Packet", "MissingFramePts", "NoPes", "Ambiguous"):
        raise ValueError("unknown timestamp anchor")
    values = [None if v == "-" else int(v) for v in numbers]
    if any(v is not None and abs(v) >= 2**53 for v in values):
        raise ValueError("timestamp exceeds safe console precision")
    return [*values, reason]


def encode_report(decks, pairs):
    report = {"format": "videobench.transport/1", "decks": decks, "pairs": pairs}
    encoded = (json.dumps(report, separators=(",", ":"), allow_nan=False) + "\n").encode("ascii")
    if len(encoded) > MAX_JSON:
        raise ValueError("console report exceeds 2 MiB")
    return encoded


def whole_packets(path, size, folder, side):
    tail = size % 188
    if not tail:
        return path
    if not 188 <= size <= MAX_BYTES:
        raise ValueError("partial recordings require at least one packet and at most 256 MiB")
    # Preserve every original byte offset. Never resynchronize or pad damaged input.
    prefix = folder / f"{side}-packets.ts"
    with path.open("rb") as source, prefix.open("xb") as output:
        remaining = size - tail
        while remaining:
            chunk = source.read(min(remaining, 1024 * 1024))
            if not chunk:
                raise ValueError("recording truncated while copying packets")
            output.write(chunk)
            remaining -= len(chunk)
        fragment = source.read(tail + 1)
        if len(fragment) != tail or fragment[0] != 0x47:
            raise ValueError(f"{side} recording has invalid trailing data")
    print(f"{side}: excluded {tail} trailing bytes from an incomplete TS packet", file=sys.stderr)
    return prefix


def selected_copy(path, stream, folder, side):
    # Isolate only the decoder input. Other services can start mid-GOP, causing
    # decode errors even when their pictures are never requested by FrameAlign.
    program, pid, timestamps, codec = stream
    if not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("selected recordings must be at most 256 MiB")
    selected = folder / f"{side}-video.ts"
    command = ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
               "-copyts", "-f", "mpegts", "-i", path, "-map", f"0:i:{pid}", "-c", "copy",
               "-mpegts_service_id", str(program), "-mpegts_copyts", "1", "-muxdelay", "0",
               "-f", "mpegts", "pipe:1"]
    with selected.open("xb") as output, subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
        timer = Timer(60, proc.kill)
        timer.start()
        try:
            while chunk := proc.stdout.read(1024 * 1024):
                if output.tell() + len(chunk) > MAX_BYTES:
                    raise ValueError("selected video exceeds 256 MiB")
                output.write(chunk)
            if proc.wait():
                raise ValueError(f"could not copy {side} video PID {pid}")
        finally:
            timer.cancel()
            if proc.poll() is None:
                proc.kill()
    copied_program, _, copied_times, copied_codec = probe(selected, with_codec=True)
    if (copied_program, copied_times, copied_codec) != (program, timestamps, codec):
        raise ValueError(f"{side} video copy changed the service, display timestamps or codec")
    return selected


def compare(left, right, console=False, known_continuous=False, captions=False, *,
            left_program=None, right_program=None, left_pid=None, right_pid=None):
    paths = [p.resolve(strict=True) for p in (left, right)]
    if any(not p.is_file() for p in paths):
        raise ValueError("expected two local recordings")
    start = list(map(signature, paths))
    # macOS can change ctime while indexing a new recording. For short
    # originals, verify the bytes directly instead of rejecting metadata alone.
    choices = [(left_program, left_pid), (right_program, right_pid)]
    verify = (console or any(stat[2] % 188 for stat in start)
              or any(value is not None for choice in choices for value in choice)
              or all(0 < stat[2] <= MAX_BYTES for stat in start))
    hashes = [digest(path, stat[2]) for path, stat in zip(paths, start)] if verify else None
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        packets = [whole_packets(path, stat[2], folder, side)
                   for path, stat, side in zip(paths, start, ("left", "right"))]
        result = compare_packets(packets, choices, folder, start, hashes, console, known_continuous, captions)
    if verify and hashes != [digest(path, stat[2]) for path, stat in zip(paths, start)]:
        raise ValueError("recording contents changed during analysis")
    end = list(map(signature, paths))
    if any((before[:4] != after[:4] if verify else before != after)
           for before, after in zip(start, end)):
        raise ValueError("recording changed during analysis")
    return result


def compare_packets(paths, choices, folder, start, hashes, console, known_continuous, captions):
    sides = ("left", "right")
    selections = [select_video(path, side, *choice)
                  for path, side, choice in zip(paths, sides, choices)]
    streams = [probe(path, with_codec=True, selection=sel) for path, sel in zip(paths, selections)]
    if captions and (not console or any(codec not in ("h264", "hevc") for *_, codec in streams)):
        raise ValueError("Caption text needs --json and AVC or HEVC on both decks")
    if console and any(not 1 <= len(times) <= MAX_FRAMES for _, _, times, _ in streams):
        raise ValueError("expected 1 to 4096 displayed pictures per deck")
    pes_maps = [{} for _ in paths]
    decks = [locate(path, *stream, pes_map=mapping if console else None)
             for path, stream, mapping in zip(paths, streams, pes_maps)]
    flags, inputs = [], []
    for path, side, choice, stream, (program, _, ordinal) in zip(paths, sides, choices, streams, selections):
        if choice != (None, None):
            path = selected_copy(path, stream, folder, side)
            ordinal = 0
        inputs.append(path)
        flags.extend([f"--{side}-program", str(program), f"--{side}-video", str(ordinal)])
    job = subprocess.run(["framealign", "--sadd", *flags, "--", *inputs], stdout=subprocess.PIPE,
                         stdin=subprocess.DEVNULL, timeout=60)
    if job.returncode not in (0, 2):
        job.check_returncode()
    report = json.loads(job.stdout)
    count = len(report["pairs"])
    expected = "unresolved" if not count else "complete" if count == len(decks[0]) == len(decks[1]) else "partial"
    if (report["matched_count"] != count or job.returncode != (0 if count else 2)
            or report["status"] != expected):
        raise ValueError("inconsistent FrameAlign result")
    if console:
        output = []
        for path, stat, expected_hash, (program, pid, _, _), deck in zip(paths, start, hashes, streams, decks):
            output.append({"sha256": expected_hash, "bytes": stat[2], "program": program,
                           "pid": pid, "frames": [console_frame(f) for f in deck]})
            if stat[2] % 188:
                output[-1]["tail_bytes"] = stat[2] % 188
        pairs = pair_ids(report, *decks)
        for path, deck, stream, mapping in zip(paths, output, streams, pes_maps):
            remaining = MAX_JSON - len(encode_report(output, pairs)) - len(b',"transport":')
            deck["transport"] = transport_counters(path, deck["program"], budget=remaining,
                                                    known_continuous=known_continuous)
            codec = stream[3]
            if codec != "mpeg2video":
                remaining = MAX_JSON - len(encode_report(output, pairs)) - len(b',"sei":')
                deck["sei"] = sei_report(path, deck, codec, mapping, remaining, captions=captions)
        # These observations are computed only after the immutable video
        # pair map exists. Neither track timestamps nor table errors can
        # create, remove or renumber a comparison.
        for key, module in (("audio", "tracks"), ("tables_detail", "table_checks")):
            reader = runpy.run_path(str(Path(__file__).with_name(module + ".py")))[module]
            for path, deck in zip(paths, output):
                remaining = MAX_JSON - len(encode_report(output, pairs)) - len(key) - 4
                deck[key] = reader(path, deck["program"], remaining)
        result = encode_report(output, pairs)
    else:
        result = list(rows(report, *decks))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--cues", action="store_true", help="summarize recorded splice events by ID in JSON")
    mode.add_argument("--json", action="store_true", help="write a bounded console report instead of TSV")
    parser.add_argument("--captions", action="store_true",
                        help="include decoded CEA-608 and supported CEA-708 text in --json for local AVC or HEVC recordings")
    parser.add_argument("--known-continuous", action="store_true",
                        help="confirm continuity of both recordings to estimate rates in JSON")
    for side in ("left", "right"):
        parser.add_argument(f"--{side}-program", type=int, help="program number, required for an MPTS")
        parser.add_argument(f"--{side}-pid", type=lambda s: int(s, 0),
                            help="video PID (decimal or 0x hex), required for multiple videos in a program")
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    if args.captions and not args.json:
        parser.error("--captions needs --json")
    if args.known_continuous and not args.json:
        parser.error("--known-continuous needs --json")
    try:
        result = compare(args.reference, args.candidate, console=args.json or args.cues,
                         known_continuous=args.known_continuous, captions=args.captions,
                         left_program=args.left_program, right_program=args.right_program,
                         left_pid=args.left_pid, right_pid=args.right_pid)
    except ValueError as exc:
        parser.error(str(exc))
    if args.cues:
        compare_cues = runpy.run_path(str(Path(__file__).with_name("cue_diff.py")))["compare_cues"]
        summary = json.dumps(compare_cues(json.loads(result)), separators=(",", ":"))
        if len(summary) + 1 > MAX_JSON:
            raise ValueError("cue summary exceeds 2 MiB")
        print(summary)
    elif args.json:
        sys.stdout.buffer.write(result)
    else:
        writer = csv.writer(sys.stdout, delimiter="\t", lineterminator="\n")
        writer.writerow(HEADER)
        writer.writerows(result)
