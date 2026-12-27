// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/camera-record-clock.mjs · Node 24, FFmpeg with libx264/libx265, ffprobe.
// Exercise REC with the packaged MOV decoder. FFmpeg stands in for WebCodecs.
// All inputs are generated. This does not exercise a camera or the browser UI.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {encodeBrowser,inspectRecordingInput,recordingAudioStatus} from '../lab/videobench/quick-encode.js';
import {readTrack} from '../lab/videobench/engine/avc-clock.js';

const dir=mkdtempSync(join(tmpdir(),'camera-clock-'));
const run=(cmd,args,input)=>execFileSync(cmd,['-v','error',...args],{cwd:dir,input,timeout:30000,maxBuffer:8*1024**2});
const ff=(args,input)=>run('ffmpeg',['-nostdin','-y',...args],input);
const probe=(name,stream,...args)=>JSON.parse(run('ffprobe',['-select_streams',stream,...args,'-of','json',name]));
const packets=name=>probe(name,'a:0','-show_data_hash','sha256','-show_entries','packet=pts,data_hash').packets;
const clock=name=>probe(name,'v:0','-show_entries','stream=width,height,duration,time_base:frame=pts');
const read=name=>readFileSync(join(dir,name));
const write=(name,data)=>writeFileSync(join(dir,name),data);
const clip=(name,bytes=read(name))=>new File([bytes],name,{type:name.endsWith('.mov')?'video/quicktime':'video/mp4'});
const signal=new AbortController().signal;

function generate(name,delay,b,{fragment=false,hevc=false,signed=false}={}) {
    ff(['-f','lavfi','-i','testsrc2=s=320x180:r=30:d=0.6',
        '-f','lavfi','-i','sine=sample_rate=48000:d=0.64',
        '-vf','settb=1/600,setpts=20*N+floor(N/3)+'+delay,
        '-enc_time_base:v','filter','-fps_mode','passthrough','-video_track_timescale','600','-movie_timescale','600',
        ...(hevc?['-c:v','libx265','-tag:v','hvc1','-x265-params','pools=none:frame-threads=1:log-level=error']:
            ['-c:v','libx264']),'-threads','2','-bf',String(b),'-pix_fmt',hevc?'yuv420p10le':'yuv420p',
        '-color_range','tv','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-c:a','aac',
        ...(fragment?['-movflags','empty_moov+frag_keyframe+default_base_moof','-frag_duration','240000']:[]),
        ...(signed?['-movflags','+negative_cts_offsets']:[]),name]);
}

// One isolated encode at a time. Supply only local Wasm and synchronous reads
// of the generated File. Use the real worker's orientation and timestamp path.
let serial=0,alterFrame;
globalThis.isSecureContext=true;
globalThis.fetch=async url=>{
    assert.equal(url.pathname,new URL('../lab/videobench/engine/decoder.wasm',import.meta.url).pathname);
    return new Response(readFileSync(url));
};
globalThis.FileReaderSync=class { readAsArrayBuffer(bytes) { return bytes; } };
globalThis.Worker=class {
    constructor(url) { this.url=url; }
    async postMessage(data) {
        if(data.encode) {
            const bytes=await data.encode.arrayBuffer();
            data={encode:new File([bytes],'fixture.mov')};
            data.encode.slice=(start,end)=>bytes.slice(start,end);
            globalThis.self={postMessage:frame=>{
                alterFrame?.(frame);
                this.onmessage({data:frame});
            }};
            await import(this.url.href+'#fixture'+(++serial));
        }
        await self.onmessage({data});
    }
    terminate() { delete globalThis.self; }
};
globalThis.VideoFrame=class {
    constructor(bytes,options) { this.bytes=bytes; Object.assign(this,options); }
    close() {}
};
// The generated take has no B pictures. Decode its original fragment payloads
// in order and use REC's timestamps on the returned frames.
globalThis.EncodedVideoChunk=class { constructor(args) { Object.assign(this,args); } };
globalThis.VideoDecoder=class {
    static isConfigSupported() { return {supported:true}; }
    constructor({output}) { this.output=output; this.i=0; }
    configure({codedWidth:width,codedHeight:height}) {
        this.input=read('take.mp4');
        this.packets=probe('take.mp4','v:0','-show_entries','packet=pos,size,pts').packets;
        this.options={displayWidth:width,displayHeight:height,codedWidth:width,codedHeight:height,
            visibleRect:{width,height}};
        this.size=width*height*3/2;
        this.raw=ff(['-i','take.mp4','-an','-fps_mode','passthrough','-f','rawvideo','pipe:1']);
    }
    decode({timestamp,data}) {
        const {pos,size,pts}=this.packets[this.i];
        assert.equal(timestamp,Math.round(pts*1e6/600));
        assert.deepEqual(Buffer.from(data),this.input.subarray(Number(pos),Number(pos)+Number(size)));
        const offset=this.i++*this.size;
        this.output(new VideoFrame(this.raw.subarray(offset,offset+this.size),{...this.options,timestamp}));
    }
    flush() { assert.equal(this.i*this.size,this.raw.length); }
    close() {}
};
globalThis.VideoEncoder=class {
    static isConfigSupported() { return {supported:true}; }
    constructor({output}) { this.output=output; this.frames=[]; this.encodeQueueSize=0; }
    configure({width,height}) { this.size=width+'x'+height; }
    encode(frame) { this.frames.push(frame); }
    async flush() {
        ff(['-f','rawvideo','-pixel_format','yuv420p','-video_size',this.size,'-i','pipe:0',
            '-c:v','libx264','-bf','0','-threads','2','encoded.mp4'],Buffer.concat(this.frames.map(f=>f.bytes)));
        const data=read('encoded.mp4'), {config,rows}=await readTrack(clip('encoded.mp4',data));
        assert.equal(rows.length,this.frames.length);
        for(const [i,{key,size,offset}] of rows.entries()) this.output({
            timestamp:this.frames[i].timestamp,type:key?'key':'delta',byteLength:size,
            copyTo:target=>target.set(data.subarray(offset,offset+size))
        },{decoderConfig:config});
    }
    close() {}
};

async function copy(name,deviceTake=false,portrait=false) {
    const input=clip(name), settings={deviceTake,copyAudio:true,kbps:1500};
    const plan=await inspectRecordingInput(input,settings,signal);
    assert.match(plan.source,deviceTake?/WebCodecs decoder/:/Local decoder/);
    let audio,receipt;
    const output=await encodeBrowser(input,{...settings,onAudio:x=>audio=x,onVerified:x=>receipt=x},signal);
    assert.equal(audio.status,'copied');
    assert.equal(receipt.frames,18);
    assert.equal(receipt.audioHz,48000);
    assert.deepEqual(Buffer.from(await input.arrayBuffer()),read(name));
    write('copy.mp4',Buffer.from(await output.arrayBuffer()));
    const before=clock(name), after=clock('copy.mp4'), video=after.streams[0];
    assert.equal(before.streams[0].time_base,'1/600');
    assert.deepEqual([video.width,video.height],portrait?[180,320]:[320,180]);
    assert.equal(video.duration,before.streams[0].duration);
    const origin=before.frames[0].pts;
    const times=({streams:[s],frames})=>frames.map(f=>Math.round((f.pts-frames[0].pts)*1e6/Number(s.time_base.split('/')[1])));
    assert.deepEqual(times(after),times(before));
    assert.equal(after.frames[0].pts,0);
    assert(new Set(before.frames.slice(1).map((f,i)=>f.pts-before.frames[i].pts)).size>1);
    // The edit may hide whole preroll packets. Every retained AAC packet must
    // have the original bytes and its exact offset from the first picture.
    const source=packets(name), saved=packets('copy.mp4');
    assert(saved.length>=source.length-1-Math.floor(origin*80/1024));
    const expected=source.slice(-saved.length).map(({pts,data_hash})=>({pts:pts-origin*80,data_hash}));
    assert.deepEqual(saved.map(({pts,data_hash})=>({pts,data_hash})),expected);
    ff(['-xerror','-i','copy.mp4','-map','0:v','-map','0:a','-f','null','-']);
    console.log('PASS',name,origin+' / 600 start, 18 variable picture times,',saved.length,'AAC packets and timestamps');
}

async function reject(file,reason,deviceTake=false,at='timing') {
    let receipt,output;
    const stages=[];
    await assert.rejects(async()=>{
        output=await encodeBrowser(file,{deviceTake,kbps:1500,onVerified:value=>receipt=value},signal,
            undefined,stage=>stages.push(stage));
    },error=>{
        assert.match(error.message,reason);
        assert.doesNotMatch(error.message,/PRIVATE|untrimmed/i);
        return true;
    });
    assert.equal(receipt,undefined);
    assert.equal(output,undefined);
    assert.equal(stages.at(-1),at);
}

try {
    generate('take.mp4',0,0,{fragment:true});
    const take=clip('take.mp4');
    assert.equal(await recordingAudioStatus(take),'compatible');
    await copy('take.mp4',true);
    await reject(take,/non-fragmented/);
    const broken=read('take.mp4'), second=broken.indexOf('tfdt',broken.indexOf('moof',broken.indexOf('moof')+4));
    assert(second>0 && broken[second+4]===1);
    broken.writeBigUInt64BE(0n,second+8);
    await reject(clip('PRIVATE.mp4',broken),/fragment start times/,true);

    generate('ordinary.mov',0,2);
    await copy('ordinary.mov');
    generate('delayed.mp4',18,0);
    await copy('delayed.mp4');
    const badMP4=read('delayed.mp4');
    badMP4.writeUInt32BE(0,badMP4.indexOf('stts')+16);
    await reject(clip('PRIVATE.mp4',badMP4),/sample duration/);
    generate('signed.mov',18,2,{signed:true});
    await copy('signed.mov');

    // A QuickTime writer can declare the negative composition offset range
    // in cslg while leaving ctts at version 0. Preserve delayed VFR and AAC.
    const apple=read('signed.mov'), ct=apple.indexOf('ctts'), es=apple.indexOf('esds');
    assert(ct>apple.indexOf('mdat') && apple[ct+4]===1 && apple.indexOf('cslg')<0);
    const offsets=Array.from({length:apple.readUInt32BE(ct+8)},(_,i)=>apple.readInt32BE(ct+16+8*i));
    const shift=Buffer.alloc(32), min=Math.min(...offsets), max=Math.max(...offsets);
    assert(min<0 && es>apple.indexOf('wave') && apple[es+22]===0x15);
    apple[ct+4]=0;
    apple[es+22]=0x14; // Apple wave-wrapped AAC-LC
    shift.writeUInt32BE(32);
    shift.write('cslg',4);
    [-min,min,max,0,apple.readUInt32BE(apple.indexOf('mdhd')+20)].forEach((v,i)=>shift.writeInt32BE(v,12+i*4));
    await reject(clip('PRIVATE.mov',apple),/frame times overlap/);
    for(const box of ['moov','trak','mdia','minf','stbl']) {
        const at=apple.indexOf(box)-4;
        apple.writeUInt32BE(apple.readUInt32BE(at)+shift.length,at);
    }
    const insertAt=ct-4+apple.readUInt32BE(ct-4);
    const shifted=Buffer.concat([apple.subarray(0,insertAt),shift,apple.subarray(insertAt)]);
    write('apple.mov',shifted);
    await copy('apple.mov');
    for(const offset of [12,16,20,24,28]) {
        const invalid=Buffer.from(shifted);
        invalid[insertAt+offset+3]^=1;
        await reject(clip('PRIVATE.mov',invalid),/frame times overlap/);
    }

    // A zero length is permitted only for a final movie payload. Reject
    // incomplete samples, missing indexes and zero-sized nested boxes.
    ff(['-i','ordinary.mov','-c','copy','-video_track_timescale','600','-movie_timescale','600','-movflags','+faststart','front.mov']);
    const endMedia=read('front.mov'), mdat=endMedia.indexOf('mdat');
    assert(mdat>endMedia.indexOf('moov') && mdat-4+endMedia.readUInt32BE(mdat-4)===endMedia.length);
    endMedia.writeUInt32BE(0,mdat-4);
    write('through-end.mov',endMedia);
    await copy('through-end.mov');
    await reject(clip('PRIVATE.mov',endMedia.subarray(0,mdat+5)),/samples are missing/);
    await reject(clip('PRIVATE.mov',endMedia.subarray(mdat-4)),/movie index/);
    endMedia.writeUInt32BE(0,endMedia.indexOf('stts')-4);
    await reject(clip('PRIVATE.mov',endMedia),/movie index/);

    generate('hevc.mov',18,2,{hevc:true});
    await copy('hevc.mov');
    generate('portrait.mov',18,2);
    const portrait=read('portrait.mov'), pos=portrait.indexOf('tkhd')+44;
    assert.equal(portrait.readInt32BE(pos),65536);
    [0,65536,0,-65536,0,0,180*65536,0,1<<30].forEach((n,i)=>portrait.writeInt32BE(n,pos+4*i));
    write('portrait.mov',portrait);
    await copy('portrait.mov',false,true);
    generate('longer-lead.mov',72,2);
    await copy('longer-lead.mov');
    generate('fractional.mov',1,2);
    await copy('fractional.mov');
    // Expand the leading edit to version 1. The moov follows all media.
    const wide=read('fractional.mov'), at=wide.indexOf('elst');
    assert(at>wide.indexOf('mdat') && wide.readUInt32BE(at+8)===2);
    for(const box of ['moov','trak','edts','elst']) {
        const size=wide.indexOf(box)-4;
        wide.writeUInt32BE(wide.readUInt32BE(size)+16,size);
    }
    wide[at+4]=1;
    const entries=Buffer.alloc(40);
    for(const i of [0,1]) {
        entries.writeBigUInt64BE(BigInt(wide.readUInt32BE(at+12+i*12)),20*i);
        entries.writeBigInt64BE(BigInt(wide.readInt32BE(at+16+i*12)),20*i+8);
        entries.writeUInt32BE(65536,20*i+16);
    }
    write('wide.mov',Buffer.concat([wide.subarray(0,at+12),entries,wide.subarray(at+36)]));
    await copy('wide.mov');

    for(const [box,offset,value,reason] of [
        ['elst',16,0,/invalid edit/],['elst',32,32768,/speed change/],
        ['elst',28,1,/video start/],['elst',24,100,/video duration/],
        ['stts',16,0,/sample duration/],['ctts',12,0,/offset table/],
        // First two decoded pictures now share presentation tick 40.
        ['ctts',24,20,/frame times overlap/],
        ['mdhd',20,1,/video duration/],['mvhd',16,0,/time scale/]
    ]) {
        const bytes=Buffer.from(portrait);
        bytes.writeUInt32BE(value,bytes.indexOf(box)+offset);
        const file=clip('PRIVATE.mov',bytes);
        await assert.rejects(inspectRecordingInput(file,{},signal),reason);
        await reject(file,reason);
        assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
    }
    // At 600 ticks per second, accept exactly 250 ms and reject one tick more.
    generate('edge.mov',150,2);
    await copy('edge.mov');
    generate('late.mov',151,2);
    await reject(clip('late.mov'),/250 ms/);
    const badAudio=Buffer.from(portrait);
    const audioList=badAudio.indexOf('elst',badAudio.indexOf('elst')+4);
    assert(audioList>0);
    badAudio.writeUInt32BE(10000,audioList+16);
    await reject(clip('PRIVATE.mov',badAudio),/verify AAC/,false,'checking');
    let silent;
    await encodeBrowser(clip('PRIVATE.mov',badAudio),{kbps:1500,copyAudio:false,onAudio:x=>silent=x},signal);
    assert.equal(silent.status,'disabled');
    const cancel=new AbortController();
    let receipt;
    await assert.rejects(encodeBrowser(clip('portrait.mov'),{kbps:1500,onVerified:v=>receipt=v},
        cancel.signal,()=>cancel.abort()),{name:'AbortError'});
    assert.equal(receipt,undefined);
    alterFrame=f=>{ f.originUs+=1000; };
    await reject(clip('portrait.mov'),/video start/,false,'decoding');
    alterFrame=f=>{ if(f.us>0) f.us+=1000; };
    await reject(clip('portrait.mov'),/frame 2 disagrees/,false,'preparing');
    console.log('PASS invalid edits, times, offsets, fragments, cancellation and decoder disagreement returned no copy or receipt');
} finally {
    rmSync(dir,{recursive:true,force:true});
}
