// SPDX-License-Identifier: LGPL-2.1-or-later
// Compare the browser's sample tables with FFprobe on generated local clips.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync}=require('node:fs');
require('./local-player.cjs')(async(page,fixture)=>{
    const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-n','-v','error',...args],{timeout:30000});
    const source=fixture('three.mp4'),mov=fixture('pcm.mov'),fragment=fixture('fragment.mp4');
    ff('-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=2',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=1.25',
        '-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=1.75',
        '-map','0:v','-map','1:a','-map','2:a','-c:v','libx264','-threads','2',
        '-c:a','aac','-b:a:0','64k','-b:a:1','128k','-movflags','+faststart',source);
    ff('-i',source,'-map','0','-c:v','copy','-c:a','pcm_s16le',mov);
    ff('-i',source,'-map','0','-c','copy','-movflags','+frag_keyframe+empty_moov',fragment);
    const subtitles=fixture('captions.srt'),captioned=fixture('captioned.mp4');
    writeFileSync(subtitles,'1\n00:00:00,000 --> 00:00:01,250\nTest captions\n',{flag:'wx'});
    ff('-i',source,'-i',subtitles,'-map','0:v','-map','1:s','-c:v','copy','-c:s','mov_text',
        '-streamid','0:7','-streamid','1:17','-use_stream_ids_as_track_ids','1',captioned);
    await page.evaluate(async()=>{
        const input=document.createElement('input');
        input.type='file'; input.hidden=true; input.id='track-fixture'; document.body.append(input);
        const {trackBitrates}=await import('./console.js');
        window.measureTracks=async cancel=>{
            const file=input.files[0],control=new AbortController(),reads=[];
            const original=file.slice.bind(file);
            file.slice=(start,end)=>{
                reads.push([start,end]);
                if(cancel) control.abort();
                return original(start,end);
            };
            try {return {tracks:await trackBitrates(file,control.signal),reads};}
            catch(error){return {error:error.name};}
        };
    });
    async function measure(file,cancel=false) {
        await page.locator('#track-fixture').setInputFiles(Buffer.isBuffer(file)?
            {name:'invalid.mp4',mimeType:'video/mp4',buffer:file}:file);
        return page.evaluate(cancel=>window.measureTracks(cancel),cancel);
    }
    for(const file of [source,mov]) {
        // Include AAC priming packets and their duration in both measurements.
        const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-ignore_editlist','1',
            '-show_entries','stream=id,index,codec_tag_string,codec_type,time_base,duration_ts,bit_rate:packet=stream_index,size',
            '-of','json',file],{timeout:30000}));
        const {tracks,reads}=await measure(file);
        assert.equal(streams.length,3);
        assert.equal(tracks.length,3);
        const data=readFileSync(file), start=data.indexOf('mdat')+4, end=start-8+data.readUInt32BE(start-8);
        assert(start>8 && end<=data.length && reads.every(([a,b])=>b<=start || a>=end));
        for (const stream of streams) {
            const row=tracks[stream.index], [n,d]=stream.time_base.split('/').map(Number);
            const duration=stream.duration_ts*n/d;
            const bytes=packets.filter(p=>p.stream_index===stream.index).reduce((s,p)=>s+Number(p.size),0);
            assert.deepEqual(row,{kind:stream.codec_type,track:Number(stream.id),codec:stream.codec_tag_string,
                bytes,duration,bps:8*bytes/duration});
            assert(Math.abs(row.bps-Number(stream.bit_rate))<1);
        }
        console.log('PASS FFprobe',tracks.map(t=>t.codec+' '+Math.round(t.bps)+' b/s').join(', '),'without reading media samples');
    }
    const captions=(await measure(captioned)).tracks;
    assert.deepEqual(captions.map(t=>[t.track,t.kind,t.codec]),[[7,'video','avc1'],[17,'text','tx3g']]);
    assert.equal(captions[1].duration,1.25);
    console.log('PASS text track duration and non-sequential track IDs');
    const raw=readFileSync(source);
    for(const [type,offset,value] of [['stsz',12,0xffffffff],['stco',12,1],['stts',16,0],['mdhd',16,0]]) {
        const copy=Buffer.from(raw),i=copy.indexOf(type);
        assert(i>0);
        copy.writeUInt32BE(value,i+offset);
        assert.deepEqual((await measure(copy)).tracks,[],type);
    }
    for (const file of [fragment,raw.subarray(0,raw.length-10),Buffer.from('not an mp4')])
        assert.deepEqual((await measure(file)).tracks,[]);
    const manyHeaders=Buffer.alloc(100*8);
    for(let i=0;i<manyHeaders.length;i+=8) {
        manyHeaders.writeUInt32BE(8,i);
        manyHeaders.write('free',i+4);
    }
    const capped=await measure(Buffer.concat([manyHeaders,raw]));
    assert.deepEqual(capped.tracks,[]);
    assert.equal(capped.reads.length,96);
    assert.equal((await measure(source,true)).error,'AbortError');
    console.log('PASS malformed tables, fragmented and truncated movies, cancellation');
},'empty');
