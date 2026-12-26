#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run one VideoBench sweep across workers on the same local volume. See VARIANT-QUEUE.md."""
import argparse
from contextlib import closing, contextmanager, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import uuid

# The installed validator also loads the encoder. Never load code from a recipe or queue.
lab = runpy.run_path(str(Path(__file__).resolve().with_name('framealign-lab')))
avc = lab['avc']
Problem = lab['Problem']


class LostLease(Exception):
    pass


def emit(**values):
    print(json.dumps(values, separators=(',', ':'), allow_nan=False), flush=True)


def capabilities():
    """Distinguish listed formats from a successful local MP4 encode and readback."""
    errors = (OSError, subprocess.SubprocessError, argparse.ArgumentTypeError, ValueError)
    containers = ('mp4', 'mov', 'mxf', 'webm', 'mpegts', 'hls')
    try:
        listing = avc.run('ffmpeg', '-hide_banner', '-muxers', timeout=2).stdout
        names = set(re.findall(rb'^\s*E\s+(\w+)\s+', listing, re.M))
        muxers = {name: name.encode('ascii') in names for name in containers}
    except errors:
        muxers = dict.fromkeys(containers, False)
    try:
        avc.check_aac(timeout=1)
        aac = True
    except errors:
        aac = False
    try:
        ffprobe = avc.run('ffprobe', '-version', timeout=1).stdout.startswith(b'ffprobe version ')
    except errors:
        ffprobe = False
    video, encoders = {}, {}
    for codec in avc.CODECS:
        try:
            video[codec] = avc.supported_formats(codec, timeout=2)
        except errors:
            video[codec] = None
        profile = avc.profile(codec)
        tests = dict.fromkeys(profile['formats'], 'unavailable')
        for pixel in video[codec] or ():
            tests[pixel] = 'listed'
            if ffprobe and muxers['mp4'] and pixel in ('yuv420p', 'yuv420p10le'):
                try:
                    avc.test_encoder(codec, pixel)
                    tests[pixel] = 'passed'
                except errors:
                    tests[pixel] = 'failed'
        # Retain the v1 8-bit result. A pass never applies to other formats.
        encoders[codec] = dict(profile, test=tests['yuv420p'], format_tests=tests)
    return dict(schema='videobench.encoders.v1', video=video, aac=aac, ffprobe=ffprobe,
                muxers=muxers, encoders=encoders,
                test=dict(container='mp4', width=640, height=360, fps=30, frames=8,
                          pixel_format='yuv420p', bitrate_kbps=1200, audio=False))


@contextmanager
def write(db):
    db.execute('BEGIN IMMEDIATE')
    with db:
        yield


def connect(root, create=False):
    path = root / 'queue.sqlite3'
    if root.is_symlink() or path.is_symlink() or (not create and not path.is_file()):
        raise Problem('Choose an initialized, local queue directory.')
    db = sqlite3.connect(path.resolve().as_uri() + ('?mode=rwc' if create else '?mode=rw'),
                         uri=True, timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA synchronous = FULL')
    db.execute('PRAGMA trusted_schema = OFF')
    return db


def sync(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def initialize(args):
    source = avc.local_movie(args.master)
    cfg, specs = lab['settings'](args.recipe)
    avc.check_formats(specs)
    root = args.queue
    root.mkdir(mode=0o700)  # Never reuse or replace an existing directory.
    master = root / 'master.mp4'
    before = avc.signature(source)
    shutil.copyfile(source, master)
    if avc.signature(source) != before:
        raise Problem('Master changed during the copy. Start in a fresh directory.')
    sync(master)
    digest = avc.digest(master)
    with closing(connect(root, True)) as db, write(db):
        db.execute('CREATE TABLE sweep(recipe TEXT, source_sha256 TEXT, attempts INTEGER, lease INTEGER)')
        db.execute('INSERT INTO sweep VALUES(?,?,?,?)',
                   (json.dumps(cfg), digest, args.attempts, args.lease_seconds))
        db.execute("""CREATE TABLE jobs(
            id TEXT PRIMARY KEY, state TEXT DEFAULT 'queued', stage TEXT DEFAULT 'queued',
            worker TEXT, attempts INTEGER DEFAULT 0, token TEXT, deadline REAL,
            frame INTEGER DEFAULT 0, progress INTEGER DEFAULT 0, error TEXT,
            sha256 TEXT, bytes INTEGER, manifest_sha256 TEXT)""")
        db.executemany('INSERT INTO jobs(id) VALUES(?)',
                       [(f'VB{i+1:02d}',) for i in range(len(specs))])
    sync(root)
    emit(event='initialized', variants=len(specs), source_sha256=digest)


def valid_id(name):
    if not re.fullmatch(r'VB0[1-6]', name):
        raise Problem('Expected a variant ID from VB01 through VB06.')
    return name


def working(root, token):
    if not re.fullmatch('[a-f0-9]{32}', token):
        raise Problem('Invalid job identity.')
    return root / ('.part-' + token)


def verified_manifest(directory, row):
    name = valid_id(row['id'])
    movie, manifest = directory / (name + '.mp4'), directory / 'manifest.json'
    if (directory.is_symlink() or movie.is_symlink() or manifest.is_symlink()
            or not movie.is_file() or not manifest.is_file() or movie.stat().st_size != row['bytes']
            or avc.digest(movie) != row['sha256']):
        return None
    # Parse exactly the bytes we hashed. Match the existing queue export bound.
    limit = 8 * lab['MIB']
    with manifest.open('rb') as stream:
        raw = stream.read(limit + 1)
    if len(raw) <= limit and hashlib.sha256(raw).hexdigest() == row['manifest_sha256']:
        return raw
    return None


def verified(directory, row):
    return verified_manifest(directory, row) is not None


def check_job(directory, row, recipe, spec, source_sha256):
    """Expose readback only on explicit verification, never in monitor polling."""
    raw = verified_manifest(directory, row)
    if raw is None:
        return False
    try:
        record = json.loads(raw, object_pairs_hook=lab['unique'])
        output, = record['variants']
        start = recipe.get('start_seconds', 0)
        names = {'codec':'encoder', 'width':'requested_width', 'height':'requested_height'}
        if (record['schema'] != 'videobench.variants.v1' or record['source']['sha256'] != source_sha256
                or record['seconds'] != recipe['seconds'] or record.get('start_seconds', 0) != start
                or output['id'] != row['id'] or output['file'] != row['id'] + '.mp4'
                or output['bytes'] != row['bytes'] or output['sha256'] != row['sha256']
                or any(output[names.get(k, k)] != v for k, v in spec._asdict().items())):
            return False
        if 'receipt' in output:  # Earlier workers did not emit the display summary.
            receipt = avc.encode_receipt(spec, record['source'], output, start, recipe['seconds'])
            if output['receipt'] != receipt:
                return False
            row['receipt'] = receipt
        return True
    except (Problem, argparse.ArgumentTypeError, KeyError, ValueError, TypeError, IndexError,
            ArithmeticError, RecursionError, AttributeError):
        return False


def publish(root, db, prepared=None):
    # The prepared digests are durable *before* rename. On a restart either
    # directory is recoverable. Never replace a previous rendition, even on retry.
    for row in db.execute("SELECT * FROM jobs WHERE stage='publishing'").fetchall():
        source, dest = working(root, row['token']), root / valid_id(row['id'])
        if not os.path.lexists(dest):
            if source.is_symlink() or not source.is_dir():
                raise Problem('Prepared variant missing from this volume.')
            if row['token'] != prepared and not verified(source, row):
                raise Problem('Prepared variant changed during recovery.')
            source.rename(dest)
        elif os.path.lexists(source) or not verified(dest, row):
            raise Problem('Existing rendition conflicts with the prepared job.')
        sync(root)
        db.execute("""UPDATE jobs SET state='done', stage='done', progress=100, deadline=NULL,
                      token=NULL WHERE id=?""", (row['id'],))


def retry(db, token, attempts, message):
    db.execute("""UPDATE jobs SET state=CASE WHEN attempts>=? THEN 'failed' ELSE 'queued' END,
                  stage=CASE WHEN attempts>=? THEN 'failed' ELSE 'retry' END, error=?,
                  deadline=NULL, token=NULL WHERE state='running' AND token=? AND stage!='publishing'""",
               (attempts, attempts, message, token))


def claim(root, db, sweep, name):
    with write(db):
        publish(root, db)
        now = time.time()
        expired = db.execute("SELECT token FROM jobs WHERE state='running' AND deadline<=?", (now,)).fetchall()
        for row in expired:
            retry(db, row['token'], sweep['attempts'], 'Lease expired')
        row = db.execute("SELECT * FROM jobs WHERE state='queued' ORDER BY attempts,id LIMIT 1").fetchone()
        if row:
            token = uuid.uuid4().hex
            db.execute("""UPDATE jobs SET state='running', stage='reading', attempts=attempts+1,
                          deadline=?, token=?, worker=?, frame=0, progress=0, error=NULL WHERE id=?""",
                       (now + sweep['lease'], token, name, row['id']))
            row = db.execute('SELECT * FROM jobs WHERE token=?', (token,)).fetchone()
    # An expired worker can never publish. Discard only its private scratch data.
    for old in expired:
        shutil.rmtree(working(root, old['token']), ignore_errors=True)
    return row


def encode(root, db, sweep, row, cfg, spec):
    token, name = row['token'], valid_id(row['id'])
    temporary = working(root, token)
    stop = threading.Event()
    lost = threading.Event()

    def update(conn, fields, values):
        with write(conn):
            now = time.time()
            changed = conn.execute("UPDATE jobs SET " + fields + """
                WHERE state='running' AND token=? AND deadline>? AND stage!='publishing'""",
                                   (*values, token, now))
            if not changed.rowcount:
                raise LostLease()

    def heartbeat():
        try:
            with closing(connect(root)) as other:
                while not stop.wait(min(5, sweep['lease'] / 3)):
                    update(other, 'deadline=?', (time.time() + sweep['lease'],))
        except (LostLease, sqlite3.Error, Problem):
            lost.set()

    def progress(info):
        if lost.is_set():
            raise LostLease()
        duration = info['durationUs']
        percent = min(99, max(0, info['elapsedUs'] * 100 // duration)) if duration else 0
        update(db, 'stage=?, frame=?, progress=?', (info['stage'], info['frame'], percent))

    pulse = threading.Thread(target=heartbeat, daemon=True)
    pulse.start()
    try:
        # The encoder sees one slot per process, so suppress its local VB01
        # summary and persist the actual queue slot in the finished manifest.
        with redirect_stdout(io.StringIO()):
            record = avc.encode(root / 'master.mp4', temporary, cfg['seconds'], [spec],
                                start_seconds=cfg.get('start_seconds', 0), progress=progress)
        if record['source']['sha256'] != sweep['source_sha256']:
            raise Problem('The queued master changed.')
        variant, = record['variants']
        output = temporary / (name + '.mp4')
        (temporary / variant['file']).rename(output)
        variant.update(id=name, file=output.name)
        manifest = temporary / 'manifest.json'
        manifest.write_text(json.dumps(record, allow_nan=False) + '\n', encoding='utf-8')
        sync(output)
        sync(manifest)
        sync(temporary)
        update(db, "stage='publishing', sha256=?, bytes=?, manifest_sha256=?",
               (variant['sha256'], variant['bytes'], avc.digest(manifest)))
    finally:
        stop.set()
        pulse.join()


def worker(root, db, sweep, args):
    cfg, specs = lab['validate_settings'](json.loads(sweep['recipe']))
    idle_since = None
    while True:
        row = claim(root, db, sweep, args.name)
        if not row:
            if args.once:
                break
            if db.execute("SELECT 1 FROM jobs WHERE state IN ('running','queued')").fetchone():
                idle_since = None
            else:
                idle_since = idle_since or time.monotonic()
                if time.monotonic() - idle_since >= args.idle_seconds:
                    break
            time.sleep(0.25)
            continue
        idle_since = None
        emit(event='claimed', id=row['id'], worker=args.name, attempts=row['attempts'])
        try:
            encode(root, db, sweep, row, cfg, specs[int(valid_id(row['id'])[2:])-1])
        except (LostLease, Problem, OSError, ValueError, ArithmeticError, KeyError, IndexError,
                subprocess.SubprocessError, argparse.ArgumentTypeError) as exc:
            with write(db):
                error = str(exc) if isinstance(exc, (Problem, argparse.ArgumentTypeError)) else 'Encoder failed'
                retry(db, row['token'], sweep['attempts'], error)
            shutil.rmtree(working(root, row['token']), ignore_errors=True)
        with write(db):
            publish(root, db, row['token'])
        current = db.execute('SELECT state FROM jobs WHERE id=?', (row['id'],)).fetchone()[0]
        emit(event='finished', id=row['id'], state=current)
        if args.once:
            break
    return int(bool(db.execute("SELECT 1 FROM jobs WHERE state='failed'").fetchone()))


def change(db, action, variant, attempt=None):
    # Recheck under the write lock. A stale click cannot stop a replacement
    # worker or revoke a lease that already committed its publication.
    if variant is not None:
        valid_id(variant)
    if action == 'cancel':
        return db.execute("""UPDATE jobs SET state='cancelled', stage='cancelled',
            deadline=NULL, token=NULL, error=NULL WHERE state IN ('running','queued')
            AND stage!='publishing' AND (? IS NULL OR id=?)
            AND (? IS NULL OR attempts=?)""", (variant, variant, attempt, attempt)).rowcount
    if action != 'retry' or variant is None:
        raise Problem('Choose one variant to retry.')
    # Preserve the attempt count in the export. A manual restart after the
    # automatic budget is spent authorizes one additional attempt only.
    return db.execute("""UPDATE jobs SET state='queued', stage='retry', worker=NULL,
        error=NULL, frame=0, progress=0 WHERE id=? AND state IN ('failed','cancelled')
        AND (? IS NULL OR attempts=?)""", (variant, attempt, attempt)).rowcount


def panel(root):
    """Bind a local monitor to a single initialized queue. Never publish paths or receipts."""
    path = root/'queue.sqlite3'
    pinned = path.stat()
    with closing(connect(root)) as db:
        sweep = db.execute('SELECT recipe,attempts FROM sweep').fetchone()
        if sweep is None:
            raise Problem('Queue has not been initialized.')
        recipe, _ = lab['validate_settings'](json.loads(sweep['recipe']))
    ids = [f'VB{i+1:02d}' for i in range(len(recipe['variants']))]
    # Take a snapshot when the operator attaches the local monitor. Requests
    # from a browser never launch probes or choose a program to execute.
    local = capabilities()

    def request(action, attempt):
        operation, _, variant = action.partition('/')
        if action != 'status':
            if operation not in ('cancel','retry') or variant not in ids:
                return 404, {}
            if not re.fullmatch(r'[0-9]{1,9}', attempt or ''):
                return 400, {}
        if root.is_symlink() or path.is_symlink() or not os.path.samestat(pinned, path.stat()):
            return 409, {'error':'changed'}
        with closing(connect(root)) as db:
            if action != 'status':
                with write(db):
                    if not change(db, operation, variant, int(attempt)):
                        return 409, {'error':'stale'}
            rows = [dict(row) for row in db.execute("""SELECT id,state,stage,attempts,
                    frame,progress,deadline,worker,error FROM jobs ORDER BY id LIMIT 7""")]
        if [row['id'] for row in rows] != ids:
            return 409, {'error':'changed'}
        for row, spec in zip(rows, recipe['variants']):
            deadline = row.pop('deadline')
            row['expired'] = bool(deadline and row['stage'] != 'publishing' and deadline <= time.time())
            # Only render bounded, non-path worker labels. No exception strings:
            # an OS error can contain a full private filename.
            if not re.fullmatch(r'[A-Za-z0-9_-]{1,32}', row['worker'] or ''):
                row['worker'] = None
            error = row.pop('error')
            row['reason'] = ('Lease expired' if error == 'Lease expired' else
                             'Check input, encoder and free space' if error else None)
            row['settings'] = spec
        return 200, {'jobs':rows, 'attempt_limit':sweep['attempts'], 'seconds':recipe['seconds'],
                     'local_capabilities':local}
    return request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('capabilities', help='List recipe formats on this host without opening a queue or master.')
    init, run, status, cancel, restart = [commands.add_parser(x) for x in ('init', 'worker', 'status', 'cancel', 'retry')]
    for command in (init, run, status, cancel, restart):
        command.add_argument('queue', type=avc.local_path)
    init.add_argument('master', type=avc.local_path)
    init.add_argument('recipe', type=avc.local_path)
    init.add_argument('--attempts', type=int, choices=range(1, 11), default=3)
    init.add_argument('--lease-seconds', type=int, choices=range(2, 3601), metavar='2..3600', default=30)
    lifespan = run.add_mutually_exclusive_group()
    lifespan.add_argument('--once', action='store_true')
    lifespan.add_argument('--idle-seconds', type=int, choices=range(0,3601), metavar='0..3600', default=0)
    run.add_argument('--name', default=socket.gethostname())
    status.add_argument('--verify', action='store_true')
    for command in (cancel, restart):
        command.add_argument('--variant', choices=[f'VB{i:02d}' for i in range(1, 7)], required=command is restart)
    args = parser.parse_args()
    if args.action == 'capabilities':
        emit(**capabilities())
        return 0
    root = args.queue
    if args.action == 'init':
        initialize(args)
        return 0
    with closing(connect(root)) as db:
        sweep = db.execute('SELECT * FROM sweep').fetchone()
        if args.action == 'worker':
            return worker(root, db, sweep, args)
        if args.action in ('cancel','retry'):
            with write(db):
                publish(root, db)
                if args.variant and not db.execute('SELECT 1 FROM jobs WHERE id=?', (args.variant,)).fetchone():
                    raise Problem('Unknown variant.')
                count = change(db, args.action, args.variant)
            emit(event='cancelled' if args.action == 'cancel' else 'requeued', count=count)
            return 0
        rows = [dict(row) for row in db.execute("""SELECT id,state,stage,attempts,worker,frame,progress,
                deadline AS lease_expires_at,
                sha256,bytes,manifest_sha256,error FROM jobs ORDER BY id""")]
        recipe, specs = lab['validate_settings'](json.loads(sweep['recipe']))
        ok = None
        if args.verify:
            master = root / 'master.mp4'
            ok = ([row['id'] for row in rows] == [f'VB{i+1:02d}' for i in range(len(specs))]
                  and not master.is_symlink() and master.is_file() and avc.digest(master) == sweep['source_sha256'])
        for index, row in enumerate(rows):
            done = row['state'] == 'done'
            row['file'] = row['id'] + '/' + row['id'] + '.mp4' if done else None
            if args.verify:
                ok = ok and done and check_job(root / row['id'], row, recipe, specs[index], sweep['source_sha256'])
        if ok is False:
            for row in rows:
                row.pop('receipt', None)
        emit(source_sha256=sweep['source_sha256'], recipe=recipe, verified=ok, jobs=rows)
        return int(ok is False)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (Problem, argparse.ArgumentTypeError) as exc:
        sys.exit(str(exc))
    except (sqlite3.Error, OSError, ValueError, ArithmeticError, IndexError, KeyError,
            TypeError, subprocess.SubprocessError, RecursionError):
        sys.exit('Queue operation failed. Check the local paths, permissions, space and installed tools.')
