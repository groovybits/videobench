# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run with python3 -IB desktop/macos/tests/delivery/direct-mp4-b/check.py [--guards]."""
import argparse
import json
import os
import platform
import subprocess
import tempfile
from fractions import Fraction
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[2]
FF = Path('/opt/homebrew/opt/ffmpeg')
LIBAV = MAC.parents[1] / 'tools/libav-b'

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--guards', action='store_true', help='Run only the short synthetic guard cases')
options = parser.parse_args()

with tempfile.TemporaryDirectory(dir=HERE, prefix='.test-') as work:
    root = Path(work)
    env = dict(os.environ, TMPDIR=work, CLANG_MODULE_CACHE_PATH=str(root / 'cache'))

    def run(*args):
        return subprocess.check_output(args, cwd=MAC, env=env, timeout=120)

    def media(*args):
        return run(FF / 'bin/ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n', *args)

    target = platform.machine() + '-apple-macos14.0'
    run('xcrun', 'clang', '-target', target, '-std=c11', '-O2', '-I', FF / 'include',
        '-c', LIBAV / 'inspect.c', '-o', root / 'inspect.o')
    sources = ('StaticServer SelectedFile VMAFJob MovieReader QuickEncodes PlaybackCopy '
               'AV1ReviewFile DeliveryEncode StandaloneDeliveryPlayer ArrivalReceiver TransportMovie')
    swift_sources = {name: MAC / 'Sources' / f'{name}.swift' for name in sources.split()}
    main = HERE / 'main.swift'
    if options.guards:
        def instrument(name, replacements):
            contents = swift_sources[name].read_text()
            for anchor, replacement in replacements:
                if contents.count(anchor) != 1:
                    raise RuntimeError(f'{name}: expected one instrumentation anchor: {anchor}')
                contents = contents.replace(anchor, replacement, 1)
            swift_sources[name] = root / f'{name}.swift'
            swift_sources[name].write_text(contents)

        instrument('PlaybackCopy', [(
            'static func availableCapacity(at folder: URL) -> Int? {',
            'static func availableCapacity(at folder: URL) -> Int? {\n'
            '        if let capacity = GuardProbe.capacity(at: folder) { return capacity }',
        )])
        instrument('VMAFJob', [
            ('            group = pid\n        }',
             '            group = pid\n        }\n'
             '        GuardProbe.started(command, task: self)'),
            ('            if done { return }',
             '            if done {\n'
             '                GuardProbe.finished(command, in: temp)\n'
             '                return\n'
             '            }'),
        ])
        main = root / 'main.swift'
        main.write_text((HERE / 'guards.swift').read_text())

    run('xcrun', 'swiftc', '-target', target, '-module-cache-path', root / 'cache',
        '-D', 'VB_LIBAV_CHECK', '-I', LIBAV, *swift_sources.values(),
        main, root / 'inspect.o', '-L', FF / 'lib', '-Xlinker', '-rpath',
        '-Xlinker', FF / 'lib', '-lavformat', '-lavcodec', '-lavutil', '-o', root / 'check')

    if options.guards:
        media('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1',
              '-c:v', 'libx264', '-preset', 'ultrafast', root / 'source.mov')
        subprocess.run([root / 'check', root], cwd=MAC, env=env, timeout=30, check=True)
        raise SystemExit(0)

    # Temporal noise crosses the old byte limit in seconds at low CRF.
    media('-f', 'lavfi', '-i', 'color=size=960x540:rate=24:duration=6,noise=alls=100:allf=t+u',
          '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=6',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0',
          '-c:a', 'pcm_s16le', '-ac', '2', root / 'source.mov')
    for codec in ['h264', 'hevc']:
        run(root / 'check', root, codec)
        output = root / (codec + '.mp4')
        video, audio = json.loads(run(FF / 'bin/ffprobe', '-v', 'error', '-count_frames',
            '-show_entries', 'stream=codec_name,nb_read_frames,channels,sample_rate,duration_ts,time_base',
            '-of', 'json', output))['streams']
        assert video['codec_name'] == codec and int(video['nb_read_frames']) == 144
        assert audio['codec_name'] == 'aac' and audio['channels'] == 2 and audio['sample_rate'] == '48000'
        assert int(audio['duration_ts']) * Fraction(audio['time_base']) == 6
        pcm = media('-i', output, '-map', '0:a:0', '-f', 's16le', '-')
        assert 6 * 48000 <= len(pcm) // 4 < 6 * 48000 + 1024
        print(f'PASS {codec} B: {output.stat().st_size} bytes, 144 pictures, 6s stereo AAC', flush=True)
