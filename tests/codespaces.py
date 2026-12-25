"""Run python3 -IB tests/codespaces.py. No GitHub account or network needed."""
from http.client import HTTPConnection
import json
from pathlib import Path
import subprocess
import sys
import unittest
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


class PreviewTests(unittest.TestCase):
    def setUp(self):
        config = json.loads((ROOT / '.devcontainer/devcontainer.json').read_text())
        self.assertEqual(config['forwardPorts'], [8080])
        self.assertNotIn('appPort', config)
        command = config['postStartCommand']
        self.assertEqual(command[-1], '--background')
        server = subprocess.Popen(
            [sys.executable, *command[1:-1], '--port', '0'], cwd=ROOT,
            env=dict(CODESPACES='true', CODESPACE_NAME='preview',
                     GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN='example.invalid'),
            stdout=subprocess.PIPE, text=True)
        self.addCleanup(server.stdout.close)
        self.addCleanup(server.wait, timeout=5)
        self.addCleanup(server.terminate)
        url = urlsplit(server.stdout.readline())
        self.assertEqual(url.hostname, '127.0.0.1')
        self.port = url.port
        self.host = f'preview-{self.port}.example.invalid'

    def request(self, path, status=200, method='GET', **headers):
        connection = HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            connection.request(method, path, headers={'Host': self.host, **headers})
            response = connection.getresponse()
            self.assertEqual(response.status, status, path)
            return response.headers, response.read()
        finally:
            connection.close()

    def test_player(self):
        headers, _ = self.request('/', 302)
        self.assertEqual(headers['Location'], '/videobench/')
        headers, page = self.request('/videobench/')
        self.assertIn(b'name="videobench-queue" content="static"', page)
        self.assertIn(b"connect-src 'none'", page)
        self.assertEqual(headers['X-Frame-Options'], 'DENY')
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(headers['Cross-Origin-Resource-Policy'], 'same-origin')
        self.assertEqual(self.request('/assets/mark.svg')[0].get_content_type(), 'image/svg+xml')
        self.assertEqual(self.request('/videobench/bench.js', method='HEAD')[1], b'')
        _, worker = self.request('/videobench/engine/worker.js')
        self.assertIn(b'credentials: "same-origin"', worker)
        _, feed = self.request('/videobench/feed.js')
        self.assertIn(b"mode:'cors', credentials:'omit'", feed)
        for engine in ('framealign', 'decoder', 'vmaf', 'gsi'):
            path = '/videobench/engine/' + engine + '.wasm'
            headers, wasm = self.request(path + '?v=test', Host=f'localhost:{self.port}',
                                         Origin='https://' + self.host)
            self.assertEqual(headers.get_content_type(), 'application/wasm')
            self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
            self.assertTrue(wasm.startswith(b'\0asm'))
            self.assertEqual(wasm, (ROOT / 'lab' / path[1:]).read_bytes())

    def test_isolation(self):
        self.request('/', 403, Host='other.example.invalid')
        self.request('/', 403, Origin='https://other.example.invalid')
        for path in ('/.git/config', '/.devcontainer/preview.py', '/README.md', '/tools/serve.py',
                     '/videobench/../README.md', '/videobench/%2e%2e/.env', '//videobench/',
                     '/_ai/status', '/_queue/status', '/variants/', '/api/test-signal'):
            self.request(path, 404)
        for method in ('POST', 'PUT', 'DELETE'):
            self.request('/_queue/join', 501, method)


if __name__ == '__main__':
    unittest.main()
