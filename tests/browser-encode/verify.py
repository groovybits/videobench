"""Independently read the browser-created fixture. No native mux or encoder."""
from array import array
import json
from math import pi, sin, sqrt
from subprocess import check_output
import sys

def probe(fields, key):
    out = check_output(['ffprobe', '-v', 'error', '-show_entries', fields,
                        '-of', 'json', 'browser.mp4'])
    return json.loads(out)[key]

def decode(*args):
    return check_output(['ffmpeg', '-nostdin', '-v', 'error', '-i', 'browser.mp4', *args, '-'])

def marker(signal, start, low, high):
    """Test exact alignment and reject a better correlation nearby."""
    n = 1753
    template = [.65 * sin(pi*j/(n-1))**2 *
                sin(2*pi*(low*j + (high-low)*j*j/(2*(n-1)))/48000)
                for j in range(n)]
    energy = sum(x*x for x in template)
    def score(lag):
        y = signal[start+lag:start+lag+n]
        norm = sqrt(energy * sum(v*v for v in y))
        return sum(a*b for a,b in zip(template,y))/norm if norm else 0
    peak, lag = max((score(k), k) for k in range(-64,65))
    assert peak > .95 and lag == 0, (start, peak, lag)

streams = probe('stream=codec_name,time_base,start_time,duration_ts,channels,sample_rate', 'streams')
assert [s['codec_name'] for s in streams] == ['h264', 'aac'], streams
assert all(s['time_base'] == '1/48000' and s['duration_ts'] == 48000 and
           float(s['start_time']) == 0 for s in streams), streams
assert streams[1]['channels'] == 2 and int(streams[1]['sample_rate']) == 48000
pts = [p['pts'] for p in probe('packet=stream_index,pts', 'packets') if p['stream_index'] == 0]
assert pts == list(range(0,48000,2000)), pts
video = decode('-map', '0:v', '-fps_mode', 'passthrough', '-pix_fmt', 'gray', '-f', 'rawvideo')
stride = 320*180
assert len(video) == 24*stride
assert [i for i in range(24) if video[i*stride+320*10+150] > 180] == [2,11,20]
pcm = array('f', decode('-map', '0:a', '-af', 'pan=mono|c0=c0', '-f', 'f32le'))
if sys.byteorder != 'little':
    pcm.byteswap()
assert len(pcm) == 48000, len(pcm)
for index,low,high in [(2,450,6800), (11,780,5200), (20,1150,7800)]:
    marker(pcm, pts[index], low, high)
print('PASS FFprobe and FFmpeg decoded 24 frames and 48000 samples per channel, three markers aligned')
