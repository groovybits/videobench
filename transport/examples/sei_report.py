"""Bounded Annex B evidence linked to resolved presentation anchors, without payloads."""
from collections import Counter
import json
from pathlib import Path
import subprocess
from threading import Timer

BINARY = Path(__file__).resolve().parents[1] / "target/debug/examples/sei"
LIMIT = "SEI observations exceed the 2 MiB report budget. Choose a shorter recording."
MAX_JSON = 2 * 1024**2
WRAP = 1 << 33
NALS = {"h264": {"Avc"}, "hevc": {"HevcPrefix", "HevcSuffix"}}
KINDS = {"RegisteredT35", "Unregistered", "Cea608", "Cea708", "CeaMixed", "Hdr10Plus",
         "MasteringDisplay", "ContentLight", "AlternativeTransfer", "Other"}


def _anchors(frames):
    # A PES can cover multiple pictures. Only report the display index resolved
    # to its original PES by the Rust timestamp join, never by decode order.
    counts = Counter(row[0] % WRAP for row in frames if row[0] is not None)
    return {(pkt, raw): i for i, (pts, pkt, _, raw, _, reason) in enumerate(frames)
            if reason == "Packet" and pts is not None and raw == pts % WRAP and counts[raw] == 1}


def _parse(stream, deck, codec, pes_map, budget):
    remaining = min(budget, MAX_JSON) - 2  # opening and closing brackets
    if remaining < 0:
        raise ValueError(LIMIT)
    anchors = _anchors(deck["frames"])
    rows = []
    last, messages = -1, 0
    for line in iter(lambda: stream.readline(512), b""):
        if not line.endswith(b"\n"):
            raise ValueError("Oversized or incomplete SEI row")
        tag, n, offset, program, pid, segment, pes, pts, nal, ty, size, kind = (
            line.decode("ascii").rstrip("\n").split("\t"))
        n, offset, pes, ty, size = map(int, (n, offset, pes, ty, size))
        raw = None if pts == "-" else int(pts)
        messages = messages + 1 if offset == last else 1
        if (tag != "sei" or int(program) != deck["program"] or int(pid) != deck["pid"]
                or segment != "0" or nal not in NALS[codec] or kind not in KINDS
                or not 0 <= pes <= n == offset // 188 or offset % 188 < 4
                or not last <= offset < deck["bytes"] or messages > 256
                or not 0 <= ty < 1 << 24 or not 0 <= size <= 65536
                or (raw is not None and not 0 <= raw < WRAP)
                or pes not in pes_map or raw != pes_map[pes]):
            raise ValueError("Invalid SEI location, selection or PES timing")
        last = offset
        row = [anchors.get((pes, raw)), n, offset, pes, raw, nal, ty, size, kind]
        remaining -= len(json.dumps(row, separators=(",", ":"))) + bool(rows)
        if remaining < 0:
            raise ValueError(LIMIT)
        rows.append(row)
    return rows


def sei_report(path, deck, codec, pes_map, budget, *, binary=BINARY):
    """Use the same single local recording, selected program and PID as the timeline."""
    command = [binary, path, str(deck["program"]), str(deck["pid"])]
    with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE) as reader:
        timeout = Timer(30, reader.kill)
        timeout.start()
        try:
            rows = _parse(reader.stdout, deck, codec, pes_map, budget)
            if reader.wait() != 0:
                raise ValueError("Native SEI reader failed or timed out")
            return rows
        finally:
            timeout.cancel()
            if reader.poll() is None:
                reader.kill()
