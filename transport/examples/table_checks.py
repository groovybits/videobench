"""Observe PAT, selected PMT and DVB SDT sections in a short local recording.

Report packet boundaries and table fields only. This reads packet contents;
elapsed wall time, repetition intervals and network jitter are unavailable.
"""
import json
from pathlib import Path

PACKET = 188
LIMIT = "Too many table observations for the 2 MiB report. Choose a shorter recording."


def _remainder(x):
    x <<= 24
    for _ in range(8):
        x = ((x << 1) ^ (0x04c11db7 if x >> 31 else 0)) & 0xffffffff
    return x


_CRC = tuple(map(_remainder, range(256)))


def _crc(data):
    crc = 0xffffffff
    for b in data:
        crc = (crc << 8 & 0xffffffff) ^ _CRC[(crc >> 24) ^ b]
    return crc


def _u16(data, i):
    return data[i] * 256 + data[i+1]


def _loop(data, i, end):
    """Check descriptor loop bounds without retaining descriptors."""
    if i+2 > end:
        raise ValueError
    stop = i + 2 + (_u16(data, i) & 0xfff)
    if stop > end:
        raise ValueError
    i += 2
    while i < stop:
        if i+2 > stop or i+2+data[i+1] > stop:
            raise ValueError
        i += 2 + data[i+1]
    return stop


def _entries(data):
    end = len(data)-4
    if data[0] == 0:
        if (end-8) % 4:
            raise ValueError
        programs = {}
        for i in range(8, end, 4):
            number, pid = _u16(data, i), _u16(data, i+2) & 8191
            if number:
                if number in programs or not 32 <= pid < 8191:
                    raise ValueError
                programs[number] = pid
        return programs
    if data[0] == 2:
        number = _u16(data, 3)
        if not number or data[6] or data[7]:
            raise ValueError
        i = _loop(data, 10, end)
        while i < end:
            i = _loop(data, i+3, end)
        return [number]
    services = set()
    i = 11
    if end < i:
        raise ValueError
    while i < end:
        if i+5 > end:
            raise ValueError
        number = _u16(data, i)
        if number == 0 or number in services:
            raise ValueError
        services.add(number)
        i = _loop(data, i+3, end)
    return services


class _Sections:
    """Keep at most one 1,024-byte section and one previous packet per PID."""
    def __init__(self, pid, owner):
        self.pid, self.owner = pid, owner
        self.part = bytearray()
        self.previous = None
        self.start = self.last = 0

    def drop(self, index, reason, force=False):
        if self.part or force:
            table = self.part[0] if self.part else None
            # PID 17 also carries BAT and other unrelated tables.
            if self.pid != 17 or table in (0x42, 0x46):
                self.owner.emit([self.start if self.part else index, index, self.pid, table,
                                 None, reason, []])
        self.part.clear()

    def complete(self, index):
        data = self.part
        table = data[0]
        if self.pid == 17 and table not in (0x42, 0x46):
            return
        if (self.pid != 17 and table != (0 if self.pid == 0 else 2)) or len(data) < 12:
            return self.drop(index, "invalid")
        if _crc(data):
            return self.drop(index, "crc")
        if (data[1] & 0xf0 != (0xf0 if self.pid == 17 else 0xb0)
                or data[5] & 0xc0 != 0xc0 or data[6] > data[7]):
            return self.drop(index, "invalid")
        try:
            entries = _entries(data)
        except ValueError:
            return self.drop(index, "invalid")
        # Upcoming tables never replace an active program selection.
        if not data[5] & 1 or (table == 2 and self.owner.program not in entries):
            return
        version = (data[5] >> 1) & 31
        self.owner.emit([self.start, index, self.pid, table, version, "ok", sorted(entries)])
        if table == 0:
            self.owner.pat(data, entries, index)

    def feed(self, index, payload, allow_start):
        while payload:
            if not self.part:
                if not allow_start or payload[0] == 0xff:
                    break
                self.start = index
            self.last = index
            if len(self.part) < 3:
                count = min(3-len(self.part), len(payload))
                self.part.extend(payload[:count])
                payload = payload[count:]
                if len(self.part) < 3:
                    break
            size = 3 + (_u16(self.part, 1) & 0xfff)
            if size > 1024:
                self.drop(index, "invalid")
                break
            count = min(size-len(self.part), len(payload))
            self.part.extend(payload[:count])
            payload = payload[count:]
            if len(self.part) == size:
                self.complete(index)
                self.part.clear()

    def push(self, index, pkt):
        flags = pkt[3]
        payload, adaptation = flags & 16, flags & 32
        start = 5+pkt[4] if adaptation else 4
        if (pkt[1] & 128 or flags & 192 or not (payload or adaptation)
                or (start >= PACKET if payload else start != PACKET)):
            self.drop(index, "invalid", True)
            self.previous = None
            return
        if adaptation and pkt[4] and pkt[5] & 128:
            self.drop(index, "incomplete")
            self.previous = None
        if not payload:
            return
        if self.previous:
            if self.previous == pkt:
                return
            if (flags & 15) != ((self.previous[3]+1) & 15):
                self.drop(index, "continuity", True)
        self.previous = pkt
        if pkt[1] & 64:
            end = start + 1 + pkt[start]
            if end >= PACKET:
                self.drop(index, "invalid", True)
                return
            self.feed(index, pkt[start+1:end], False)
            self.drop(index, "incomplete")
            self.feed(index, pkt[end:], True)
        else:
            self.feed(index, pkt[start:], False)


class _Reader:
    def __init__(self, program, budget):
        self.program = program
        self.budget = min(budget, 2*1024**2)-2
        self.rows = []
        self.pids = {pid: _Sections(pid, self) for pid in (0, 17)}
        self.mapping = self.selected = None
        self.parts = {}

    def emit(self, row):
        self.budget -= len(json.dumps(row, separators=(",", ":"))) + bool(self.rows)
        if self.budget < 0:
            raise ValueError(LIMIT)
        self.rows.append(row)

    def pat(self, data, entries, index):
        key = (_u16(data, 3), data[5], data[7])
        if self.mapping != key:
            self.mapping, self.parts = key, {}
        self.parts[data[6]] = entries.get(self.program)
        if len(self.parts) != data[7]+1:
            return
        targets = [pid for pid in self.parts.values() if pid is not None]
        target = targets[0] if len(targets) == 1 else None
        if target != self.selected:
            if self.selected is not None:
                self.pids.pop(self.selected).drop(index, "incomplete")
            if target is not None:
                self.pids[target] = _Sections(target, self)
            self.selected = target


def table_checks(path, program, budget):
    """Return [first, last, pid, table_id, version, status, service_ids] in completion order."""
    if type(program) is not int or not 1 <= program <= 65535:
        raise ValueError("Expected a selected program number")
    if type(budget) is not int or budget < 2:
        raise ValueError(LIMIT)
    path = Path(path)
    size = path.stat().st_size
    if not path.is_file() or not 0 < size <= 256*1024**2 or size % PACKET:
        raise ValueError("Expected a packet-aligned local recording up to 256 MiB")
    reader = _Reader(program, budget)
    with path.open("rb") as stream:
        for index in range(size//PACKET):
            packet = stream.read(PACKET)
            if len(packet) != PACKET or packet[0] != 0x47:
                raise ValueError("Incomplete or misaligned transport packet")
            state = reader.pids.get(((packet[1] & 31) << 8) + packet[2])
            if state:
                state.push(index, packet)
        if stream.read(1):
            raise ValueError("Recording changed during inspection")
    for state in reader.pids.values():
        state.drop(state.last, "incomplete")
    reader.rows.sort(key=lambda row: row[1])
    return reader.rows
