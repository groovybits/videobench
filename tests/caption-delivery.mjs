// SPDX-License-Identifier: LGPL-2.1-or-later
// From the repository root, run node tests/caption-delivery.mjs.
// All recordings and playlists are generated in a temporary directory.
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';

const player=pathToFileURL(resolve('lab/videobench')+'/');
const {createPacketMeter}=await import(new URL('transport-picture.js',player));
const {createTextScan}=await import(new URL('text-packets.js',player));
const generator=resolve('tests/ui/build-teletext-reels.py');
const checker=resolve('tools/check-delivered-services.mjs');
const cwd=mkdtempSync(join(tmpdir(),'vb-caption-delivery-'));
const local=file=>readFileSync(join(cwd,file));
const run=(command,args,input)=>execFileSync(command,args,{cwd,timeout:30000,encoding:'utf8',input});
const fetchBefore=globalThis.fetch;
globalThis.fetch=async url=>{
    const path=new URL(url);
    path.search='';
    assert.equal(path.href,new URL('caption-core.wasm',player).href);
    return new Response(readFileSync(path));
};

const all=['-map','0'], av=['-map','0:v','-map','0:a'];
const strip=['-bsf:v','filter_units=remove_types=6']; // All AVC SEI on this generated fixture.

// Probe the actual shelf payloads. The encoder can accept output color options
// and still leave transfer and primaries unspecified in the AVC stream.
async function checkReels(kind,count) {
    const sample=await import(new URL('demo-'+kind+'.js',player));
    const raw=gunzipSync(Buffer.from(sample.default,'base64'));
    const decks=kind==='teletext'?sample.sizes.map((bytes,i)=>({bytes,sha256:sample.sha256[i]})):
        JSON.parse(sample.report).decks;
    const sdr={pix_fmt:'yuv420p',color_range:'tv',color_space:'bt709',color_primaries:'bt709',color_transfer:'bt709'};
    const fields=Object.keys(sdr).join(',');
    assert.equal(decks.length,2);
    for (const [i,deck] of decks.entries()) {
        const blocks=[];
        for (let j=i*8192;j<raw.length;j+=16384) blocks.push(raw.subarray(j,j+8192));
        const bytes=Buffer.concat(blocks).subarray(0,deck.bytes);
        const name=sample.names[i];
        assert.equal(bytes.length,deck.bytes,name);
        assert.equal(createHash('sha256').update(bytes).digest('hex'),deck.sha256,name);
        if (kind==='teletext') assert.deepEqual(bytes,local('source/'+name),name);
        const {streams,frames}=JSON.parse(run('ffprobe',['-v','error','-protocol_whitelist','pipe',
            '-f','mpegts','-select_streams','v:0','-show_entries','stream='+fields+':frame='+fields,
            '-of','json','pipe:0'],bytes));
        assert.equal(streams.length,1,name);
        assert.equal(frames.length,count,name);
        for (const row of [...streams,...frames]) {
            for (const [key,value] of Object.entries(sdr)) assert.equal(row[key],value,name+' '+key);
        }
    }
    console.log('PASS',kind,'both digests and',count,'limited-range BT.709 8-bit pictures per deck');
}

function copy(source,streams,...options) {
    const timing=source.endsWith('.m3u8')?['-seg_format_options','fix_teletext_pts=0']:['-fix_teletext_pts','0'];
    run('ffmpeg',['-nostdin','-v','error','-n','-protocol_whitelist','file',...timing,'-i',source,
        ...streams,'-c','copy',...options]);
}
function playlist(name) {
    const lines=local(name+'.m3u8').toString().trim().split(/\r?\n/);
    assert.equal(lines[0],'#EXTM3U');
    assert.equal(lines.at(-1),'#EXT-X-ENDLIST');
    assert(!lines.some(l=>l.startsWith('#EXT-X-DISCONTINUITY')));
    assert.equal(lines.filter(l=>l.startsWith('#EXTINF:')).length,4);
    const files=lines.filter(l=>l && !l.startsWith('#'));
    assert.deepEqual(files,[0,1,2,3].map(i=>name+'-0'+i+'.ts'));
    return files;
}
function segments(source,name) {
    // FFmpeg's HLS subtitle output expects WebVTT. Keep DVB in each TS
    // instead, using its HLS playlist writer and one continuous mux state.
    copy(source,all,'-f','segment','-segment_format','mpegts','-segment_list_type','hls',
        '-segment_frames','60,120,180','-individual_header_trailer','0',
        '-segment_list',name+'.m3u8',name+'-%02d.ts');
    return playlist(name);
}

// Discover PIDs from each output's own PMT. Keep one caption state and one
// video origin across all four segments. Some captions cross a segment cut.
async function read(...files) {
    const chunks=files.map(local);
    const programs=new Map();
    const meter=createPacketMeter(chunks.reduce((n,c)=>n+c.length,0),programs);
    const pictures=[];
    for (const [i,chunk] of chunks.entries()) {
        assert.equal(chunk.length%188,0);
        meter.push(chunk);
        const {packets}=JSON.parse(run('ffprobe',['-v','error','-protocol_whitelist','file',
            '-select_streams','v:0','-show_entries','packet=pts','-of','json',files[i]]));
        assert.equal(packets.length,240/files.length);
        pictures.push(...packets.map(p=>p.pts));
    }
    meter.finish();
    assert.equal(programs.size,1);
    const [{carriers:{videos,teletext},changed}]=programs.values();
    assert.equal(videos.length,1);
    const scan=await createTextScan({...videos[0],teletext,changed});
    for (const chunk of chunks) scan.push(chunk);
    const {tracks,warnings,origin,end}=scan.finish();
    // A stripped result must still have the complete source picture clock.
    assert.deepEqual(pictures.sort((a,b)=>a-b).map(pts=>pts-origin),Array.from({length:240},(_,i)=>3000*i));
    assert.equal(end,239*3000);
    const cues={}, issues={};
    for (const t of tracks) {
        const name=t.kind==='teletext'?String(t.page):t.id;
        assert(!Object.hasOwn(cues,name),'Duplicate service '+name);
        cues[name]=t.cues.map(c=>[c.pts,c.text,c.issue??null]);
        if (t.issues.length) issues[name]=t.issues;
    }
    return {cues,issues,warnings,teletext};
}

// Exercise the CLI independently of the exact decoded fixture assertions.
// Never publish transcript text, a path, or a decoder dump, even on failure.
function report(code,...files) {
    const {status,stdout,stderr}=spawnSync(process.execPath,[checker,...files],{cwd,timeout:30000,encoding:'utf8'});
    assert.equal(status,code,stderr);
    assert.doesNotMatch(stdout+stderr,/FLASH|TONE|ORPHAN|\.ts\b|\.m3u8\b|vb-caption-delivery/i);
    if (code===2) {
        assert.equal(stdout,'');
        assert(stderr);
        return;
    }
    assert.equal(stderr,'');
    const result=JSON.parse(stdout);
    assert.equal(result.pass,code===0);
    assert.equal(result.clockHz,90000);
    // A successful text comparison covers only the supplied files.
    assert.ok(result.coverage);
    const {sourceServices,deliveredServices}=result.coverage;
    for (const count of [sourceServices,deliveredServices])
        assert(Number.isInteger(count) && count>=0 && count<=Object.keys(result.services).length);
    if (code===0) assert.deepEqual([sourceServices,deliveredServices],[4,4]);
    if (files[1]==='--segments' && code===1) assert.deepEqual([sourceServices,deliveredServices],[4,2]);
    assert.deepEqual(result.coverage,{
        input:files[1]==='--segments'?'continuous-segments':'single-file',
        deliveredFiles:files[1]==='--segments'?files.length-2:1,
        sourceServices,deliveredServices,
        checked:['decoded screens','clears','relative timing'],
        unchecked:['playlist','other renditions','player rendering']
    });
    return result.services;
}
function states(services) {
    return Object.fromEntries(Object.entries(services).map(([key,row])=>[key,row.status]));
}

const flash=['FIRST FLASH','NEXT FLASH','LAST FLASH'];
function expected(delay=0) {
    const events=(words,offset)=>[90000,360000,540000].flatMap((start,i)=>{
        const pts=start+delay+offset;
        return [[pts,words[i],null],[pts+108000,'',null]];
    });
    return {CC1:events(flash,0),S1:events(flash,0),888:events(flash,0),889:events(Array(3).fill('(TONE)'),9000)};
}
function exact(label,output,truth) {
    assert.deepEqual(output.warnings,[],label);
    assert.deepEqual(output.issues,{},label);
    assert.deepEqual(output.cues,truth,label);
    const pages=output.teletext.flatMap(t=>t.pages);
    assert.deepEqual(pages,truth[888]?[{page:888,language:'eng',type:2},{page:889,language:'eng',type:5}]:[],label);
    console.log('PASS',label);
}
try {
    console.log(run('ffmpeg',['-version']).split('\n')[0]);
    run('python3',['-IB',generator,'source']);
    await checkReels('flash',240);
    await checkReels('damaged',30);
    await checkReels('teletext',240);
    const a='source/teletext-a.ts', b='source/teletext-b.ts';
    const reference=await read(a);
    exact('Source A, 3 starts and 3 clears on each of CC1, S1, 888, 889',reference,expected());
    const {CC1,S1,888:p888,889:p889}=reference.cues;

    copy(a,all,'-mpegts_start_pid','512','-f','mpegts','remux.ts');
    const remux=await read('remux.ts');
    assert.equal(remux.teletext[0].pid,514);
    exact('TS remux on new PIDs, all four exact',remux,reference.cues);
    exact('Four continuous HLS TS segments, all four exact',await read(...segments(a,'all')),reference.cues);
    copy('all.m3u8',all,'-f','mpegts','return.ts');
    exact('HLS back to TS, all four exact',await read('return.ts'),reference.cues);

    copy(a,av,'-f','hls','-hls_playlist_type','vod','-hls_segment_type','mpegts','-hls_time','2',
        '-hls_segment_filename','av-%02d.ts','av.m3u8');
    exact('HLS A/V map, CC1 and S1 exact, 888 and 889 absent',await read(...playlist('av')),{CC1,S1});
    copy(a,all,...strip,'-f','mpegts','without-sei.ts');
    exact('SEI removed, CC1 and S1 absent, 888 and 889 exact',await read('without-sei.ts'),{888:p888,889:p889});
    copy(a,av,...strip,'-f','mpegts','stripped.ts');
    exact('SEI removed and A/V mapped, all four absent',await read('stripped.ts'),{});

    copy(a,all,'-bsf:s','setts=ts=TS+22500','-f','mpegts','late.ts');
    exact('Identical teletext words, every start and clear 250 ms late',await read('late.ts'),
        {...expected(22500),CC1,S1});

    // B deliberately lost a header. The direct reader suppresses the orphan
    // until recovery. Remuxing renumbers continuity counters, hiding that gap.
    const damaged=await read(b), before=expected(45000);
    for (const [page,recovery] of [[888,459000],[889,468000]]) {
        before[page].splice(3,0,[450000,'','Teletext data loss'],[recovery,before[page][2][1],null]);
    }
    assert.deepEqual(damaged.cues,before);
    assert.deepEqual(damaged.warnings,['PID 258 · Transport interruption']);
    assert.deepEqual(damaged.issues,{888:['Teletext data loss'],889:['Teletext data loss']});
    const after=expected(45000);
    after[889].splice(3,0,[450000,'ORPHAN',null],[468000,'(TONE)',null]);
    copy(b,all,'-f','mpegts','damaged.ts');
    exact('B remux, CC1 and S1 exact, loss marker gone, 889 displays ORPHAN at 5 s',await read('damaged.ts'),after);
    exact('B HLS segments reproduce the same changed 888 and 889 timelines',await read(...segments(b,'loss')),after);

    const clean={CC1:'exact',S1:'exact',888:'exact',889:'exact'};
    for (const file of ['remux.ts','return.ts']) assert.deepEqual(states(report(0,a,file)),clean);
    assert.deepEqual(states(report(0,a,'--segments',...playlist('all'))),clean);
    assert.deepEqual(states(report(1,a,'--segments',...playlist('av'))),{...clean,888:'missing',889:'missing'});
    assert.deepEqual(states(report(1,a,'without-sei.ts')),{...clean,CC1:'missing',S1:'missing'});
    assert.deepEqual(states(report(1,a,'stripped.ts')),{CC1:'missing',S1:'missing',888:'missing',889:'missing'});
    assert.deepEqual(report(1,'stripped.ts','stripped.ts'),{}); // No readable source is never a pass.
    const shifted=report(1,a,b);
    for (const channel of ['CC1','S1']) {
        assert.equal(shifted[channel].status,'late');
        assert.deepEqual(shifted[channel].startDeltaMs,{min:500,max:500});
        assert.deepEqual(shifted[channel].clearDeltaMs,{min:500,max:500});
    }
    const late=report(1,a,'late.ts');
    assert.deepEqual(states(late),{...clean,888:'late',889:'late'});
    for (const page of [888,889]) {
        assert.deepEqual(late[page].startDeltaMs,{min:250,max:250});
        assert.deepEqual(late[page].clearDeltaMs,{min:250,max:250});
    }

    // Change only the first letter on 888. These are the System B bytes
    // for FIRST, with odd parity and the low bit transmitted first.
    const edit=local(a), word=Buffer.from('62924acb2a','hex'), at=edit.indexOf(word);
    assert(at>=0 && edit.lastIndexOf(word)===at);
    edit[at]=0x43; // B
    writeFileSync(join(cwd,'edit.ts'),edit);
    const edited=report(1,a,'edit.ts');
    assert.deepEqual(states(edited),{...clean,888:'altered'});
    assert.deepEqual(edited[888].source,edited[888].delivered);
    assert.equal(edited[888].change,'wording');
    assert.equal(edited[888].sourcePts,90000);
    assert.equal(edited[888].deliveredPts,90000);

    // Teletext packet 11 erases the last repeated phrase on page 889.
    copy(a,all,'-bsf:s','setts=ts=TS+22500*eq(N\\,11)','-f','mpegts','late-clear.ts');
    const lateClear=report(1,a,'late-clear.ts');
    assert.deepEqual(states(lateClear),{...clean,889:'late'});
    assert.deepEqual(lateClear[889].startDeltaMs,{min:0,max:0});
    assert.deepEqual(lateClear[889].clearDeltaMs,{min:0,max:250});
    copy(a,all,'-bsf:s','noise=drop=eq(n\\,11)','-f','mpegts','missing-clear.ts');
    const missing=report(1,a,'missing-clear.ts');
    assert.deepEqual(states(missing),{...clean,889:'altered'});
    assert.equal(missing[889].source.clears,3);
    assert.equal(missing[889].delivered.clears,2);
    assert.equal(missing[889].change,'event count');
    assert.equal(missing[889].firstChangedEvent,6);

    const changed=report(1,b,'damaged.ts');
    assert.deepEqual(states(changed),{...clean,888:'altered',889:'altered'});
    for (const page of [888,889]) {
        assert.equal(changed[page].change,'decoder issue');
        assert.equal(changed[page].source.unavailable,1);
        assert.equal(changed[page].source.clears,3);
        assert.equal(changed[page].delivered.unavailable,0);
        assert.equal(changed[page].sourcePts,450000);
    }
    report(2,a,'all.m3u8');
    report(2,a,'private-missing.ts');
    console.log('PASS private per-service CLI, remux, TS HLS, loss, changed text, timing, missing clears, invalid inputs');
} finally {
    globalThis.fetch=fetchBefore;
    rmSync(cwd,{recursive:true,force:true});
}
