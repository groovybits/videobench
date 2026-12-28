#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Encode an interval or a whole trusted local MP4/MOV for VideoBench.

python3 tools/encode-variants.py master.mp4 sweep --variant 18:medium:48 --variant 26:medium:48

Load the original in A, set the same analysis length and choose the VB files in B.
Default H.264, 8-bit 4:2:0, original size and clocks, no audio. No HDR tone mapping.
Keep the clips and manifest local.
"""
import argparse
from decimal import Decimal
from fractions import Fraction
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import tempfile
import time
from typing import NamedTuple

VERSION = '1.6.0'
CODECS = {'libx264': 'h264', 'libx265': 'hevc', 'libsvtav1': 'av1'}
HARDWARE = {f'{codec}_{device}': device for device in ('videotoolbox', 'nvenc', 'qsv')
            for codec in ('h264', 'hevc')}
CODECS.update({name: name.split('_')[0] for name in HARDWARE})
FORMATS = ('yuv420p', 'yuv420p10le', 'yuv422p', 'yuv422p10le', 'yuv444p', 'yuv444p10le')
FRAME_RATES = ('24000/1001', '24', '25', '30000/1001', '30', '50', '60000/1001', '60')
AAC_RATES = (96, 128, 160, 192, 256, 320)
MAX_PICTURES = 100_000  # FrameAlign's per-file limit.
MAX_SECONDS = 2_147_483_647
JOB_TIMEOUT = 3600
PRESETS = 'ultrafast superfast veryfast faster fast medium slow slower veryslow'.split()
SVT_PRESETS = {'veryfast': '12', 'fast': '10', 'medium': '8', 'slow': '6'}
# Force one demuxer, disallow external media references and network protocols.
INPUT = ['-f', 'mov', '-protocol_whitelist', 'file', '-enable_drefs', '0',
         '-use_absolute_path', '0', '-max_pixels', str(3840*2160), '-threads', '1']


def profile(codec):
    """Bounded MP4 profiles. Pixel format here describes the decoded file."""
    device = HARDWARE.get(codec)
    svt = codec == 'libsvtav1'
    return dict(codec=CODECS[codec], backend=device or 'software',
                fallback={'h264':'libx264', 'hevc':'libx265'}.get(CODECS[codec]) if device else None,
                presets=['default'] if device else list(SVT_PRESETS) if svt else PRESETS,
                rate_controls=['bitrate_kbps'] if device else ['crf', 'bitrate_kbps'],
                formats=FORMATS[:2] if svt or (device and CODECS[codec] == 'hevc') else
                        FORMATS[:1] if device else FORMATS,
                min_side=64 if svt or device else 16, b_frames=not (device or svt))


def device_args(codec):
    # QSV must open a hardware device. Bind the upload filter to that device.
    if HARDWARE.get(codec) == 'qsv':
        return ['-init_hw_device', 'qsv=vb:hw', '-filter_hw_device', 'vb']
    return []


def upload(codec, pixel):
    if HARDWARE.get(codec) != 'qsv':
        return ''
    layout = 'p010le' if pixel == 'yuv420p10le' else 'nv12'
    return f',format={layout},hwupload=extra_hw_frames=64'


def input_pixel(codec, pixel):
    # The recipe names the decoded layout. The hardware needs a surface format.
    if HARDWARE.get(codec) == 'qsv':
        return 'qsv'
    return 'p010le' if codec in HARDWARE and pixel == 'yuv420p10le' else pixel


def encoder_args(codec, preset, pixel):
    if codec == 'libsvtav1':
        return ['-preset', SVT_PRESETS[preset], '-svtav1-params', 'lp=1']
    if codec in HARDWARE:
        args = ['-allow_sw', '0'] if HARDWARE[codec] == 'videotoolbox' else []
        if pixel == 'yuv420p10le':
            args += ['-profile:v', 'main10']
    else:
        args = ['-preset', preset]
        if codec == 'libx265':
            args += ['-x265-params', 'pools=none:frame-threads=1']
    if CODECS[codec] == 'hevc':
        args += ['-tag:v', 'hvc1']
    return args


def local_path(value):
    if re.match(r'^(?:[A-Za-z][A-Za-z0-9+.-]*:|//)', value):
        raise argparse.ArgumentTypeError('Use a filesystem path, never a URL or protocol.')
    return Path(value)


class Recipe(NamedTuple):
    crf: int | None
    preset: str
    max_gop: int | None
    max_b_frames: int | None
    bitrate_kbps: int | None
    codec: str
    pixel_format: str
    width: int | None = None
    height: int | None = None
    fps: str | None = None
    audio_kbps: int | None = None


def recipe(crf=None, preset=None, max_gop=None, max_b_frames=None, bitrate_kbps=None,
           codec='libx264', pixel_format='yuv420p', width=None, height=None, fps=None, audio_kbps=None):
    if type(codec) is not str or codec not in CODECS:
        raise argparse.ArgumentTypeError('Use a listed MP4 encoder. Check variant-queue.py capabilities.')
    options = profile(codec)
    if pixel_format not in options['formats']:
        raise argparse.ArgumentTypeError(f"Choose {' or '.join(options['formats'])} for {codec}.")
    if codec in HARDWARE and (crf is not None or preset != 'default'):
        raise argparse.ArgumentTypeError('Use a target bitrate and the default preset for hardware.')
    if max_b_frames is not None and not options['b_frames']:
        raise argparse.ArgumentTypeError(f'Omit max_b_frames for {codec}.')
    if ((crf is None) == (bitrate_kbps is None) or
            (crf is not None and (type(crf) is not int or not 0 <= crf <= 51)) or
            (bitrate_kbps is not None and (type(bitrate_kbps) is not int or not 1 <= bitrate_kbps <= 1_000_000))):
        raise argparse.ArgumentTypeError('Select one rate control, CRF 0–51 or a target of 1–1,000,000 kb/s.')
    if (preset not in options['presets'] or
            (max_gop is not None and (type(max_gop) is not int or not 1 <= max_gop <= 600)) or
            (max_b_frames is not None and (type(max_b_frames) is not int or not 0 <= max_b_frames <= 16))):
        raise argparse.ArgumentTypeError('Use a supported speed preset, optional maximum GOP 1–600 '
                                         'and optional maximum B-frames 0–16.')
    if ((width is not None or height is not None) and
            (type(width) is not int or type(height) is not int or
             not options['min_side'] <= width <= 3840 or not options['min_side'] <= height <= 2160)):
        raise argparse.ArgumentTypeError(f"Specify both dimensions from {options['min_side']} pixels per side through 3840×2160.")
    if fps is not None and fps not in FRAME_RATES:
        raise argparse.ArgumentTypeError('Choose a listed frame rate or omit it for original timestamps.')
    if audio_kbps is not None and (type(audio_kbps) is not int or audio_kbps not in AAC_RATES):
        raise argparse.ArgumentTypeError('Use AAC at 96, 128, 160, 192, 256 or 320 kb/s, or omit audio.')
    return Recipe(crf, preset, max_gop, max_b_frames, bitrate_kbps, codec, pixel_format,
                  width, height, fps, audio_kbps)


def variant(spec):
    parts = spec.split(':')
    if not 2 <= len(parts) <= 9 or not parts[-1]:
        raise argparse.ArgumentTypeError('Use RATE:PRESET followed by optional colon-separated settings.')
    rate, preset, gop, b, codec, fmt, size, fps, audio = parts + [''] * (9 - len(parts))
    if (not re.fullmatch('[0-9]{1,2}|[0-9]{1,7}k', rate) or not re.fullmatch('[0-9]{0,3}', gop)
            or not re.fullmatch('[0-9]{0,2}', b) or not re.fullmatch('[0-9]{0,3}', audio)
            or (size and not re.fullmatch('[0-9]{2,4}x[0-9]{2,4}', size))):
        raise argparse.ArgumentTypeError('Use 22:medium::0, 800k:fast or 22:fast:48:0:libx265:yuv422p10le:1280x720:25:128.')
    width, height = map(int, size.split('x')) if size else (None, None)
    target = rate.endswith('k')
    return recipe(None if target else int(rate), preset, int(gop) if gop else None, int(b) if b else None,
                  int(rate[:-1]) if target else None, codec or 'libx264', fmt or 'yuv420p',
                  width, height, fps or None, int(audio) if audio else None)


def run(program, *args, timeout=300):
    return subprocess.run([program, *args], stdin=subprocess.DEVNULL, capture_output=True,
                          check=True, timeout=timeout)


def run_progress(command, update, timeout):
    """Read only complete FFmpeg progress blocks. Keep the app's process group for cancellation."""
    deadline = time.monotonic() + timeout
    pending = errors = b''
    frame = 0
    with selectors.DefaultSelector() as pipes, subprocess.Popen(
            command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
        try:
            pipes.register(child.stdout, selectors.EVENT_READ)
            pipes.register(child.stderr, selectors.EVENT_READ)
            while pipes.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(command[0], timeout)
                for key, _ in pipes.select(remaining):
                    chunk = os.read(key.fd, 8192)
                    if not chunk:
                        pipes.unregister(key.fileobj)
                    elif key.fileobj is child.stderr:
                        # Encoder versions appear near the start. Drain both pipes even after the cap.
                        errors += chunk[:65536-len(errors)]
                    else:
                        *lines, pending = (pending + chunk).split(b'\n')
                        if len(pending) > 256:
                            raise ValueError('Invalid encoder progress record.')
                        for line in lines:
                            name, _, value = line.partition(b'=')
                            value = value.strip()
                            if name == b'progress' and value in (b'continue', b'end'):
                                update(frame)
                            elif name == b'frame' and value.isdigit() and len(value) <= 6:
                                if frame <= int(value) <= MAX_PICTURES:
                                    frame = int(value)
            if child.wait(timeout=max(0, deadline - time.monotonic())):
                raise subprocess.CalledProcessError(child.returncode, command[0])
        except BaseException:
            child.kill()
            raise
    return errors, frame


@lru_cache(maxsize=len(CODECS))
def formats_for(codec, *, timeout=300):
    # Query the active installation once per encoder, including on dry runs.
    try:
        help_text = run('ffmpeg', '-hide_banner', '-h', 'encoder=' + codec, timeout=timeout).stdout
    except subprocess.CalledProcessError:
        help_text = b''
    match = re.search(rb'Supported pixel formats:[ \t]*([^\r\n]+)', help_text)
    if not match or not help_text.startswith(b'Encoder ' + codec.encode('ascii') + b' ['):
        raise argparse.ArgumentTypeError(f'FFmpeg could not list formats for {codec}. Check the installed encoder.')
    return match[1].decode('ascii').split()


def supported_formats(codec, **limits):
    listed = formats_for(codec, **limits)
    return [fmt for fmt in profile(codec)['formats'] if input_pixel(codec, fmt) in listed]


def test_encoder(codec, pixel):
    """Probe only generated pictures. Never accept an encoder listing as hardware evidence."""
    preset = 'default' if codec in HARDWARE else 'fast'
    expected = dict(codec_name=CODECS[codec], pix_fmt=pixel, width=640, height=360, nb_read_frames='8')
    if codec in HARDWARE and pixel == 'yuv420p10le':
        expected['profile'] = 'Main 10'
    with tempfile.TemporaryDirectory(prefix='vb-probe-') as folder:
        movie = str(Path(folder) / 'probe.mp4')
        run('ffmpeg', '-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-n',
            *device_args(codec), '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
            '-vf', 'setpts=PTS-STARTPTS' + upload(codec, pixel), '-an', '-frames:v', '8',
            '-c:v', codec, '-threads:v', '1', '-pix_fmt', input_pixel(codec, pixel),
            *encoder_args(codec, preset, pixel), '-b:v', '1200k', movie, timeout=5)
        readback = run('ffprobe', '-v', 'error', *INPUT, '-select_streams', 'V:0',
                       '-count_frames', '-show_entries', 'stream=' + ','.join(expected),
                       '-of', 'json', movie, timeout=4)
        if readback.stderr or json.loads(readback.stdout).get('streams') != [expected]:
            raise ValueError('Unexpected encoder readback.')


def require_hardware(codec, pixel):
    try:
        test_encoder(codec, pixel)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise argparse.ArgumentTypeError(
            f"{codec} failed a local {pixel} MP4 test. Retry or explicitly choose {profile(codec)['fallback']}.") from exc


@lru_cache(maxsize=1)
def check_aac(*, timeout=300):
    try:
        help_text = run('ffmpeg', '-hide_banner', '-h', 'encoder=aac', timeout=timeout).stdout
    except subprocess.CalledProcessError:
        help_text = b''
    if not help_text.startswith(b'Encoder aac '):
        raise argparse.ArgumentTypeError('The requested AAC encoder is unavailable.')


def source_rate(source):
    try:
        return Fraction(source['r_frame_rate'])
    except (ValueError, ZeroDivisionError):
        # FFprobe reports 0/0 for a rate it cannot determine.
        return Fraction(0)


def output_window(item, source):
    # A CFR conversion rounds the end of the selected interval to a frame boundary.
    duration = source['window_duration_us']
    if not item.fps:
        # A missing picture at the trim boundary can leave the last encoded
        # sample ending before the requested cut. Do not extend its soundtrack.
        rate = source_rate(source)
        if rate > 0:
            duration = min(duration, source['window_pts_us'][-1] + round(1_000_000 / rate))
        return duration
    rate = Fraction(item.fps)
    frames = int(duration * rate / 1_000_000 + Fraction(1, 2))
    if not 1 <= frames <= MAX_PICTURES:
        raise argparse.ArgumentTypeError('Choose a length and frame rate yielding 1–100,000 pictures.')
    return min(duration, int(frames * 1_000_000 / rate))


def check_formats(specs, source=None):
    tested = set()
    for item in specs:
        if item.pixel_format not in supported_formats(item.codec):
            raise argparse.ArgumentTypeError(f'This {item.codec} build does not support {item.pixel_format}.')
        key = item.codec, item.pixel_format
        if item.codec in HARDWARE and source is None and key not in tested:
            require_hardware(*key)
            tested.add(key)
        if item.audio_kbps:
            check_aac()
        if source is None and not item.width:
            continue
        w, h = item.width or source['width'], item.height or source['height']
        if min(w, h) < profile(item.codec)['min_side']:
            raise argparse.ArgumentTypeError(f'Choose larger dimensions for {item.codec}.')
        if ((item.pixel_format.startswith(('yuv420', 'yuv422')) and w % 2)
                or (item.pixel_format.startswith('yuv420') and h % 2)):
            raise argparse.ArgumentTypeError(f'{w}×{h} is incompatible with {item.pixel_format}. '
                                             'Choose a different format or resize the master explicitly.')
        if source is not None and (item.fps or item.audio_kbps):
            length = output_window(item, source)
            if item.audio_kbps:
                start = source['first_pts_us'] + source['window_start_us']
                audio = source.get('audio_start_us')
                duration = source.get('audio_duration_us')
                if (audio is None or audio >= start + length or
                        (duration is not None and audio + duration <= start)):
                    raise argparse.ArgumentTypeError('No overlapping audio. Choose another interval or omit AAC.')


def signature(path):
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as source:
        for block in iter(lambda: source.read(1024*1024), b''):
            result.update(block)
    return result.hexdigest()


def micros(seconds):
    return int(Decimal(seconds) * 1000000)


def validate_interval(start, seconds):
    if (type(start) is not int or not 0 <= start <= MAX_SECONDS or
            (seconds != 'end' and (type(seconds) is not int or not 1 <= seconds <= MAX_SECONDS))):
        raise argparse.ArgumentTypeError('Use whole seconds from zero for start and a positive length or "end".')


def window_filter(start, seconds, *, rebase=True):
    # Time zero is the first presented picture, even for a movie with an edit list.
    # Select [start, end) before resetting the selected pictures' clock.
    validate_interval(start, seconds)
    chain = 'setpts=PTS-STARTPTS'
    if start or seconds != 'end':
        chain += f',trim=start={start}'
        if seconds != 'end':
            chain += f':end={start + seconds}'
        if start and rebase:
            chain += ',setpts=PTS-STARTPTS'
    return chain


def audio_layout(name, channels):
    # A custom channel map can contain user labels. Only retain common, consistent names.
    names = {1: ('mono',), 2: ('stereo',), 6: ('5.1', '5.1(side)'), 8: ('7.1',)}
    return name if name in names.get(channels, ()) else None


def audio_language(stream):
    # Carry just the MP4 language code. Never import arbitrary stream metadata.
    value = stream.get('tags', {}).get('language', '')
    if re.fullmatch(r'[a-zA-Z]{3}', value) and value.lower() != 'und':
        return value.lower()
    return None


def measure(path, seconds, start=0, *, cache=None):
    # Cache only the clock and metadata. Keep this cache inside one batch.
    select = window_filter(start, seconds, rebase=False)
    sha = digest(path)
    key = (sha, tuple(INPUT), 'V:0', select)
    if cache is not None and key in cache:
        return cache[key]
    data = json.loads(run('ffprobe', '-v', 'error', *INPUT, '-select_streams', 'V:0',
                          '-show_entries', 'stream=codec_name,profile,level,has_b_frames,pix_fmt,color_range,width,height,time_base,'
                          'start_time,duration,nb_frames,avg_frame_rate,r_frame_rate', '-of', 'json', str(path)).stdout)
    stream = data['streams'][0]
    fields = ('stream=codec_type,codec_name,sample_rate,channels,channel_layout,start_time,duration,bit_rate'
              ':stream_tags=language')
    tracks = json.loads(run('ffprobe', '-v', 'error', *INPUT, '-show_entries', fields,
                            '-of', 'json', str(path)).stdout)['streams']
    sound = next((track for track in tracks if track.get('codec_type') == 'audio'), {})
    # Decode through the same trim as the encoder. One integer per picture, with
    # one extra to detect overflow, even for late starts and variable frame rates.
    ticks = run('ffmpeg', '-nostdin', '-v', 'error', '-xerror', *INPUT, '-i', str(path),
                '-map', '0:V:0', '-vf', select, '-frames:v', str(MAX_PICTURES + 1),
                '-fps_mode', 'passthrough', '-enc_time_base', 'demux', '-c:v', 'wrapped_avframe',
                '-stats_mux_pre', 'pipe:1', '-stats_mux_pre_fmt', '{pts}', '-f', 'null', '-',
                timeout=JOB_TIMEOUT).stdout.splitlines()
    if not ticks:
        raise argparse.ArgumentTypeError('No pictures in this interval. Choose an earlier start.')
    if len(ticks) > MAX_PICTURES:
        raise argparse.ArgumentTypeError('More than 100,000 pictures. Choose a shorter interval.')
    num, den = map(int, stream['time_base'].split('/'))
    def us(t):
        return (t * num * 1_000_000 + den // 2) // den
    first = int(ticks[0])
    stamps = [us(int(t) - first) for t in ticks]
    # Compare the original ticks before rounding the display clock to µs.
    step = int(ticks[1]) - first if len(ticks) > 1 else 0
    if not all(int(t) == first + i * step for i, t in enumerate(ticks)):
        step = 0
    if any(a >= b for a, b in zip(stamps, stamps[1:])):
        raise ValueError('Expected video with increasing presentation times.')
    duration = micros(stream['duration'])
    end = duration if seconds == 'end' else min(duration, (start + seconds) * 1_000_000)
    info = dict(sha256=sha, bytes=path.stat().st_size, codec=stream['codec_name'],
                profile=stream.get('profile'), level=stream.get('level'), reorder_delay=stream.get('has_b_frames'),
                pixel_format=stream['pix_fmt'], color_range=stream.get('color_range'),
                width=stream['width'], height=stream['height'],
                time_base=stream['time_base'], duration_us=duration,
                avg_frame_rate=stream['avg_frame_rate'], r_frame_rate=stream['r_frame_rate'],
                indexed_pictures=int(stream['nb_frames']) if 'nb_frames' in stream else None,
                first_pts_us=micros(stream.get('start_time', '0')), window_start_us=us(first),
                window_duration_us=end-us(first), window_pictures=len(stamps), window_pts_us=stamps,
                audio_codec=sound.get('codec_name'), audio_channels=sound.get('channels'),
                audio_sample_rate=int(sound['sample_rate']) if 'sample_rate' in sound else None,
                audio_start_us=micros(sound['start_time']) if 'start_time' in sound else None,
                audio_duration_us=micros(sound['duration']) if 'duration' in sound else None,
                measured_audio_kbps=int(sound['bit_rate']) / 1000 if 'bit_rate' in sound else None)
    if step:
        info['window_tick_step'] = step
    subtitles = sum(track.get('codec_type') == 'subtitle' for track in tracks)
    if subtitles:
        info['separate_subtitle_tracks'] = subtitles
    if sound:
        info['audio_channel_layout'] = audio_layout(sound.get('channel_layout'), sound.get('channels'))
    if language := audio_language(sound):
        info['audio_language'] = language
    if cache is not None:
        cache[key] = info
    return info


def local_movie(source):
    if source.is_symlink() or source.suffix.lower() not in ('.mp4', '.mov') or not source.is_file():
        raise ValueError('Expected one regular local MP4 or MOV.')
    source = source.resolve(strict=True)
    with source.open('rb') as handle:
        if handle.read(8)[4:] != b'ftyp':
            raise ValueError('Expected a self-contained movie with an initial ftyp box.')
    return source


def source_packet_duration(master):
    # Some FFmpeg builds leave the last MP4 sample at zero duration after
    # setpts. This shortens the video by one picture and rejects valid AAC.
    # Only supply a duration for a complete, proven constant-rate grid.
    rate = source_rate(master)
    pts = master['window_pts_us']
    if not 1 <= rate <= 240 or len(pts) < 2:
        return []
    ticks = 1 / (rate * Fraction(master['time_base']))
    if ticks.denominator != 1:
        return []
    num, den = rate.numerator, rate.denominator
    if any(abs(t * num - i * 1_000_000 * den) > num
           for i, t in enumerate([*pts, master['window_duration_us']])):
        return []
    # Explicitly preserve both timestamps, including reordered B-pictures.
    return ['-bsf:v', f'setts=pts=PTS:dts=DTS:duration={ticks.numerator}']


def resample_filter(fps, master):
    # FFmpeg's fps filter can move embedded caption data to the preceding
    # frame even at 1:1. Keep original picture timing only on a proven grid.
    if not fps:
        return ''
    rate = Fraction(fps)
    if (rate == source_rate(master)
            and master.get('window_tick_step', 0) * Fraction(master['time_base']) * rate == 1
            and master['window_pictures'] == len(master['window_pts_us'])
            and source_packet_duration(master)):
        return ''
    return f'fps=fps={fps}:round=near'


def audio_options(spec, master):
    if not spec.audio_kbps:
        return ['-an']
    # With -copyts both streams use the original movie clock. Subtract the
    # first selected *picture*, not STARTPTS on the audio stream, so late
    # sound stays late. -shortest could discard the last complete picture.
    begin = master['first_pts_us'] + master['window_start_us']
    end = begin + output_window(spec, master)
    chain = f'atrim=start={begin}us:end={end}us,asetpts=PTS-({begin}/1000000)/TB'
    language = master.get('audio_language')
    tag = ['-metadata:s:a:0', 'language=' + language] if language else []
    return ['-map', '0:a:0', '-map_metadata:s:a', '-1', *tag, '-af', chain, '-c:a', 'aac',
            '-b:a', f'{spec.audio_kbps}k', '-threads:a', '1']


def audio_readout(master, output):
    measured = output['measured_audio_kbps']
    bitrate = f'{measured:.1f} kb/s average' if measured is not None else 'rate unavailable'
    # Queue verification recomputes receipts, including those made before layout probes.
    if 'audio_channel_layout' not in output:
        return 'AAC, ' + bitrate
    rate, channels = output['audio_sample_rate'], output['audio_channels']
    if type(rate) is not int or rate <= 0 or type(channels) is not int or channels <= 0:
        raise argparse.ArgumentTypeError('Could not verify AAC sample rate and channel count.')
    frequency = f'{rate} Hz'
    source = master.get('audio_sample_rate')
    if type(source) is int and source > 0 and source != rate:
        frequency += f' (source {source} Hz)'
    layout = audio_layout(output['audio_channel_layout'], channels)
    if not layout:
        layout = '1 channel' if channels == 1 else f'{channels} channels'
    return f'AAC, {frequency}, {layout}, {bitrate}'


def fit_filter(spec):
    """Fit the input display aspect into square pixels, including on FFmpeg 7."""
    if not spec.width:
        return ''
    w, h = spec.width, spec.height
    # Round to pairs for chroma subsampling. Keep the filter receipt under 128 characters.
    return (f"scale='clip(2*round({h}*dar/2),2,{w})':'clip(2*round({w}/dar/2),2,{h})'"
            f":flags=lanczos,setsar=1,pad={w}:{h}:-1:-1")


def encode_receipt(spec, master, output, start, seconds):
    """Check selected FFmpeg arguments and compare the independently decoded output.

    Only bounded, path-free display fields cross the player bridge. An encoder
    preset, CRF or GOP limit cannot be inferred from a file's bitrate or delay.
    """
    rows = []
    argv = output['encode_argv']

    def require(ok, field):
        if not ok:
            raise argparse.ArgumentTypeError(f'{field} differs from the recipe. Discard this incomplete run.')

    def option(flag, expected):
        values = [argv[i+1] for i, item in enumerate(argv) if item == flag]
        require(values == ([] if expected is None else [str(expected)]), f'FFmpeg {flag}')
        return f'{flag} {values[0]}' if values else ''

    def add(name, requested, resolved, observed, status='match'):
        require(all(re.fullmatch(r'[ -~]{1,128}', text) for text in (requested, resolved, observed)),
                'Encoder readback')
        rows.append(dict(option=name, requested=requested, resolved=resolved, observed=observed, status=status))

    codec = CODECS[spec.codec]
    require(output['codec'] == codec, 'Output video codec')
    profile, level = output.get('profile'), output.get('level')
    details = []
    if profile and re.fullmatch(r'[A-Za-z0-9 ._:-]{1,48}', profile):
        details.append(profile)
    if codec in ('h264', 'hevc') and type(level) is int and 0 < level < 256:
        # FFprobe reports level_idc in tenths for AVC and thirtieths for HEVC.
        details.append(f"level {level / (10 if codec == 'h264' else 30):.1f}")
    add('Video', spec.codec, option('-c:v', spec.codec),
        codec + (' (' + ', '.join(details) + ')' if details else ''))
    target = spec.bitrate_kbps
    crf, bitrate = option('-crf', spec.crf), option('-b:v', f'{target}k' if target else None)
    rate = output['measured_file_kbps']
    add('Rate', f'{target} kb/s' if target else f'CRF {spec.crf}', crf or bitrate,
        f'{rate:.1f} kb/s file average' if rate is not None else 'File rate unavailable', 'info')
    resolved = encoder_args(spec.codec, spec.preset, spec.pixel_format)
    if '-profile:v' in resolved:
        require(profile == 'Main 10', 'Output HEVC profile')
    for flag in ('-preset', '-svtav1-params', '-allow_sw', '-tag:v', '-x265-params', '-profile:v'):
        option(flag, resolved[resolved.index(flag)+1] if flag in resolved else None)
    device = device_args(spec.codec)
    for flag in ('-init_hw_device', '-filter_hw_device'):
        option(flag, device[device.index(flag)+1] if flag in device else None)
    setting = ' '.join(device + resolved) if spec.codec in HARDWARE else '-preset ' + resolved[1]
    add('Preset', spec.preset, setting or 'Encoder default', 'Not stored in the video stream', 'info')
    # FFprobe can spell full-range 8-bit YUV as yuvj420p, etc. Accept
    # only the corresponding layout when both files signal full range.
    # Keep the actual probe value on the manifest and in the receipt.
    observed = output['pixel_format']
    full = master.get('color_range') == output.get('color_range') == 'pc'
    aliases = {'yuvj420p': 'yuv420p', 'yuvj422p': 'yuv422p', 'yuvj444p': 'yuv444p'}
    require(observed == spec.pixel_format or (full and aliases.get(observed) == spec.pixel_format),
            'Output pixel format')
    add('Pixel format', spec.pixel_format, option('-pix_fmt', input_pixel(spec.codec, spec.pixel_format)),
        observed + (' (full range)' if full else ''))

    size = (spec.width or master['width'], spec.height or master['height'])
    require(all(type(n) is int and n > 0 for n in (output['width'], output['height']))
            and (output['width'], output['height']) == size, 'Output dimensions')
    scale = fit_filter(spec)
    window = window_filter(start, seconds)
    # An explicit fps filter is valid on a matching grid too. Describe what
    # actually ran, checking any request to pass through the source clock.
    fps = f'fps=fps={spec.fps}:round=near' if spec.fps else ''
    if fps and ','.join(filter(None, (window, scale))) + upload(spec.codec, spec.pixel_format) in argv:
        fps = resample_filter(spec.fps, master)
    option('-vf', ','.join(filter(None, (window, fps, scale))) + upload(spec.codec, spec.pixel_format))
    dimensions = f"{output['width']}x{output['height']}"
    add('Size', dimensions if scale else 'Source size', scale or 'No scaling', dimensions)

    average = output['avg_frame_rate']
    require(re.fullmatch(r'[0-9]{1,12}/[0-9]{1,12}', average), 'Output frame rate')
    clock = output['window_pts_us']
    same = clock == master['window_pts_us']
    require(type(clock) is list and 1 <= len(clock) <= MAX_PICTURES and output['same_window_pts'] is same
            and output['window_pictures'] == len(clock), 'Output picture count')
    timing = f'{len(clock)} frames, {average} fps average'
    if spec.fps:
        rate = Fraction(spec.fps)
        require(Fraction(average) == rate, 'Output frame rate')
        require(bool(fps) or same, 'Unchanged source clock')
        require(all(abs(stamp * rate.numerator - i * 1_000_000 * rate.denominator) <= rate.numerator
                    for i, stamp in enumerate(clock)), 'Output frame timestamps')
    else:
        timing += ', source timestamps ' + ('match' if same else 'differ')
    interval = 'to end' if seconds == 'end' else f'for {seconds} s'
    trim = next((f for f in window.split(',') if f.startswith('trim=')), '')
    add('Timing', f'A {start} s {interval}, ' + (spec.fps + ' fps' if spec.fps else 'source clock'),
        ', '.join(filter(None, (trim, fps, option('-fps_mode', 'passthrough')))), timing,
        'match' if spec.fps or same else 'warning')

    gop, b_frames = spec.max_gop, spec.max_b_frames
    limits = [option('-g', gop), option('-bf', b_frames)]
    delay = output.get('reorder_delay')
    observed = 'Limits unverified'
    if type(delay) is int:
        observed = f"Reorder delay {delay} {'frame' if delay == 1 else 'frames'}, limits unverified"
    add('GOP', f"Max {gop or 'auto'}, B-frames {b_frames if b_frames is not None else 'auto'}",
        ' '.join(filter(None, limits)) or 'Encoder defaults', observed, 'info')
    require(output['audio_codec'] == ('aac' if spec.audio_kbps else None), 'Output audio track')
    if spec.audio_kbps:
        language = master.get('audio_language')
        require(output.get('audio_language') == language, 'Audio language')
        option('-metadata:s:a:0', f'language={language}' if language else None)
        if (not output['audio_sample_rate'] or not output['audio_duration_us']
                or output['audio_start_us'] is None or output['audio_start_us'] + output['audio_duration_us']
                > output['duration_us'] + 1_000_000 // output['audio_sample_rate'] + 2):
            raise argparse.ArgumentTypeError('AAC timing exceeds the measured video. Discard this incomplete run.')
        add('Audio', f'AAC {spec.audio_kbps} kb/s',
            option('-c:a', 'aac') + ' ' + option('-b:a', f'{spec.audio_kbps}k'),
            audio_readout(master, output))
    else:
        require('-an' in argv, 'FFmpeg audio selection')
        add('Audio', 'Off', '-an', 'No audio track')
    return dict(schema='videobench.encode-check.v1', rows=rows)


def encode(source, directory, seconds, specs, *, start_seconds=0, byte_limit=None, measured=None,
           progress=None):
    def report(stage, variant=1, frame=0, elapsed=0, duration=None):
        if progress is not None:
            progress(dict(stage=stage, variant=variant, variants=len(specs), frame=frame,
                          elapsedUs=elapsed, durationUs=duration))

    report('reading')
    source = local_movie(source)
    if directory.exists() or directory.is_symlink():
        raise ValueError('Choose a new output directory.')
    check_formats(specs)
    before = signature(source)
    select = window_filter(start_seconds, seconds)
    manifest = dict(schema='videobench.variants.v1', tool_version=VERSION,
                    ffmpeg_version=run('ffmpeg', '-version').stdout.split()[2].decode('ascii'),
                    ffprobe_version=run('ffprobe', '-version').stdout.split()[2].decode('ascii'),
                    start_seconds=start_seconds, seconds=seconds, audio=any(s.audio_kbps for s in specs),
                    source=measured or measure(source, seconds, start_seconds), variants=[])
    check_formats(specs, manifest['source'])
    if manifest['source'].get('separate_subtitle_tracks'):
        print('Separate subtitle tracks will be omitted. Keep the original for subtitle review.')
    directory.mkdir(mode=0o700)
    for index, spec in enumerate(specs, 1):
        gop, b_frames = spec.max_gop, spec.max_b_frames
        rate_args = (['-b:v', f'{spec.bitrate_kbps}k'] if spec.bitrate_kbps is not None
                     else ['-crf', str(spec.crf)])
        rate_name = f'{spec.bitrate_kbps}k' if spec.bitrate_kbps is not None else f'crf{spec.crf}'
        label = f'VB{index:02d}'
        name = (f'{label}-{rate_name}-{spec.preset}' + (f'-g{gop}' if gop else '') +
                (f'-bf{b_frames}' if b_frames is not None else '') + '.mp4')
        output = directory.resolve() / name
        limit = byte_limit() if byte_limit else None
        start = time.monotonic()
        master = manifest['source']
        filters = select
        fps = resample_filter(spec.fps, master)
        if fps:
            filters += ',' + fps
        if spec.width:
            filters += ',' + fit_filter(spec)
        argv = ['ffmpeg', '-nostdin', '-hide_banner', '-nostats', '-n', '-xerror',
                *device_args(spec.codec),
                *(['-copyts'] if spec.audio_kbps else []),
                *INPUT, '-i', '{master}', '-map', '0:V:0', *audio_options(spec, master), '-sn', '-dn',
                '-map_metadata', '-1', '-map_metadata:s:v', '-1', '-map_chapters', '-1',
                '-vf', filters + upload(spec.codec, spec.pixel_format), '-fps_mode', 'passthrough',
                '-enc_time_base:v', 'filter' if fps else 'demux',
                *(['-frames:v', str(MAX_PICTURES + 1)] if fps else source_packet_duration(master)),
                '-c:v', spec.codec, '-threads:v', '1', '-pix_fmt', input_pixel(spec.codec, spec.pixel_format),
                *encoder_args(spec.codec, spec.preset, spec.pixel_format),
                *rate_args, *(['-g', str(gop)] if gop else []),
                *(['-bf', str(b_frames)] if b_frames is not None else []),
                *(['-fs', str(limit)] if limit else []), '-movflags', '+faststart', '{variant}']
        paths = {'{master}': str(source), '{variant}': str(output)}
        if progress is not None:
            duration = output_window(spec, master) if spec.fps or spec.audio_kbps else master['window_duration_us']
            if not 0 < duration <= MAX_SECONDS * 1_000_000:
                duration = None
            argv[1:1] = ['-stats_period', '0.2', '-progress', 'pipe:1']

            def update(frame, stage='encoding'):
                # FFmpeg's mux clock can start late with -copyts or follow AAC.
                # Map its video count to the last picture on the selected output clock.
                position = 0
                if frame and spec.fps:
                    position = round((frame - 1) * 1_000_000 / Fraction(spec.fps))
                elif frame:
                    stamps = master['window_pts_us']
                    position = stamps[min(frame, len(stamps)) - 1]
                report(stage, index, frame, position, duration)

            update(0)
            errors, last_frame = run_progress([paths.get(arg, arg) for arg in argv], update, JOB_TIMEOUT)
            update(last_frame, 'checking')
        else:
            errors = run(*(paths.get(arg, arg) for arg in argv), timeout=JOB_TIMEOUT).stderr
        if limit and output.stat().st_size >= limit:
            raise ValueError('Output exceeded its space budget.')
        elapsed = round(1000 * (time.monotonic() - start))
        version = re.search(rb'\[libx264 @ [^]]+\] 264 - core ([0-9]+(?: r[0-9]+ [a-fA-F0-9]+)?)', errors)
        if spec.codec == 'libx265':
            version = re.search(rb'x265 \[info\]: HEVC encoder version ([-+.0-9a-zA-Z]+)', errors)
        elif spec.codec == 'libsvtav1':
            version = re.search(rb'SVT-AV1 Encoder Lib v([-+.0-9a-zA-Z]+)', errors)
        elif spec.codec in HARDWARE:
            version = None
        info = measure(output, 'end')
        if signature(source) != before:
            raise argparse.ArgumentTypeError(
                'Master file or its metadata changed during encoding. Discard incomplete outputs. '
                'Wait for saving or syncing to finish, then retry in a new folder.')
        item = dict(id=label, file=name, encoder=spec.codec, encode_argv=argv,
            encoder_core=version[1].decode() if version else None,
            measured_file_kbps=round(info['bytes'] * 8000 / info['duration_us'], 3) if info['duration_us'] > 0 else None,
            elapsed_ms=elapsed, crf=spec.crf, bitrate_kbps=spec.bitrate_kbps, preset=spec.preset,
            max_gop=gop, max_b_frames=b_frames,
            requested_width=spec.width, requested_height=spec.height, fps=spec.fps, audio_kbps=spec.audio_kbps,
            same_window_pts=info['window_pts_us'] == master['window_pts_us'], **info)
        item['receipt'] = encode_receipt(spec, master, item, start_seconds, seconds)
        manifest['variants'].append(item)
        print(label, info['window_pictures'], 'pictures,', info['bytes'], 'bytes')
    # Publish the manifest only when every variant has been read back.
    with (directory / 'manifest.json').open('x', encoding='utf-8') as dest:
        json.dump(manifest, dest, indent=2, allow_nan=False)
        dest.write('\n')
    if progress is not None:
        verified = info['duration_us']
        if 0 < verified <= MAX_SECONDS * 1_000_000:
            report('loading', index, info['window_pictures'], verified, verified)
        else:
            update(info['window_pictures'], 'loading')
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--version', action='version', version=VERSION)
    parser.add_argument('source', type=local_path)
    parser.add_argument('new_directory', type=local_path)
    parser.add_argument('--start-seconds', type=int, default=0, help='whole seconds from the first picture')
    parser.add_argument('--seconds', type=lambda s: s if s == 'end' else int(s), default=8,
                        help='positive whole seconds or end for the remainder, default 8')
    parser.add_argument('--variant', action='append', required=True, type=variant,
                        metavar='RATE:PRESET[:GOP[:BFRAMES[:CODEC[:PIXEL_FORMAT[:WxH[:FPS[:AUDIO_KBPS]]]]]]]',
                        help='up to six encodes. Use 22:medium for CRF or 800k:medium for target kb/s. '
                             'Empty fields use defaults. Example with AAC: '
                             '22:medium:::libx265:yuv420p10le:1280x720:30000/1001:128')
    args = parser.parse_args()
    if len(args.variant) > 6:
        parser.error('Use one to six variants.')
    try:
        encode(args.source, args.new_directory, args.seconds, args.variant, start_seconds=args.start_seconds)
    except argparse.ArgumentTypeError as exc:
        parser.error(str(exc))
    except (OSError, ValueError, ArithmeticError, IndexError, KeyError, subprocess.SubprocessError):
        parser.error('Could not finish. Check local MP4/MOV, the requested FFmpeg encoder, FFprobe and a fresh directory. '
                     'Discard incomplete outputs.')


if __name__ == '__main__':
    main()
