"""Test an isolated, freshly started local VideoBench container."""
import argparse
import http.client
import json
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'tools'))
from verify import FILES, SITE, verify_tools


def test(port, expected):
    def request(path, action='GET', token=None):
        conn = http.client.HTTPConnection('127.0.0.1', port, timeout=4)
        headers = {'Origin': f'http://127.0.0.1:{port}', 'X-VideoBench': '1'}
        if token:
            headers['X-Job'] = token
        try:
            conn.request(action, path, headers=headers)
            res = conn.getresponse()
            data = res.read()
            assert res.status == 200, (path, res.status)
            return data
        finally:
            conn.close()

    def queue(action, token=None):
        return json.loads(request('/_queue/' + action, 'POST', token))

    for attempt in range(30):
        try:
            html = request('/videobench/')
            break
        except (OSError, http.client.HTTPException):
            if attempt == 29:
                raise
            time.sleep(0.5)
    assert b'name="videobench-queue" content="home"' in html
    assert b"connect-src 'self'" in html
    for name in FILES:
        if name != 'videobench/index.html':
            data = request('/' + name)
            assert data == (SITE / name).read_bytes(), name
            if name == 'videobench/tools.html':
                verify_tools(data)
    before = queue('status')
    assert before['limit'] == expected and before['running'] == before['waiting'] == 0
    tickets = []
    try:
        for i in range(expected+1):
            job = queue('join')
            tickets.append(job['ticket'])
            assert job['position'] == int(i == expected)
        assert queue('status')['waiting'] == 1
        queue('release', tickets[0])
        assert queue('poll', tickets[-1])['position'] == 0
    finally:
        for ticket in tickets:
            queue('release', ticket)
    assert queue('status')['running'] == 0
    print(f'{len(FILES)} assets, {expected} slots, waiting, promotion and release passed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--jobs', type=int, default=1)
    args = parser.parse_args()
    if not __debug__:
        parser.error('Enable Python assertions')
    test(args.port, args.jobs)
