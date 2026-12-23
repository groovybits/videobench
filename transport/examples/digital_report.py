"""Decode bounded native DTVCC observations. Never include a raw service block."""
import json

MAX_WORDS = 4096 * 31


def _require(ok):
    if not ok:
        raise ValueError("Invalid CEA-708 observation")


def _window(stream, previous):
    line = stream.readline(16384)
    _require(line.endswith(b"\n"))
    tag, *fields = line[:-1].decode("utf-8").split("\t")
    _require(tag == "dtv_window" and len(fields) >= 12 and len(fields) % 4 == 0)
    info = list(map(int, fields[:8]))
    number, priority, relative, y, x, anchor, height, width = info
    _require(previous < number <= 7 and 0 <= priority <= 7 and relative in (0, 1)
             and 0 <= y <= (99 if relative else 74) and 0 <= x <= (99 if relative else 209)
             and 0 <= anchor <= 8 and 1 <= height <= 15 and 1 <= width <= 42)
    runs = []
    end = 0
    for i in range(8, len(fields), 4):
        row, col, style = map(int, fields[i:i+3])
        text = fields[i+3]
        _require(0 <= row < height and 0 <= col < width and 0 <= style <= 255 and text
                 and col + len(text) <= width and text.isprintable() and row * width + col >= end)
        runs.append([row, col, style, text])
        end = row * width + col + len(text)
    return [*info, runs]


class DigitalReport:
    def __init__(self, resolved):
        self.data = {"format": "cea708/1", "packets": [], "errors": [], "changes": [], "unresolved": 0}
        self.resolved = resolved
        self.seen = set()
        self.done = False
        self.overhead = len(b',"digital":') + len(json.dumps(self.data, separators=(",", ":")))

    def consume(self, line, stream):
        """Return the incremental JSON byte count including ASCII escapes."""
        _require(not self.done)
        tag, *fields = line[:-1].decode("ascii").split("\t")
        if tag == "dtv_status":
            _require(len(fields) == 1)
            count = int(fields[0])
            _require(0 <= count <= MAX_WORDS and (not count or not any(
                self.data[k] for k in ("errors", "packets", "changes"))))
            self.data["unresolved"] = count
            self.done = True
            return len(str(count)) - 1
        if tag == "dtv_packet":
            dest = self.data["packets"]
            _require(len(fields) >= 3 and len(fields) % 2 == 1)
            start, end, sequence = map(int, fields[:3])
            _require(start in self.resolved and end in self.resolved and start <= end
                     and 0 <= sequence <= 3 and (not dest or dest[-1][1] <= start))
            blocks = []
            size = 0
            for i in range(3, len(fields), 2):
                channel, length = map(int, fields[i:i+2])
                size += 1 + (channel >= 7) + length
                _require(1 <= channel <= 63 and 1 <= length <= 31 and size <= 127)
                self.seen.add(channel)
                blocks.append([channel, length])
            value = [start, end, sequence, blocks]
        elif tag == "dtv_error":
            dest = self.data["errors"]
            _require(len(fields) == 3)
            picture, reason, channel = int(fields[0]), fields[1], int(fields[2])
            _require(picture in self.resolved and (not dest or dest[-1][0] <= picture))
            _require((reason == "unsupported" and channel in self.seen) or
                     (reason in ("truncated", "sequence", "orphan", "block") and channel == 0))
            value = [picture, reason, channel]
        else:
            dest = self.data["changes"]
            _require(tag == "dtv_change" and len(fields) == 3)
            picture, channel, count = map(int, fields)
            _require(picture in self.resolved and channel in self.seen and -1 <= count <= 8
                     and (not dest or dest[-1][:2] < [picture, channel]))
            windows = []
            for _ in range(count):
                windows.append(_window(stream, windows[-1][0] if windows else -1))
            value = [picture, channel, None if count == -1 else windows]
        _require(len(dest) < MAX_WORDS)
        dest.append(value)
        return len(json.dumps(value, separators=(",", ":"))) + (len(dest) > 1)
