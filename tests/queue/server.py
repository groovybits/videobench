"""Run all checks with python3 -B tests/queue/server.py, or append QueueTests for no sockets."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import selectors
import subprocess
import sys
import threading
import unittest

TOOLS = Path(__file__).resolve().parents[2] / 'tools'
sys.path.insert(0, str(TOOLS))
from serve import Jobs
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
