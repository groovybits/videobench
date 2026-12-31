"""Read only the generated tape, then exercise the stubbed model setup."""
import hashlib
import pathlib
import subprocess
import tempfile

here = pathlib.Path(__file__).resolve().parent
mac = here.parents[1]
tape = (mac.parents[1] / "lab/videobench/candle-example-297.ts").read_bytes()
assert hashlib.sha256(tape).hexdigest() == "147bcfad86ee12d610a2ec13972616c90f1f419e5987251865cbb71a8342e791"
assert len(tape) == 297 * 188
previous, breaks, flags = {}, [], []
for index in range(297):
    packet = tape[index * 188:(index + 1) * 188]
    assert packet[0] == 0x47
    pid = ((packet[1] & 31) << 8) | packet[2]
    if packet[1] & 128:
        flags.append(index)
    if pid == 0x1fff:
        continue
    if packet[3] & 32 and packet[4] and packet[5] & 128:
        previous.pop(pid, None)
    cc = packet[3] & 15
    if pid in previous and cc != (previous[pid] + bool(packet[3] & 16)) % 16:
        breaks.append(index)
    previous[pid] = cc
assert breaks == [141, 236] and flags == [290, 293, 296]
print("Generated tape 297 packets, CC at", breaks, "TEI at", flags, flush=True)
with tempfile.TemporaryDirectory() as name:
    runner = pathlib.Path(name) / "setup"
    subprocess.run(["xcrun", "swiftc", "-j", "1", "-parse-as-library", "-D", "OLLAMA_SETUP_TEST",
                    "-module-cache-path", str(runner.parent / "modules"),
                    str(mac / "Sources/OllamaModelSetup.swift"), str(here / "main.swift"),
                    "-o", str(runner)], check=True)
    subprocess.run([str(runner)], timeout=20, check=True)
