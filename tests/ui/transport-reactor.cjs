// SPDX-License-Identifier: LGPL-2.1-or-later
// Modified 2026-12-28 for larger local transport exports.
// Run with node tests/ui/transport-reactor.cjs /path/to/transport.wasm
// Only generated local media. Each job owns a fresh WASI reactor.
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtempSync,readFileSync,writeFileSync,rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');

assert.equal(process.argv.length,3,'Pass the path to transport.wasm');
const wasm = new WebAssembly.Module(readFileSync(process.argv[2]));
assert.deepEqual(WebAssembly.Module.imports(wasm),[]);
const MiB = 1024*1024;

function job() {
    const e = new WebAssembly.Instance(wasm).exports;
    e._initialize();
    assert.equal(e.result(),0);
    return e;
}

const bounds = job();
assert.equal(bounds.convert(),-1);
for (const size of [0,15,64*MiB+1,-1]) assert.equal(bounds.reserve(size),0);
assert.equal(bounds.result(),0);
assert(job().reserve(64*MiB)>0,'accept the exact MP4 limit');
console.log('PASS no imports, missing input and out-of-range reservations');

function convert(label,bytes,...errors) {
    const e = job();
    const offset = e.reserve(bytes.length);
    assert(offset>0,label);
    assert.equal(e.reserve(16),0);
    new Uint8Array(e.memory.buffer,offset,bytes.length).set(bytes);
    const length = e.convert(), result = e.result();
    if (errors.length) {
        assert.equal(result,0,label+' exposed partial output');
        assert.equal(e.convert(),-1,'single-use reactor');
        assert.equal(e.result(),0);
        assert(errors.includes(length),label+' returned '+length);
        console.log('PASS rejected',label,length,'no output');
        return;
    }
    assert(length>0 && length<=96*MiB && result>0,label+' conversion returned '+length);
    assert.equal(length%188,0);
    // Conversion can grow memory and invalidate a view taken before the call.
    const ts = Buffer.from(new Uint8Array(e.memory.buffer,result,length));
    assert.equal(e.convert(),-1,'single-use reactor');
    for (let i=0;i<length;i+=188) assert.equal(ts[i],0x47);
    return ts;
}

const cwd = mkdtempSync(join(tmpdir(),'transport-reactor-'));
const read = file=>readFileSync(join(cwd,file));
const run = (cmd,...args)=>execFileSync(cmd,args,{cwd,timeout:20000,encoding:'utf8'});
const generate = (...args)=>run('ffmpeg','-nostdin','-v','error','-n',...args);
const probe = file=>JSON.parse(run('ffprobe','-v','error','-show_entries',
    'program=program_id,pmt_pid,pcr_pid:stream=index,id,codec_name,sample_rate,time_base:stream_tags=language:packet=stream_index,pts,dts',
    '-of','json',file));

function verify(file,languages,codec='h264') {
    const ts = convert(file,read(file));
    writeFileSync(join(cwd,file+'.ts'),ts,{flag:'wx'});
    const src = probe(file), dst = probe(file+'.ts');
    assert.equal(dst.programs.length,1);
    const {program_id,pmt_pid,pcr_pid} = dst.programs[0];
    assert.deepEqual([program_id,pmt_pid,pcr_pid],[101,4096,256]);
    assert.deepEqual(src.streams.map(s=>s.codec_name),
        languages.length ? ['aac',codec,'aac','aac'] : [codec]);
    assert.equal(dst.streams.length,src.streams.length);
    const packets = (report,track)=>report.packets.filter(p=>p.stream_index===track.index);
    let audio = 0, shift;
    for (const source of src.streams) {
        const pid = source.codec_name===codec ? 256 : 257+audio++;
        const target = dst.streams.find(s=>Number(s.id)===pid);
        assert.equal(target?.codec_name,source.codec_name,'PID '+pid);
        assert.equal(target.time_base,'1/90000');
        if (pid!==256) {
            assert.equal(source.tags.language,languages[pid-257]);
            assert.equal(target.tags.language,source.tags.language);
            assert.equal(target.sample_rate,source.sample_rate);
        }
        const before = packets(src,source), after = packets(dst,target);
        assert(before.length>0 && before.length===after.length,'packet count on PID '+pid);
        const [num,den] = source.time_base.split('/').map(Number);
        if (pid===259) assert(before[0].pts*num/den>0.08,'delayed third AAC');
        // Rescale every timestamp to 90 kHz. All tracks share one origin shift.
        for (const [i,p] of before.entries()) for (const key of ['pts','dts']) {
            const delta = after[i][key]-Math.round(p[key]*num*90000/den);
            shift ??= delta;
            assert(Math.abs(delta-shift)<=1,[file,pid,i,key,delta,shift].join(' '));
        }
    }
    console.log('PASS',file,ts.length/188,'TS packets, PIDs',dst.streams.map(s=>Number(s.id)),
        languages,'common shift',shift,'ticks');
}

try {
    generate('-f','lavfi','-i','testsrc2=size=320x180:rate=30000/1001:duration=2',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=2',
        '-f','lavfi','-i','sine=frequency=880:sample_rate=44100:duration=2',
        '-itsoffset','0.125','-f','lavfi','-i','sine=frequency=1320:sample_rate=32000:duration=1.75',
        '-map','1:a','-map','0:v','-map','2:a','-map','3:a',
        '-c:v','libx264','-threads:v','2','-bf','2','-c:a','aac','-movflags','+faststart',
        '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa',
        '-metadata:s:a:2','language=fra','multi.mp4');
    generate('-i','multi.mp4','-map','0:v','-c','copy','video.mp4');
    generate('-i','multi.mp4','-map','0','-map','0:a:0','-c','copy','extra.mp4');
    generate('-i','multi.mp4','-map','0','-c','copy','-c:a:2','alac','unsupported.mp4');
    verify('video.mp4',[]);
    // Exercise actual packets beyond both former size limits on demand.
    if (process.env.VIDEOBENCH_LARGE_TS==='1') {
        generate('-f','lavfi','-i','color=size=640x360:rate=24:duration=48',
            '-c:v','libx264','-threads:v','2','-preset','veryfast','-pix_fmt','yuv420p',
            '-bf','0','-g','48','-b:v','9M','-maxrate','9M','-bufsize','18M',
            '-x264-params','nal-hrd=cbr:scenecut=0','large.mp4');
        const size=read('large.mp4').length;
        assert(size>32*MiB && size<=64*MiB);
        verify('large.mp4',[]);
        const result=read('large.mp4.ts').length;
        assert(result>48*MiB && result<=96*MiB);
        console.log('PASS large MP4 and TS byte counts',size,result);
    }
    verify('multi.mp4',['eng','spa','fra']);
    generate('-i','multi.mp4','-map','0','-c:a','copy','-c:v','libx265',
        '-x265-params','log-level=error:pools=1:frame-threads=1','-tag:v','hvc1','hevc.mp4');
    verify('hevc.mp4',['eng','spa','fra'],'hevc');
    generate('-i','hevc.mp4','-map','0:v','-c','copy','-tag:v','hvc1','silent.mp4');
    verify('silent.mp4',[],'hevc');
    generate('-i','hevc.mp4','-map','0:v','-c','copy','-tag:v','hev1','in-band.mp4');
    convert('in-band HEVC',read('in-band.mp4'),-4);
    const bytes = read('multi.mp4');
    convert('header only',bytes.subarray(0,16),-4);
    convert('truncated media',bytes.subarray(0,-16000),-4);
    assert.equal(probe('extra.mp4').streams.length,5);
    // FFmpeg can surface the stream allocation limit as ENOMEM (-2)
    // before remux.c gets a chance to reject the layout as invalid (-4).
    convert('fourth AAC',read('extra.mp4'),-2,-4);
    assert.equal(probe('unsupported.mp4').streams[3].codec_name,'alac');
    convert('ALAC alongside AAC',read('unsupported.mp4'),-4);
    // Thousands of tiny H.264 access units need at least one TS packet each.
    // Exhaust the dynamic output budget without allocating a large fixture.
    generate('-f','lavfi','-i','color=black:size=16x16:rate=60','-frames:v','9000',
        '-c:v','libx264','-threads','1','-preset','ultrafast','-g','120','tiny.mp4');
    const tiny = read('tiny.mp4');
    assert(9000*188 > tiny.length*1.5+MiB);
    convert('insufficient output space',tiny,-3);
} finally {
    rmSync(cwd,{recursive:true,force:true});
}
