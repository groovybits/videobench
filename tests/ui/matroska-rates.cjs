// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated local clips only. FFprobe packet payloads exclude EBML block headers.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const webm=fixture('short-audio.webm'),mkv=fixture('captions.mkv'),srt=fixture('captions.srt');
    writeFileSync(srt,'1\n00:00:00,100 --> 00:00:01,100\nCafé — test\n',{flag:'wx'});
    const encode=(file,...args)=>execFileSync('ffmpeg',['-nostdin','-n','-v','error',
        '-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=2',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=1.25',
        ...args,'-threads:v','2','-cluster_time_limit','300',file],{timeout:30000});
    encode(webm,'-map','0:v','-map','1:a','-c:v','libvpx-vp9','-speed','6','-c:a','libopus','-b:a','64k');
    encode(mkv,'-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=1.75','-i',srt,
        '-map','0:v','-map','1:a','-map','2:a','-map','3:s','-c:v','libx264','-qp','0','-preset','ultrafast','-c:a','aac',
        '-b:a:0','64k','-b:a:1','128k','-c:s','srt');

    await page.evaluate(()=>{
        const input=document.createElement('input');
        input.type='file'; input.hidden=true; input.id='ebml-fixture'; document.body.append(input);
    });
    async function measure(file,mode) {
        await page.locator('#ebml-fixture').setInputFiles(Buffer.isBuffer(file)?
            {name:'edited.webm',mimeType:'video/webm',buffer:file}:file);
        return page.evaluate(async mode=>{
            const {trackBitrates}=await import('./console.js');
            const file=document.querySelector('#ebml-fixture').files[0],control=new AbortController();
            const slice=file.slice.bind(file);
            let requested=0;
            if (mode==='oversize') Object.defineProperty(file,'size',{value:64*1024*1024+1});
            file.slice=(start=0,end=file.size)=>{
                requested+=end-start;
                if (mode==='cancel') control.abort();
                return slice(start,end);
            };
            try { return {tracks:await trackBitrates(file,control.signal),requested}; }
            catch(error) {
                if (mode!=='cancel') throw error;
                return {error:error.name};
            }
        },mode);
    }

    async function compare(file,codecs) {
        const {streams,packets,format}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
            'stream=index,codec_type,codec_name:format=duration:packet=stream_index,size,pos,pts_time,duration_time',
            '-of','json',file],{timeout:30000}));
        const duration=Number(format.duration),{tracks}=await measure(file);
        assert.deepEqual(streams.map(s=>s.codec_name),codecs);
        assert.equal(tracks.length,streams.length);
        for (const s of streams) {
            // FFmpeg assigns consecutive TrackNumbers starting at 1 for this mux.
            const row=tracks.find(t=>t.track===s.index+1);
            const payload=packets.filter(p=>p.stream_index===s.index);
            const bytes=payload.reduce((sum,p)=>sum+Number(p.size),0);
            assert(bytes>0 && row,s.codec_name);
            if (s.codec_type==='audio') {
                const last=payload.at(-1);
                assert(Number(last.pts_time)+Number(last.duration_time)<duration-.1,'short audio fixture');
            }
            assert.equal(row.kind,s.codec_type==='subtitle'?'text':s.codec_type);
            assert.equal(typeof row.codec,'string');
            assert(row.codec.trim());
            assert.equal(row.bytes,bytes);
            assert.equal(row.basis,'segment');
            assert(Math.abs(row.duration-duration)<1e-6);
            assert(Math.abs(row.bps-8*bytes/duration)<1);
        }
        console.log('PASS FFprobe payloads over',duration,'s',tracks.map(t=>t.codec+' '+t.bytes+' B').join(', '));
        return {tracks,packets};
    }
    const {tracks,packets}=await compare(webm,['vp9','opus']);
    assert(readFileSync(mkv).length>256*1024,'exercise multiple pages');
    await compare(mkv,['h264','aac','aac','subrip']);

    const raw=readFileSync(webm);
    // Keep stream order but move the audio to TrackNumber 7 in both headers and blocks.
    const sparse=Buffer.from(raw),audio=raw.indexOf(Buffer.from('d78102','hex'));
    assert(audio>0 && audio<Number(packets[0].pos));
    sparse[audio+2]=7;
    assert.deepEqual((await measure(sparse)).tracks,[],'blocks reference an undeclared track');
    for (const p of packets.filter(p=>p.stream_index===1)) {
        assert.equal(raw[Number(p.pos)],0x82);
        sparse[Number(p.pos)]=0x87;
    }
    assert.deepEqual((await measure(sparse)).tracks,tracks.map(t=>t.kind==='audio'?{...t,track:7}:t));
    console.log('PASS undeclared and non-sequential TrackNumbers');

    const missing=Buffer.from(raw),duration=raw.indexOf(Buffer.from('448988','hex'));
    assert(duration>0 && duration<Number(packets[0].pos));
    // Replace the eight-byte Duration element with an equal-length EBML Void.
    missing.set([0xec,0x89],duration);
    const laced=Buffer.from(raw),last=Number(packets.at(-1).pos);
    assert.equal(raw[last],0x81); // Track 1, two timestamp bytes, then flags.
    laced[last+3]|=0x02;
    for (const [label,file] of [['missing duration',missing],['late lacing',laced],
        ['truncated block',raw.subarray(0,last+5)],['truncated segment',raw.subarray(0,-1)]])
        assert.deepEqual((await measure(file)).tracks,[],label);
    const large=await measure(webm,'oversize');
    assert.deepEqual(large.tracks,[]);
    assert(large.requested<raw.length,'decline before requesting the whole file');
    assert.equal((await measure(webm,'cancel')).error,'AbortError');
    console.log('PASS missing duration, unsupported lacing, truncation, size cap and cancellation');

    // Only the WebM needs browser decoding. The MKV test above is independent of codec support.
    await page.locator('#a').setInputFiles(webm);
    await page.locator('#results').waitFor({timeout:30000});
    await page.locator('#tab-report').click();
    await page.locator('#report-rates button').click();
    const box=page.locator('#file-rates');
    await box.locator('.rate-table').waitFor();
    assert.equal(await box.locator('tbody tr').count(),2);
    for (const t of tracks) {
        assert.equal(await box.locator('.rate-layer[data-layer='+t.kind+']').count(),1);
        const cell=box.locator('tbody tr').filter({has:page.locator('th[data-layer='+t.kind+']')}).locator('td').first();
        assert.equal(await cell.locator('small').textContent(),t.codec+' · #'+t.track);
        assert((await cell.textContent()).startsWith((t.bps/1000).toFixed(1)+' kb/s'));
    }
    console.log('PASS WebM video and audio layers in Streams');

    // Compare a short AAC track against the short Opus track. A per-track
    // AAC denominator here would inflate B even when the file lengths agree.
    const mp4=fixture('short-audio.mp4');
    execFileSync('ffmpeg',['-nostdin','-n','-v','error','-i',webm,'-c:v','libx264',
        '-threads:v','2','-c:a','aac','-b:a','80k',mp4],{timeout:30000});
    const aac=(await measure(mp4)).tracks.find(t=>t.kind==='audio');
    const seconds=Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration',
        '-of','csv=p=0',mp4],{encoding:'utf8',timeout:10000}).trim());
    assert(seconds>aac.duration+.3);
    await page.locator('#b').setInputFiles(mp4);
    const both=page.locator('#report-rates button').filter({hasText:'B vs A'});
    await both.waitFor({state:'attached',timeout:30000});
    await page.locator('#tab-report').click();
    await both.click();
    await box.getByText(/full playback time/).waitFor();
    const row=box.locator('tbody tr').filter({has:page.locator('th[data-layer=audio]')});
    const b=aac.bytes*8/seconds;
    const a=tracks.find(t=>t.kind==='audio').bps;
    const delta=(b/a-1)*100;
    const reading=parseFloat(await row.locator('td').nth(1).textContent());
    assert(Math.abs(reading-b/1000)<.1);
    const shown=parseFloat((await row.locator('td').nth(2).textContent()).replace('−','-'));
    assert(Math.abs(shown-delta)<.1);
    console.log('PASS mixed WebM and MP4 track rates share the full input time basis');
},'empty');
