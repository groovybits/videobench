"""Check clocks and decoded content of the built-in diagnostic and motion pairs."""
import array
import base64
import json
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parents[2]/'lab/videobench'


def decode(path, *args):
    return subprocess.check_output(['ffmpeg','-nostdin','-v','error','-i',path,*args,'pipe:1'])


def frames(path, count, silent=False):
    content = json.loads(subprocess.check_output([
        'ffprobe','-v','error','-show_streams','-show_frames','-show_entries',
        'frame=media_type,pts','-of','json',path]))
    v, *audio = content['streams']
    assert v['codec_name']=='h264' and v['color_range']=='tv' and v['color_space']=='bt709'
    assert v['color_transfer']==v['color_primaries']=='bt709' and v['pix_fmt']=='yuv420p'
    assert v['field_order']=='progressive' and (v['width'],v['height'])==(640,360)
    assert float(v['duration'])==4
    if silent:
        assert not audio
    else:
        a, = audio
        assert a['codec_name']=='aac' and a['channel_layout']=='stereo' and a['sample_rate']=='48000'
        assert float(a['duration'])==4
    assert v['time_base']=='1/120000'
    assert [row['pts'] for row in content['frames'] if row['media_type']=='video']==list(range(0,480000,480000//count))
    y = decode(path,'-an','-vf','scale=64:36,format=yuv420p,extractplanes=y','-f','rawvideo')
    assert len(y)==count*2304
    return [y[k:k+2304] for k in range(0,len(y),2304)]


def channel_order(path):
    audio = array.array('h',decode(path,'-vn','-f','s16le'))
    for second in range(4):
        span = audio[second*96000+12000:second*96000+84000]
        left,right = [sum(s*s for s in span[i::2]) for i in range(2)]
        assert max(left,right)>10000*len(span) and max(left,right)>100*min(left,right)
        yield int(right>left)


with tempfile.TemporaryDirectory() as tmp:
    for name in ('pulse','express','lanterns','orbit','nightdrive','estuary'):
        a,b = [Path(tmp)/(name+k+'.mp4') for k in ('-master','')]
        for file in (a,b):
            module = (HERE/('demo-'+file.stem+'.js')).read_bytes()
            file.write_bytes(base64.b64decode(module.removeprefix(b"export default '").removesuffix(b"';\n"),validate=True))
        silent = name=='estuary'
        source = frames(a,96 if name=='express' else 120,silent)
        output = frames(b,60 if silent else 120,silent)
        if silent:
            assert sum(abs(x-y) for x,y in zip(source[59],source[60])) > 2304*12
            for j, frame in enumerate(output):
                # Every retained picture must match its original better than either neighbor.
                def distance(i):
                    return sum(abs(x-y) for x,y in zip(source[i],frame))
                assert all(distance(2*j)<distance(i) for i in [2*j-1,2*j+1] if i>=0), j
            print('PASS',name,len(source),len(output))
            continue
        if name=='pulse':
            assert source==output
            assert list(channel_order(a))==[0,1,0,1] and list(channel_order(b))==[1,0,1,0]
        else:
            assert decode(a,'-vn','-c:a','copy','-f','adts')==decode(b,'-vn','-c:a','copy','-f','adts')
        if name=='lanterns':
            assert all(sum(x)-sum(y)>2304*12 for x,y in zip(source,output))
        if name in ('express','orbit'):
            # Independent order check. All of the known repeated frames must
            # remain nearest to their original, including both hold boundaries.
            for j, frame in enumerate(output):
                target = (4*j+1)//5 if name=='express' else (59 if 60<=j<72 else j)
                def error(i):
                    return sum(abs(p-q) for p,q in zip(frame,source[i]))
                best = min(range(max(0,target-2),min(len(source),target+3)),key=error)
                assert best==target,(name,j,target,best)
        print('PASS',name,len(source),len(output))
