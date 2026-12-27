// SPDX-License-Identifier: LGPL-2.1-or-later
// Compare the sample index in isolation with FFprobe on generated local media.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

globalThis.ResizeObserver=class {};
const {trackBitrates}=await import('../../lab/videobench/console.js');
const cwd=mkdtempSync(join(tmpdir(),'track-history-'));
const run=(command,...args)=>execFileSync(command,['-v','error',...args],{cwd,timeout:30000});
const measure=(data,callback)=>trackBitrates(new Blob([data]),null,false,true,callback);

async function compare(name,audio,...flags) {
    run('ffmpeg','-nostdin','-n','-f','lavfi','-i','testsrc2=size=160x90:rate=24:duration=2.625',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=1.25',
        '-itsoffset','0.750','-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=1.75',
        '-map','0:v','-map','1:a','-map','2:a','-c:v','libx264','-threads','2','-bf','3',
        '-c:a',audio,'-movie_timescale','48000',...flags,name);
    const data=readFileSync(join(cwd,name)), file=new Blob([data]), slice=file.slice.bind(file);
    const media=data.indexOf('mdat'),end=media-4+data.readUInt32BE(media-4);
    let payloadReads=0;
    file.slice=(start,stop)=>{
        if (start<end && stop>media+4) payloadReads++;
        return slice(start,stop);
    };
    const plain=await trackBitrates(file),audioTables=[];
    const rows=await trackBitrates(file,null,false,true,t=>audioTables.push(t));
    assert.equal(payloadReads,0);
    assert.equal(rows.length,3);
    assert.deepEqual(rows.map(({history,...row})=>row),plain);
    assert.deepEqual(audioTables.map(t=>t.row),rows.slice(1));
    for (const {row,chunks} of audioTables)
        assert.equal(chunks.reduce((sum,c)=>sum+c.end-c.start,0),row.bytes);
    const {packets,streams}=JSON.parse(run('ffprobe','-show_entries',
        'stream=index,id,time_base,start_pts,duration_ts:packet=stream_index,pts,size','-of','json',name));
    const video=packets.filter(p=>!p.stream_index);
    assert(video.some((p,i)=>i && p.pts<video[i-1].pts),'fixture needs reordered frames');
    assert(rows[2].history.startUs>500000,'fixture needs a leading audio gap');
    for (const stream of streams) {
        const row=rows.find(r=>r.track===Number(stream.id));
        const [num,den]=stream.time_base.split('/').map(Number);
        const us=t=>Math.round(t*num*1e6/den);
        const start=stream.start_pts,end=start+stream.duration_ts;
        const bytes=Array(Math.ceil(us(end)/250000)).fill(0);
        const track=packets.filter(p=>p.stream_index===stream.index);
        for (const p of track) if (p.pts>=start && p.pts<end)
            bytes[Math.floor(4*p.pts*num/den)]+=Number(p.size);
        assert.deepEqual(row.history,{startUs:us(start),endUs:us(end),stepUs:250000,bytes});
        if (audio==='aac' && stream.index===1) {
            assert(track[0].pts<0);
            assert.equal(row.bytes-bytes.reduce((a,b)=>a+b),Number(track[0].size));
        }
    }
    console.log('PASS',name,'all bins equal FFprobe, averages unchanged, no payload reads');
    return data;
}

try {
    const data=await compare('reordered.mp4','aac');
    await compare('signed.mp4','aac','-movflags','+negative_cts_offsets');
    await compare('delayed.mov','alac');
    // PCM packets in FFprobe combine many individual fixed-size movie samples.
    run('ffmpeg','-nostdin','-n','-f','lavfi','-i','sine=sample_rate=48000:duration=1.125',
        '-c:a','pcm_s16le','pcm.mov');
    const [pcm]=await measure(readFileSync(join(cwd,'pcm.mov')));
    assert.deepEqual(pcm.history.bytes,[24000,24000,24000,24000,12000]);

    const base=await trackBitrates(new Blob([data]));
    const ctts=data.lastIndexOf('ctts'),edit=data.lastIndexOf('elst');
    assert(ctts>0 && edit>0);
    // Unknown version, missing runs, extreme offset, excessive gap or rate edit.
    for (const [index,pos,value] of [[0,ctts+4,0x02000000],[0,ctts+12,0],
        [0,ctts+16,0xffffffff],[2,edit+12,0xffffffff],[2,edit+20,0]]) {
        const altered=Buffer.from(data);
        altered.writeUInt32BE(value,pos);
        const rows=await measure(altered);
        assert.deepEqual(rows[index],base[index]);
        assert(rows[(index+1)%3].history);
    }
    const bad=Buffer.from(data);
    bad.writeUInt32BE(0,data.lastIndexOf('stco')+12);
    let calls=0;
    assert.deepEqual(await measure(bad,()=>calls++),[]);
    assert.equal(calls,0);
    await assert.rejects(trackBitrates(new Blob([data]),AbortSignal.abort(),false,true),{name:'AbortError'});
    console.log('PASS fixed PCM, invalid clocks, invalid storage and cancellation');
} finally { rmSync(cwd,{recursive:true,force:true}); }
