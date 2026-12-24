"""Run all checks with python3 -B tests/queue/server.py, or append QueueTests for no sockets."""
from concurrent.futures import ThreadPoolExecutor
import base64
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import re
import selectors
import subprocess
import sys
import threading
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[2] / 'tools'
sys.path.insert(0, str(TOOLS))
from serve import Jobs, Handler, OpenAIReview
from verify import SITE, verify_tools


class QueueTests(unittest.TestCase):
    def setUp(self):
        self.now = 100
        self.jobs = Jobs(limit=1, clock=lambda: self.now)

    def request(self, action, ticket=None, expected=200):
        code, data = self.jobs.request(action, ticket)
        self.assertEqual(code, expected, action)
        if action in ('status', 'release'):
            self.assertNotIn('ticket', data)
        return data

    def counts(self, running, waiting):
        stats = self.request('status')
        self.assertEqual((stats['running'], stats['waiting']), (running, waiting))

    def test_configured_limits(self):
        for limit in (0, 5):
            with self.assertRaises(ValueError):
                Jobs(limit=limit)
        self.jobs = Jobs(limit=4, clock=lambda: self.now)
        self.assertEqual([self.request('join')['position'] for _ in range(5)], [0, 0, 0, 0, 1])

    def test_fifo_and_cancellation(self):
        entries = [self.request('join') for _ in range(4)]
        self.assertEqual([e['position'] for e in entries], [0, 1, 2, 3])
        a, b, c, d = [e['ticket'] for e in entries]
        self.request('release', c)
        self.request('poll', c, 410)
        self.assertEqual(self.request('poll', d)['position'], 2)
        self.request('release', a)
        self.request('release', a)
        self.counts(1, 1)
        self.assertEqual(self.request('poll', d)['position'], 1)
        self.assertEqual(self.request('poll', b)['position'], 0)
        self.request('release', b)
        self.assertEqual(self.request('poll', d)['position'], 0)
        self.request('release', d)
        self.counts(0, 0)

    def test_expiry_skips_stale_waiter_and_preserves_renewals(self):
        a, b, c = [self.request('join')['ticket'] for _ in range(3)]
        self.now += 29
        self.assertEqual(self.request('poll', c)['position'], 2)
        self.now += 1
        self.assertEqual(self.request('poll', c)['position'], 0)
        for ticket in (a, b):
            self.request('poll', ticket, 410)
        self.counts(1, 0)
        self.now += 29
        self.assertEqual(self.request('poll', c)['position'], 0)
        self.now += 29
        self.counts(1, 0)
        self.now += 1
        self.counts(0, 0)
        self.request('poll', c, 410)

    def test_concurrent_joins_and_two_slots(self):
        self.jobs = Jobs(limit=2, clock=lambda: self.now)
        start = threading.Barrier(8, timeout=5)

        def join(_):
            start.wait()
            return self.jobs.request('join')

        with ThreadPoolExecutor(max_workers=8) as pool:
            replies = list(pool.map(join, range(40)))
        self.assertCountEqual([code for code, _ in replies], [200]*34 + [429]*6)
        admitted = [data for code, data in replies if code == 200]
        self.assertEqual(len({row['ticket'] for row in admitted}), 34)
        self.assertCountEqual([row['position'] for row in admitted], [0, 0, *range(1, 33)])
        self.counts(2, 32)
        active, _, first = sorted(admitted, key=lambda row: row['position'])[:3]
        self.request('release', active['ticket'])
        self.assertEqual(self.request('poll', first['ticket'])['position'], 0)
        self.assertEqual(self.request('join')['position'], 32)
        self.counts(2, 32)


class ToolsPageTests(unittest.TestCase):
    def test_static_policy(self):
        page = (SITE / 'videobench/tools.html').read_bytes()
        verify_tools(page)
        for old, new in [
            (b'https://ensomnia.net/lab/videobench/tools.html', b'https://ensomnia.net/lab/videobench/'),
            (b"connect-src 'none'", b"connect-src 'self'"),
            (b'</head>', b'<meta name="videobench-queue" content="home"></head>'),
        ]:
            with self.subTest(change=new), self.assertRaises(SystemExit):
                verify_tools(page.replace(old, new))


class ReviewTests(unittest.TestCase):
    """Exercise the local HTTP boundary. Never connect to the provider."""

    def setUp(self):
        provider = patch('serve.HTTPSConnection')
        self.https = provider.start()
        self.addCleanup(provider.stop)
        self.conn = self.https.return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = json.dumps({
            'status': 'completed', 'output': [{'type': 'reasoning'}, {
                'type': 'message', 'role': 'assistant',
                'content': [{'type': 'output_text', 'text': 'Check the next pair.'}]}]}).encode()
        self.server = server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.addCleanup(server.server_close)
        server.assets = {}
        host = f'127.0.0.1:{server.server_port}'
        server.hosts = {host}
        self.headers = {'Origin': 'http://' + host, 'X-VideoBench': '1', 'Content-Type': 'application/json'}
        self.data = dict(confirmed=True, question='What changed?', evidence='Two gaps.', images=[])
        server.ai = OpenAIReview('fixture-credential', None)
        threading.Thread(target=server.serve_forever, args=(.01,), daemon=True).start()
        self.addCleanup(server.shutdown)

    def send(self, expected, body=None, headers=None, path=None):
        conn = HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)
        try:
            if body is None:
                conn.request('GET', path or '/_ai/status', headers=headers or {})
            else:
                raw = body if isinstance(body, bytes) else json.dumps(body).encode()
                conn.request('POST', path or '/_ai/review', raw, self.headers if headers is None else headers)
            response = conn.getresponse()
            self.assertEqual(response.status, expected)
            self.assertEqual(response.getheader('Cache-Control'), 'no-store')
            self.assertIsNone(response.getheader('Access-Control-Allow-Origin'))
            raw = response.read()
            self.assertNotIn(b'fixture-credential', raw)
            return json.loads(raw) if raw else None
        finally:
            conn.close()

    def test_local_only(self):
        self.server.ai = OpenAIReview('', None)
        self.assertEqual(self.send(200), {'available': False, 'model': 'gpt-5.4-mini'})
        self.send(503, self.data)
        self.server.ai = OpenAIReview('fixture-credential', 'https://outside.invalid')
        self.assertEqual(self.send(200), {'available': False, 'model': ''})
        self.send(503, self.data)
        self.server.ai = OpenAIReview('fixture-credential', 'gpt-4.1')
        self.assertEqual(self.send(200), {'available': True, 'model': 'gpt-4.1'})
        for headers in ({'Origin': 'null'}, {'X-VideoBench': '0'}, {'Host': 'outside.invalid'},
                        {'Sec-Fetch-Site': 'cross-site'}):
            self.send(403, self.data, {**self.headers, **headers})
        self.send(403, self.data, {})
        self.send(403, headers={'Sec-Fetch-Site': 'cross-site'})
        self.send(404, path='/_ai/status?debug')
        self.send(400, self.data, path='/_queue/join')
        del self.server.ai
        self.send(403, self.data)
        self.send(403)
        self.server.ai = OpenAIReview('fixture-credential', None)
        self.server.server_address = ('0.0.0.0', self.server.server_port)
        self.send(403, self.data)
        self.send(403)
        self.https.assert_not_called()

    def test_validate_before_sending(self):
        for bad in ({'confirmed': False}, {'confirmed': 1}, {'model': 'override'}, {'question': 'x'*1001},
                    {'evidence': 'x'*48001}, {'images': ['https://outside.invalid/x.jpg']},
                    {'images': ['data:image/jpeg;base64,AAAA']}, {'images': [self.jpeg(1048577)]},
                    {'images': [self.jpeg(11)] * 5}):
            self.send(400, {**self.data, **bad})
        self.send(400, json.dumps(self.data).replace('{', '{"confirmed":false,').encode())
        self.send(400, self.data, {**self.headers, 'Content-Type': 'text/plain'})
        self.send(400, self.data, {**self.headers, 'Transfer-Encoding': 'chunked'})
        self.send(413, b'', {**self.headers, 'Content-Length': str(6*1048576+1)})
        self.https.assert_not_called()

    @staticmethod
    def jpeg(size):
        data = b'\xff\xd8\xff' + b'\0'*(size - 5) + b'\xff\xd9'
        return 'data:image/jpeg;base64,' + base64.b64encode(data).decode()

    def test_request_and_redaction(self):
        images = [self.jpeg(1048576)]*4
        self.assertEqual(self.send(200, {**self.data, 'images': images}), {'answer': 'Check the next pair.'})
        self.https.assert_called_once_with('api.openai.com', timeout=60)
        method, path, payload, headers = self.conn.request.call_args.args
        self.assertEqual((method, path), ('POST', '/v1/responses'))
        self.assertEqual(headers, {'Content-Type': 'application/json', 'Authorization': 'Bearer fixture-credential'})
        request = json.loads(payload)
        self.assertIs(request['store'], False)
        self.assertEqual(request['model'], 'gpt-5.4-mini')
        content = request['input'][0]['content']
        self.assertEqual([part['image_url'] for part in content[1:]], images)
        self.assertEqual(json.loads(content[0]['text']), {'question': 'What changed?', 'evidence': 'Two gaps.'})
        self.response.status = 307
        self.send(502, self.data)
        self.assertEqual(self.https.call_count, 2)
        self.conn.request.side_effect = OSError('fixture-credential')
        self.send(502, self.data)
        self.assertEqual(self.conn.close.call_count, 3)


class LoopbackTests(unittest.TestCase):
    def test_local_queue(self):
        child = subprocess.Popen([sys.executable, '-B', str(TOOLS / 'serve.py'),
                                  '--port', '0', '--jobs', '1'], stdout=subprocess.PIPE, text=True)
        self.addCleanup(child.stdout.close)

        def stop():
            child.terminate()
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=3)

        self.addCleanup(stop)
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            self.assertTrue(selector.select(timeout=8), 'No startup URL from the local server')
            url = child.stdout.readline().strip()
        match = re.fullmatch(r'http://127\.0\.0\.1:(\d+)/videobench/', url)
        self.assertIsNotNone(match, url)
        port = int(match[1])
        origin = f'http://127.0.0.1:{port}'

        for suffix, mime in [('html', 'text/html'), ('js', 'text/javascript'), ('css', 'text/css')]:
            path = 'videobench/tools.' + suffix
            conn = HTTPConnection('127.0.0.1', port, timeout=4)
            try:
                conn.request('GET', '/' + path + '?v=beta10')
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(response.getheader('Content-Type').split(';')[0], mime)
                self.assertEqual(response.getheader('X-Content-Type-Options'), 'nosniff')
                self.assertEqual(response.read(), (SITE / path).read_bytes())
            finally:
                conn.close()
        conn = HTTPConnection('127.0.0.1', port, timeout=4)
        try:
            conn.request('GET', '/videobench/../tools/serve.py')
            self.assertEqual(conn.getresponse().status, 404)
        finally:
            conn.close()

        def post(action, ticket=None, headers=None, expected=200, payload=b''):
            if headers is None:
                headers = {'Origin': origin, 'X-VideoBench': '1'}
            if ticket:
                headers['X-Job'] = ticket
            conn = HTTPConnection('127.0.0.1', port, timeout=4)
            try:
                conn.request('POST', '/_queue/' + action, body=payload, headers=headers)
                response = conn.getresponse()
                body = response.read()
                self.assertEqual(response.status, expected, action)
                if expected == 200:
                    return json.loads(body)
            finally:
                conn.close()

        post('join', headers={'Origin': 'null', 'X-VideoBench': '1'}, expected=403)
        post('join', headers={'Origin': origin}, expected=403)
        post('join', headers={'Origin': 'http://localhost:' + str(port), 'X-VideoBench': '1'}, expected=403)
        post('join', payload=b'no media', expected=400)
        post('poll', expected=400)
        first = post('join')
        self.assertEqual(first['position'], 0)
        second = post('join')
        self.assertEqual(second['position'], 1)
        status = post('status')
        self.assertNotIn('ticket', status)
        self.assertEqual((status['limit'], status['running'], status['waiting']), (1, 1, 1))
        self.assertNotIn('ticket', post('release', first['ticket']))
        post('release', first['ticket'])
        post('poll', first['ticket'], expected=410)
        self.assertEqual(post('poll', second['ticket'])['position'], 0)
        post('release', second['ticket'])
        self.assertEqual(post('status')['running'], 0)


if __name__ == '__main__':
    unittest.main()
