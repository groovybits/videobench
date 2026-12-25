"""Private Codespaces preview of the browser-only VideoBench distribution."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from serve import Handler, static_site


def preview_assets(forwarded):
    # Reuse the distribution allowlist, symlink checks, MIME map and Labs links.
    assets = static_site()
    mime, page = assets['/videobench/']
    page = page.replace(b'name="videobench-queue" content="home"', b'name="videobench-queue" content="static"')
    page = page.replace(b"connect-src 'self'", b"connect-src 'none'")
    assets['/videobench/'] = assets['/videobench/index.html'] = (mime, page)
    if forwarded:
        # Private forwarding needs the browser session even for static assets.
        # Only change bundled worker/module requests in this in-memory snapshot.
        for name, old, count in (
            ('engine/worker.js', b'mode: "same-origin", credentials: "omit"', 1),
            ('engine/quality-worker.js', b"mode:'same-origin',credentials:'omit'", 2),
            ('engine/gsi-worker.js', b"mode:'same-origin',credentials:'omit'", 1),
            ('gsi-browser.js', b"type:'module',credentials:'omit'", 1),
            ('feed.js', b"type:'module',credentials:'omit'", 1),
            ('report-model.js', b"type:'module',credentials:'omit'", 1),
        ):
            key = '/videobench/' + name
            mime, data = assets[key]
            if data.count(old) != count:
                raise ValueError('Review private asset loading in ' + name)
            assets[key] = mime, data.replace(old, old.replace(b'omit', b'same-origin'))
    return assets


class Preview(BaseHTTPRequestHandler):
    # Share the response headers, without inheriting the operator API routes.
    timeout = Handler.timeout
    log_message = Handler.log_message
    reply = Handler.reply

    def do_GET(self):
        host = self.headers.get('Host')
        if host not in self.server.hosts or self.headers.get_all('Host') != [host]:
            return self.reply(403)
        origins = self.headers.get_all('Origin')
        if origins and (len(origins) != 1 or origins[0] not in self.server.origins):
            return self.reply(403)
        path = self.requestline.split()[1].partition('?')[0]
        if path == '/':
            return self.reply(302)
        if path not in self.server.assets:
            return self.reply(404)
        mime, data = self.server.assets[path]
        self.reply(200, data, mime)

    do_HEAD = do_GET


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--background', action='store_true')
    args = parser.parse_args()
    forwarded = os.environ.get('CODESPACES') == 'true'
    assets = preview_assets(forwarded)
    with ThreadingHTTPServer(('127.0.0.1', args.port), Preview) as server:
        port = server.server_port
        server.assets = assets
        server.hosts = {f'127.0.0.1:{port}', f'localhost:{port}'}
        server.origins = {'http://' + host for host in server.hosts}
        if forwarded:
            name = os.environ['CODESPACE_NAME']
            domain = os.environ['GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN']
            host = f'{name}-{port}.{domain}'
            server.hosts.add(host)
            server.origins.add('https://' + host)
        print(f'http://127.0.0.1:{port}/videobench/', flush=True)
        # Let the dev container finish starting only after validation and bind.
        if args.background:
            if os.fork():
                return
            os.setsid()
            with open(os.devnull, 'r+b') as sink:
                for fd in range(3):
                    os.dup2(sink.fileno(), fd)
        server.serve_forever()


if __name__ == '__main__':
    main()
