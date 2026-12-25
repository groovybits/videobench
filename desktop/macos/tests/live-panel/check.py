#!/usr/bin/env python3
"""Check File/Live and a completed TS in the Mac file analyzer using loopback only."""
from pathlib import Path
import runpy
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
support = runpy.run_path(str(HERE.parent / "background/run.py"))
app = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else HERE.parents[1] / "build/VideoBench.app"
host = "127.0.0.1"
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp).resolve()
    exe = support["build"](app, root, HERE / "Launch.swift")
    shutil.copytree(app / "Contents/Helpers", exe.parents[1] / "Helpers")
    ts = root / "original.ts"
    support["run"]("ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i",
                   "testsrc2=size=320x180:rate=24:duration=1", "-c:v", "libx264",
                   "-g", "12", "-threads", "1", "-pix_fmt", "yuv420p", "-f", "mpegts", ts)
    data = ts.read_bytes()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as b:
        s.bind((host, 0))
        port = s.getsockname()[1]
        b.bind((host, 0))
        second = b.getsockname()[1]
    with subprocess.Popen([exe, ts, f"{host}:{port}", f"{host}:{second}"], stdout=subprocess.PIPE, text=True) as child:
        if child.stdout.readline().strip() != "ready":
            raise SystemExit("No initial arrival update")
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as tx:
            for index, start in enumerate(range(0, len(data), 1316)):
                header = struct.pack("!BBHII", 128, 33, index + (index > 2), index * 90, 11)
                tx.sendto(header + data[start:start+1316], (host, port))
                tx.sendto(data[start:start+1316], (host, second))
                time.sleep(0.01)
        output, _ = child.communicate(timeout=55)
        print(output)
        if child.returncode != 0:
            raise SystemExit(child.returncode)
