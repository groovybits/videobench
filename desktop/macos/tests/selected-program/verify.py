# SPDX-License-Identifier: LGPL-2.1-or-later
import array
import math
import subprocess
import sys

source, output = sys.argv[1:]

def decode(path, selector, *args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-v', 'error', '-i', path,
                                    '-map', selector, *args, '-'])

pixels = ['-vf', 'scale=32:18', '-pix_fmt', 'gray', '-f', 'rawvideo']
reference = decode(source, '0:p:202:v', *pixels)
actual = decode(output, '0:v:0', *pixels)
assert len(actual) == len(reference) == 25 * 32 * 18
assert sum(abs(a-b) for a, b in zip(actual, reference)) / len(actual) < 4

def amplitudes(path, selector):
    raw = decode(path, selector, '-ac', '1', '-ar', '48000', '-f', 's16le')
    samples = array.array('h', raw)
    assert len(samples) >= 30000
    samples = samples[4800:28800]
    def amplitude(hz):
        angle = 2 * math.pi * hz / 48000
        return 2 * abs(sum(value * complex(math.cos(angle*i), math.sin(angle*i))
                           for i, value in enumerate(samples))) / len(samples)
    return amplitude(880), amplitude(330)

expected, source_other = amplitudes(source, '0:i:514')
selected, other = amplitudes(output, '0:a:0')
assert expected > 100 and selected > 100
assert selected > 10 * other and expected > 10 * source_other
assert 0.8 < selected / expected < 1.2, (selected, expected)
print('PASS selected picture and 880 Hz audio against independent FFmpeg decode')
