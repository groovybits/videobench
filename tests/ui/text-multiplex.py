"""Make multiplex.ts from build-teletext-reels.py's two TS outputs.

Run python3 tests/ui/text-multiplex.py NEW_DIR after building the pair in NEW_DIR.
Programs 101 and 202 carry A and B respectively. Only PSI/SI and PID numbers
change. The 500 ms offset, reordered pictures and B's teletext loss survive.
"""
import argparse
from itertools import zip_longest
import json
from pathlib import Path
import subprocess


def table(packet, body):
    # Each generated table fits in one PUSI packet with a zero pointer field.
    body = bytearray(body)
    body[2] = len(body) + 1   # section_length includes the four CRC bytes
    crc = 0xffffffff
    for value in body:
        crc ^= value << 24
        for _ in range(8):
            crc = ((crc << 1) ^ (0x04c11db7 if crc >> 31 else 0)) & 0xffffffff
    return (packet[:5] + body + crc.to_bytes(4, "big")).ljust(188, b"\xff")


def service(number, name):
    descriptor = bytes((0x48, 3 + len(name), 1, 0, len(name))) + name
    return bytes((0, number, 0xfc, 0x80, len(descriptor))) + descriptor


def remap(path, side):
    data = path.read_bytes()
    if len(data) % 188:
        raise ValueError("Incomplete recording")
    for offset in range(0, len(data), 188):
        packet = bytearray(data[offset:offset+188])
        pid = int.from_bytes(packet[1:3], "big") & 8191
        if packet[0] != 0x47:
            raise ValueError("Expected generated TS packets")
        if pid in (0, 17):
            # Keep A's cadence and continuity counters for the merged tables.
            if side:
                # Consume B's slot too, keeping both initial PMTs after the PAT.
                yield b""
                continue
            if pid == 0:
                yield table(packet, packet[5:13] + b"\x00\x65\xf0\x00\x00\xca\xf0\x01")
            else:
                yield table(packet, packet[5:16] + service(101, b"Flash A") + service(202, b"Flash B"))
        elif pid == 4096:
            if packet[4:10] != b"\x00\x02\xb0\x28\x00\x07":
                raise ValueError("Expected the generated teletext program map")
            packet[2] += side  # PMT PID 4096 or 4097
            packet[9] = (101, 202)[side]
            for i in (13, 18, 23, 28):  # PCR, video, audio, teletext PID high bytes
                packet[i] += side
            yield table(packet, packet[5:44])
        elif pid in (256, 257, 258):
            packet[1] += side  # Move B by 0x100. Preserve its CC and PCR fields.
            yield packet
        else:
            raise ValueError(f"Unexpected input PID {pid}")


def generate(folder):
    paths = [folder / f"teletext-{side}.ts" for side in "ab"]
    streams = [remap(path, side) for side, path in enumerate(paths)]
    target = folder / "multiplex.ts"
    with target.open("xb") as output:
        for a, b in zip_longest(*streams, fillvalue=b""):
            output.write(a)
            output.write(b)
    probe = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries",
        "program=program_id,pmt_pid,pcr_pid:stream=id,codec_name",
        "-of", "json", target], timeout=30))
    actual = {p["program_id"]: (p["pmt_pid"], p["pcr_pid"],
              {int(s["id"], 0): s["codec_name"] for s in p["streams"]})
              for p in probe["programs"]}
    expected = {101: (4096, 256, {256: "h264", 257: "aac", 258: "dvb_teletext"}),
                202: (4097, 512, {512: "h264", 513: "aac", 514: "dvb_teletext"})}
    if actual != expected:
        raise ValueError(f"Unexpected multiplex {actual}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    generate(parser.parse_args().folder)
