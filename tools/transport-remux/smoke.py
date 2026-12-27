# SPDX-License-Identifier: LGPL-2.1-or-later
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

def remux(source, capacity=1024*1024, reject=False, *, layout=None, languages=(), delayed_pid=None, video_label="H.264"):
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
    expected = [{'pid':256,'kind':'video','codec':video_label}]
    expected.extend({'pid':257+i,'kind':'audio','codec':'AAC'} for i in range(len(languages)))
    assert sorted(measured.pop('streams'),key=lambda x:x['pid'])==expected
    assert measured=={'program':101,'pmt':4096,'pcr':256},measured
    print('PASS VideoBench createPacketMeter',meter['packets'],'TS packets, zero errors')
    src, dst = info(source),info(ts)
    program, = dst['programs']
    assert (program['program_id'],program['pmt_pid'],program['pcr_pid']) == (101,4096,256)
    assert program['tags']['service_name']=='VideoBench'
    assert program['tags']['service_provider']=='Perception Studio'
    assert ''.join(s['codec_type'][0] for s in src['streams']) == layout
    video, = [s for s in src['streams'] if s['codec_type']=='video']
    audio = [s for s in src['streams'] if s['codec_type']=='audio']
    assert tuple(s['tags']['language'] for s in audio) == languages
    targets = {int(s['id'],16):s for s in dst['streams']}
    assert len(dst['streams']) == len(targets) == len(src['streams'])
    def packets(report,stream):
        return [p for p in report['packets'] if p['stream_index']==stream['index']]
    def elementary(path,stream):
        fmt = ('-f','rawvideo') if stream['codec_type']=='video' else ('-c:a','copy','-f','adts')
        return generate('-i',path,'-map',f"0:{stream['index']}",*fmt,'-')
    shift = None
    for pid,track in enumerate([video,*audio],256):
        target = targets[pid]
        assert target['codec_name']==track['codec_name']
        if pid != 256:
            assert target['tags']['language']==track['tags']['language'],pid
            assert target['sample_rate']==track['sample_rate'],pid
        old,new = packets(src,track),packets(dst,target)
        assert len(old)==len(new)>0,pid
        if pid == delayed_pid:
            assert float(old[0]['pts_time']) > 0.08  # delayed 32 kHz fixture
        for a,b in zip(old,new):
            for clock in ('dts_time','pts_time'):
                delta = float(b[clock])-float(a[clock])
                if shift is None: shift=delta
                assert abs(delta-shift) <= 2/90000,(pid,clock,delta,shift)
        assert elementary(source,track)==elementary(ts,target),pid
    print('PASS',source,sorted(targets),languages,len(dst['packets']),'packets',n.value,'bytes',round(shift,6),'s common shift')

def check_cancellation(library,source):
    data = Path(work,source).read_bytes()
    expected = Path(work,source+'.ts').read_bytes()
    size = len(expected)
    guard = b'guard123'
    out = c.create_string_buffer(size + len(guard))
    out[size:] = guard
    callback = c.CFUNCTYPE(c.c_int,c.POINTER(c.c_uint))
    cancelable = library.vb_mp4_to_ts_cancelable
    cancelable.argtypes = [*convert.argtypes,callback,c.POINTER(c.c_uint)]
    cancelable.restype = c.c_int
    av_error_exit = -int.from_bytes(b'EXIT','little')
    # Look for TS sync bytes in the first and last packets to detect writes.
    for stage in ('before input','first read','partial output','after flush','retry'):
        polls, n = c.c_uint(), c.c_size_t(123)
        @callback
        def stop(counter):
            counter[0] += 1
            if stage == 'before input': return 1
            if stage == 'first read': return int(counter[0] == 2)
            if stage == 'partial output': return int(out[0] == b'\x47' and out[size-188] != b'\x47')
            if stage == 'after flush': return int(out[size-188] == b'\x47')
            return 0
        ret = cancelable(data,len(data),out,size,c.byref(n),stop,c.byref(polls))
        assert out[size:] == guard and polls.value > 0
        if stage == 'retry':
            assert ret == 0 and n.value == size and out[:size] == expected
        else:
            assert ret == av_error_exit and n.value == 0 and not any(out[:size]), (stage,ret,n.value)
            if stage == 'before input': assert polls.value == 1
            if stage == 'first read': assert polls.value == 2
        print('PASS cancellation',source,stage,'polls',polls.value)

with tempfile.TemporaryDirectory(dir=root) as work:
    lib = Path(work,'remux.dylib')
    run('clang','-std=c11','-O2','-Wall','-Wextra','-Werror','-dynamiclib',
        '-I'+str(prefix/'include'),root/'remux.c','-L'+str(prefix/'lib'),
        '-lavformat','-lavcodec','-lavutil','-o',lib)
    library = c.CDLL(str(lib))
    convert = library.vb_mp4_to_ts
    convert.argtypes = [c.c_void_p,c.c_size_t,c.c_void_p,c.c_size_t,c.POINTER(c.c_size_t)]
    convert.restype = c.c_int
    generate('-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=2',
             '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2',
             '-c:v','libx264','-bf','2','-c:a','aac','-movflags','+faststart','av.mp4')
    for name,maps in [('video','v'),('audio','a'),('audio-first','av'),('twov','vv'),('extra','vaaaa')]:
        generate('-i','av.mp4',*[x for m in maps for x in ('-map','0:'+m)],'-c','copy',name+'.mp4')
    generate('-i','av.mp4',
             '-f','lavfi','-i','sine=frequency=880:sample_rate=44100:duration=2',
             '-itsoffset','0.125','-f','lavfi','-i','sine=frequency=1320:sample_rate=32000:duration=1.75',
             '-map','0:a','-map','0:v','-map','1:a','-map','2:a',
             '-c','copy','-c:a:1','aac','-c:a:2','aac',
             '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa',
             '-metadata:s:a:2','language=fra','multi.mp4')
    generate('-i','multi.mp4','-map','0:a:2','-map','0:a:0','-map','0:v','-c','copy','two.mp4')
    generate('-i','multi.mp4','-map','0','-c','copy','-c:a:2','mp3','mixed.mp4')
    Path(work,'text.srt').write_text('1\n00:00:00,000 --> 00:00:01,000\nTest\n')
    generate('-i','av.mp4','-i','text.srt','-map','0','-map','1','-c','copy','-c:s','mov_text','sub.mp4')
    generate('-display_rotation:v:0','90','-i','av.mp4','-c','copy','rotated.mp4')
    generate('-i','av.mp4','-c:v','copy','-c:a','mp3','mp3.mp4')
    generate('-i','av.mp4','-an','-c:v','mpeg4','mpeg4.mp4')
    Path(work,'short.mp4').write_bytes(Path(work,'av.mp4').read_bytes()[:-16000])
    remux('av.mp4',layout='va',languages=('und',))
    remux('video.mp4',layout='v')
    generate('-i','av.mp4','-c:v','libx265','-x265-params','log-level=error:pools=1:frame-threads=1',
             '-tag:v','hvc1','-c:a','copy','-metadata:s:a','language=eng','hevc.mp4')
    remux('hevc.mp4',layout='va',languages=('eng',),video_label='HEVC')
    generate('-i','hevc.mp4','-c','copy','-tag:v','hev1','in-band.mp4')
    remux('in-band.mp4',reject=True)
    remux('audio-first.mp4',layout='av',languages=('und',))
    remux('two.mp4',layout='aav',languages=('fra','eng'),delayed_pid=257)
    remux('multi.mp4',layout='avaa',languages=('eng','spa','fra'),delayed_pid=259)
    for source in ('av.mp4','multi.mp4','hevc.mp4'):
        check_cancellation(library,source)
    for source,codecs in [('extra.mp4',['h264','aac','aac','aac','aac']),
                          ('mixed.mp4',['aac','h264','aac','mp3']),
                          ('sub.mp4',['h264','aac','mov_text'])]:
        assert [s['codec_name'] for s in info(source)['streams']] == codecs
        remux(source,reject=True)
    for source in ('audio.mp4','twov.mp4','rotated.mp4','short.mp4','mp3.mp4','mpeg4.mp4'):
        remux(source,reject=True)
    remux('av.mp4',0,True)
    remux('av.mp4',1,True)
    remux('av.mp4',40000,True)
    remux('av.mp4',Path(work,'av.mp4.ts').stat().st_size - 1,True)
    remux('multi.mp4',Path(work,'multi.mp4.ts').stat().st_size - 1,True)
