# SPDX-License-Identifier: LGPL-2.1-or-later
"""Use the generated sound-a.mp4 fixture from tests/ui/fixtures.sh."""
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
from unittest.mock import patch

script = Path(__file__).resolve().parents[2] / 'tools/render-edits.py'
tool = runpy.run_path(str(script))
source = Path(sys.argv[1]).resolve()
assert tool['inspect'](source) == (48, 24, 44100, 1, 640, 360)


def raw(path, args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', *tool['INPUT'], '-i', path, *args, '-'])


def refused(callback, *args):
    try:
        callback(*args)
    except (ValueError, OSError):
        return
    raise AssertionError('Unexpected approval')


with tempfile.TemporaryDirectory() as folder:
    edl = Path(folder) / 'approved.csv'
    output = edl.with_suffix('.mov')
    one = '1,1000000,1500000,0,500000,0,0,0,0,0'
    two = '2,0,500000,500000,1000000,0,0,0,0,0'

    def write(*rows):
        edl.write_bytes(('\r\n'.join([tool['HEADER'], *rows])+'\r\n').encode('ascii'))

    render = tool['render']
    for index in range(5,9):
        fields = one.split(',')
        fields[index] = '1'
        write(','.join(fields))
        refused(render, source, edl, output)
    for rows in ((one, one), (one,)*65, (one, two.replace('500000,500000','500000,500001')),
                 (one.replace('1000000,1500000','1000001,1500001'),),
                 (one.replace('1000000,1500000','2000000,2500000'),),
                 ('1,41667,250000,0,208333,0,0,0,0,0',), ('1;echo unexpected',)):
        write(*rows)
        refused(render, source, edl, output)
    refused(tool['local'], 'https://example.invalid/movie.mp4')
    write(one, two)
    # Simulate a publication failure after full encode and clock verification.
    with patch('os.link', side_effect=FileExistsError):
        refused(render, source, edl, output)
    assert list(Path(folder).iterdir()) == [edl]
    subprocess.run([sys.executable, '-IB', script, source, '--edl', edl, output], check=True)
    identity = output.read_bytes()
    refused(render, source, edl, output)
    assert identity == output.read_bytes()
    audio = ['-map','0:a','-f','s16le']
    original = raw(source, audio)
    assert raw(output, audio) == original[88200:132300] + original[:44100]
    pixels = ['-map','0:v','-vf','scale=64:36','-pix_fmt','gray','-f','rawvideo']
    original, edited = [raw(path, pixels) for path in (source, output)]
    size = 64*36
    assert len(edited) == 24*size
    for i, j in enumerate([*range(24,36), *range(12)]):
        a, b = edited[i*size:(i+1)*size], original[j*size:(j+1)*size]
        assert sum(abs(x-y) for x,y in zip(a,b)) < 2*size
    print('PASS 24 reordered pictures, 44,100 exact audio samples, rejected EDLs, no overwrite, rollback')
