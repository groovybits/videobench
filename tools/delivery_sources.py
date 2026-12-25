# SPDX-License-Identifier: LGPL-2.1-or-later
"""Read completed local VideoBench queues or single-source encoder sweeps."""
import argparse
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import sys

HERE = Path(__file__).resolve().parent
tape = runpy.run_path(str(HERE / 'queue-tape.py'))
lab = tape['lab']
avc = lab['avc']
MIB = lab['MIB']


def require(condition):
    if not condition:
        raise ValueError('Invalid delivery input.')


def check(path, *, directory=False):
    info = path.lstat()
    require(not getattr(info, 'st_flags', 0) & getattr(stat, 'SF_DATALESS', 0))
    if directory:
        require(stat.S_ISDIR(info.st_mode))
    else:
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size > 0)
    return info.st_size


def manifest(path, job=None):
    check(path)
    # Indented sweep JSON can include seven clocks of up to 100,000 pictures.
    data = tape['read'](path, (8 if job else 32) * MIB)
    if job:
        require(tape['digest'](data) == job['manifest_sha256'])
    record = tape['load'](data)
    require(record['schema'] == 'videobench.variants.v1')
    items = record['variants']
    require(type(items) is list and 1 <= len(items) <= 6)
    return record


def window(record):
    start, seconds = record.get('start_seconds', 0), record['seconds']
    avc.validate_interval(start, seconds)
    source = record['source']
    require(re.fullmatch('[a-f0-9]{64}', source['sha256']))
    require(type(source['bytes']) is int and source['bytes'] > 0)
    clock = source['window_pts_us']
    require(type(clock) is list and 1 <= len(clock) <= avc.MAX_PICTURES
            and source['window_pictures'] == len(clock) and clock[0] == 0
            and all(type(t) is int for t in clock) and all(a < b for a, b in zip(clock, clock[1:])))
    total, first, length = (source[k] for k in ('duration_us', 'window_start_us', 'window_duration_us'))
    require(all(type(n) is int for n in (total, first, length)))
    # The first sampled picture can fall after the requested cut.
    begin = start * 1_000_000
    duration = total - begin if seconds == 'end' else seconds * 1_000_000
    require(begin <= first and length > 0 and first + length == min(total, begin + duration))
    return dict(source_sha256=source['sha256'], start_us=begin, duration_us=duration)


def row(path, label, item, interval):
    require(item['id'] == label and type(item['bytes']) is int and item['bytes'] == check(path))
    require(re.fullmatch('[a-f0-9]{64}', item['sha256']))
    return dict(id=label, path=path, sha256=item['sha256'], bytes=item['bytes'], **interval)


def sweep(root):
    record = manifest(root / 'manifest.json')
    interval = window(record)
    rows = []
    fields = {'codec': 'encoder', 'width': 'requested_width', 'height': 'requested_height'}
    for i, item in enumerate(record['variants'], 1):
        label = f'VB{i:02d}'
        spec = avc.recipe(**{k: item[fields.get(k, k)] for k in avc.Recipe._fields})
        receipt = avc.encode_receipt(spec, record['source'], item, record.get('start_seconds', 0), record['seconds'])
        require(item.get('receipt', receipt) == receipt)
        # Construct the encoder's expected basename. Never resolve a supplied path.
        rate = f'{spec.bitrate_kbps}k' if spec.bitrate_kbps else f'crf{spec.crf}'
        gop = f'-g{spec.max_gop}' if spec.max_gop else ''
        b = f'-bf{spec.max_b_frames}' if spec.max_b_frames is not None else ''
        name = f'{label}-{rate}-{spec.preset}{gop}{b}.mp4'
        require(item['file'] == name)
        path = root / name
        rows.append(row(path, label, item, interval))
        require(tape['media'](path, item['sha256']) == item['bytes'])
    # A truncated manifest can still contain valid checksums for its first slots.
    require(set(root.glob('VB[0-9][0-9]-*.mp4')) == {r['path'] for r in rows})
    return rows


def queue(root):
    # Preflight every path the status tool can open. Avoid SQLite recovery or
    # WAL files in the input directory. Finished queues use rollback journals.
    database = root / 'queue.sqlite3'
    check(database)
    require(not any(os.path.lexists(str(database) + ext) for ext in ('-journal', '-wal', '-shm')))
    with tape['regular'](database) as stream:
        require(stream.read(20)[18:] == b'\x01\x01')
    master_size = check(root / 'master.mp4')
    labels = []
    for i in range(1, 7):
        label = f'VB{i:02d}'
        folder = root / label
        if os.path.lexists(folder):
            check(folder, directory=True)
            check(folder / 'manifest.json')
            check(folder / (label + '.mp4'))
            labels.append(label)

    result = subprocess.run([sys.executable, '-IB', HERE / 'variant-queue.py', 'status', root, '--verify'],
                            stdin=subprocess.DEVNULL, capture_output=True, check=True)
    status = tape['load'](result.stdout)
    jobs = status['jobs']
    require(status['verified'] is True and labels and [job['id'] for job in jobs] == labels)
    rows = []
    for label, job in zip(labels, jobs):
        require(job['state'] == job['stage'] == 'done' and job['progress'] == 100)
        require(job['file'] == f'{label}/{label}.mp4')
        folder = root / label
        record = manifest(folder / 'manifest.json', job)
        source = record['source']
        require(source['sha256'] == status['source_sha256'] and source['bytes'] == master_size)
        interval = window(record)
        require(not rows or interval['duration_us'] == rows[0]['duration_us'])
        rows.append(row(folder / (label + '.mp4'), label, job, interval))
    return rows


def collect(kind: str, root: Path) -> list[dict]:
    """Return verified MP4 paths and requested windows. Copy and rehash before use."""
    if kind not in ('queue', 'sweep'):
        raise ValueError('Choose a queue or a sweep.')
    try:
        root = avc.local_path(str(root)).absolute()
        for parent in reversed(root.parents):
            # macOS exposes its system temporary directories through these aliases.
            if sys.platform == 'darwin' and parent in (Path('/tmp'), Path('/var')):
                continue
            check(parent, directory=True)
        check(root, directory=True)
        root = root.resolve(strict=True)
        return queue(root) if kind == 'queue' else sweep(root)
    except (OSError, ValueError, TypeError, KeyError, IndexError, AttributeError, ArithmeticError,
            RecursionError, lab['Problem'], argparse.ArgumentTypeError, subprocess.SubprocessError):
        raise ValueError(f'Use a complete, unchanged local {kind} with regular files.') from None
