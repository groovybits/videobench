#!/usr/bin/env python3
"""Serve VideoBench locally. The queue leases browser slots, never media."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
import secrets
import signal
import sqlite3
import threading
import time
import webbrowser


class Jobs:
    """The first limit live tickets run. All others wait in arrival order."""

    def __init__(self, limit=1, clock=time.monotonic):
        if limit not in range(1, 5):
            raise ValueError("Expected 1 to 4 jobs")
        self.limit = limit
        self.clock = clock
        self.leases = {}
        self.lock = threading.Lock()

    def request(self, action, ticket=None):
        with self.lock:
            now = self.clock()
            for key, seen in list(self.leases.items()):
                if now - seen >= 30:
                    del self.leases[key]

            if action in ('poll', 'release') and not ticket:
                return 400, {'error': 'Ticket required'}
            if action == 'join':
                if len(self.leases) >= self.limit + 32:
                    return 429, {'error': 'Queue full'}
                ticket = secrets.token_urlsafe(24)
                self.leases[ticket] = now
            elif action == 'poll':
                if ticket not in self.leases:
                    return 410, {'error': 'Ticket expired'}
                self.leases[ticket] = now  # Renewal preserves insertion order.
            elif action == 'release':
                self.leases.pop(ticket, None)
            elif action != 'status':
                return 404, {'error': 'Unknown operation'}

            running = min(self.limit, len(self.leases))
            result = dict(limit=self.limit, running=running,
                          waiting=len(self.leases)-running, position=0)
            if action in ('join', 'poll'):
                result['ticket'] = ticket
                result['position'] = max(0, list(self.leases).index(ticket) + 1 - self.limit)
            return 200, result


TYPES = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
    '.bin': 'application/octet-stream',
    '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip',
    '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
}


def static_site():
    # Snapshot only the distribution. No request path ever reaches the filesystem.
    if __package__:
        from .verify import FILES, SITE, verify_tools, stamp_player
    else:
        from verify import FILES, SITE, verify_tools, stamp_player
    assets = {}
    for name in FILES:
        path = SITE / name
        if not path.is_relative_to(SITE) or path.resolve(strict=True) != path or not path.is_file():
            raise ValueError('Expected a regular local asset: ' + name)
        data = path.read_bytes()
        if name == 'videobench/tools.html':
            # Serve the static tool page intact. Only the player uses queue requests.
            verify_tools(data)
        elif name == 'videobench/index.html':
            data = stamp_player(data, os.environ.get('VIDEOBENCH_REVISION'))
            marker = b'<meta name="videobench-queue" content="static">'
            policy = b"connect-src 'none'"
            if data.count(marker) != 1 or data.count(policy) != 1:
                raise ValueError('Unexpected VideoBench page or connection policy')
            data = data.replace(marker, marker.replace(b'"static"', b'"home"'))
            data = data.replace(policy, b"connect-src 'self'")
            # Keep media, icons and code local. Open editorial links on the Labs site.
            data = data.replace(b'<a href="../', b'<a href="https://ensomnia.net/lab/')
            data = data.replace(b'<a class="brand" href="../"', b'<a class="brand" href="https://ensomnia.net/lab/"')
            data = data.replace(b'href="../feed.xml"', b'href="https://ensomnia.net/lab/feed.xml"')
        assets['/' + name] = (TYPES[path.suffix], data)
    assets['/videobench/'] = assets['/videobench/index.html']
    return assets


def worker_panel(assets, directory):
    # Supply an explicit, private sweep at startup. The browser never chooses
    # the folder, uploads a master, starts a process or sees any recording.
    tools = Path(__file__).resolve().parent
    jobs = runpy.run_path(str(tools/'variant-queue.py'))
    try:
        panel = jobs['panel'](directory)
    except (OSError, sqlite3.Error, ValueError, KeyError, TypeError,
            jobs['Problem'], argparse.ArgumentTypeError) as exc:
        raise SystemExit('Choose a trusted, initialized local variant queue.') from exc
    for name in ('index.html', 'panel.css', 'panel.js'):
        path = tools/'worker-panel'/name
        assets['/variants/' + name] = (TYPES[path.suffix], path.read_bytes())
    assets['/variants/'] = assets['/variants/index.html']
    mime, page = assets['/videobench/']
    marker = b'<a href="https://ensomnia.net/lab/">Back to Labs '
    if page.count(marker) != 1:
        raise ValueError('Missing Labs navigation link')
    page = page.replace(marker, b'<a href="/variants/" target="_blank" rel="noopener">Workers ')
    page = page.replace(b'<p id="options-note">',
                        b'<a href="/variants/" target="_blank" rel="noopener">Open encoder workers &#8599;</a>'
                        b'<p id="options-note">')
    assets['/videobench/'] = assets['/videobench/index.html'] = (mime, page)
    return panel


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass  # Keep request paths, including unexpected queries, out of logs.

    def reply(self, code, content=b'', mime='application/json'):
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        if code == 302:
            self.send_header('Location', '/videobench/')
        self.end_headers()
        if self.command != 'HEAD' and content:
            self.wfile.write(content)

    def allowed(self):
        host = self.headers.get('Host')
        if host not in self.server.hosts or self.headers.get_all('Host') != [host]:
            return False
        origins = self.headers.get_all('Origin')
        if origins is None and self.command != 'POST':
            return True
        return origins == ['http://' + host]

    def do_GET(self):
        if not self.allowed():
            return self.reply(403)
        # Use the original target to reject even a normalized double slash.
        target = self.requestline.split()[1].partition('?')[0]
        if target == '/':
            return self.reply(302)
        if target not in self.server.assets:
            return self.reply(404)
        mime, data = self.server.assets[target]
        self.reply(200, data, mime)

    do_HEAD = do_GET

    def do_POST(self):
        if not self.allowed() or self.headers.get_all('X-VideoBench') != ['1']:
            return self.reply(403)
        if 'Transfer-Encoding' in self.headers or self.headers.get_all('Content-Length') not in (None, ['0']):
            return self.reply(400)
        target = self.requestline.split()[1]
        if target.startswith('/_variants/') and self.server.variants is not None:
            attempts = self.headers.get_all('X-Variant-Attempt', [])
            if len(attempts) > 1:
                return self.reply(400)
            try:
                code, data = self.server.variants(target[len('/_variants/'):], self.headers.get('X-Variant-Attempt'))
                payload = json.dumps(data, allow_nan=False).encode()
            except (OSError, sqlite3.Error, TypeError, ValueError):
                return self.reply(503)
            return self.reply(code, payload)
        if target not in ('/_queue/join', '/_queue/poll', '/_queue/release', '/_queue/status'):
            return self.reply(404)
        tickets = self.headers.get_all('X-Job', [])
        if len(tickets) > 1:
            return self.reply(400)
        code, result = self.server.jobs.request(target.rsplit('/', 1)[1], self.headers.get('X-Job'))
        self.reply(code, json.dumps(result).encode())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--public-port', type=int, default=os.getenv('VIDEOBENCH_PORT'), help='Loopback port published by the container')
    parser.add_argument('--container', action='store_true',
                        help='Listen on all container interfaces. Publish to 127.0.0.1 only.')
    parser.add_argument('--jobs', type=int, default=os.getenv('VIDEOBENCH_JOBS', '1'))
    parser.add_argument('--variant-queue', type=Path, help='Monitor and control one trusted, initialized sweep')
    parser.add_argument('--open', action='store_true', help='Open the workbench in a browser')
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error('--port must be between 0 and 65535')
    if args.public_port is not None and not 1 <= args.public_port <= 65535:
        parser.error('--public-port must be between 1 and 65535')
    if not 1 <= args.jobs <= 4:
        parser.error('--jobs must be between 1 and 4')
    assets = static_site()
    variants = worker_panel(assets, args.variant_queue) if args.variant_queue else None
    address = '0.0.0.0' if args.container else '127.0.0.1'
    with ThreadingHTTPServer((address, args.port), Handler) as server:
        port = args.public_port or server.server_port
        server.hosts = {f'127.0.0.1:{port}', f'localhost:{port}'}
        if port == 80:
            server.hosts.update(('127.0.0.1', 'localhost'))
        server.jobs = Jobs(args.jobs)
        server.variants = variants
        server.assets = assets
        url = f'http://127.0.0.1:{port}/videobench/'
        try:
            if args.container:
                # Linux PID 1 needs an explicit TERM handler. Unwind the
                # serving loop like Ctrl-C so the context closes the socket.
                signal.signal(signal.SIGTERM, signal.default_int_handler)
            print(url, flush=True)
            if args.open:
                threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
