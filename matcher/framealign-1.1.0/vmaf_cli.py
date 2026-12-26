# SPDX-License-Identifier: LGPL-2.1-or-later
"""Score verified matches or explicitly assumed positions from two trusted local MP4 clips. Write JSON to stdout or a new file."""
import argparse
from fractions import Fraction
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile

LIMIT = 256 * 1024**2
PROFILE = ('1-64 progressive frames per input, 1920x1080 YUV420P 8-bit limited-range '
           'BT.709 SDR, up to 30 fps, 256 MiB per file maximum')
FORMAT = dict(width=1920, height=1080, pix_fmt='yuv420p', color_range='tv',
              color_space='bt709', color_transfer='bt709', color_primaries='bt709',
              interlaced_frame=0)
INPUT = ['-threads', '1', '-protocol_whitelist', 'file', '-f', 'mov',
         '-enable_drefs', '0', '-use_absolute_path', '0', '-max_pixels', '2073600']
MODELS = dict(v1='vmaf_v1.0.16_3d0h', neg='vmaf_v0.6.1neg', legacy='vmaf_v0.6.1')
SHA256 = 'e4cf8c147e1368b35497d772920bc92f98c1ad7853c1033d8a836947f427140e'
METRICS = [*MODELS, 'psnr_y', 'psnr_cb', 'psnr_cr', 'float_ssim',
           'cambi', 'cambi_source', 'cambi_full_reference']
# Only fixed names enter the filtergraph. FFmpeg and libvmaf write inside the private directory.
QUALITY = (
    r"[vc][vr]libvmaf=model='path=model.json\:name=v1\:cambi.enc_width=1920"
    r"\:cambi.enc_height=1080\:cambi.enc_bitdepth=8|version=vmaf_v0.6.1neg\:name=neg"
    r"|version=vmaf_v0.6.1\:name=legacy':n_threads=1:"
    r"feature='name=psnr|name=float_ssim|name=cambi\:full_ref=true':"
    'log_fmt=json:log_path=quality.json[q]'
)

GRAPH = (
    '[0:v:0][1:v:0]framealign=file_recovery=1:regional_recovery=1:texture=1:'
    'blend_guard=1:context=1:guard_chroma=1:guard_replays=1[vr][vc];' + QUALITY
)
INDEX_GRAPH = '[0:v:0][1:v:0]framealign=alignment=off[vr][vc];' + QUALITY
PREFIX = rb'^\[Parsed_framealign_0 @ [^]]+\] '


def require(ok, message):
    if not ok:
        raise ValueError(message)


def tool(env, default):
    path = shutil.which(os.environ.get(env, default))
    require(path, f'Missing {default}. Check {env} or PATH.')
    return str(Path(path).absolute())


def copy_model(folder):
    override = os.environ.get('FRAMEALIGN_VMAF_MODEL')
    roots = ['/opt/homebrew/opt/libvmaf', '/usr/local/opt/libvmaf',
             '/home/linuxbrew/.linuxbrew/opt/libvmaf', '/opt/vmaf', '/usr/local', '/usr']
    paths = [Path(override)] if override else [
        Path(root) / 'share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json' for root in roots]
    model = next((p for p in paths if p.is_file()), None)
    require(model, 'Set FRAMEALIGN_VMAF_MODEL to vmaf_v1.0.16_3d0h.json.')
    with model.open('rb') as f:
        data = f.read(1024 * 1024)
    require(hashlib.sha256(data).hexdigest() == SHA256, 'Incorrect VMAF 1.0.16 3H model SHA-256.')
    (folder / 'model.json').write_bytes(data)


def probe(ffprobe, path, side, folder):
    cmd = [ffprobe, '-v', 'error', *INPUT, '-select_streams', 'v:0',
           '-read_intervals', '%+#128', '-show_entries',
           'stream=avg_frame_rate,nb_frames:frame=' + ','.join(FORMAT), '-of', 'json', path]
    result = subprocess.run(cmd, cwd=folder, capture_output=True, timeout=30)
    require(result.returncode == 0 and not result.stderr, f'{side} MP4 decode failed.')
    info = json.loads(result.stdout)
    frames = info.get('frames', [])
    require(1 <= len(frames) <= 64, f'{side} requires {PROFILE}.')
    stream = info['streams'][0]
    rate = stream.get('avg_frame_rate', '0/0')
    require(rate != '0/0' and 0 < Fraction(rate) <= 30 and
            stream.get('nb_frames', str(len(frames))) == str(len(frames)) and
            all(f.get(k) == v for f in frames for k, v in FORMAT.items()),
            f'{side} requires {PROFILE}.')
    return len(frames)


def mapping(counts, log, alignment):
    """Require evidence for the requested path before attaching any scores."""
    left, right = counts
    positional = re.search(PREFIX + rb'(?:position=|framealign alignment=off)', log, re.M)
    measured = re.search(PREFIX + rb'(?:pair=|framealign reference_count=)', log, re.M)
    if alignment == 'off':
        require(positional and not measured, 'Expected only unverified positions from framealign.')
        summary = re.findall(
            PREFIX + rb'framealign alignment=off source=index measured=0 reference_count=(\d+) '
            rb'candidate_count=(\d+) paired=(\d+) dispatched=(\d+) omitted=(\d+) '
            rb'reference_tail=(\d+) candidate_tail=(\d+)$', log, re.M)
        n = min(counts)
        require(n > 0 and len(summary) == len(re.findall(PREFIX + rb'framealign ', log, re.M)) == 1 and
                tuple(map(int, summary[0])) == (left, right, n, n, 0, left - n, right - n),
                'Missing or inconsistent framealign position totals.')
        lines = re.findall(PREFIX + rb'(position=.*)$', log, re.M)
        require(len(lines) == n, 'Incomplete positional output.')
        positions = []
        for i, line in enumerate(lines):
            row = re.fullmatch(
                rb'position=(\d+) reference=(\d+) candidate=(\d+) source=index alignment=off '
                rb'measured=0 reference_pts=-?\d+ candidate_pts=-?\d+ stage=dispatch', line)
            require(row and tuple(map(int, row.groups())) == (i, i, i),
                    'Invalid or unordered positional mapping.')
            positions.append([i, i])
        return dict(mode='off', source='index', assumed=True, measured=False,
                    matched_count=0, position_count=n,
                    reference_count=left, candidate_count=right, positions=positions,
                    reference_tail=left - n, candidate_tail=right - n)
    require(alignment == 'on' and not positional, 'Unexpected positional output.')
    summary = re.findall(PREFIX + rb'framealign reference_count=(\d+) candidate_count=(\d+) matched=(\d+)',
                         log, re.M)
    require(len(summary) == 1, 'Missing or ambiguous framealign summary.')
    a_count, b_count, matched = map(int, summary[0])
    require((a_count, b_count) == counts, 'Decoded counts differ from probe.')
    require(0 < matched <= min(counts), 'No usable aligned pairs.')
    rows = re.findall(PREFIX + rb'pair=(\d+) reference=(\d+) candidate=(\d+) distance=(\d+)', log, re.M)
    require(len(rows) == matched, 'Incomplete framealign output.')
    pairs = []
    last_a = last_b = -1
    for i, row in enumerate(rows):
        index, a, b, distance = map(int, row)
        require(index == i and last_a < a < left and last_b < b < right and
                0 <= distance <= 64, 'Invalid or unordered frame mapping.')
        pairs.append([a, b, distance])
        last_a, last_b = a, b
    return dict(reference_count=left, candidate_count=right, pairs=pairs)


def validate(data, counts, log, progress, alignment='on'):
    plan = mapping(counts, log, alignment)
    scored = len(plan['positions' if alignment == 'off' else 'pairs'])
    frames = data['frames']
    # Each progress line closes a complete set of counters. Never reuse
    # counts from an earlier update to accept a truncated final packet.
    status = {}
    for line in progress.decode().splitlines():
        key, separator, value = line.partition('=')
        require(separator and key and key not in status and 'progress' not in status,
                'Malformed FFmpeg progress.')
        if key == 'progress' and value == 'continue':
            status.clear()
        else:
            status[key] = value
    require(progress.endswith(b'\n') and status.get('progress') == 'end' and
            int(status.get('frame', -1)) == scored and
            status.get('drop_frames') == status.get('dup_frames') == '0' and
            len(frames) == scored, 'Incomplete alignment or VMAF output.')
    for i, frame in enumerate(frames):
        require(frame['frameNum'] == i, 'Invalid or unordered VMAF frame index.')
        metrics = frame['metrics']
        require(all(math.isfinite(metrics[k]) for k in METRICS), 'Invalid per-frame metrics.')
        metrics['vmaf'] = metrics['neg']
    pooled = data['pooled_metrics']
    for key in METRICS:
        mean = math.fsum(f['metrics'][key] for f in frames) / scored
        require(math.isclose(pooled[key]['mean'], mean, rel_tol=0, abs_tol=1.1e-6),
                f'Inconsistent pooled {key} value.')
    pooled['vmaf'] = pooled['neg']
    data.update(models=MODELS, vmaf_alias='neg', alignment=plan)


def snapshot(source, side, folder):
    require(source.suffix.lower() == '.mp4' and source.is_file() and not source.is_symlink(),
            f'{side} must be a regular local .mp4 file.')
    target = folder / (side + '.mp4')
    digest = hashlib.sha256()
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    with os.fdopen(os.open(source, flags | getattr(os, 'O_BINARY', 0)), 'rb') as src, target.open('xb') as dst:
        before = os.fstat(src.fileno())
        require(stat.S_ISREG(before.st_mode) and 0 < before.st_size <= LIMIT,
                f'{side} must be nonempty and at most 256 MiB.')
        size = 0
        for block in iter(lambda: src.read(1024 * 1024), b''):
            size += len(block)
            require(size <= before.st_size, f'{side} grew during capture.')
            digest.update(block)
            dst.write(block)
        require(size == before.st_size and before.st_mtime_ns == os.fstat(src.fileno()).st_mtime_ns,
                f'{side} changed during capture.')
    return target, digest.hexdigest()


def score(inputs, folder, alignment='on'):
    require(alignment in ('on', 'off'), 'Invalid alignment mode.')
    patched = tool('FRAMEALIGN_PATCHED', 'ffmpeg-phalign')
    ffprobe = tool('FRAMEALIGN_FFPROBE', 'ffprobe')
    copy_model(folder)
    digests, counts = [], []
    for side, source in zip(('reference', 'candidate'), inputs):
        copy, digest = snapshot(source, side, folder)
        counts.append(probe(ffprobe, copy, side, folder))
        digests.append(digest)
    cmd = [patched, '-hide_banner', '-nostdin', '-nostats', '-xerror', '-noauto_conversion_filters',
           '-filter_complex_threads', '1', '-progress', 'pipe:1',
           *INPUT, '-i', 'reference.mp4', *INPUT, '-i', 'candidate.mp4',
           '-filter_complex', INDEX_GRAPH if alignment == 'off' else GRAPH,
           '-map', '[q]', '-fps_mode', 'passthrough', '-f', 'null', '-']
    result = subprocess.run(cmd, cwd=folder, capture_output=True, timeout=180)
    if alignment == 'on' and re.search(
            PREFIX + rb'framealign reference_count=\d+ candidate_count=\d+ matched=0\b',
            result.stderr, re.M):
        print('framealign: No usable aligned pairs. No VMAF report written.', file=sys.stderr)
        raise SystemExit(2)
    require(result.returncode == 0, 'Scoring failed. Check ffmpeg-phalign and libvmaf.' if alignment == 'on'
            else 'Positional scoring failed. Use ffmpeg-phalign with alignment=off and libvmaf.')
    report = folder / 'quality.json'
    require(report.is_file() and 0 < report.stat().st_size <= 4 * 1024**2,
            'Missing or oversized VMAF report.')
    data = json.loads(report.read_bytes())
    validate(data, tuple(counts), result.stderr, result.stdout, alignment)
    data['source_sha256'] = digests
    return json.dumps(data, allow_nan=False, separators=(',', ':')) + '\n'


def main():
    parser = argparse.ArgumentParser(prog='framealign --vmaf', description=__doc__, allow_abbrev=False,
                                     epilog=PROFILE + '. Set FRAMEALIGN_PATCHED, FRAMEALIGN_FFPROBE or '
                                     'FRAMEALIGN_VMAF_MODEL to override the two executables or 3H model.')
    parser.add_argument('-o', '--output', type=Path, action='append', help='New JSON file, default stdout')
    parser.add_argument('--alignment', choices=['on', 'off'], action='append',
                        help='Default on. Off assumes equal frame indices through the shorter clip. '
                             'No picture match is verified. Use only with known synchronized inputs.')
    parser.add_argument('reference', type=Path)
    parser.add_argument('candidate', type=Path)
    args = parser.parse_args()
    modes = args.alignment or ['on']
    require(len(modes) == 1, 'Supply --alignment only once.')
    alignment = modes[0]
    output = None
    if args.output:
        require(len(args.output) == 1, 'Supply only one output path.')
        output = args.output[0]
        require(output.parent.is_dir() and not os.path.lexists(output), 'Expected a new output path.')
    os.environ.pop('FFREPORT', None)
    os.environ.pop('AV_LOG_FORCE_COLOR', None)
    os.environ['AV_LOG_FORCE_NOCOLOR'] = '1'
    with tempfile.TemporaryDirectory(prefix='framealign-vmaf-') as tmp:
        if alignment == 'off':
            print('Alignment off. Assuming equal frame indices through the shorter clip. '
                  'Picture correspondence is unverified.', file=sys.stderr)
        text = score((args.reference, args.candidate), Path(tmp).absolute(), alignment)
    if output:
        # Same-filesystem link publishes a complete file and fails if any entry already exists.
        with tempfile.NamedTemporaryFile(dir=output.parent, mode='w', encoding='utf-8') as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
            os.link(f.name, output)
    else:
        sys.stdout.write(text)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        main()
    except KeyboardInterrupt:
        sys.exit('framealign: VMAF comparison interrupted.')
    except subprocess.TimeoutExpired:
        sys.exit('framealign: VMAF comparison timed out.')
    except (OSError, ValueError, KeyError, TypeError, IndexError, ArithmeticError) as exc:
        sys.exit(f'framealign: {exc}')
