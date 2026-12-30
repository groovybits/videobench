"""Read back both generated source orders and the actual folder deliveries."""
import array
import json
import math
import subprocess
import sys
from pathlib import Path

TONES = {'eng': (440, 660), 'spa': (880, 1100)}
# A 100 ms window contains a whole number of cycles of every marker.
WINDOW = 4800


def require(ok, message):
    if not ok:
        raise ValueError(message)


def probe(path):
    return json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-count_frames',
        '-show_entries', 'program=program_id,pmt_pid,pcr_pid:stream=codec_name,id,width,height,'
        'avg_frame_rate,nb_read_frames,channels,sample_rate,time_base,start_pts:stream_tags=language',
        '-of', 'json', path], timeout=30))


def check_pair(path, audio, index, language, lead=0):
    label = f'{path.name} track {index}'
    require(audio.get('tags', {}).get('language') == language, f'{label} wrong language')
    require((audio['channels'], audio['sample_rate']) == (2, '48000'), f'{label} wrong layout')
    pcm = array.array('h', subprocess.check_output([
        'ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file',
        '-i', path, '-map', f'0:a:{index}', '-f', 's16le', '-'], timeout=30))
    require(len(pcm) == 2 * 4 * 48000, f'{label} incomplete stereo decode')
    for channel, hz in enumerate(TONES[language]):
        # Compare the expected sine and cosine against total channel energy. This
        # tolerates encoder delay but rejects a swap, silence or mixed-in commentary.
        phase = [math.tau * hz * i / 48000 for i in range(WINDOW)]
        sine, cosine = list(map(math.sin, phase)), list(map(math.cos, phase))
        samples = pcm[channel::2]
        for offset in range(0, len(samples), WINDOW):
            # Start the first window at picture zero, after AC-3 priming.
            start = max(offset, lead)
            block = samples[start:start + WINDOW]
            energy = sum(x * x for x in block)
            a = sum(x * y for x, y in zip(block, sine))
            b = sum(x * y for x, y in zip(block, cosine))
            require(energy > WINDOW * 1000**2 and 2 * (a * a + b * b) > 0.95 * WINDOW * energy,
                    f'{label} channel {channel} missing clean {hz} Hz at sample {start}')


def check(folder, name, languages):
    source = folder / (name + '.mov')
    _, first, second = probe(source)['streams']
    for index, stream in enumerate((first, second)):
        check_pair(source, stream, index, languages[index])

    saved, = (folder / name).glob('*/output.ts')
    data = probe(saved)
    program, = data['programs']
    require((program['program_id'], program['pmt_pid'], program['pcr_pid']) == (101, 4096, 256),
            f'{name} unexpected program')
    for streams in (program['streams'], data['streams']):
        require(len(streams) == 2 and {int(s['id'], 0): s['codec_name'] for s in streams}
                == {256: 'mpeg2video', 257: 'ac3'}, f'{name} extra or incorrect streams')
    video, audio = sorted(data['streams'], key=lambda s: int(s['id'], 0))
    require((video['width'], video['height'], video['avg_frame_rate'], video['nb_read_frames'])
            == (1280, 720, '30/1', '120'), f'{name} unexpected video')
    require(video['time_base'] == audio['time_base'] == '1/90000', 'Unexpected TS clock')
    lead, remainder = divmod((video['start_pts'] - audio['start_pts']) * 48000, 90000)
    require(not remainder and 0 <= lead <= 256, f'{name} unexpected AC-3 start')
    require(int(audio['nb_read_frames']) == 125, f'{name} expected 125 AC-3 frames')
    check_pair(saved, audio, 0, 'spa', lead)
    print(f"PASS {name} input {languages.index('spa')} to PID 257, AC-3 spa 880/1100 Hz, "
          f"{lead} priming samples, 120 pictures, no extra tracks")


if __name__ == '__main__':
    check(Path(sys.argv[1]), 'ac3-forward', ('eng', 'spa'))
    check(Path(sys.argv[1]), 'ac3-reverse', ('spa', 'eng'))
