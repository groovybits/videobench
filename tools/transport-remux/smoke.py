"""Compile and exercise the memory bridge with synthetic local data."""
import ctypes as c
import errno
import json
import os
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parent
prefix = Path('/opt/homebrew/opt/ffmpeg')
ffmpeg, probe = (prefix/'bin'/tool for tool in ('ffmpeg','ffprobe'))

def run(*args):
    return subprocess.check_output(args, cwd=work, timeout=15, env={**os.environ,'TMPDIR':work})

def generate(*args):
    return run(ffmpeg,'-nostdin','-v','error',*args)

def info(path):
    return json.loads(run(probe,'-v','error','-show_programs','-show_streams',
        '-show_packets','-of','json',path))

def remux(source, capacity=1024*1024, reject=False):
    data = Path(work,source).read_bytes()
    sentinel = b'guard123'
    out = c.create_string_buffer(capacity + len(sentinel))
    out[capacity:] = sentinel
    n = c.c_size_t(123)
    ret = convert(data,len(data),out,capacity,c.byref(n))
    assert out.raw[capacity:] == sentinel
    if reject:
        assert ret < 0 and n.value == 0 and not any(out.raw[:capacity]), (source,ret,n.value)
        if capacity == 0: assert ret == -errno.EINVAL
        elif capacity < 1024*1024:
            assert ret == -errno.ENOSPC
        print('Rejected',source,'capacity',capacity,'return',ret,'no partial output')
        return
    assert ret == 0 and 0 < n.value <= capacity,(source,ret,n.value)
    ts = source+'.ts'
    result = out.raw[:n.value]
    assert len(result)%188 == 0 and set(result[::188]) == {0x47}
    pcr, pids = [], set()
    for i in range(0,len(result),188):
        packet = result[i:i+188]
        pid = int.from_bytes(packet[1:3],'big') & 8191
        pids.add(pid)
        if packet[3] & 32 and packet[4] >= 7 and packet[5] & 16:
            assert pid == 256
            pcr.append(int.from_bytes(packet[6:11],'big') >> 7)
    assert {0,17,256,4096} <= pids and len(pcr) > 1
    assert all(0 < b-a <= 9000 for a,b in zip(pcr,pcr[1:]))
    Path(work,ts).write_bytes(result)
    meter_uri = (root.parents[1]/'lab/videobench/transport-picture.js').as_uri()
    meter = json.loads(run('node','--input-type=module','-e',"""
        import {readFileSync} from 'node:fs';
        const {createPacketMeter} = await import(process.argv[1]);
        const b = readFileSync(process.argv[2]);
        const meter = createPacketMeter(b.length);
        for (let n=0; n<b.length; n+=4096) meter.push(b.subarray(n,n+4096));
        const {programs,packets,tail_bytes,cc,errors} = meter.finish();
        console.log(JSON.stringify({programs,packets,tail_bytes,cc,errors:errors.reduce((a,b)=>a+b,0)}));
    """,meter_uri,ts))
    assert meter['packets']*188==len(result) and meter['tail_bytes']==meter['cc']==meter['errors']==0, meter
    measured, = meter['programs']
    expected = [{'pid':256,'kind':'video','codec':'H.264'}]
    if source != 'video.mp4': expected.append({'pid':257,'kind':'audio','codec':'AAC'})
    assert sorted(measured.pop('streams'),key=lambda x:x['pid'])==expected
    assert measured=={'program':101,'pmt':4096,'pcr':256},measured
    print('PASS VideoBench createPacketMeter',meter['packets'],'TS packets, zero errors')
    src, dst = info(source),info(ts)
    program, = dst['programs']
    assert (program['program_id'],program['pmt_pid'],program['pcr_pid']) == (101,4096,256)
    assert program['tags']['service_name']=='VideoBench'
    assert program['tags']['service_provider']=='Perception Studio'
    streams = {s['codec_name']:int(s['id'],16) for s in dst['streams']}
    assert streams == ({'h264':256} if source=='video.mp4' else {'h264':256,'aac':257})
    shift = None
    for kind in ('video','audio'):
        def packets(d):
            return [p for p in d['packets'] if p['codec_type']==kind]
        old,new = packets(src),packets(dst)
        assert len(old)==len(new)
        for a,b in zip(old,new):
            for clock in ('dts_time','pts_time'):
                delta = float(b[clock])-float(a[clock])
                if shift is None: shift=delta
                assert abs(delta-shift) <= 2/90000,(kind,clock,delta,shift)
    def elementary(path,kind):
        if kind=='h264':
            return generate('-i',path,'-map','0:v:0','-f','rawvideo','-')
        return generate('-i',path,'-map','0:a:0','-c:a','copy','-f','adts','-')
    for codec in streams:
        assert elementary(source,codec)==elementary(ts,codec),codec
    print('PASS',source,streams,len(dst['packets']),'packets',n.value,'bytes',round(shift,6),'s common shift')

with tempfile.TemporaryDirectory(dir=root) as work:
    lib = Path(work,'remux.dylib')
    run('clang','-std=c11','-O2','-Wall','-Wextra','-Werror','-dynamiclib',
        '-I'+str(prefix/'include'),root/'remux.c','-L'+str(prefix/'lib'),
        '-lavformat','-lavcodec','-lavutil','-o',lib)
    convert = c.CDLL(str(lib)).vb_mp4_to_ts
    convert.argtypes = [c.c_void_p,c.c_size_t,c.c_void_p,c.c_size_t,c.POINTER(c.c_size_t)]
    convert.restype = c.c_int
    generate('-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=2',
             '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2',
             '-c:v','libx264','-bf','2','-c:a','aac','-movflags','+faststart','av.mp4')
    for name,maps in [('video','v'),('audio','a'),('audio-first','av'),('twov','vv'),('extra','vaa')]:
        generate('-i','av.mp4',*[x for m in maps for x in ('-map','0:'+m)],'-c','copy',name+'.mp4')
    generate('-display_rotation:v:0','90','-i','av.mp4','-c','copy','rotated.mp4')
    generate('-i','av.mp4','-c:v','copy','-c:a','mp3','mp3.mp4')
    generate('-i','av.mp4','-an','-c:v','mpeg4','mpeg4.mp4')
    Path(work,'short.mp4').write_bytes(Path(work,'av.mp4').read_bytes()[:-16000])
    for source in ('av.mp4','video.mp4','audio-first.mp4'):
        remux(source)
    for source in ('audio.mp4','twov.mp4','extra.mp4','rotated.mp4','short.mp4','mp3.mp4','mpeg4.mp4'):
        remux(source,reject=True)
    remux('av.mp4',0,True)
    remux('av.mp4',1,True)
    remux('av.mp4',40000,True)
    remux('av.mp4',Path(work,'av.mp4.ts').stat().st_size - 1,True)
