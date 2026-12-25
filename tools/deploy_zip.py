"""Build a static player-only archive, or check it against this exact checkout."""
import argparse
import os
from pathlib import Path
import stat
import struct
import time
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from verify import APP, SITE, require, stamp_player, verify

# Unpack dependencies before either page, then publish the player entry last.
NAMES = ['lab/videobench/' + k for k in sorted(APP, key=lambda n: (n.endswith('.html'), n == 'index.html'))]
INDEX = 'lab/videobench/index.html'


def player_index():
    path = SITE.parent / INDEX
    require(not path.is_symlink(), 'Unexpected symlink: ' + INDEX)
    return stamp_player(path.read_bytes(), os.environ.get('VIDEOBENCH_REVISION'))


def check(path):
    index = player_index()
    with ZipFile(path) as archive:
        require(archive.namelist() == NAMES, 'Unexpected files, duplicates or order')
        for info in archive.infolist():
            name = info.filename
            require(info.create_system == 3 and info.external_attr >> 16 == stat.S_IFREG | 0o644,
                    'Every deployed file must be regular and public-readable (0644): ' + name)
            require(2020 <= info.date_time[0] <= time.localtime().tm_year + 1, 'Unsafe timestamp')
            file = SITE.parent / name
            require(not file.is_symlink(), 'Unexpected symlink: ' + name)
            expected = index if name == INDEX else file.read_bytes()
            require(info.file_size == len(expected) and archive.read(info) == expected,
                    'Not the tested build: ' + name)
    print('Verified',len(NAMES),'public player files and permissions.')


def build(path):
    # Validate the optional full revision before creating an archive.
    index = player_index()
    stamp = int(time.time())
    with ZipFile(path, 'x') as archive:
        for name in NAMES:
            info = ZipInfo(name, time.localtime(stamp)[:6])
            info.extra = struct.pack('<HHBI', 0x5455, 5, 1, stamp)
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            info.compress_type = ZIP_DEFLATED
            archive.writestr(info, index if name == INDEX else (SITE.parent / name).read_bytes())
    check(path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    verify()
    (check if args.check else build)(args.archive)
