"""Local audio PES anchors for recorded TS comparisons. No sample interpolation."""
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
from threading import Timer

MAX_JSON = 2 * 1024**2
LIMIT = "Too many audio observations for the 2 MiB report. Choose a shorter recording."
WRAP = 1 << 33


def _timestamp(data, prefix):
    a, b, c, d, e = data
    if a >> 4 != prefix or not (a & c & e & 1):
        return None
    return ((a & 14) << 29) | (b << 22) | ((c & 254) << 14) | (d << 7) | (e >> 1)


def _pts(packet, pid):
    # Require an intact MPEG-2 PES clock header in the identified TS packet.
    # A positioned codec packet can still have an inferred FFprobe timestamp.
    if (len(packet) != 188 or packet[0] != 0x47 or packet[1] & 0xc0 != 0x40
            or ((packet[1] & 31) << 8 | packet[2]) != pid or packet[3] & 0xd0 != 0x10):
        return None
    offset = 5 + packet[4] if packet[3] & 32 else 4
    pes = packet[offset:]
    if (len(pes) < 14 or pes[:3] != b"\x00\x00\x01"
            or not (0xc0 <= pes[3] <= 0xdf or pes[3] in (0xbd, 0xfd))
            or pes[6] & 0xf0 != 0x80 or not pes[7] & 0x80):
        return None
    length = int.from_bytes(pes[4:6], "big")
    dts = bool(pes[7] & 0x40)
    if length < 3 + pes[8] or pes[8] < (10 if dts else 5) or 9 + pes[8] > len(pes):
        return None
    if dts and _timestamp(pes[14:19], 1) is None:
        return None
    return _timestamp(pes[9:14], 3 if dts else 2)


def _number(value, high):
    try:
        n = int(value)
    except (ValueError, TypeError):
        return None
    return n if 1 <= n <= high else None


def _anchors(rows, source, size, streams):
    positions, times = Counter(), Counter()
    candidates = []
    positioned = 0
    for line in iter(lambda: rows.readline(512), b""):
        if not line.endswith(b"\n"):
            raise ValueError("Incomplete audio packet row")
        if not line.startswith(b"packet|"):
            continue
        fields = dict(item.split(b"=", 1) for item in line.strip().split(b"|") if b"=" in item)
        track = streams.get(int(fields[b"stream_index"]))
        pos = fields.get(b"pos", b"N/A")
        if track is None or pos == b"N/A":
            continue
        offset = int(pos)
        if offset < 0 or offset % 188 or offset + 188 > size:
            continue
        positioned += 1
        if positioned > 131072:
            raise ValueError(LIMIT)
        positions[offset] += 1
        source.seek(offset)
        pts = _pts(source.read(188), track[0])
        if pts is None:
            continue
        key = track[0], pts
        times[key] += 1
        probe = fields.get(b"pts", b"N/A")
        if probe != b"N/A" and int(probe) % WRAP == pts:
            candidates.append((offset, key, track))
    for offset, key, track in sorted(candidates, key=lambda item: item[0]):
        if positions[offset] == 1 and times[key] == 1:
            track[4].append([offset // 188, key[1]])


def tracks(path, program, budget):
    """Return [PID, codec, Hz, channel count, [[packet, raw 90 kHz PTS], ...]]."""
    path = Path(path).resolve(strict=True)
    size = path.stat().st_size
    if not path.is_file() or not 0 < size <= 256 * 1024**2 or size % 188:
        raise ValueError("Expected a local 188-byte MPEG-TS recording up to 256 MiB")
    if type(program) is not int or not 1 <= program <= 65535:
        raise ValueError("Invalid program number")
    if type(budget) is not int or budget < 2:
        raise ValueError(LIMIT)
    base = ["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", "mpegts",
            "-max_streams", "256", "-select_streams", f"p:{program}:a", "-show_entries"]
    info = json.loads(subprocess.check_output([
        *base, "program=program_id:stream=index,id,codec_name,time_base,sample_rate,channels",
        "-of", "json", path], stdin=subprocess.DEVNULL, timeout=30))
    selected = [p for p in info["programs"] if p["program_id"] == program]
    if len(selected) != 1:
        raise ValueError("Audio program selection changed")
    streams = {}
    seen = set()
    for track in selected[0].get("streams", []):
        index, pid = track["index"], int(track["id"], 0)
        codec = track.get("codec_name", "unknown")
        if (track.get("time_base") != "1/90000" or not 1 <= pid <= 8190
                or not re.fullmatch(r"[a-z0-9_]{1,48}", codec)
                or index in streams or pid in seen):
            raise ValueError("Ambiguous audio PID, codec or time base")
        seen.add(pid)
        streams[index] = [pid, codec, _number(track.get("sample_rate"), 768000),
                          _number(track.get("channels"), 256), []]
    if not streams:
        return []
    command = [*base, "packet=stream_index,pts,pos:packet_side_data=", "-of", "compact", path]
    with path.open("rb") as source, subprocess.Popen(
            command, stdout=subprocess.PIPE, stdin=subprocess.DEVNULL) as proc:
        timeout = Timer(30, proc.kill)
        timeout.start()
        try:
            _anchors(proc.stdout, source, size, streams)
            if proc.wait():
                raise ValueError("Audio packet inspection failed or timed out")
        finally:
            timeout.cancel()
            if proc.poll() is None:
                proc.kill()
    result = sorted(streams.values())
    if len(json.dumps(result, separators=(",", ":"))) > min(budget, MAX_JSON):
        raise ValueError(LIMIT)
    return result
