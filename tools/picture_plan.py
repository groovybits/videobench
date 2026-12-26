# SPDX-License-Identifier: LGPL-2.1-or-later
"""One display geometry and YUV range contract for CLI preparation and Mac capture."""
from fractions import Fraction
import json
from pathlib import Path
import re
import sys


def require(condition, message):
    if not condition:
        raise ValueError(message)


def even(value):
    return 2 * int((value + 1) // 2)


HLG = dict(color_range='tv', color_space='bt2020nc', color_primaries='bt2020', color_transfer='arib-std-b67')


def plan(probe, options, *, allow_12bit=False, hlg_codes=False, clockwise=0, convert_srgb=False):
    """Build a filter from validated measurements, never from raw filter text."""
    frames = probe['frames']
    require(len(probe['streams']) == 1 and frames, 'Choose one video track with pictures.')
    stream = probe['streams'][0]
    require(clockwise in (0, 90, 180, 270) and
            all(-item.get('rotation', 0) % 360 == clockwise for item in stream.get('side_data_list', [])
                if 'rotation' in item),
            'Prepare rotated video separately.')
    require(options['scan'] in ('off', 'tff-frame', 'bff-frame', 'tff-field', 'bff-field'),
            'Select a field order or Off.')
    flags = {f.get('interlaced_frame') for f in frames}
    require(flags == {0} or (flags == {1} and options['scan'] != 'off'),
            'Deinterlace before resizing. Separate mixed scan intervals first.')
    require(all(f.get('repeat_pict') == 0 for f in frames), 'Separate repeated fields first.')

    def uniform(key):
        values = {f.get(key) for f in frames}
        require(len(values) == 1, 'Separate changes in picture format or tags first.')
        value = values.pop()
        tag = stream.get(key)
        unknown = (None, 'unknown', 'unspecified', 'N/A', '0:1')
        if value in unknown:
            return None if tag in unknown else tag
        require(tag in unknown or tag == value, 'Source and frame tags disagree. Check the input.')
        return value

    width, height, fmt = map(uniform, ('width', 'height', 'pix_fmt'))
    require(all(type(v) is int and 2 <= v <= 8192 and v % 2 == 0 for v in (width, height))
            and width*height <= 8294400, 'Use even source dimensions up to 8,294,400 pixels.')
    # Twelve-bit planes are opt-in for the Mac offline scorer only. The
    # existing high-depth CLI and field readers retain their own contracts.
    valid = re.fullmatch(r'yuv(?:j?4(?:20|22|44)p|4(?:20|22|44)p10le)', fmt or '')
    require(valid or (allow_12bit and re.fullmatch(r'yuv4(?:20|22|44)p12le', fmt or '')),
            'Use 8 or 10-bit planar 4:2:0, 4:2:2 or 4:4:4 YUV.')
    if convert_srgb:
        # Only the offline scorer opts in. Require explicit and uniform camera
        # tags. An assumption for an untagged movie cannot authorize this path.
        require(not hlg_codes and fmt == 'yuv420p' and uniform('color_range') in ('pc', 'tv') and
                uniform('color_space') == uniform('color_primaries') == 'bt709' and
                uniform('color_transfer') == 'iec61966-2-1', 'Expected a tagged SDR camera capture.')
    depth = 12 if fmt.endswith('12le') else 10 if fmt.endswith('10le') else 8
    warnings = []
    tags = {}
    for key, name in [('color_space', 'matrix'), ('color_primaries', 'primaries'), ('color_transfer', 'transfer')]:
        value = uniform(key)
        if hlg_codes:
            require(value == HLG[key] and depth == 10, 'HLG diagnostics require tagged 10-bit BT.2020.')
        else:
            require(value not in ('smpte2084', 'arib-std-b67'), 'PQ and HLG require separate HDR preparation.')
            require(value in (None, 'bt709') or (convert_srgb and name == 'transfer' and value == 'iec61966-2-1'), f'Prepare non-BT.709 {name} separately. No color conversion applied.')
        tags[name] = value
        if not value:
            warnings.append('unknown ' + name)
    tagged = uniform('color_range')
    require(tagged in (None, 'tv', 'pc'), 'Unexpected source range.')
    declared = {'tv': 'limited', 'pc': 'full', None: None}[tagged]
    requested, kernel = options['range'], options['kernel']
    require(requested in ('auto', 'full', 'limited'), 'Select a luma range.')
    require(kernel in ('bilinear', 'bicubic', 'lanczos'), 'Choose a supported scale kernel.')
    nominal = declared if requested == 'auto' else requested
    require(nominal, 'Range tag missing. Choose Limited or Full for this deck.')
    if hlg_codes:
        require(declared == nominal == 'limited', 'HLG diagnostics require limited-range samples.')
        warnings.append('HLG code values only, no HDR calibration or dynamic metadata rendering')
    if declared != nominal:
        warnings.append('range overridden' if declared else 'range supplied')
    sar_tag = uniform('sample_aspect_ratio')
    if not sar_tag:
        warnings.append('assuming square pixels')
    require(re.fullmatch(r'[1-9][0-9]{0,8}:[1-9][0-9]{0,8}', sar_tag or '1:1'),
            'Check the pixel aspect ratio.')
    sar = Fraction((sar_tag or '1:1').replace(':', '/'))
    crop, target = options['crop'], options['target']
    require(isinstance(crop, list) and len(crop) == 4 and
            all(type(v) is int and v >= 0 and v % 2 == 0 for v in crop),
            'Use four even crop margins in coded pixels. Order is left, top, right, bottom.')
    left, top, right, bottom = crop
    w, h = width-left-right, height-top-bottom
    require(min(w, h) >= 2, 'Crop removes the entire picture.')
    require(isinstance(target, list) and len(target) in (0, 2), 'Select reference or an explicit size.')
    display = [even(w*sar), h]
    quarter = clockwise in (90, 270)
    tw, th = target or (display[::-1] if quarter else display)
    require(all(type(v) is int and 32 <= v <= 4096 and v % 2 == 0 for v in (tw, th))
            and tw*th <= 8294400 and max(tw, th) <= 4*min(tw, th),
            'Use even target sides of 32–4096, up to 8,294,400 pixels and 4:1 in either direction.')
    dar = h/(w*sar) if quarter else w*sar/h
    cw, ch = (tw, even(tw/dar)) if dar >= Fraction(tw, th) else (even(th*dar), th)
    require(min(cw, ch) >= 2, 'Picture is too narrow for this target.')
    x, y = (tw-cw)//4*2, (th-ch)//4*2
    pad = [x, y, tw-cw-x, th-ch-y]
    filters = []
    if fmt.startswith('yuvj'):
        # Remove the deprecated full-range pixel format without changing its
        # samples. Otherwise a later scale can compress the range a second time.
        filters.extend(['scale=iw:ih:in_range=pc:out_range=pc', 'format='+fmt.replace('yuvj', 'yuv')])
    if any(crop):
        filters.append(f'crop={w}:{h}:{left}:{top}')
    if convert_srgb:
        # Convert the transfer and range together, once, before resampling.
        # Leaving out "fast" is essential: fast bypasses transfer conversion.
        inp = 'pc' if nominal == 'full' else 'tv'
        filters.append('colorspace=ispace=bt709:iprimaries=bt709:itrc=srgb:irange='+inp+
                       ':all=bt709:range=tv:format=yuv420p:fast=0')
    elif nominal == 'full':
        # FFmpeg's automatic conversion can clip excursions before remapping.
        # Map the entire integer domain to legal Y and C codes exactly once.
        unit, peak = 1 << (depth - 8), (1 << depth) - 1
        luma = f"'round(val*{219*unit}/{peak}+{16*unit})'"
        chroma = f"'round(val*{224*unit}/{peak}+{16*unit})'"
        filters.append(f'lutyuv=y={luma}:u={chroma}:v={chroma}')
    filters.append('setparams=range=limited')
    if quarter:
        # 4:2:2 is not symmetric on the two axes. Expand its chroma before
        # transposing, then sample the requested output format in the final scale.
        if '422' in fmt:
            filters.extend([f'scale=iw:ih:flags={kernel}+accurate_rnd:in_range=tv:out_range=tv',
                            'format=yuv444p' + (f'{depth}le' if depth > 8 else '')])
        filters.append('transpose=clock' if clockwise == 90 else 'transpose=cclock')
    elif clockwise == 180:
        filters.extend(['hflip', 'vflip'])
    filters.extend([f'scale={cw}:{ch}:flags={kernel}+accurate_rnd:in_range=tv:out_range=tv',
                    'setsar=1'])
    if any(pad):
        filters.append(f'pad={tw}:{th}:{x}:{y}:color=black')
    summary = (f'{tw}×{th} · {kernel} · {depth}-bit {nominal} → limited · SAR {sar_tag or "1:1"}'
               f' · crop {",".join(map(str, crop))} · borders {",".join(map(str, pad))}')
    if clockwise:
        summary += f' · {clockwise}° clockwise'
    if convert_srgb:
        summary += ' · sRGB transfer converted to BT.709'
    if warnings:
        summary += ' · ' + ', '.join(warnings)
    return dict(target=[tw, th], content=[cw, ch], crop=crop, pad=pad, kernel=kernel,
                source=[width, height], format=fmt, depth=depth, sar=str(sar), active_dar=str(dar),
                rounding='nearest even, ties up, extra border on right or bottom',
                range=nominal, tagged_range=declared, requested_range=requested, output_range='limited',
                **tags, warnings=warnings, filter=','.join(filters), summary=summary)


if __name__ == '__main__':
    # The desktop bridge owns a private directory containing metadata only.
    if sys.argv[1:] != ['source.json', 'settings.json', 'plan.json']:
        sys.exit(2)
    try:
        result = plan(json.loads(Path('source.json').read_bytes()), json.loads(Path('settings.json').read_bytes()))
    except (KeyError, TypeError, IndexError, ArithmeticError, json.JSONDecodeError):
        result = {'error': 'Could not read picture metadata.'}
    except ValueError as error:
        result = {'error': str(error)}
    with open('plan.json', 'x', encoding='utf-8') as output:
        json.dump(result, output)
