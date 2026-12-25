"""Add timed DVB teletext to the generated 8 s flash test, without re-encoding.

Run python3 tests/ui/build-teletext-reels.py NEW_DIR with FFprobe installed.
Compare NEW_DIR/demo-teletext.js with lab/videobench/demo-teletext.js. The two
.ts files in NEW_DIR are retained for independent inspection.
"""
import argparse
from base64 import b64decode, b64encode
import gzip
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import runpy
import subprocess

ROOT = Path(__file__).resolve().parents[2]
section = runpy.run_path(str(ROOT / "transport/prove_cues.py"))["section"]
HAM = bytes.fromhex("15 02 49 5e 64 73 38 2f d0 c7 8c 9b a1 b6 fd ea")
REVERSE = bytes(int(f"{i:08b}"[::-1], 2) for i in range(256))
STUFFING = b"\xff\x2c" + b"\xff" * 44
NAMES = ["teletext-a.ts", "teletext-b.ts"]


def originals(flash):
    lines = flash.read_text(encoding="ascii").splitlines()
    report = json.loads(json.loads(lines[2].split("=", 1)[1][:-1]))
    raw = gzip.decompress(b64decode(lines[3].split("'")[1], validate=True))
    for side, deck in enumerate(report["decks"]):
        data = b"".join(raw[i:i+8192] for i in range(side*8192, len(raw), 16384))[:deck["bytes"]]
        if sha256(data).hexdigest() != deck["sha256"]:
            raise ValueError("Flash recording digest mismatch")
        yield data, deck


def unit(line, row, text, header=()):
    # System B, magazine 8 (wire code 0). Hamming 8/4 for address and
    # header, odd parity for 7-bit characters, LSB first after framing.
    address = ((row & 1) << 3, row >> 1)
    body = bytes(HAM[n] for n in (*address, *header))
    body += bytes(c if bin(c).count("1") % 2 else c | 128 for c in text)
    if len(body) != 42:
        raise ValueError("Invalid teletext line length")
    return bytes((3, 44, 0xe0 | line, 0xe4)) + body.translate(REVERSE)


def subtitle(page, text):
    units = []
    if page is not None:
        # C4 erase, C6 subtitle, C7 suppress header, C11 serial, English G0.
        fields = (page % 10, 8, 0, 8, 0, 8, 1, 1)
        units.append(unit(7, 0, b" " * 32, fields))
    if text:
        boxed = b"\x0b\x0b" + text + b"\x0a\x0a"
        units.append(unit(8, 22, boxed.center(40)))
    return b"\x10" + b"".join(units) + STUFFING * (3 - len(units))


def packet(pts, cc, payload):
    # EN 300 472 private_stream_1, data aligned. A 45-byte PES header
    # followed by the identifier and three 46-byte units fills one TS packet.
    stamp = bytes((0x21 | (pts >> 29 & 14), pts >> 22 & 255, pts >> 14 & 254 | 1,
                   pts >> 7 & 255, pts << 1 & 254 | 1))
    pes = b"\x00\x00\x01\xbd\x00\xb2\x84\x80\x24" + stamp + b"\xff" * 31 + payload
    return bytes((0x47, 0x41, 0x02, 0x10 | (cc & 15))) + pes


def schedule(side, frames):
    events = {}
    for start, text in ((30, b"FIRST FLASH"), (120, b"NEXT FLASH"), (180, b"LAST FLASH")):
        start += 15 * side
        for frame, page, content in ((start, 888, text), (start + 3, 889, b"(TONE)")):
            events[frame] = subtitle(page, content)
            events[frame + 36] = subtitle(page, None)
    if side:
        # Drop the header at 147. Its orphan row at 150 must never leak onto
        # either page. Restore both displays with independent fresh headers.
        events[147] = None
        events[150] = subtitle(None, b"ORPHAN")
        events[153] = subtitle(888, b"NEXT FLASH")
        events[156] = subtitle(889, b"(TONE)")
    return {frames[f][0]: packet(frames[f][0], cc, events[f])
            for cc, f in enumerate(sorted(events)) if events[f] is not None}


def multiplex(data, deck, events):
    output = bytearray()
    # One private stream, PID 258. The DVB teletext descriptor advertises
    # English subtitle page 888 and hearing-impaired subtitle page 889.
    entry = b"\x06\xe1\x02\xf0\x0c\x56\x0aeng\x10\x88eng\x28\x89"
    clocks = {i: ticks // 300 for i, pid, ticks in deck["transport"]["pcr"] if pid == 256}
    waiting = events.copy()
    for i in range(len(data) // 188):
        p = data[i*188:i*188+188]
        pid = int.from_bytes(p[1:3], "big") & 8191
        if pid == 4096:
            if p[4:8] != b"\x00\x02\xb0\x17":
                raise ValueError("Unexpected flash PMT")
            # Replace the old CRC and packet stuffing in every PMT repeat.
            p = (p[:5] + section(p[5:27] + entry)).ljust(188, b"\xff")
        if pid == 256:
            video_cc = p[3] & 15
        output.extend(p)
        if i in clocks:
            pcr = clocks[i]
            # Each cue is 2 frames after a 10 Hz PCR in this 30 fps test.
            output.extend(waiting.pop(pcr + 6000, b""))
    # The encoder's final PCR precedes B's two erase commands. Continue the
    # same clock with adaptation-only video packets, preserving the last CC.
    while pcr + 6000 < max(events):
        pcr += 9000
        clock = ((pcr << 15) | 0x7e00).to_bytes(6, "big")
        header = bytes((0x47, 1, 0, 0x20 | video_cc, 183, 0x10))
        output.extend((header + clock).ljust(188, b"\xff"))
        output.extend(waiting.pop(pcr + 6000, b""))
    if waiting:
        raise ValueError("Teletext PTS misses the expected PCR cadence")
    return bytes(output)


def verify(path, events):
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries",
        "stream=index,id,codec_name:stream_tags=language:packet=stream_index,pts,size",
        "-of", "json", path], timeout=30))
    stream, = [s for s in probe["streams"] if s["codec_name"] == "dvb_teletext"]
    packets = [(p["pts"], int(p["size"])) for p in probe["packets"]
               if p["stream_index"] == stream["index"]]
    if (int(stream["id"], 0) != 258 or stream["tags"]["language"] != "eng,eng"
            or packets != [(pts, 139) for pts in events]):
        raise ValueError(f"Unexpected FFprobe teletext stream or timestamps in {path}")


def generate(out, flash=ROOT / "lab/videobench/demo-flash.js"):
    out.mkdir(parents=True)
    recordings = []
    for side, (data, deck) in enumerate(originals(flash)):
        events = schedule(side, deck["frames"])
        recording = multiplex(data, deck, events)
        path = out / NAMES[side]
        path.write_bytes(recording)
        verify(path, events)
        recordings.append(recording)
    # Interleave A and B in 8 KiB blocks as in build-caption-reels.py.
    sizes = list(map(len, recordings))
    hashes = [sha256(data).hexdigest() for data in recordings]
    packed = BytesIO()
    with gzip.GzipFile(fileobj=packed, mode="wb", mtime=0) as stream:
        for offset in range(0, max(sizes), 8192):
            for data in recordings:
                stream.write(data[offset:offset+8192].ljust(8192, b"\0"))
    with (out / "demo-teletext.js").open("x", encoding="ascii") as module:
        module.write("// Generated by tests/ui/build-teletext-reels.py\n")
        for key, value in (("names", NAMES), ("sizes", sizes), ("sha256", hashes)):
            module.write(f"export const {key}={json.dumps(value)};\n")
        module.write(f"export default '{b64encode(packed.getvalue()).decode('ascii')}';\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    generate(parser.parse_args().out)
