"""Bounded Annex B evidence linked to resolved presentation anchors, without payloads."""
from collections import Counter
import json
from pathlib import Path
import runpy
import subprocess
from threading import Timer

DigitalReport = runpy.run_path(str(Path(__file__).with_name("digital_report.py")))["DigitalReport"]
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


def _screen(line, anchors, changes):
    _, index, service, *cells = line[:-1].decode("utf-8").split("\t")
    i, channel = int(index), int(service)
    if (i not in anchors or not 1 <= channel <= 4 or len(cells) % 4
            or (changes and changes[-1][:2] >= [i, channel])):
        raise ValueError("Invalid caption timing or service")
    runs = []
    end = 0
    for j in range(0, len(cells), 4):
        row, col, style = map(int, cells[j:j+3])
        text = cells[j+3]
        if (not 0 <= row < 15 or not 0 <= col < 32 or not 0 <= style <= 15
                or not text or col + len(text) > 32 or not text.isprintable() or row*32 + col < end):
            raise ValueError("Invalid caption screen")
        runs.append([row, col, style, text])
        end = row*32 + col + len(text)
    return [i, channel, runs]


def _parse(stream, deck, codec, pes_map, budget, *, captions=False):
    remaining = min(budget, MAX_JSON) - 2  # opening and closing brackets
    if remaining < 0:
        raise ValueError(LIMIT)
    anchors = _anchors(deck["frames"])
    if captions:
        # Budget the optional field and its complete text in the same JSON limit.
        track = {"format": "cea608/1", "changes": [], "parity_errors": 0, "unresolved": 0}
        remaining -= len(b',"captions":') + len(json.dumps(track, separators=(",", ":")))
        changes = track["changes"]
        resolved = set(anchors.values())
        digital = DigitalReport(resolved)
        remaining -= digital.overhead
        started = finished = False
    rows = []
    last, messages = -1, 0
    for line in iter(lambda: stream.readline(16384 if captions else 512), b""):
        if not line.endswith(b"\n"):
            raise ValueError("Oversized or incomplete SEI row")
        if captions:
            if finished:
                raise ValueError("Unexpected data after caption report")
            if line.startswith(b"dtv_"):
                started = True
                remaining -= digital.consume(line, stream)
                if remaining < 0:
                    raise ValueError(LIMIT)
                continue
            if line.startswith(b"screen\t"):
                if digital.done:
                    raise ValueError("Unexpected screen after digital summary")
                screen = _screen(line, resolved, changes)
                remaining -= len(json.dumps(screen, separators=(",", ":"))) + bool(changes)
                if remaining < 0:
                    raise ValueError(LIMIT)
                changes.append(screen)
                continue
            if line.startswith(b"caption_status\t"):
                _, errors, unresolved = line[:-1].split(b"\t")
                for name, value in (("parity_errors", errors), ("unresolved", unresolved)):
                    count = int(value)
                    if not 0 <= count <= 4096*31*(2 if name == "parity_errors" else 1):
                        raise ValueError("Invalid caption counters")
                    remaining -= len(str(count)) - 1
                    track[name] = count
                if remaining < 0:
                    raise ValueError(LIMIT)
                finished = True
                continue
            if started or changes or len(line) > 512:
                raise ValueError("Invalid SEI row in caption mode")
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
    if captions:
        if not finished or not digital.done:
            raise ValueError("Incomplete caption report")
        deck["captions"] = track
        deck["digital"] = digital.data
    return rows


def sei_report(path, deck, codec, pes_map, budget, *, binary=BINARY, captions=False):
    """Use the same single local recording, selected program and PID as the timeline."""
    command = [binary, path, str(deck["program"]), str(deck["pid"])]
    if captions:
        command.append("--captions")
    with subprocess.Popen(command, stdin=subprocess.PIPE if captions else subprocess.DEVNULL,
                          stdout=subprocess.PIPE) as reader:
        timeout = Timer(30, reader.kill)
        timeout.start()
        try:
            if captions:
                # The reader consumes the display map before it starts to write.
                for (packet, raw), i in _anchors(deck["frames"]).items():
                    reader.stdin.write(f"{i} {packet} {raw}\n".encode("ascii"))
                reader.stdin.close()
            rows = _parse(reader.stdout, deck, codec, pes_map, budget, captions=captions)
            if reader.wait() != 0:
                raise ValueError("Native SEI reader failed or timed out")
            return rows
        finally:
            timeout.cancel()
            if reader.poll() is None:
                reader.kill()
