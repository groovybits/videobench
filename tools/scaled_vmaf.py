# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline Mac scoring. Read only the granted originals and use an isolated scratch directory."""
from fractions import Fraction
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys

LIMIT = 256 * 1024**2
PIXELS = 134217728
MAX_PICTURES = 2048
JOB_TIMEOUT = 90
INPUT = ['-f', 'mov', '-threads', '1', '-protocol_whitelist', 'file',
         '-enable_drefs', '0', '-use_absolute_path', '0', '-max_pixels', '2073600']
MODEL = 'e4cf8c147e1368b35497d772920bc92f98c1ad7853c1033d8a836947f427140e'
MODELS = dict(v1='vmaf_v1.0.16_3d0h', neg='vmaf_v0.6.1neg', legacy='vmaf_v0.6.1')
METRICS = [*MODELS, 'psnr_y', 'psnr_cb', 'psnr_cr', 'float_ssim',
           'cambi', 'cambi_source', 'cambi_full_reference']
DEFAULT = dict(range='auto', crop=[0, 0, 0, 0], target=[], kernel='bicubic')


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
    def local_movie(path):
        with path.open('rb') as handle:
            require(handle.read(8)[4:] == b'ftyp')


def snapshot(path, folder, side):
    # Decode a single immutable copy. A picker change must not mix two inputs.
    dest = folder / (side + '.mp4')
    digest = hashlib.sha256()
    require(path.suffix.lower() == '.mp4' and path.is_file() and not path.is_symlink())
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as src, dest.open('xb') as dst:
        before = os.fstat(src.fileno())
        require(stat.S_ISREG(before.st_mode) and 0 < before.st_size <= LIMIT)
        while block := src.read(1024 * 1024):
            require(dst.tell() + len(block) <= before.st_size)
            digest.update(block)
            dst.write(block)
        require(dst.tell() == before.st_size and os.fstat(src.fileno()).st_mtime_ns == before.st_mtime_ns)
    return dest, digest.hexdigest()


def inspect(media, path, settings, assume, side):
    profile = 'profile-' + side
    # Check both the packet count declared by the container and decoded frames.
    info = json.loads(media.run('ffprobe', '-v', 'error', *INPUT, '-select_streams', 'v',
                               '-show_entries', 'stream=width,height,nb_frames,codec_name,avg_frame_rate',
                               '-of', 'json', str(path)).stdout)
    require(len(info['streams']) == 1, profile)
    header = info['streams'][0]
    n = int(header.get('nb_frames', '0'))
    w, h = header['width'], header['height']
    require(header['codec_name'] in ('h264', 'hevc') and 1 <= n <= MAX_PICTURES and
            320 <= w <= 1920 and 180 <= h <= 1080 and
            max(w,h) <= 4*min(w,h) and n*w*h <= PIXELS, profile)
    stream, frames = scan.probe(path, media)
    require(n == len(frames) and all((f['width'], f['height']) == (w, h) and
            f['pix_fmt'] in ('yuv420p', 'yuvj420p') and f.get('interlaced_frame') == 0
            and f.get('repeat_pict') == 0 for f in frames), profile)
    recipe = scan.plan(stream, frames, 'off', MAX_PICTURES)
    times = [Fraction(p['presentation_seconds']) for p in recipe['pictures']]
    require(0 < Fraction(header['avg_frame_rate']) <= 30 and
            all((b-a)*1000000 >= 33332 for a, b in zip(times, times[1:])), profile)
    missing = False
    for field, accepted in [('color_range', ('tv', 'pc')), ('color_space', ('bt709',)),
                            ('color_transfer', ('bt709',)), ('color_primaries', ('bt709',))]:
        values = {f.get(field) for f in frames} | {stream.get(field)}
        values -= {None, 'unknown', 'unspecified', 'N/A'}
        require(len(values) <= 1 and values.issubset(accepted), 'color-' + side)
        if not values:
            missing = True
            if field == 'color_range' and settings['range'] == 'auto':
                settings = dict(settings, range='limited')
    require(not missing or assume, 'untagged-' + side)
    try:
        working = picture.plan(dict(streams=[stream], frames=frames), dict(settings, scan='off'))
    except ValueError:
        raise Failure(profile) from None
    require(working['tagged_range'] in (None, working['range']), 'color-' + side)
    tw, th = working['target']
    require(320 <= tw <= 1920 and 180 <= th <= 1080 and tw*th*n <= PIXELS, profile)
    recipe.update(working=working, filter=working['filter'], assumed=missing)
    return recipe


def ordered(pairs, counts):
    require(isinstance(pairs, list) and 0 < len(pairs) <= min(counts))
    last = [-1, -1]
    for row in pairs:
        require(isinstance(row, list) and len(row) == 3 and all(type(i) is int for i in row))
        require(0 <= row[2] <= 64 and all(last[k] < row[k] < counts[k] for k in range(2)))
        last = row
    return pairs


def match(media, prepared, recipes, counts):
    proc = subprocess.run([media.tools['framealign'], '--sadd', '--file-recovery', '--regional-recovery',
                           '--phash', 'mean64', '--', *prepared], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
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


def score_pairs(media, prepared, pairs, target, folder):
    w, h = target
    graph = select(pairs, 0) + select(pairs, 1) + (
        rf"[v1][v0]libvmaf=model='path=model.json\:name=v1\:cambi.enc_width={w}"
        rf"\:cambi.enc_height={h}\:cambi.enc_bitdepth=8|version=vmaf_v0.6.1neg\:name=neg"
        r"|version=vmaf_v0.6.1\:name=legacy':n_threads=1:"
        r"feature='name=psnr|name=float_ssim|name=cambi\:full_ref=true':"
        'log_fmt=json:log_path=metrics.json[q]')
    source = ['-protocol_whitelist', 'file', '-f', 'nut', '-threads', '1', '-i']
    proc = subprocess.run([media.tools['patched'], '-nostdin', '-nostats', '-v', 'error', '-xerror',
                           '-noauto_conversion_filters', '-filter_complex_threads', '1', '-progress', 'pipe:1',
                           *source, prepared[0], *source, prepared[1], '-filter_complex', graph, '-map', '[q]',
                           '-fps_mode', 'passthrough', '-f', 'null', '-'], stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, cwd=folder, timeout=180)
    require(proc.returncode == 0, 'scoring')
    progress = dict(line.split('=', 1) for line in proc.stdout.decode().rsplit('progress=continue\n', 1)[-1].splitlines())
    require(progress['progress'] == 'end' and int(progress['frame']) == len(pairs) and
            progress['dup_frames'] == progress['drop_frames'] == '0')
    path = folder / 'metrics.json'
    require(0 < path.stat().st_size <= 12 * 1024**2)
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


def score(files, settings, tools, folder, replay=None):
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
    resources, originals = [], []
    hashes, recipes, counts = [], [], []
    for k, path in enumerate(files):
        side = 'AB'[k]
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
    prepared = [r['working'] for r in recipes]
    # Preserve the established CLI recipe on inputs already in its profile.
    if (replay is None and 'picture' not in settings and max(counts) <= 64 and
            all(w['source'] == [1920, 1080] and w['sar'] == '1' and w['range'] == 'limited'
                for w in prepared) and not any(r['assumed'] for r in recipes)):
        try:
            return media.run('framealign', '--vmaf', *originals, timeout=210).stdout.decode()
        except subprocess.CalledProcessError as error:
            raise Failure('unmatched' if error.returncode == 2 else 'scoring') from None
    for side, source, recipe in zip('AB', originals, recipes):
        resources.append(scan.prepare(source, folder/(side+'.nut'), recipe, media, 384*1024**2))
    if replay is None:
        pairs = match(media, resources, recipes, counts)
    else:
        mapping = replay['alignment']
        require(replay['source_sha256'] == hashes and
                [mapping['reference_count'], mapping['candidate_count']] == counts)
        pairs = ordered(mapping['pairs'], counts)
    report = score_pairs(media, resources, pairs, target, folder)
    report.update(models=MODELS, vmaf_alias='neg', source_sha256=hashes, engine='videobench-mac-vmaf/2',
                  alignment=dict(reference_count=counts[0], candidate_count=counts[1], pairs=pairs),
                  working=dict(target=target, kernel=prepared[0]['kernel'], assumed709=[r['assumed'] for r in recipes],
                               sources=[p['source'] for p in prepared], pad=[p['pad'] for p in prepared], decks=prepared))
    result = json.dumps(report, allow_nan=False, separators=(',', ':'))
    require(len(result.encode()) <= 4 * 1024**2)
    return result


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 3)
        root = Path.cwd()
        commands = {name: Path(os.environ['VB_'+name.upper()]) for name in
                    ('framealign', 'ffmpeg', 'ffprobe', 'patched', 'model')}
        options = json.loads((root/'settings.json').read_bytes())
        result = score([Path(name) for name in sys.argv[1:]], options, commands, root)
        with (root/'quality.json').open('x') as out:
            out.write(result)
    except Failure as error:
        sys.exit('framealign: scaled-' + str(error))
    except subprocess.TimeoutExpired:
        sys.exit('framealign: VMAF comparison timed out.')
    except Exception:
        sys.exit('framealign: scaled-invalid')
