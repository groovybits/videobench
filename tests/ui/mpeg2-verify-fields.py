#!/usr/bin/env python3
"""Check final progressive web playback frames for generated MPEG-2 fixtures.

Default reference: .scratch/mpeg2-playback-21-verified/reference.json.
Default captures: web-display/ beside reference.json. For each playable CASE,
write CASE.raw and CASE.json in that directory. Example JSON (720x480 4:3):

    {"width":720,"height":480,"displayWidth":640,"displayHeight":480,
     "format":"I420","ptsOrigin":"source","ptsUs":[1466778,1483461]}

The example PTS list is abbreviated. Export every frame in presentation order
from the 2.1 web display path, after field processing and before display scaling.
Record the actual visible raster, natural square-pixel display dimensions and
presentation times at that point. Use "source" for the MPEG-TS clock, or
"video-start" if playback uses the first source video PTS as zero. Do not
sort, rebase or reconstruct timestamps in the capture script.

Concatenate one tightly packed 8-bit Y, U, V payload per output frame (I420);
no headers, stride padding, coded padding or interleaved chroma. Alternatively,
use "format":"Y8" with only the tightly packed Y plane of each frame. The same
luma checks run for both formats. Keep the capture files under .scratch.
"""

import argparse
import hashlib
import json
from fractions import Fraction
from pathlib import Path
import subprocess
import sys


REFERENCE = Path('.scratch/mpeg2-playback-21-verified/reference.json')
STRIP_TOP, STRIP_HEIGHT, STRIP_COLUMNS = 64, 64, 256
BRIGHT = bytes(0 if value < 160 else 1 for value in range(256))
MARKER_ROWS = (8, 9, 14, 15)  # Interior rows of both raster parities.
MARKER_TOLERANCE = 1.1  # In fixture columns; adjacent fields move by 3.
PTS_TOLERANCE_US = 100  # Covers MPEG-TS tick and integer-us rounding.


def require(condition, message):
    if not condition:
        raise ValueError(message)


def run(*args):
    result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise ValueError(f'{args[0]}: {result.stderr.decode(errors="replace").strip()}')
    return result.stdout


def source_times(source, entry):
    info = json.loads(run(
        'ffprobe', '-v', 'error', '-threads', '1', '-select_streams', entry['video_selector'],
        '-show_entries', 'stream=codec_name,width,height,sample_aspect_ratio,time_base:'
        'frame=best_effort_timestamp,interlaced_frame,top_field_first', '-of', 'json', str(source),
    ))
    stream, = info['streams']
    for key in ('width', 'height', 'sample_aspect_ratio'):
        require(stream[key] == entry[key], f'FFprobe {key} differs from reference')
    require(stream['codec_name'] == 'mpeg2video', 'expected a generated MPEG-2 video stream')
    frames = info['frames']
    order = entry['field_order']
    require(order in ('progressive', 'tff', 'bff'), f'unsupported field order {order}')
    require(all(frame['interlaced_frame'] == (order != 'progressive')
                and (order == 'progressive' or frame['top_field_first'] == (order == 'tff'))
                for frame in frames), 'FFprobe field flags differ from reference')
    tick = Fraction(stream['time_base'])
    times = [int(frame['best_effort_timestamp']) * tick for frame in frames]
    recorded = entry['video_pts']
    require(len(times) == len(recorded) >= 2 and
            all(abs(float(time) - pts) <= 0.000001 for time, pts in zip(times, recorded)),
            'FFprobe frame times differ from reference')
    if order != 'progressive':
        half_frame = 1 / (2 * Fraction(entry['rate']))
        times = [sample for time in times for sample in (time, time + half_frame)]
    return times


def verify_times(capture, times):
    origin = capture['ptsOrigin']
    require(origin in ('source', 'video-start'), 'ptsOrigin must be source or video-start')
    start = times[0] if origin == 'video-start' else 0
    expected = [round((time - start) * 1_000_000) for time in times]
    observed = capture['ptsUs']
    require(isinstance(observed, list) and all(type(pts) is int for pts in observed),
            'ptsUs must be an array of integer microseconds')
    require(len(observed) == len(expected),
            f'expected {len(expected)} display frames, got {len(observed)} timestamps')
    require(all(a < b for a, b in zip(observed, observed[1:])), 'display PTS are not strictly increasing')
    for i, (actual, target) in enumerate(zip(observed, expected)):
        require(abs(actual - target) <= PTS_TOLERANCE_US,
                f'display frame {i} PTS {actual} us, expected {target} us')


def reference_strips(source, selector, count, size):
    # Keep stored luma scanlines intact. Interlaced reference rows are separated
    # by parity below, without applying the web path's deinterlacing algorithm.
    raw = run('ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-threads', '1', '-i', str(source),
              '-map', f'0:{selector}', '-filter_threads', '1', '-vf',
              f'extractplanes=y,crop=iw:{STRIP_HEIGHT}:0:{STRIP_TOP}',
              '-fps_mode', 'passthrough', '-threads:v', '1', '-f', 'rawvideo', '-')
    require(len(raw) == count * size, 'FFmpeg reference raster or frame count differs')
    return (raw[start:start + size] for start in range(0, len(raw), size))


def bright_span(row):
    mask = row.translate(BRIGHT)
    first, last = mask.find(b'\x01'), mask.rfind(b'\x01')
    return first, last, mask.count(b'\x01')


def markers(strip, width, rows):
    centers = []
    for y in rows:
        left, right, lit = bright_span(strip[y * width:(y + 1) * width])
        # Allow edge interpolation but require a single substantial bright bar.
        require(5 <= lit * STRIP_COLUMNS / width <= 15 and right - left + 1 <= lit + 2,
                f'moving bar missing or split on raster row {y + STRIP_TOP}')
        centers.append((left + right + 1) * STRIP_COLUMNS / (2 * width))
    return centers


def square(strip, width):
    left, right, _ = bright_span(strip[44 * width:45 * width])
    center = width // 2
    rows = [y for y in range(26, STRIP_HEIGHT) if strip[y * width + center] >= 160]
    require(left >= 0 and rows and rows == list(range(rows[0], rows[-1] + 1)),
            'display square missing or split')
    return left, right, rows[0], rows[-1]


def agrees(observed, expected):
    return all(abs(position - expected) <= MARKER_TOLERANCE for position in observed)


def verify_case(reference, captures, name, entry):
    source = reference.parent / entry['file']
    digest = hashlib.sha256()
    with source.open('rb') as media:
        for block in iter(lambda: media.read(1024 * 1024), b''):
            digest.update(block)
    require(digest.hexdigest() == entry['sha256'], 'generated source hash differs from reference')
    capture = json.loads((captures / f'{name}.json').read_text())
    width, height = entry['width'], entry['height']
    for key, expected in (('width', width), ('height', height), ('displayHeight', height)):
        require(type(capture[key]) is int and capture[key] == expected,
                f'{key} {capture[key]}, expected {expected}')
    sar = Fraction(entry['sample_aspect_ratio'].replace(':', '/'))
    display_width = capture['displayWidth']
    require(type(display_width) is int and abs(display_width - width * sar) <= 1,
            f'displayWidth {display_width}, expected {float(width * sar):.2f} at height {height}')
    frame_format = capture['format']
    require(frame_format in ('I420', 'Y8'), 'format must be I420 or Y8')
    frame_bytes = width * height * (3 if frame_format == 'I420' else 2) // 2
    times = source_times(source, entry)
    verify_times(capture, times)

    order = entry['field_order']
    parities = {'tff': (0, 1), 'bff': (1, 0), 'progressive': (None,)}[order]
    strip_bytes = width * STRIP_HEIGHT
    raw_path = captures / f'{name}.raw'
    require(raw_path.stat().st_size == len(times) * frame_bytes,
            f'raw byte count differs, expected {len(times) * frame_bytes}')
    previous_center = None
    controls = 0
    with raw_path.open('rb') as raw:
        for source_index, reference_strip in enumerate(reference_strips(
                source, entry['video_selector'], len(times) // len(parities), strip_bytes)):
            reference_square = square(reference_strip, width)
            expected_centers, observed_centers = [], []
            for field, parity in enumerate(parities):
                i = source_index * len(parities) + field
                raw.seek(i * frame_bytes + STRIP_TOP * width)
                try:
                    strip = raw.read(strip_bytes)
                    require(len(strip) == strip_bytes, 'truncated luma strip')
                    ref_rows = [y for y in MARKER_ROWS if parity is None or y % 2 == parity]
                    ref_positions = markers(reference_strip, width, ref_rows)
                    center = sum(ref_positions) / len(ref_positions)
                    require(previous_center is None or 2 <= center - previous_center <= 4,
                            'FFmpeg marker motion differs from generated pattern')
                    previous_center = center
                    positions = markers(strip, width, MARKER_ROWS)
                    require(agrees(positions, center),
                            f'moving bar centers {positions}, expected {center:.2f} (fixture columns)')
                    candidate_square = square(strip, width)
                    edge_tolerances = (width / STRIP_COLUMNS + 1,) * 2 + (2, 2)
                    require(all(abs(actual - target) <= tolerance for actual, target, tolerance
                                in zip(candidate_square, reference_square, edge_tolerances)),
                            f'display square edges {candidate_square}, expected {reference_square}')
                except ValueError as exc:
                    raise ValueError(f'display frame {i}: {exc}') from exc
                observed_centers.append(positions)
                expected_centers.append(center)
            if len(parities) == 2:
                # Swap the measured images of each pair, leaving their PTS slots
                # in place. The very same marker check must reject that order.
                require(not all(agrees(positions, center) for positions, center
                                in zip(reversed(observed_centers), expected_centers)),
                        f'wrong-order negative control passed at source frame {source_index}')
                controls += 1
    print(f'PASS {name}: {len(times)} display frames, {controls} swapped pairs rejected')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--reference', type=Path, default=REFERENCE)
    parser.add_argument('--captures', type=Path, help='defaults to web-display beside reference.json')
    parser.add_argument('case', nargs='*', help='verify these case names (default: all playable cases)')
    args = parser.parse_args()
    try:
        manifest = json.loads(args.reference.read_text())
        require(manifest['schema'] == 'videobench.mpeg2-playback.v1', 'expected the acceptance reference.json')
        entries = {name: entry for name, entry in manifest['cases'].items()
                   if entry['expected'] == 'play' and entry['video_codec'] == 'mpeg2video'}
        require(entries, 'no generated playable MPEG-2 cases in reference')
        cases = args.case or entries
        unknown = set(cases) - entries.keys()
        require(not unknown, f'not playable MPEG-2 cases: {", ".join(sorted(unknown))}')
    except (OSError, KeyError, TypeError, ValueError) as exc:
        parser.exit(1, f'{args.reference}: {exc}\n')

    captures = args.captures or args.reference.parent / 'web-display'
    failed = False
    for name in cases:
        try:
            verify_case(args.reference, captures, name, entries[name])
        except (OSError, KeyError, TypeError, ValueError) as exc:
            print(f'FAIL {name}: {exc}', file=sys.stderr)
            failed = True
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
