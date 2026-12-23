# SPDX-License-Identifier: LGPL-2.1-or-later
"""Prepare a single local video track for FrameAlign without losing its field clock."""
from fractions import Fraction
import json
import subprocess

# Keep the native offline scoring path and the optional CLI comparison
# reproducible on identically prepared inputs. No scoring options belong here.
SCALED_VMAF_MATCH = ('--sadd', '--file-recovery', '--regional-recovery', '--phash', 'mean64')

MODES = ('off', 'tff-frame', 'bff-frame', 'tff-field', 'bff-field')


class ScanError(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise ScanError(message)


def inputs(path, avc):
    require(path.is_file() and not path.is_symlink(), 'Choose a regular local file.')
    # The isolated Mac scoring helper has its own bounded demuxer allowlist.
    if hasattr(avc, 'input_options'):
        return avc.input_options(path)
    suffix = path.suffix.lower()
    if suffix in ('.mp4', '.mov'):
        try:
            avc.local_movie(path)
        except ValueError:
            raise ScanError('Choose a self-contained MOV or MP4 with an initial ftyp box.') from None
        return avc.INPUT
    with path.open('rb') as handle:
        header = handle.read(377)
    if suffix == '.nut' and header.startswith(b'nut/multimedia container\0'):
        fmt = 'nut'
    elif suffix == '.ts' and header[::188] == bytes([0x47])*3:
        fmt = 'mpegts'
    # Self-contained local MXF with a header partition pack at byte zero.
    # Do not probe playlists, external references or arbitrary renamed files.
    elif (suffix == '.mxf' and len(header) >= 16 and
          header[:14] == bytes.fromhex('060e2b34020501010d0102010102') and
          1 <= header[14] <= 4 and header[15] == 0):
        fmt = 'mxf'
    else:
        raise ScanError('Use a trusted MP4, MOV, NUT, single-video MXF or single-video 188-byte TS recording.')
    return ['-f', fmt, '-protocol_whitelist', 'file', '-max_pixels', str(3840*2160), '-threads', '1']


def probe(path, avc, *, display_matrix=False):
    color = ',sample_aspect_ratio,color_range,color_space,color_transfer,color_primaries'
    fields = ('stream=time_base,avg_frame_rate,width,height,pix_fmt' + color + ':stream_side_data=rotation:'
              'frame=pts,duration,interlaced_frame,top_field_first,repeat_pict,width,height,pix_fmt' + color + ':frame_side_data=')
    if display_matrix:
        fields += 'side_data_type,displaymatrix,rotation'
    data = json.loads(avc.run('ffprobe', '-v', 'error', *inputs(path, avc),
                              '-read_intervals', f'%+#{avc.MAX_PICTURES+1}', '-select_streams', 'v',
                              '-show_entries', fields, '-of', 'json', str(path), timeout=avc.JOB_TIMEOUT).stdout)
    require(len(data['streams']) == 1, 'Select one video track or extract the desired program first.')
    return data['streams'][0], data['frames']


def plan(stream, frames, mode, limit=100_000):
    """Associate every prepared picture, including unmatched ones, with its source."""
    require(mode in MODES, 'Use off or choose an order and output mode.')
    require(frames and len(frames) <= limit, f'Expected 1–{limit:,} source pictures.')
    clock = Fraction(stream['time_base'])
    require(clock > 0 and all(type(f.get('pts')) is int for f in frames) and
            all(a['pts'] < b['pts'] for a, b in zip(frames, frames[1:])),
            'Expected strictly increasing source PTS.')
    flags = {f.get('interlaced_frame') for f in frames}
    if mode != 'off':
        require(flags in ({0}, {1}), 'Separate mixed or unknown scan intervals first.')
        require(all(f.get('repeat_pict') == 0 for f in frames),
                'Inspect repeated fields and telecine separately.')
    # Even send_field:deint=interlaced can double a progressive stream's nominal rate.
    # Pass the original file directly when all decoded frames are progressive.
    active = mode != 'off' and flags == {1}
    order, _, cadence = mode.partition('-')
    vf = None
    if active:
        require({f.get('top_field_first') for f in frames} in ({0}, {1}),
                'Separate mixed or unknown field orders first.')
        require(not any(s.get('rotation') for s in stream.get('side_data_list', [])),
                'Prepare rotated interlaced material separately.')
        require(len({(f['width'], f['height'], f['pix_fmt']) for f in frames}) == 1,
                'Separate different picture formats first.')
        vf = f'bwdif=mode=send_{cadence}:parity={order}:deint=interlaced'
    count = 2 if active and cadence == 'field' else 1
    require(len(frames)*count <= limit, f'Choose a clip yielding at most {limit:,} output pictures.')
    if count == 2:
        # BWDIF interpolates between adjacent timestamps and extrapolates the last.
        # Never put a derived second field halfway across a gap in the source.
        step = frames[0].get('duration', 0)
        require(len(frames) > 1 and step > 0 and
                all(f.get('duration') == step and f['pts'] == frames[0]['pts'] + i*step
                    for i, f in enumerate(frames)),
                'Field output requires constant, uninterrupted timing. Try one picture per frame.')
    pictures = []
    for i, f in enumerate(frames):
        tagged = {1: 'top', 0: 'bottom'}.get(f.get('top_field_first')) if f.get('interlaced_frame') else None
        for k in range(count):
            when = clock * f['pts']
            if k:
                when += clock * f['duration'] / 2
            kept = ('top', 'bottom')[int(order == 'bff') ^ k] if active else None
            pictures.append(dict(output=len(pictures), source=i, source_pts=f['pts'],
                                 tagged_first=tagged, retained_field=kept, presentation_seconds=str(when)))
    return dict(requested=mode, filter=vf, source_time_base=str(clock),
                override=active and any(f['top_field_first'] != int(order == 'tff') for f in frames),
                pictures=pictures)


def prepare(path, target, recipe, avc, available):
    """Keep lossless intermediates private and transient. Verify what was muxed."""
    vf = recipe['filter']
    if not vf:
        recipe['output_time_base'] = recipe['source_time_base']
        for p in recipe['pictures']:
            p['output_pts'] = p['source_pts']
        return path
    # Avoid millisecond rounding of 1001/60000 s. Never allow implicit depth changes.
    # The offline scorer applies its checked matrix explicitly in the filter
    # graph. Clear the source display flag so it cannot be applied a second time.
    display = ['-noautorotate', '-display_rotation:v:0', '0'] if recipe.get('manual_rotation') else []
    argv = ['ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror', '-filter_threads', '1',
            '-copyts', *inputs(path, avc), *display, '-i', '{source}', '-map', '0:v:0', '-an', '-sn', '-dn',
            '-vf', vf, '-fps_mode', 'passthrough', '-enc_time_base:v', 'filter',
            '-c:v', 'ffv1', '-level', '3', '-threads:v', '1', '-pix_fmt', '+',
            '-frames:v', str(avc.MAX_PICTURES+1), '-avoid_negative_ts', 'disabled',
            '-fs', str(available), '{prepared.nut}']
    recipe['prepare_argv'] = argv
    names = {'{source}': str(path), '{prepared.nut}': str(target)}
    try:
        avc.run(*(names.get(a, a) for a in argv), timeout=avc.JOB_TIMEOUT)
    except subprocess.CalledProcessError:
        raise ScanError('Could not prepare this format. Check FFmpeg for BWDIF and FFV1 support.') from None
    require(target.stat().st_size < available, 'Insufficient room for lossless preparation.')
    stream, frames = probe(target, avc)
    clock = Fraction(stream['time_base'])
    recipe['output_time_base'] = str(clock)
    require(len(frames) == len(recipe['pictures']), 'Unexpected prepared picture count.')
    for p, frame in zip(recipe['pictures'], frames):
        require(frame['interlaced_frame'] == 0 and frame['pts']*clock == Fraction(p['presentation_seconds']),
                'Prepared pictures did not retain their expected field times.')
        if working := recipe.get('working'):
            require([frame['width'], frame['height']] == working['target'] and
                    frame['pix_fmt'] == working['format'].replace('yuvj', 'yuv') and
                    frame.get('sample_aspect_ratio') == '1:1', 'Unexpected working dimensions, depth or aspect.')
        p['output_pts'] = frame['pts']
    return target


def verify_clock(recipe, timing, count):
    pts = timing['pts_us']
    pictures = recipe['pictures']
    require(len(pts) == count == len(pictures), 'FrameAlign did not read every prepared picture.')
    # FrameAlign normalizes file origins and reports microseconds. Subtracting
    # two independently rounded readings can introduce at most one microsecond.
    tick = Fraction(recipe['output_time_base']) * 1_000_000
    require(all(abs(t - pts[0] - (p['output_pts'] - pictures[0]['output_pts'])*tick) <= 1
                for p, t in zip(pictures, pts)), 'FrameAlign and prepared picture clocks disagree.')
