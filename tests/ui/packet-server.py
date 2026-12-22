"""Loopback-only worker fixture. Never imported by the public player or home server."""
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.serve import Handler, Jobs, static_site

if __name__ == '__main__':
    scripts = json.load(sys.stdin)
    if set(scripts) != {'/worker.mjs', '/mp4box.all.mjs', '/rolldown-runtime-CNh9ExCG.mjs', '/styp-BbiO7KT1.mjs'}:
        raise ValueError('Unexpected test modules')
    assets = static_site()
    scripts['/packet-index.mjs'] = Path(__file__).with_name('packet-index.mjs').read_text()
    for path, script in scripts.items():
        assets[path] = ('text/javascript', script.encode())
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        server.hosts = {f'127.0.0.1:{server.server_port}'}
        server.jobs = Jobs(1)
        server.assets = assets
        print(f'http://127.0.0.1:{server.server_port}/videobench/', flush=True)
        server.serve_forever()
