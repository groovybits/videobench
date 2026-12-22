#!/usr/bin/env python3
"""Test a built VideoBench.app in place without opening a window."""
import argparse
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import select
import socket
import subprocess
import time
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
INDEX = "lab/videobench/index.html"
WASM = "lab/videobench/engine/framealign.wasm"


def check(condition, message):
    if not condition:
        raise SystemExit(f"FAIL: {message}")


def inventory(resources):
    web = resources / "Web"
    check(web.is_dir() and not web.is_symlink(), "missing or invalid Web directory")
    files = json.loads((resources / "release-manifest.json").read_text())["files"]
    expected = {item["path"]: item for item in files}
    check(len(expected) == len(files), "duplicate entries in the app manifest")
    check({INDEX, WASM, "lab/videobench/tools.html"} <= expected.keys(), "incomplete manifest")
    actual = set()
    for path in web.rglob("*"):
        check(not path.is_symlink(), f"symlink in Web: {path}")
        if path.is_file():
            actual.add(path.relative_to(web).as_posix())
    check(actual == expected.keys(), f"Web differs from manifest: {actual ^ expected.keys()}")
    return expected


def endpoint(stream):
    # Bound the wait even if a failing child writes only part of the URL.
    deadline = time.monotonic() + 15
    line = b""
    while b"\n" not in line:
        ready, _, _ = select.select([stream], [], [], max(0, deadline - time.monotonic()))
        check(ready, "timed out waiting for --serve-test")
        chunk = os.read(stream.fileno(), 512)
        check(chunk, "--serve-test exited before announcing its loopback URL")
        line += chunk
        check(len(line) <= 512, "invalid --serve-test output")
    match = re.fullmatch(rb"http://127\.0\.0\.1:(\d{1,5})/([0-9a-f]{32})/lab/videobench/index\.html\n", line)
    check(match and 0 < int(match[1]) <= 65535, "expected a private loopback URL")
    return int(match[1]), "/" + match[2].decode("ascii") + "/"


def exercise(port, base, files):
    # Use a direct socket so proxy settings and redirects cannot take the
    # session path off loopback or normalize the request before it is tested.
    def request(path, status=200, method="GET", headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            connection.request(method, path, headers=headers or {})
            response = connection.getresponse()
            body = response.read()
            label = path.removeprefix(base)
            check(response.status == status, f"{method} {label} expected {status}, got {response.status}")
            check("Access-Control-Allow-Origin" not in response.headers, "unexpected CORS grant")
            return response.headers, body
        finally:
            connection.close()

    for path, item in files.items():
        headers, body = request(base + quote(path))
        check(len(body) == int(headers["Content-Length"]) == item["size"], f"length of {path}")
        check(hashlib.sha256(body).hexdigest() == item["sha256"], f"content of {path}")
        check(headers.get("Cache-Control") == "no-store", f"cache policy for {path}")
        check(headers.get("Cross-Origin-Resource-Policy") == "same-origin", f"origin policy for {path}")

    index = base + INDEX
    headers, body = request(index, method="HEAD")
    check(not body and int(headers["Content-Length"]) == files[INDEX]["size"], "HEAD metadata")
    _, body = request(base + "lab/videobench/?test=1", headers={"Origin": f"http://127.0.0.1:{port}"})
    check(hashlib.sha256(body).hexdigest() == files[INDEX]["sha256"], "directory index")
    request(index, 405, method="POST")
    for headers in ({"Host": "other.invalid"}, {"Origin": "https://other.invalid"},
                    {"Sec-Fetch-Site": "cross-site"}):
        request(index, 403, headers=headers)
    for path in ("/" + INDEX, "/wrong/" + INDEX, base + "release-manifest.json",
                 base + "lab/../" + INDEX, base + "lab/%2e%2e/" + INDEX):
        request(path, 404)

    size = files[WASM]["size"]
    headers, body = request(base + WASM, 206, headers={"Range": "bytes=0-3"})
    check(body == b"\0asm" and headers.get("Content-Type") == "application/wasm", "WASM bytes and MIME")
    check(headers.get("Content-Range") == f"bytes 0-3/{size}", "WASM range metadata")
    headers, _ = request(base + WASM, 416, headers={"Range": f"bytes={size}-"})
    check(headers.get("Content-Range") == f"bytes */{size}", "unsatisfiable range")

    # One incomplete header must neither block other clients nor tie up a
    # worker indefinitely. The server has a five-second receive timeout.
    with socket.create_connection(("127.0.0.1", port), timeout=10) as idle:
        started = time.monotonic()
        idle.sendall(b"GET / HTTP/1.1\r\n")
        request(index)
        check(idle.recv(1) == b"", "incomplete header should expire without a response")
        check(time.monotonic() - started >= 2, "server closed a partial header prematurely")
    request(index)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=ROOT / "build/VideoBench.app")
    contents = parser.parse_args().app.resolve() / "Contents"
    exe = str(contents / "MacOS/VideoBench")
    files = inventory(contents / "Resources")
    subprocess.run([exe, "--self-test"], check=True, timeout=20)
    with subprocess.Popen([exe, "--serve-test"], stdout=subprocess.PIPE) as server:
        try:
            port, base = endpoint(server.stdout)
            exercise(port, base, files)
        finally:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()
    print(f"PASS: {len(files)} packaged assets, loopback access, paths, HEAD, ranges and idle timeout")


if __name__ == "__main__":
    main()
