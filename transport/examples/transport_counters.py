"""Bounded per-deck MPEG-TS counters for the local console report."""
import json
from pathlib import Path
import subprocess
from threading import Timer

BINARY = Path(__file__).resolve().parents[1] / "target/debug/bench-transport"
MAX_JSON = 2 * 1024**2
LIMIT = "Too many transport events for the 2 MiB report. Choose a shorter recording."


def _size(value):
    return len(json.dumps(value, separators=(",", ":"), ensure_ascii=True))


def _parse(stream, program, known, budget, packets):
    result = {"pids": [], "events": [], "pcr": [], "rates": [], "window": None, "tables": [],
              "cues": [], "cue_errors": []}
    remaining = min(budget, MAX_JSON) - _size(result)

    def emit(key, row):
        nonlocal remaining
        if key not in result:
            remaining -= _size(key) + len(',:[]')
            result[key] = []
        remaining -= _size(row) + bool(result[key])  # comma after the first row
        if remaining < 0:
            raise ValueError(LIMIT)
        result[key].append(row)

    ordinal = 0
    snapshot = None
    private = set()
    clock = None
    for line in iter(lambda: stream.readline(65536), b""):
        if not line.endswith(b"\n"):
            raise ValueError("Oversized or incomplete transport reader row")
        fields = line.decode("ascii").rstrip("\n").split("\t")
        kind = fields[0]
        if kind == "pid":
            emit("pids", list(map(int, fields[1:])))
            continue
        if kind in ("clock", "previous"):
            continue
        index, offset, pid = map(int, fields[1:4])
        if not (0 <= index < packets and offset == index * 188 and 0 <= pid <= 8191):
            raise ValueError("Invalid native packet location")
        if kind in ("cc", "tei", "discontinuity", "invalid_pcr"):
            emit("events", [index, pid, kind, int(fields[4])])
        elif kind in ("cue", "cue_error"):
            number, last = map(int, fields[4:6])
            if number != program:
                continue
            if not index <= last < packets or len(fields) != (13 if kind == "cue" else 7):
                raise ValueError("Invalid SCTE-35 observation")
            row = [index, last, pid, fields[6]]
            if kind == "cue":
                row.extend(None if n == "-" else int(n) for n in fields[7:])
                emit("cues", row)
                ordinal = 0
            else:
                emit("cue_errors", row)
        elif kind == "cue_descriptor":
            number, last, position, tag = map(int, fields[4:8])
            if number != program:
                continue
            cues = result["cues"]
            if (len(fields) != 18 or not cues or position != ordinal or
                    cues[-1][:4] != [index, last, pid, "TimeSignal"]):
                raise ValueError("Invalid SCTE-35 descriptor position")
            row = [len(cues)-1, position, tag, fields[8]]
            row.extend(None if n == "-" else int(n) for n in fields[9:])
            emit("cue_descriptors", row)
            ordinal += 1
        elif kind == "pcr":
            emit("pcr", [index, pid, int(fields[4])])
        elif kind == "table":
            snapshot = index, fields[4]
            private.clear()
            clock = None
            if fields[4] == "Invalidated":
                emit("tables", [index, "Invalidated", None, None, None, None, None])
            elif fields[4] not in ("Initial", "Changed"):
                raise ValueError("Unknown program table event")
        elif kind == "program":
            if not snapshot or snapshot[0] != index or snapshot[1] == "Invalidated":
                raise ValueError("Program without a table snapshot")
            number, pmt, pcr, pat_version, pmt_version = map(int, fields[5:10])
            if number == program:
                emit("tables", [index, snapshot[1], number, pmt, pcr, pat_version, pmt_version])
                clock = pcr
                private = {int(item.split("/")[0]) for item in fields[10:] if item.endswith("/6")}
        elif kind == "carriage":
            # PMT signalling can name a PID whose payload never appears.
            # The source position belongs to the table, not the payload.
            if len(fields) != 10:
                raise ValueError("Invalid descriptor row")
            if int(fields[4]) != program:
                continue
            if (not result["tables"] or result["tables"][-1][0] != index or
                    pid not in private or not 1 <= pid <= 8190):
                raise ValueError("Descriptor without a private data stream in the selected PMT")
            signal, lang, kind_code, magazine, page = fields[5:]
            if signal in ("DVB", "VBI"):
                code, mag, num = int(kind_code), int(magazine), int(page)
                if not (len(lang) == 3 and lang.isalpha() and lang.islower() and
                        0 <= code <= 31 and 1 <= mag <= 8 and 0 <= num <= 99):
                    raise ValueError("Invalid teletext page")
                emit("carriage", [index, pid, signal, lang, code, mag, num])
            elif (signal in ("VANC", "SMPTE2038", "AncHint", "InvalidDVB", "InvalidVBI")
                  and fields[6:] == ["-"] * 4):
                emit("carriage", [index, pid, signal, None, None, None, None])
            else:
                raise ValueError("Unknown private data indication")
        elif kind == "pid_rate":
            number, measured_pid, start, ticks, count, bps = map(int, fields[4:])
            if not known or number != program:
                continue
            window = [pid, start, index, ticks]
            if pid != clock or not (0 <= start < index and 0 < ticks < 2**53):
                raise ValueError("Invalid program clock window")
            if result["window"] is None:
                remaining -= _size(window) - _size(None)
                result["window"] = window
            elif result["window"] != window:
                raise ValueError("More than one rate window for the selected program")
            emit("rates", [measured_pid, count, bps])
        else:
            raise ValueError("Unknown native transport reader row")

    if sum(row[1] for row in result["pids"]) != packets:
        raise ValueError("Incomplete native transport totals")
    if result["window"] is not None:
        _, first, last, ticks = result["window"]
        rate = ((last - first) * 188 * 8 * 27000000 + ticks // 2) // ticks
        if (sum(r[1] for r in result["rates"]) != last - first or
                sum(r[2] for r in result["rates"]) != rate):
            raise ValueError("Incomplete native transport rates")
    return result


def transport_counters(path, program, *, known_continuous=False, budget=MAX_JSON, binary=BINARY):
    """Read one original, keeping only the selected program's final rate window.

    budget is the compact JSON bytes left for this value, excluding its key.
    The enclosing export must still check the complete two-deck report.
    """
    if type(known_continuous) is not bool:
        raise ValueError("Continuity confirmation must be a boolean")
    if type(program) is not int or not 1 <= program <= 65535:
        raise ValueError("Expected a selected program number")
    if type(budget) is not int or budget <= 0:
        raise ValueError(LIMIT)
    source = Path(path).resolve(strict=True)
    size = source.stat().st_size
    if not source.is_file() or not 0 < size <= 256 * 1024**2 or size % 188:
        raise ValueError("Expected a local 188-byte TS recording up to 256 MiB")
    command = [binary, *(["--known-continuous"] if known_continuous else []), source]
    with subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE) as reader:
        timeout = Timer(30, reader.kill)
        timeout.start()
        try:
            result = _parse(reader.stdout, program, known_continuous, budget, size // 188)
            if reader.wait() != 0:
                raise ValueError("Native transport reader failed or timed out")
            return result
        finally:
            timeout.cancel()
            if reader.poll() is None:
                reader.kill()
