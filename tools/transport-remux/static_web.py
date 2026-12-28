"""Opt in to the local MPEG-TS writer on a staged static player.

Call checked_assets with the five source materials and the pinned module.
Use their returned player-relative paths for the published files and for
the worker's transport.wasm URL. Only then decorate the player entry page.
The ordinary static build and local server keep their own feature gates.
"""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZipFile

PIN = 'e178b0dede3fe35baa5c10a2b05c4d326dc9f5c669106c27379b4de46100ee0b'
SUMS = 'TRANSPORT-SHA256SUMS.txt'
LABELS = {
    'TRANSPORT-NOTICE.txt': 'Notices',
    'TRANSPORT-REBUILD.txt': 'Rebuild and replace locally',
    'transport-source.zip': 'Module source',
    'transport-player.zip': 'Player source',
    SUMS: 'Checksums',
}
MODULE = 'transport.wasm'


def directory(revision):
    if not re.fullmatch('[0-9a-f]{40}', revision):
        raise ValueError('Expected a full Git revision')
    return 'engine/transport-' + revision[:8] + '/'


def read(path):
    if (path.is_symlink() or not path.is_file()
            or getattr(path.stat(), 'st_flags', 0) & 0x40000000):
        raise ValueError(f'Expected a local regular file at {path}')
    return path.read_bytes()


def checked_assets(folder, module, revision):
    """Keep the checksum file's original sibling names, isolated by revision."""
    prefix = directory(revision)
    folder = Path(folder)
    if folder.is_symlink() or {path.name for path in folder.iterdir()} != LABELS.keys():
        raise ValueError('Expected exactly the five transport downloads')
    files = {MODULE: read(Path(module))}
    if sha256(files[MODULE]).hexdigest() != PIN:
        raise ValueError('Wrong transport module')
    files.update({name: read(folder / name) for name in LABELS})
    lines = files[SUMS].decode('ascii').splitlines()
    expected = [f'{sha256(data).hexdigest()}  {name}' for name, data in files.items() if name != SUMS]
    if sorted(lines) != sorted(expected):
        raise ValueError('Transport checksums must cover all four materials and the module')
    with ZipFile(BytesIO(files['transport-player.zip'])) as archive:
        if archive.comment != revision.encode('ascii'):
            raise ValueError('Transport source revision differs from the player')
    for name in ('TRANSPORT-NOTICE.txt', 'TRANSPORT-REBUILD.txt'):
        if revision not in files[name].decode('utf-8'):
            raise ValueError(f'Missing player revision in {name}')
    return {prefix + name: data for name, data in files.items()}


def enable(page, revision, query, assets, *, gallery=False):
    """Add both opt-ins and duplicate the materials in Encode and About."""
    prefix = directory(revision)
    if set(assets) != {prefix + name for name in (*LABELS, MODULE)}:
        raise ValueError('Incomplete transport package')
    if not re.fullmatch(r'\?v=studio[0-9]+', query):
        raise ValueError('Expected a versioned transport package')
    root = '/lab/videobench/' if gallery else './'
    queue = '<meta name="videobench-queue" content="static">'
    editor = '<div id="encoder-editor"></div>'
    decoder = f'<p>Local FFmpeg decoder · <a href="{root}engine/DECODER-NOTICE.txt"'
    if (any(page.count(anchor) != 1 for anchor in (queue, editor, decoder))
            or any(name in page for name in ('videobench-transport', 'videobench-local-hls', 'transport-materials'))):
        raise ValueError('Expected an unmodified static player with Encode and About')
    flags = (f'<meta name="videobench-transport" content="{PIN[:8]}">\n'
             '<meta name="videobench-local-hls" content="trial">')
    links = []
    for name, label in LABELS.items():
        path = prefix + name
        if name.endswith('.zip'):
            label += f' · {len(assets[path]) / 1000000:.0f} MB'
        links.append(f'<a href="{root}{path}{query}" download="{name}">{label}</a>')
    row = ' · '.join(links)
    panel = ('<details id="transport-materials"><summary>MPEG-TS writer · Source and notices</summary>'
             f'<p>{row}</p></details>')
    page = page.replace(queue, queue + '\n' + flags).replace(editor, editor + '\n  ' + panel)
    return page.replace(decoder, f'<p>MPEG-TS writer · {row}</p>\n    ' + decoder)
