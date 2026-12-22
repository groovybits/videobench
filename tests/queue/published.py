"""Opt-in Podman check of two pinned, public VideoBench builds and rollback."""
import argparse
import io
import json
from pathlib import Path
import socket
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import time
from http.client import HTTPConnection, HTTPException

ROOT = Path(__file__).resolve().parents[2]
IMAGE = 'ghcr.io/groovybits/videobench'


def podman(*args, timeout=40):
    return subprocess.check_output(['podman', *args], text=True, timeout=timeout).strip()


def snapshot(folder, revision):
    # Each image must serve its own source revision, including during rollback.
    bundle = subprocess.check_output(['git', 'archive', revision, 'tools', 'lab',
                                      'tests/queue/container.py'], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(bundle)) as files:
        files.extractall(folder, filter='data')


def check(record, platform, jobs, root, shelf):
    digest = record[platform]['manifest']
    image = IMAGE + '@' + digest
    if subprocess.run(['podman', 'image', 'exists', image]).returncode:
        podman('pull', '--quiet', '--platform', platform, image, timeout=150)
    meta = json.loads(podman('image', 'inspect', image))[0]
    assert meta['Digest'] == digest
    assert meta['Os'] + '/' + meta['Architecture'] == platform
    assert meta['Labels']['org.opencontainers.image.revision'] == record['revision']
    print(platform, digest, jobs, 'slots', flush=True)
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        port = s.getsockname()[1]
    start = time.monotonic()
    cid = podman('run', '-d', '--rm', '--platform', platform, '--pull=never', '--read-only',
                 '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit', '96',
                 '--memory', '160m', '--cpus=1', '-e', f'VIDEOBENCH_JOBS={jobs}',
                 '-e', f'VIDEOBENCH_PORT={port}', '-p', f'127.0.0.1:{port}:8080', image)
    try:
        for _ in range(60):
            conn = HTTPConnection('127.0.0.1', port, timeout=2)
            try:
                conn.request('GET', '/videobench/')
                response = conn.getresponse()
                html = response.read()
                if response.status == 200:
                    break
            except (OSError, HTTPException):
                pass
            finally:
                conn.close()
            time.sleep(.2)
        else:
            raise RuntimeError('Image startup failed')
        assert (b'console.css?v=shelf1' in html) == shelf
        print('Ready in seconds', round(time.monotonic() - start, 3), flush=True)
        subprocess.run([sys.executable, '-B', root / 'tests/queue/container.py', '--port',
                        str(port), '--jobs', str(jobs)], check=True, timeout=40)
        print('Memory after checks', podman('stats', '--no-stream', '--format', '{{.MemUsage}}', cid))
    finally:
        if subprocess.run(['podman', 'container', 'exists', cid]).returncode == 0:
            podman('stop', '-t', '2', cid)


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Enable Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('platform', choices=['linux/amd64', 'linux/arm64'])
    platform = parser.parse_args().platform
    data = json.loads(Path(__file__).with_name('published-images.json').read_text())
    current, previous = data['indexes']
    assert data['registry'] == IMAGE
    with TemporaryDirectory(prefix='videobench-images-') as folder:
        old, new = Path(folder)/'previous', Path(folder)/'current'
        snapshot(old, previous['revision'])
        snapshot(new, current['revision'])
        check(previous, platform, 1, old, False)
        check(current, platform, 3, new, True)
        check(previous, platform, 1, old, False)
    print('PASS published Beta 6, development build and rollback')
