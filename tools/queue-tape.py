#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Export verified variants and open a master/encode pair without the queue."""
import argparse
from contextlib import contextmanager, nullcontext
import hashlib
import json
import os
from pathlib import Path
import runpy
import stat
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
lab = runpy.run_path(str(HERE/'framealign-lab'))
MIB = 1024 * 1024


def require(ok, message='Invalid or changed tape. Check the folder and original receipt.'):
    if not ok:
        raise ValueError(message)


def payload(data):
    return (json.dumps(data, sort_keys=True, allow_nan=False, separators=(',', ':'))+'\n').encode()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def load(raw):
    return json.loads(raw, object_pairs_hook=lab['unique'])


@contextmanager
def regular(path):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as source:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
        yield source
        require(os.fstat(fd).st_ctime_ns == info.st_ctime_ns)


def read(path, limit=MIB):
    with regular(path) as source:
        data = source.read(limit + 1)
        require(0 < len(data) <= limit)
        return data


def media(path, expected, destination=None):
    sha = hashlib.sha256()
    size = 0
    with regular(path) as source, (destination.open('xb') if destination else nullcontext()) as target:
        for chunk in iter(lambda: source.read(MIB), b''):
            size += len(chunk)
            sha.update(chunk)
            if target:
                target.write(chunk)
        if target:
            os.fchmod(target.fileno(), 0o600)
            target.flush()
            os.fsync(target.fileno())
        require(size > 0 and sha.hexdigest() == expected, 'A video differs from the original receipt.')
    return size


@contextmanager
def publish(source, destination):
    require(not source.is_symlink() and source.is_dir(), 'Choose a local folder.')
    require(not os.path.lexists(destination) and not destination.resolve().is_relative_to(source.resolve()),
            'Choose a new folder outside the source.')
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix='.queue-tape-') as tmp:
        stage = Path(tmp)/'verified'
        stage.mkdir(mode=0o700)
        yield stage
        destination.mkdir(mode=0o700)
        stage.rename(destination)


def write(path, data):
    with path.open('xb') as out:
        os.fchmod(out.fileno(), 0o600)
        out.write(data)
        out.flush()
        os.fsync(out.fileno())


def tape(recipe, master, item):
    def deck(side, label, info):
        return dict(side=side, label=label, ext='mp4', bytes=info['bytes'], sha256=info['sha256'])
    # The worker rebases B at zero. The original master retains its full timeline.
    settings = dict(sides=['a', 'b'], startMs=[recipe.get('start_seconds', 0)*1000, 0])
    if recipe['seconds'] != 'end':
        settings['lengthMs'] = recipe['seconds']*1000
    return payload(dict(format='groovy-tape/1', settings=settings,
                        decks=[deck('a', 'master.mp4', master), deck('b', item['id']+'.mp4', item)]))


def filename(index):
    return 'B.mp4' if index == 1 else f'VB{index:02}.mp4'


def export(queue, out):
    with publish(queue, out) as stage:
        process = subprocess.run([sys.executable, '-IB', str(HERE/'variant-queue.py'),
                                  'status', str(queue.resolve()), '--verify'], capture_output=True)
        require(process.returncode == 0, 'Export needs a completed queue. Run status --verify to check each job.')
        status = load(process.stdout)
        recipe, specs = lab['validate_settings'](status['recipe'])
        jobs = status['jobs']
        require(status['verified'] is True and len(jobs) == len(specs) and
                all(j['state'] == 'done' for j in jobs), 'Wait until every variant is complete and verified.')
        master = dict(sha256=status['source_sha256'])
        master['bytes'] = media(queue/'master.mp4', master['sha256'], stage/'A.mp4')
        items = []
        for i, job in enumerate(jobs, 1):
            label = f'VB{i:02}'
            root = queue/label
            require(job['id'] == label and job['file'] == f'{label}/{label}.mp4' and
                    not root.is_symlink() and root.is_dir())
            raw = read(root/'manifest.json', 8*MIB)
            require(digest(raw) == job['manifest_sha256'])
            manifest = load(raw)
            require(manifest['schema'] == 'videobench.variants.v1' and
                    manifest['source']['sha256'] == master['sha256'] and
                    manifest['source']['bytes'] == master['bytes'] and
                    manifest['seconds'] == recipe['seconds'] and
                    manifest.get('start_seconds', 0) == recipe.get('start_seconds', 0))
            variant, = manifest['variants']
            names = {'codec':'encoder', 'width':'requested_width', 'height':'requested_height'}
            require(variant['id'] == label and variant['file'] == label+'.mp4' and
                    all(variant[names.get(key, key)] == value for key, value in specs[i-1]._asdict().items()),
                    'The worker settings differ from the saved sweep.')
            size = media(root/(label+'.mp4'), job['sha256'], stage/filename(i))
            require(size == job['bytes'] == variant['bytes'] and variant['sha256'] == job['sha256'])
            # Keep the readback and provenance, excluding commands, paths and host names.
            items.append(dict(id=label, bytes=size, sha256=job['sha256'], manifest_sha256=digest(raw),
                              attempts=job['attempts'], codec=variant['codec'], frames=variant['window_pictures'],
                              width=variant['width'], height=variant['height'], elapsed_ms=variant.get('elapsed_ms')))
        sweep = payload(recipe)
        require(len(sweep) <= 8192)
        archive = payload(dict(schema='videobench.queue-tape.v1', source=master,
                               sweep_sha256=digest(sweep), variants=items))
        write(stage/'sweep.json', sweep)
        write(stage/'Tape.json', tape(recipe, master, items[0]))
        write(stage/'Queue.json', archive)
    return dict(sha256=digest(archive), variants=[job['id'] for job in items])


def verify(folder, pin=None, selected=None, stage=None):
    require(not folder.is_symlink() and folder.is_dir())
    raw = read(folder/'Queue.json')
    require(pin is None or digest(raw) == pin, 'Queue.json differs from the supplied SHA-256.')
    archive = load(raw)
    sweep = read(folder/'sweep.json', 8192)
    require(archive['schema'] == 'videobench.queue-tape.v1' and digest(sweep) == archive['sweep_sha256'])
    recipe, specs = lab['validate_settings'](load(sweep))
    items, master = archive['variants'], archive['source']
    labels = [f'VB{i+1:02}' for i in range(len(specs))]
    require([v['id'] for v in items] == labels)
    require(selected is None or selected in labels, 'Choose a variant listed by verify.')
    require(read(folder/'Tape.json') == tape(recipe, master, items[0]))
    require(media(folder/'A.mp4', master['sha256'], stage/'A.mp4' if stage else None) == master['bytes'])
    for i, item in enumerate(items, 1):
        chosen = selected == item['id']
        dest = stage/'B.mp4' if chosen else None
        require(media(folder/filename(i), item['sha256'], dest) == item['bytes'])
        if chosen:
            write(stage/'Tape.json', tape(recipe, master, item))
            write(stage/'sweep.json', payload(dict(recipe, variants=[recipe['variants'][i-1]])))
    return dict(sha256=digest(raw), variants=labels, selected=selected, verified=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True, dest='command')
    for name in ('export', 'verify', 'open'):
        cmd = commands.add_parser(name)
        cmd.add_argument('source', type=Path)
        if name == 'open':
            cmd.add_argument('variant')
        if name != 'verify':
            cmd.add_argument('destination', type=Path)
        if name != 'export':
            cmd.add_argument('--sha256', help='Expected Queue.json SHA-256 from export')
    args = parser.parse_args()
    try:
        if args.command == 'export':
            result = export(args.source, args.destination)
        elif args.command == 'open':
            with publish(args.source, args.destination) as stage:
                result = verify(args.source, args.sha256, args.variant, stage)
        else:
            result = verify(args.source, args.sha256)
        print(json.dumps(result))
    except (ValueError, lab['Problem'], argparse.ArgumentTypeError) as exc:
        parser.exit(1, str(exc)+'\n')
    except (OSError, KeyError, TypeError, IndexError, RecursionError):
        parser.exit(1, 'Tape operation failed. Check permissions, space and all original files.\n')


if __name__ == '__main__':
    main()
