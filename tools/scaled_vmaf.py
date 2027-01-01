# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline Mac scoring. Read only the granted originals and use an isolated scratch directory."""
from fractions import Fraction
from copy import deepcopy
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys

LIMIT = 256 * 1024**2
MAX_PICTURES = 4096
PIXELS = MAX_PICTURES * 640 * 360
SOURCE_PIXELS = MAX_PICTURES * 3840 * 2160
JOB_TIMEOUT = 240
INPUT = ['-threads', '2', '-protocol_whitelist', 'file', '-max_pixels', '8294400']
MOV = {'.mp4', '.m4v', '.mov', '.qt'}
TYPES = MOV | {'.mkv', '.webm', '.mxf', '.nut', '.avi', '.ts'}
CODECS = {'h264', 'hevc', 'prores', 'dnxhd', 'mpeg2video', 'mpeg4', 'ffv1', 'v210',
          'vp8', 'vp9', 'av1', 'rawvideo', 'mjpeg', 'huffyuv', 'ffvhuff', 'utvideo'}

MODEL = 'e4cf8c147e1368b35497d772920bc92f98c1ad7853c1033d8a836947f427140e'
MODELS = dict(v1='vmaf_v1.0.16_3d0h', neg='vmaf_v0.6.1neg', legacy='vmaf_v0.6.1')
METRICS = [*MODELS, 'psnr_y', 'psnr_cb', 'psnr_cr', 'float_ssim',
           'cambi', 'cambi_source', 'cambi_full_reference']
DEFAULT = dict(range='auto', crop=[0, 0, 0, 0], target=[], kernel='bicubic')
# Ordered SHA-256 of the decoded A/B modules cross-checked against
# tests/ui/test-tapes.json. Only the same-map recipes and pan qualify.
TEST_TAPES = {
    (
        'cd3674a7952f0b27701dfb01a181752a13b40ef61d448cc3b3428f1eb16941b8',
        'beea219802c468bdcf0a6d0d6bb369e3ac32320f884d798e27db62e5957bb998',
    ): 'audiosides',
    (
        'd24cf8acd347c65aaec2ef60da823dd97be0963cdc221097bb3cf9d3097a82b7',
        'de34e4794d26b77289c3bc03c2761b667c53d435d4f7c83c7ee49c3a24c6cb01',
    ): 'avocets',
    (
        '3e434a71a2634255688d9acee69511c8581ba9572e26e8c464bd9a7aeeb540fa',
        'c61863fca0c3a8aeaa037fd37ebfdbc7b2dc8022c83ccdf58dbe704dc04395c6',
    ): 'beacon',
    (
        'f3d061489ad9e58fb58a1c0969161f9d8c78b34d483b5d6ec605af1b9f4d71b0',
        '4b14d2c3af1f2a11756b115a94ac3fe2f6b9b00aa6579cd137d63086c226b782',
    ): 'chroma',
    (
        'f5489044fe0cbc72a4692876f79ecbb18120c542aa6478c523bb75dfcaf1eea8',
        'a425a443048c8c65e638c75087d26371581fc799b3ec93347fffdfbddedb3354',
    ): 'crawl',
    (
        '58d460efadcbad68b5f3dbf28e00a33868d445cae557531713a4f68a330d2179',
        '9ef0d5a4c4f66e256f40f89da1253888c7f298271ace44831f2cf46de60176a7',
    ): 'cutburst',
    (
        '915d3a62769f71660a10750dc5deb8bfc2b50feb7af0a510a8c832599418cf3f',
        'd0e9f7e5de946f67eab4988ccc94ab598b851d28c9a6f66d504ce872b2eeaa48',
    ): 'dipblack',
    (
        '760c81e82ded1d23dfd61161b7888e44734e8aa8bbd49cea2837ca55c5b796e6',
        '0861f56ff99e4dcaf58cbdfeee76c6659493341e0037a3082a65060a7025594d',
    ): 'dissolve',
    (
        '4e3a2ff1e17c6e32973616430892f42961329ea08774bcfd1066722c1ae57b82',
        '34bafa0a8fa583205751eebf55ab8d0e9cde3f2182c4d9fbc039ac8b546bbfff',
    ): 'dropout',
    (
        '666ae54828fe5b16a65ab0b3d15910002780eeb7e36d0c259c9e3edba92a4f6c',
        '050a2c4b0d998d3e69a38aa21b628811c8522ddf6c69640092a6b58f4d0c9baa',
    ): 'finegrid',
    (
        '1a544f73ed63b4fd4f77d26d015eae193a276464c25c2d2df77e206753b08e50',
        '57d0bc6a3cec424b564fa577bcbea53ee9ed72196ae5624a3b45b7dd1cccaded',
    ): 'hardcuts',
    (
        'b531969349d1852c0b915f1f36d604768b92afedf6efb6a1631bfdfa1f79d313',
        'fb617497a66c2e62187e9e8278140dbc74abf90a8c4457637a95e4a43316c8a2',
    ): 'highlights',
    (
        '524c87e493febde014e4fd05cebeef4b501965649c9c36221fef8a7175101431',
        'ccaf62b41761a621558e310b4f1f04c4e7ab3fffb282aa6976e2dbb1583ee59e',
    ): 'lanterns',
    (
        '912155ec7e92efa45d22d0091318b5f1c8dcbe507a75b2f8e32ce174828f5527',
        'db89d82a24b0f91b0e58c6403fb48c975ccaad79684c26c0fbaccbaf6503fdd7',
    ): 'letterbox',
    (
        'a0f8b369713573a7ebc0760190aa14a32a0ca667ecc4a31a5736e05a8be04576',
        '5d34d4fd2c4e116b73ac4b8e089a095cfdb3af7a59668ef211899a1f2143e382',
    ): 'levelstep',
    (
        '2b3bd046e4ca4b2381aa9cb76cacfec64a2bf32c71a938a3bd3e8a0fd62ebc28',
        '56ff2893c195e57a4ae81c0d80ccdba22849fa50921baf53a15505010087f313',
    ): 'lineart',
    (
        'd57251a4e1b8cdc6f6dcb561b79500f9f8ebb2461d02ad95c2c1346c27c4f04b',
        'c383e0de18df27596418c76d1bc6e6dd4e1f712fa414a09c27a61ba80c8c697f',
    ): 'nightdrive',
    (
        'b8b7b6ab8a5a47bb2a91e2cb1cd4295624a02ac691fb2e06d46c1eb206e58d23',
        'be5432aea8ed886843e9802c44450fe97c14f171c08e57bb7d2e3c4d8f6db2bc',
    ): 'pan',
    (
        '1a4a9218b73efc9bed555f5f957eabfa0f04ee105bd57031aa483f762eb0dbba',
        'e9bd38fc2f917c3628a3788fffdc28d8c74bead0986493bfb6efaa255c19c3cc',
    ): 'pillar',
    (
        '0d363d891b2aa7edc8935b0e03f238a324f6d75994ca9e62b001aa4f6d631511',
        '0e242c02362a7dcf1b91c8333a591d490b6a8ba4193c6dd824441be26b051bc8',
    ): 'pulse',
    (
        'b2fb843b013486e1dbb2e64d951969e51198133a144cba846dbae3ec93cf9f7f',
        '2924af729be201438d9c8ce17a3660313eebb6807417dc1ecf1dd8df8879df72',
    ): 'river',
    (
        '042716513fdf228db547a9b6ac1592b3f371e68ff7d8b6f22414790dffc02e69',
        '5d3632cfc205c0082c142f743e36c203894553d23254a35df13fc3c1e0406873',
    ): 'shadows',
    (
        'ddb960d01470f80d73ac7eee03830637910cb8dcc8eb1f1d1a5bd40324ed632c',
        'edf1485797993ababd4e172bf3286c7769e3378bfc1c00f3336499c36f70b5dd',
    ): 'spotlight',
}
TEST_TAPE_CLOCK = [str(Fraction(i, 30)) for i in range(120)]


class Failure(Exception):
    """Fixed, path-free codes interpreted by the native bridge."""


def require(ok, code='invalid'):
    if not ok:
        raise Failure(code)


def load(name):
    script = Path(__file__).resolve().with_name(name + '.py')
    require(script.is_file() and not script.is_symlink())
    spec = importlib.util.spec_from_file_location(name, script)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


scan = load('scan_prepare')
picture = load('picture_plan')


class Media:
    """Supply the same strictly resolved executables to scan_prepare and FrameAlign."""
    INPUT, MAX_PICTURES, JOB_TIMEOUT = INPUT, MAX_PICTURES, JOB_TIMEOUT

    def __init__(self, tools):
        self.tools = tools

    def run(self, name, *args, timeout=JOB_TIMEOUT):
        return subprocess.run([self.tools[name], *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, timeout=timeout, check=True)

    @staticmethod
    def input_options(path):
        # Only private snapshots and the generated FFV1 intermediates enter
        # this method. No autodetection of playlists, URLs or image sequences.
        suffix = path.suffix.lower()
        with path.open('rb') as handle:
            h = handle.read(377)
        if suffix in MOV and (h[4:8] == b'ftyp' or
                              (suffix in ('.mov', '.qt') and h[4:8] in (b'moov', b'mdat', b'wide', b'free'))):
            return [*INPUT, '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0']
        if suffix in ('.mkv', '.webm') and h.startswith(bytes.fromhex('1a45dfa3')):
            demuxer = 'matroska'
        elif suffix == '.avi' and h.startswith(b'RIFF') and h[8:12] == b'AVI ':
            demuxer = 'avi'
        elif suffix == '.mxf' and h[:14] == bytes.fromhex('060e2b34020501010d0102010102') and (
                len(h) >= 16 and 1 <= h[14] <= 4 and h[15] == 0):
            demuxer = 'mxf'
        elif suffix == '.nut' and h.startswith(b'nut/multimedia container\0'):
            demuxer = 'nut'
        elif suffix == '.ts' and h[::188] == b'GGG':
            demuxer = 'mpegts'
        else:
            raise ValueError('Unrecognized local container')
        return [*INPUT, '-f', demuxer]


def snapshot(path, folder, side):
    # Decode a single immutable copy. A picker change must not mix two inputs.
    suffix = path.suffix.lower()
    require(suffix in TYPES and path.is_file() and not path.is_symlink(), 'format-' + side)
    dest = folder / (side + suffix)
    digest = hashlib.sha256()
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as src, dest.open('xb') as dst:
        before = os.fstat(src.fileno())
        require(stat.S_ISREG(before.st_mode) and 0 < before.st_size <= LIMIT)
        while block := src.read(1024 * 1024):
            require(dst.tell() + len(block) <= before.st_size)
            digest.update(block)
            dst.write(block)
        require(dst.tell() == before.st_size and os.fstat(src.fileno()).st_mtime_ns == before.st_mtime_ns)
    return dest, digest.hexdigest()


def dimensions(w, h, source=False):
    short, long = sorted((w, h))
    return (180 <= short <= (2160 if source else 1080) and
            320 <= long <= (3840 if source else 1920) and
            not (w % 2 or h % 2) and long <= 4 * short)


def display_rotation(entry, width, height, side):
    # ffprobe rounds angles, so a right-angle number alone is insufficient.
    # The last row may translate the rotated rectangle to a positive origin.
    code = 'rotation-' + side
    matrices = [d for d in entry.get('side_data_list', [])
                if 'displaymatrix' in d or 'rotation' in d or
                'displaymatrix' in d.get('side_data_type', '').lower().replace(' ', '')]
    if not matrices:
        return None
    require(len(matrices) == 1, code)
    matrix = matrices[0]
    rows = matrix.get('displaymatrix', '').strip().splitlines()
    require(len(rows) == 3 and all(re.fullmatch(r'[0-9a-fA-F]{8}:(?:\s+-?\d{1,11}){3}\s*', r)
                                   for r in rows), code)
    a, b, u, c, d, v, x, y, z = [int(n) for r in rows for n in r[9:].split()]
    one = 1 << 16
    rotation = {(one, 0, 0, one): 0, (0, one, -one, 0): 90,
                (-one, 0, 0, -one): 180, (0, -one, one, 0): 270}.get((a, b, c, d))
    require(rotation is not None and u == v == 0 and z == 1 << 30 and
            (x, y) in ((0, 0), (max(0, -a*width, -c*height), max(0, -b*width, -d*height))) and
            type(matrix.get('rotation')) is int and -matrix['rotation'] % 360 == rotation, code)
    return rotation


def fit_hd(target):
    scale = min(1, Fraction(1920, max(target)), Fraction(1080, min(target)))
    return [picture.even(n * scale) for n in target]


def fit_duration(target, counts):
    if target[0] * target[1] * max(counts) <= PIXELS:
        return target
    return [360, 640] if target[1] > target[0] else [640, 360]


def presentation_us(time):
    # Match av_rescale_q and AVFoundation: nearest, ties away from zero.
    magnitude = math.floor(abs(time) * 1_000_000 + Fraction(1, 2))
    require(magnitude < 2**53)
    return -magnitude if time < 0 else magnitude


def supported_clock(rate, times, tolerance):
    # Capture timestamps can bunch up even on a 30 fps camera. Check elapsed
    # time over groups rather than treating one close pair as a high-rate clip.
    # Retain each original timestamp. Reject duplicate or reversed boundaries.
    if not 0 < rate <= 60 or not times or any(a >= b for a, b in zip(times, times[1:])):
        return False
    # Keep clocks accepted by the original one-tick tolerance. A bunched
    # clock must still fit the rate ceiling across every 30 adjacent steps
    # (or the whole take when shorter). Never change the actual PTS.
    if all(b-a+tolerance >= Fraction(1, 60) for a, b in zip(times, times[1:])):
        return True
    span = min(30, len(times)-1)
    return all(b-a+tolerance >= Fraction(span, 60) for a, b in zip(times, times[span:]))


def input_rate(path, header, stream, frames, side):
    # Some ProRes MXF writers leave the average unknown (0/0). Accept only
    # a complete fixed clock that also agrees with the container duration.
    if header.get('avg_frame_rate') != '0/0':
        return Fraction(header['avg_frame_rate'])
    require(path.suffix.lower() == '.mxf' and header['codec_name'] == 'prores', 'profile-' + side)
    problem = 'cadence-' + side
    require(len(frames) >= 2 and stream.get('avg_frame_rate') == '0/0' and
            header.get('time_base') == stream['time_base'], problem)
    step = frames[0].get('duration')
    require(type(step) is int and step > 0 and
            type(header.get('duration_ts')) is int and header['duration_ts'] == len(frames) * step and
            all(type(f.get('duration')) is int and f['duration'] == step and
                f['pts'] == frames[0]['pts'] + i * step for i, f in enumerate(frames)), problem)
    return 1 / (step * Fraction(stream['time_base']))


def inspect(media, path, settings, assume, side):
    profile = 'profile-' + side
    try:
        args = media.input_options(path)
    except ValueError:
        raise Failure('format-' + side) from None
    # Some containers omit nb_frames. Count video packets independently
    # before decoding and require exactly one decoded picture per packet.
    info = json.loads(media.run('ffprobe', '-v', 'error', *args, '-select_streams', 'v',
                               '-read_intervals', f'%+#{MAX_PICTURES+1}', '-count_packets',
                               '-show_entries', 'stream=width,height,nb_frames,nb_read_packets,codec_name,avg_frame_rate,time_base,duration_ts:stream_side_data=side_data_type,dv_profile,dv_bl_signal_compatibility_id,displaymatrix,rotation',
                               '-of', 'json', str(path)).stdout)
    require(len(info.get('streams', [])) == 1, 'track-' + side)
    header = info['streams'][0]
    require(header.get('codec_name') in CODECS, 'codec-' + side)
    n = int(header.get('nb_read_packets', '0'))
    w, h = header.get('width', 0), header.get('height', 0)
    require(1 <= n <= MAX_PICTURES and int(header.get('nb_frames', n)) == n and
            dimensions(w, h, source=True) and n*w*h <= SOURCE_PIXELS, profile)
    rotation = display_rotation(header, w, h, side) or 0
    stream, frames = scan.probe(path, media, display_matrix=True)
    require(all(display_rotation(f, w, h, side) in (None, rotation) for f in frames), 'rotation-' + side)
    require(n == len(frames) and all((f['width'], f['height']) == (w, h)
            and f.get('interlaced_frame') == 0 and f.get('repeat_pict') == 0 for f in frames), profile)
    require(all(re.fullmatch(r'yuv(?:j?4(?:20|22|44)p|4(?:20|22|44)p1[02]le)',
                             f.get('pix_fmt', '')) for f in frames), 'pixels-' + side)
    recipe = scan.plan(stream, frames, 'off', MAX_PICTURES)
    times = [Fraction(p['presentation_seconds']) for p in recipe['pictures']]
    # Matroska can quantize a 30 fps source to alternating 33/34 ms steps.
    tolerance = min(Fraction(1, 1000), Fraction(stream['time_base']))
    rate = input_rate(path, header, stream, frames, side)
    require(supported_clock(rate, times, tolerance), 'cadence-' + side)
    # The browser's FFmpeg decoder rebases after rounding, once per deck.
    origin_us = presentation_us(times[0])
    recipe['times_us'] = [presentation_us(t) - origin_us for t in times]
    require(recipe['times_us'][-1] < 2**53, profile)
    # A diagnostic may use *only* an explicitly signalled HLG base layer.
    # No guessing HDR tags, mixing transfers or interpreting Dolby Vision RPU.
    hlg = all(stream.get(k) == v for k, v in picture.HLG.items())
    if hlg:
        require(stream.get('pix_fmt', '').endswith('10le') and settings['range'] in ('limited', 'auto'),
                'color-' + side)
    dolby = False
    for data in header.get('side_data_list', []):
        kind = data.get('side_data_type', '')
        if 'DOVI' in kind:
            require(hlg and data.get('dv_profile') == 8 and data.get('dv_bl_signal_compatibility_id') == 4,
                    'color-' + side)
            dolby = True
        else:
            require(not re.search(r'mastering display|content light|HDR', kind, re.I), 'color-' + side)
    srgb = (stream.get('color_transfer') == 'iec61966-2-1' and stream.get('pix_fmt') == 'yuv420p'
            and stream.get('color_space') == stream.get('color_primaries') == 'bt709'
            and stream.get('color_range') in ('pc', 'tv'))
    missing = False
    for field, accepted in [('color_range', ('tv', 'pc')), ('color_space', ('bt709',)),
                            ('color_transfer', ('bt709',)), ('color_primaries', ('bt709',))]:
        if hlg:
            accepted = (picture.HLG[field],)
        elif srgb and field == 'color_transfer':
            accepted = ('iec61966-2-1',)
        values = {f.get(field) for f in frames} | {stream.get(field)}
        values -= {None, 'unknown', 'unspecified', 'N/A'}
        if field == 'color_range' and values == {'tv', 'pc'}:
            raise Failure('range-conflict-' + side)
        require(len(values) <= 1 and values.issubset(accepted), 'color-' + side)
        if not values:
            missing = True
            if field == 'color_range' and settings['range'] == 'auto':
                settings = dict(settings, range='limited')
    require(not missing or assume, 'untagged-' + side)
    def layout(target):
        try:
            working = picture.plan(dict(streams=[stream], frames=frames), dict(settings, scan='off', target=target),
                                   allow_12bit=True, hlg_codes=hlg, clockwise=rotation, convert_srgb=srgb)
        except ValueError:
            raise Failure(profile) from None
        require(working['tagged_range'] in (None, working['range']), 'color-' + side)
        tw, th = working['target']
        if not target and fit_hd([tw, th]) != [tw, th]:
            recipe['fit_hd'] = True
            return layout(fit_hd([tw, th]))
        require(dimensions(tw, th), profile)
        working.update(codec=header['codec_name'], container=path.suffix[1:], dolby_vision_base=dolby,
                       rotation=rotation, origin_us=origin_us)
        recipe.update(working=working, filter=working['filter'], manual_rotation=bool(rotation))
    layout(settings['target'])
    recipe.update(assumed=missing, hlg=hlg, rate=rate, layout=layout)
    return recipe


def ordered(pairs, counts):
    require(isinstance(pairs, list) and 0 < len(pairs) <= min(counts))
    last = [-1, -1]
    for row in pairs:
        require(isinstance(row, list) and len(row) == 3 and all(type(i) is int for i in row))
        require(0 <= row[2] <= 64 and all(last[k] < row[k] < counts[k] for k in range(2)))
        last = row
    return pairs


def match_options(counts, target=None):
    # regional_decode.rs bounds each input by picture count AND decoded pixels.
    if max(counts) <= 2048 and (target is None or math.prod(target)*max(counts) <= 128*1024**2):
        return scan.SCALED_VMAF_MATCH
    # The CLI's regional flag also enables enhanced tracking. Above its
    # picture or pixel cap, omit only the regional pass. Keep the same thumbnail
    # profile as the short-file path and the browser's Options::enhanced().
    base = tuple(flag for flag in scan.SCALED_VMAF_MATCH if flag != '--regional-recovery')
    return (*base, '--temporal', '--check-mixes', '--recover-overlays', '--texture',
            '--blend-guard', '--context', '--guard-replays', '--guard-chroma')


def match(media, prepared, recipes, counts):
    options = match_options(counts, recipes[0].get('working', {}).get('target'))
    proc = subprocess.run([media.tools['framealign'], *options,
                           '--', *prepared], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, env={**os.environ, 'FRAMEALIGN_FFMPEG': str(media.tools['ffmpeg'])},
                          timeout=JOB_TIMEOUT)
    require(proc.returncode in (0, 2))
    result = json.loads(proc.stdout)
    require(result['format'] == 'framealign/1' and result['matched_count'] == len(result['pairs']))
    for k, key in enumerate(('left', 'right')):
        require(result[key+'_count'] == counts[k])
        scan.verify_clock(recipes[k], result[key+'_timing'], counts[k])
    require(proc.returncode == 0 and result['pairs'], 'unmatched')
    return ordered(result['pairs'], counts)


def test_tape_order(hashes, recipes, counts):
    kind = TEST_TAPES.get(tuple(hashes))
    if kind is None or counts != [120, 120]:
        return None, None
    # Compare each decoded source clock before rounding or rebasing.
    # scan.prepare checks the scored intermediates against these same clocks.
    for recipe in recipes:
        if (recipe['rate'] != 30 or
                [p['presentation_seconds'] for p in recipe['pictures']] != TEST_TAPE_CLOCK):
            return None, None
    step = 3 if kind == 'pan' else 1
    return kind, [[i, i] for i in range(0, 120, step)]


def replay_pairs(replay, hashes, counts, times_us, kind, proved_pairs):
    mapping = replay['alignment']
    require(replay['source_sha256'] == hashes and
            [mapping['reference_count'], mapping['candidate_count']] == counts)
    pairs = mapping['pairs']
    if kind is None:
        require('testTape' not in mapping)
        return ordered(pairs, counts)
    require(mapping.get('testTape', kind) == kind and
            mapping.get('times_us', times_us) == times_us and
            pairs == proved_pairs and all(type(i) is int for row in pairs for i in row))
    return proved_pairs


def select(pairs, side):
    # Numeric indices only. Compact consecutive selections and keep the
    # expression shallow even for a long alternating pattern.
    ranges = []
    for row in pairs:
        index = row[side]
        if ranges and ranges[-1][1] == index - 1:
            ranges[-1][1] = index
        else:
            ranges.append([index, index])
    terms = [f'eq(n,{a})' if a == b else f'between(n,{a},{b})' for a, b in ranges]
    while len(terms) > 1:
        terms = [f'({terms[i]}+{terms[i+1]})' if i+1 < len(terms) else terms[i]
                 for i in range(0, len(terms), 2)]
    # Only after selection use a dense, common clock so framesync cannot
    # repeat or drop an accepted pair because source times differ.
    return f"[{side}:v:0]select='{terms[0]}',settb=1/30,setpts=N[v{side}];"


def score_pairs(media, prepared, pairs, target, folder, depth):
    w, h = target
    graph = select(pairs, 0) + select(pairs, 1) + (
        rf"[v1][v0]libvmaf=model='path=model.json\:name=v1\:cambi.enc_width={w}"
        rf"\:cambi.enc_height={h}\:cambi.enc_bitdepth={depth}|version=vmaf_v0.6.1neg\:name=neg"
        r"|version=vmaf_v0.6.1\:name=legacy':n_threads=2:"
        r"feature='name=psnr|name=float_ssim|name=cambi\:full_ref=true':"
        'log_fmt=json:log_path=metrics.json[q]')
    source = ['-protocol_whitelist', 'file', '-f', 'nut', '-threads', '1', '-i']
    proc = subprocess.run([media.tools['patched'], '-nostdin', '-nostats', '-v', 'error', '-xerror',
                           '-noauto_conversion_filters', '-filter_complex_threads', '1', '-progress', 'pipe:1',
                           *source, prepared[0], *source, prepared[1], '-filter_complex', graph, '-map', '[q]',
                           '-fps_mode', 'passthrough', '-f', 'null', '-'], stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=folder, timeout=360)
    require(proc.returncode == 0, 'scoring')
    progress = dict(line.split('=', 1) for line in proc.stdout.decode().rsplit('progress=continue\n', 1)[-1].splitlines())
    require(progress['progress'] == 'end' and int(progress['frame']) == len(pairs) and
            progress['dup_frames'] == progress['drop_frames'] == '0')
    path = folder / 'metrics.json'
    require(0 < path.stat().st_size <= 32 * 1024**2)
    report = json.loads(path.read_bytes())
    frames = report['frames']
    require(len(frames) == len(pairs))
    for i, frame in enumerate(frames):
        metrics = frame['metrics']
        require(frame['frameNum'] == i and all(math.isfinite(metrics[key]) for key in METRICS))
        metrics['vmaf'] = metrics['neg']
    for key in METRICS:
        mean = math.fsum(f['metrics'][key] for f in frames)/len(pairs)
        require(abs(mean-report['pooled_metrics'][key]['mean']) <= 1.1e-6)
    report['pooled_metrics']['vmaf'] = report['pooled_metrics']['neg']
    return report


def score(files, settings, tools, folder, replay=None, *, phase=lambda name: None):
    """replay is for offline cross-checks. The app never accepts a supplied map."""
    media = Media(tools)
    require(all(p.is_absolute() and p.is_file() for p in tools.values()))
    model = tools['model']
    require(model.stat().st_size < 1024*1024, 'model')
    content = model.read_bytes()
    require(hashlib.sha256(content).hexdigest() == MODEL, 'model')
    (folder/'model.json').write_bytes(content)
    assume = settings.get('assume709', False)
    options = settings.get('picture', [DEFAULT, DEFAULT])
    require(type(assume) is bool and len(options) == 2 and options[0]['kernel'] == options[1]['kernel'])
    require(shutil.disk_usage(folder).free > sum(f.stat().st_size for f in files) + 1024**3, 'space')
    originals = []
    hashes, recipes, counts = [], [], []
    for k, path in enumerate(files):
        side = 'AB'[k]
        phase('checking-' + side.lower())
        source, digest = snapshot(path, folder, side)
        originals.append(source)
        hashes.append(digest)
        opt = options[k]
        if k:
            require(opt['target'] in ([], target))
            opt = dict(opt, target=target)
        try:
            recipe = inspect(media, source, opt, assume, side)
        except subprocess.CalledProcessError:
            raise Failure('decode-' + side) from None
        except (ValueError, ZeroDivisionError):
            raise Failure('profile-' + side) from None
        recipes.append(recipe)
        target = recipe['working']['target']
        counts.append(len(recipe['pictures']))
    require(recipes[0]['hlg'] == recipes[1]['hlg'], 'color-B')
    # Use the complete original clocks, even when replaying a supplied pair
    # list. The dense setpts=N scoring filter intentionally discards this timing.
    times_us = [r.pop('times_us') for r in recipes]
    bounded = fit_duration(target, counts)
    scaled_for_budget = bounded != target
    if scaled_for_budget:
        # Fit the full presentation into a fixed, bounded grid. Never ignore
        # an explicit target, trim input or discard pictures to make it fit.
        require(not any(o['target'] for o in options), 'profile-' + 'AB'[counts.index(max(counts))])
        target = bounded
        for recipe in recipes:
            recipe['layout'](target)
    for recipe in recipes:
        del recipe['layout']
    prepared = [r['working'] for r in recipes]
    depth = max(w['depth'] for w in prepared)
    sampling = max(int(re.search(r'4(?:20|22|44)', w['format'])[0]) for w in prepared)
    scoring_format = f'yuv{sampling}p' + (f'{depth}le' if depth > 8 else '')
    matching_format = 'yuv420p'
    # Preserve the established CLI recipe on inputs already in its profile.
    if (replay is None and 'picture' not in settings and max(counts) <= 64
            and all(w.get('transfer') != 'iec61966-2-1' for w in prepared)
            and all(r['rate'] <= 30 for r in recipes) and
            all(w['container']=='mp4' and w['codec'] in ('h264','hevc') and w['format']=='yuv420p'
                for w in prepared) and
            all(w['source'] == [1920, 1080] and not w['rotation'] and w['sar'] == '1' and w['range'] == 'limited'
                for w in prepared) and not any(r['assumed'] for r in recipes)):
        try:
            phase('scoring')
            # Preserve the CLI's exact scores, digests and map. Describe the
            # direct input explicitly so a saved measurement never implies
            # that the normal scaling filter was applied.
            report = json.loads(media.run('framealign', '--vmaf', *originals, timeout=210).stdout)
            mapping = report['alignment']
            require(report['source_sha256'] == hashes and report['models'] == MODELS and
                    report['vmaf_alias'] == 'neg' and target == [1920, 1080] and
                    [mapping['reference_count'], mapping['candidate_count']] == counts and
                    len(ordered(mapping['pairs'], counts)) == len(report['frames']))
            mapping['times_us'] = times_us
            report.update(engine='videobench-mac-vmaf/2',
                          working=dict(target=target, sources=[w['source'] for w in prepared],
                                       decks=[dict(origin_us=w['origin_us']) for w in prepared],
                                       rotation=[0, 0], assumed709=[False, False], kernel='identity',
                                       matching_format=matching_format, scoring_format=scoring_format))
            return json.dumps(report, allow_nan=False, separators=(',', ':'))
        except subprocess.CalledProcessError as error:
            raise Failure('unmatched' if error.returncode == 2 else 'scoring') from None
    def prepare(fmt):
        # The matcher requires limited 8-bit 4:2:0. Only scoring sees the
        # higher common depth and chroma. Each pass reads the immutable files.
        paths, validated = [], []
        for side, source, recipe in zip('AB', originals, recipes):
            phase(('preparing-' if fmt == matching_format else 'precision-') + side.lower())
            plan = deepcopy(recipe)
            plan['working']['format'] = fmt
            plan['filter'] = plan['filter'].replace(',setsar=1', ',format='+fmt+',setsar=1')
            budget = min(3*1024**3, max(384*1024**2, len(plan['pictures'])*target[0]*target[1]*6 + 96*1024**2))
            require(shutil.disk_usage(folder).free > budget + 96*1024**2, 'space')
            try:
                paths.append(scan.prepare(source, folder/(side+'-prepared.nut'), plan, media, budget))
            except scan.ScanError as exc:
                raise Failure('space' if 'Insufficient room' in str(exc) else 'decode-' + side) from None
            validated.append(plan)
        return paths, validated

    kind, proved_pairs = test_tape_order(hashes, recipes, counts)
    if replay is not None:
        pairs = replay_pairs(replay, hashes, counts, times_us, kind, proved_pairs)
        resources, _ = prepare(scoring_format)
    elif kind is not None:
        pairs = proved_pairs
        resources, _ = prepare(scoring_format)
    else:
        resources, checked = prepare(matching_format)
        phase('matching')
        pairs = match(media, resources, checked, counts)
        if scoring_format != matching_format:
            for path in resources:
                path.unlink()
            resources, _ = prepare(scoring_format)
    phase('scoring')
    report = score_pairs(media, resources, pairs, target, folder, depth)
    phase('verifying')
    report.update(models=MODELS, vmaf_alias='neg', source_sha256=hashes, engine='videobench-mac-vmaf/2',
                  alignment=dict(reference_count=counts[0], candidate_count=counts[1], pairs=pairs, times_us=times_us),
                  working=dict(target=target, kernel=prepared[0]['kernel'], matching_format=matching_format,
                               scoring_format=scoring_format, scaled_for_budget=scaled_for_budget,
                               rotation=[p['rotation'] for p in prepared], fit_hd=recipes[0].get('fit_hd', False),
                               regional_recovery=None if replay is not None or kind is not None else
                               '--regional-recovery' in match_options(counts, target),
                               assumed709=[r['assumed'] for r in recipes],
                               sources=[p['source'] for p in prepared], pad=[p['pad'] for p in prepared], decks=prepared))
    if recipes[0]['hlg']:
        report['working']['diagnostic'] = 'hlg-code-values'
    if kind is not None:
        report['alignment']['testTape'] = kind
    result = json.dumps(report, allow_nan=False, separators=(',', ':'))
    require(len(result.encode()) <= 16 * 1024**2)
    return result


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 3)
        root = Path.cwd()
        commands = {name: Path(os.environ['VB_'+name.upper()]) for name in
                    ('framealign', 'ffmpeg', 'ffprobe', 'patched', 'model')}
        options = json.loads((root/'settings.json').read_bytes())
        def phase(name):
            # A single fixed label in this private run. No clip details, paths
            # or child process output cross the progress channel.
            temp = root/'phase.tmp'
            temp.write_text(name, encoding='ascii')
            temp.replace(root/'phase')

        result = score([Path(name) for name in sys.argv[1:]], options, commands, root, phase=phase)
        phase('verifying')
        with (root/'quality.json').open('x') as out:
            out.write(result)
    except Failure as error:
        sys.exit('framealign: scaled-' + str(error))
    except subprocess.TimeoutExpired:
        sys.exit('framealign: VMAF comparison timed out.')
    except Exception:
        sys.exit('framealign: scaled-invalid')
