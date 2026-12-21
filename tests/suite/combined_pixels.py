"""Opt-in, memory-heavy boundary test for the two Rust-backed video filters.

Run separately from native.sh. Each process can hold 384 MiB of uncompressed
8-bit YUV420P video plus decoder, matcher and output buffers.
"""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory

from bounds import check, sound_fixture


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ffmpeg_phalign')
    args = parser.parse_args()
    if not __debug__:
        parser.error('Run with Python assertions enabled.')
    with TemporaryDirectory() as tmp:
        audio = Path(tmp) / 'noise.wav'
        sound_fixture(audio)
        for name in ('framealign', 'avalign'):
            check(args.ffmpeg_phalign, audio, name, video=(128, 128), size='1024x1024')
            print(name, 'accepted 268435456 pixels with packet parity.', flush=True)
            for video in ((128, 129), (129, 128)):
                check(args.ffmpeg_phalign, audio, name, video=video, size='1024x1024',
                      reject='Batch limit exceeded')
                print(name, video, 'rejected 269484032 pixels without output.', flush=True)


if __name__ == '__main__':
    main()
