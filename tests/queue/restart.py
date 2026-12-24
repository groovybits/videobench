#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Four generated variants across two isolated Docker or Podman workers. No bind mounts."""
import argparse
from contextlib import nullcontext
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
import uuid

RUN = '/jobs/sweep'
RECIPE = dict(schema='videobench.sweep.v1', start_seconds=1, seconds=5,
              variants=[dict(crf=18 + i*4, preset='medium') for i in range(4)])
SLOT = ['VB01', 'VB02', 'VB03', 'VB04']
# The controller reads the real same-origin monitor API inside its own isolated
# network namespace. No port is published, even on the test machine.
QUERY = """
import http.client,json,sys,time
end=time.monotonic()+40
while True:
    conn=http.client.HTTPConnection('127.0.0.1',8080,timeout=4)
    try:
        conn.request('POST','/_variants/'+sys.argv[1],headers={
            'Origin':'http://127.0.0.1:8080','X-VideoBench':'1','X-Variant-Attempt':'0'})
        res=conn.getresponse()
        assert res.status==200,res.status
        report=json.loads(res.read())
        if sys.argv[2]=='now' or any(j['stage']=='encoding' and 0<j['progress']<95
                                     for j in report['jobs']):
            print(json.dumps(report))
            break
    except ConnectionRefusedError:
        pass
    finally:
        conn.close()
    assert time.monotonic()<end,'No active frame progress'
    time.sleep(.04)
"""


def run(*args, timeout=60):
    return subprocess.check_output(args, text=True, timeout=timeout).strip()


def reopen(binary, export, pin, root):
    def execute(*args):
        return json.loads(run(binary, *args))

    library = root/'library'
    tape = execute('import-queue', library, 'Container recovery', export, pin)
    assert tape['queue']['sha256'] == pin
    data = json.loads((export/'Queue.json').read_text())
    for item in data['variants']:
        target = root/item['id']
        review = execute('open', library, tape['id'], item['id'], target)
        assert review['variant'] == item['id'] and review['recipe'] == RECIPE
        settings = json.loads((target/'Tape.json').read_text())['settings']
        assert settings['startMs'] == [1000, 0] and settings['lengthMs'] == 5000
        for name, record in [('A.mp4', data['source']), ('B.mp4', item)]:
            assert hashlib.sha256((target/name).read_bytes()).hexdigest() == record['sha256']
    print('PASS native TapeDeck imported and reopened four verified pairs with recipe and cue')


def check(engine, image, binary, output):
    def cli(*args, **kwargs):
        return run(engine, *args, **kwargs)

    volume = 'videobench-restart-' + uuid.uuid4().hex
    ids = []
    common = ['--pull=never', '--network=none', '--read-only', '--cap-drop=ALL',
              '--security-opt=no-new-privileges', '--pids-limit=128', '--no-healthcheck',
              '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=64m', '-v', volume + ':/jobs']

    def create(*args):
        cid = cli('create', *common, *args)
        assert re.fullmatch('[a-f0-9]{64}', cid)
        ids.append(cid)
        return cid

    def control(*args):
        return cli('run', '--rm', *common, *args)

    def monitor(action='status', when='now'):
        return json.loads(cli('exec', panel, 'python3', '-IBc', QUERY, action, when))['jobs']

    assert cli('volume', 'create', volume) == volume
    try:
        control('--entrypoint', 'ffmpeg', image, '-v', 'error', '-nostdin', '-f', 'lavfi',
                '-i', 'testsrc2=s=640x360:r=24:d=6', '-c:v', 'libx264', '-preset', 'ultrafast',
                '-threads', '1', '-n', '/jobs/master.mp4')
        control('--entrypoint', 'python3', image, '-IBc',
                'import sys;open("/jobs/sweep.json","x").write(sys.argv[1])', json.dumps(RECIPE))
        control(image, 'jobs', 'init', RUN, '/jobs/master.mp4', '/jobs/sweep.json',
                '--lease-seconds', '4')
        panel = create(image, 'player', '--variant-queue', RUN)
        cli('start', panel)
        assert monitor('cancel/VB04')[3]['state'] == 'cancelled'
        assert monitor('retry/VB04')[3]['state'] == 'queued'
        workers = {name:create('--cpus=0.5', image, 'jobs', 'worker', RUN, '--name', name)
                   for name in ('one', 'two')}
        cli('start', *workers.values())
        rows = monitor(when='encoding')
        assert {row['worker'] for row in rows if row['state'] == 'running'} == set(workers)
        victim = next(row for row in rows if row['stage']=='encoding' and 0<row['progress']<95)
        worker = workers[victim['worker']]
        cli('kill', '--signal', 'KILL', worker)
        assert int(cli('wait', worker)) != 0
        cli('start', worker)
        print('Interrupted and restarted', victim['worker'], victim['id'], victim['progress'], '%', flush=True)
        for worker in workers.values():
            assert cli('wait', worker, timeout=180) == '0', cli('logs', worker)
        final = monitor()
        assert [row['id'] for row in final] == SLOT
        assert all(j['state']=='done' and j['progress']==100 for j in final)
        assert all(j['attempts'] == 1 + int(j['id']==victim['id']) for j in final)
        report = json.loads(control(image,'jobs','status',RUN,'--verify'))
        assert report['verified'] and report['recipe']==RECIPE
        assert len({j['sha256'] for j in report['jobs']}) == len(SLOT)
        inventory = cli('exec', panel, 'python3', '-IBc',
                        'import pathlib;print(*sorted(p.name for p in pathlib.Path("/jobs/sweep").iterdir()))')
        assert inventory.split() == [*SLOT, 'master.mp4', 'queue.sqlite3']
        pin = json.loads(control(image,'tape','export',RUN,'/jobs/export'))['sha256']
        verified = json.loads(control(image,'tape','verify','/jobs/export','--sha256',pin))
        assert verified['verified'] and verified['variants'] == SLOT
        print('PASS 4 distinct outputs, attempts', [j['attempts'] for j in final],
              'with no scratch jobs, verified export')
        if binary or output:
            with (nullcontext(output) if output else tempfile.TemporaryDirectory(prefix='vb-reopen-')) as directory:
                root = Path(directory).resolve()
                if output:
                    root.mkdir(mode=0o700)
                export = root/'export'
                cli('cp', panel+':/jobs/export', export)
                assert hashlib.sha256((export/'Queue.json').read_bytes()).hexdigest() == pin
                if output:
                    (root/'receipt.json').write_text(json.dumps(dict(sha256=pin, jobs=final), indent=2)+'\n')
                if binary:
                    reopen(binary, export, pin, root)
    finally:
        # Only IDs returned by this run, then its own uniquely named scratch volume.
        if ids:
            cli('rm','-f',*ids)
        cli('volume','rm',volume)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', choices=['docker','podman'], default='docker')
    parser.add_argument('--image', default='localhost/ensomnia-videobench:local')
    parser.add_argument('--tapedeck', help='Also import and reopen all four variants using this local TapeDeck binary')
    parser.add_argument('--output', type=Path, help='Keep generated fixtures in this new directory for local review')
    args = parser.parse_args()
    if not __debug__ or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.:/_@-]*', args.image):
        parser.error('Use an existing local image and enable Python assertions.')
    if args.output and (args.output.exists() or args.output.is_symlink()):
        parser.error('Choose a new output folder.')
    check(args.engine, args.image, args.tapedeck, args.output)
