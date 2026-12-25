// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/adaptive-program.mjs · Node 24, Python 3, FFmpeg/libx264 and FFprobe.
// Generated local experiment only. A scripted receiver chooses each segment.
// This does not test a player, bandwidth adaptation or a production TS exporter.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createPacketMeter} from '../lab/videobench/transport-picture.js';
import {createTextScan} from '../lab/videobench/text-packets.js';

const cwd=mkdtempSync(join(tmpdir(),'vb-adaptive-'));
const read=name=>readFileSync(join(cwd,name));
const write=(name,data)=>writeFileSync(join(cwd,name),data,{flag:'wx'});
const run=(cmd,args)=>execFileSync(cmd,args,{cwd,encoding:'utf8',timeout:30000});
const input=['-v','error','-protocol_whitelist','file'];
const encode=args=>run('ffmpeg',['-nostdin','-n','-xerror',...input,...args]);
const probe=args=>JSON.parse(run('ffprobe',[...input,'-of','json',...args]));
const mux='programs.ts', codecs=['h264','aac','dvb_teletext'];
const originalFetch=globalThis.fetch;
const core=new URL('../lab/videobench/caption-core.wasm',import.meta.url);
globalThis.fetch=async url=>{
    const target=new URL(url);
    target.search='';
    assert.equal(target.href,core.href);
    return new Response(readFileSync(core));
};

function makeMultiplex() {
    for (const script of ['build-teletext-reels','text-multiplex'])
        run('python3',['-IB',resolve('tests/ui/'+script+'.py'),'source']);
    // The generated tones are identical. Start the unselected audio one
    // PES later so mapping the other program's AAC would fail this test.
    const original=read('source/multiplex.ts'), keep=[];
    let starts=0;
    for (let i=0;i<original.length;i+=188) {
        if ((original.readUInt16BE(i+1)&8191)===513) {
            if (original[i+1]&64) starts++;
            if (starts===1) continue;
        }
        keep.push(original.subarray(i,i+188));
    }
    write(mux,Buffer.concat(keep));
}

function inspect(chunks) {
    const maps=new Map(), meter=createPacketMeter(chunks.reduce((n,c)=>n+c.length,0),maps);
    for (const chunk of chunks) meter.push(chunk);
    const stats=meter.finish();
    for (const key of ['tail_bytes','invalid','crc','tei','duplicates','discontinuities'])
        assert.equal(stats[key],0,key);
    return {maps,stats};
}

async function scan(chunks,map) {
    const {carriers:{videos,teletext},changed}=map;
    assert.equal(videos.length,1);
    const decoder=await createTextScan({...videos[0],teletext,changed});
    for (const chunk of chunks) decoder.push(chunk);
    return decoder.finish();
}

// Compare AAC and teletext payloads and timestamps to program 101 on a
// common picture clock. Normalizing each track separately would hide A/V drift.
function packets(file) {
    const {streams,packets}=probe(['-fix_teletext_pts','0','-select_streams','p:101',
        '-show_data_hash','sha256','-show_entries',
        'stream=index,codec_name,time_base:packet=stream_index,pts,flags,data_hash:packet_side_data=',file]);
    assert.deepEqual(streams.map(s=>s.codec_name),codecs,file);
    for (const s of streams) assert.equal(s.time_base,'1/90000');
    for (const p of packets) {
        assert(Number.isSafeInteger(p.pts) && !p.flags.includes('C'),file);
        assert.match(p.data_hash,/^SHA256:[0-9a-f]{64}$/);
    }
    const [video,audio,text]=streams.map(s=>packets.filter(p=>p.stream_index===s.index));
    return {video,audio,text};
}

function clock(parts) {
    const times=parts.flatMap(p=>p.video.map(v=>v.pts)).sort((a,b)=>a-b);
    const timed=key=>parts.flatMap(p=>p[key].map(t=>[t.pts-times[0],t.data_hash]));
    return {pictures:times.map(t=>t-times[0]),audio:timed('audio'),text:timed('text')};
}

// This fixture has unwrapped 27 MHz PCR. The encoder regenerates the
// origin and sample count. Check every interval, including across switches.
function checkPCR(chunks,pid,count) {
    const times=[];
    for (const c of chunks) for (let i=0;i<c.length;i+=188) {
        if ((c.readUInt16BE(i+1)&8191)!==pid || !(c[i+3]&32) || c[i+4]<7 || !(c[i+5]&16)) continue;
        const field=c.readUIntBE(i+6,6);
        times.push(Math.floor(field/32768)*300+(field&511));
    }
    assert.equal(times.length,count);
    times.forEach((t,i)=>assert.equal(t-times[0],i*2700000,'100 ms PCR cadence'));
}

async function verify(chunks,source) {
    const {maps,stats}=inspect(chunks);
    assert.equal(stats.cc,0,'Continuity fault before remux');
    assert.deepEqual(stats.programs,[source.program]);
    checkPCR(chunks,source.program.pcr,80);
    const map=maps.get(101);
    assert.deepEqual(map.carriers,source.carriers);
    const {tracks,warnings,end}=await scan(chunks,map);
    assert.deepEqual(warnings,[]);
    assert.deepEqual(tracks,source.tracks);
    assert.equal(end,239*3000);
}

async function rendition(name,rate,source) {
    // The first AAC packet leads the picture by 1,920 ticks. A 30 Hz encoder
    // clock can round this to 3,000. Keep the source's 90 kHz time base.
    // The segment muxer retains DVB teletext in TS and one mux state across cuts.
    encode(['-fix_teletext_pts','0','-i',mux,'-map','0:p:101','-c:a','copy','-c:s','copy',
        '-c:v','libx264','-threads:v','1','-b:v',rate+'k','-g','60','-sc_threshold','0',
        '-bf','0','-flags','+cgop','-a53cc','1','-enc_time_base:v','1:90000','-fps_mode','passthrough',
        '-f','segment','-segment_format','mpegts','-segment_format_options','mpegts_service_id=101:pcr_period=100',
        '-segment_list_type','hls','-segment_frames','60,120,180','-individual_header_trailer','0',
        '-segment_list',name+'.m3u8',name+'-%02d.ts']);
    const playlist=read(name+'.m3u8').toString().trim().split(/\r?\n/);
    assert.equal(playlist[0],'#EXTM3U');
    assert.equal(playlist.at(-1),'#EXT-X-ENDLIST');
    assert(!playlist.some(l=>l.startsWith('#EXT-X-DISCONTINUITY')));
    const files=playlist.filter(l=>l && !l.startsWith('#'));
    assert.deepEqual(files,[0,1,2,3].map(i=>name+'-0'+i+'.ts'));
    const durations=playlist.filter(l=>l.startsWith('#EXTINF:')).map(l=>Number(l.slice(8,-1)));
    assert.equal(durations.length,4);
    assert(durations.every(d=>Math.abs(d-2)<1/30));
    const chunks=files.map(read), parts=files.map(packets);
    for (const [i,{video}] of parts.entries()) {
        assert.equal(video.length,60);
        assert(video[0].flags.includes('K'));
        assert.equal(video[0].pts,parts[0].video[0].pts+i*180000);
    }
    assert.deepEqual(clock(parts),source.clock);
    await verify(chunks,source);
    const peak=Math.ceil(Math.max(...chunks.map((c,i)=>8*c.length/durations[i])));
    return {name,playlist,durations,chunks,parts,peak};
}

function videoPayloads(chunk,pid) {
    const positions=[];
    for (let i=0;i<chunk.length;i+=188) {
        if ((chunk.readUInt16BE(i+1)&8191)===pid && (chunk[i+3]&16)) positions.push(i);
    }
    assert(positions.length>1);
    return positions;
}

// This offline model requires both intact, aligned reference renditions.
// Compare their counters immediately before each cut, carrying the previous
// offset forward. Never infer an offset from either end of a received chunk.
// Four-bit continuity checks alone cannot detect every loss (e.g. 16 packets).
function referenceOffsets(route,videoPid) {
    const tail=chunk=>chunk[videoPayloads(chunk,videoPid).at(-1)+3]&15;
    const offsets=[0];
    for (let i=1;i<route.length;i++) {
        const outgoing=tail(route[i-1].chunks[i-1]);
        const incoming=tail(route[i].chunks[i-1]);
        offsets.push((offsets[i-1]+outgoing-incoming)&15);
    }
    return Object.freeze(offsets);
}

function receive(chunks,videoPid,offsets) {
    assert.equal(chunks.length,offsets.length);
    return chunks.map((chunk,index)=>{
        const out=Buffer.from(chunk);
        for (let i=0;i<out.length;i+=188) {
            if ((out.readUInt16BE(i+1)&8191)!==videoPid) continue;
            const flags=out[i+3], cc=flags&15;
            out[i+3]=(flags&240)|((cc+offsets[index])&15);
        }
        return out;
    });
}

try {
    makeMultiplex();
    const recording=[read(mux)], {maps,stats}=inspect(recording);
    assert.deepEqual(stats.programs.map(p=>p.program),[101,202]);
    assert.deepEqual(stats.pids.filter(p=>p.cc).map(p=>[p.pid,p.cc]),[[514,1]]);
    const other=await scan(recording,maps.get(202));
    assert.deepEqual(other.warnings,['PID 514 · Transport interruption']);
    assert.equal(other.tracks.find(t=>t.id==='CC1').cues[0].pts,135000);
    const {tracks,warnings}=await scan(recording,maps.get(101));
    assert.deepEqual(warnings,[]);
    assert.deepEqual(tracks.map(t=>t.page??t.id),['CC1','S1',888,889]);
    for (const t of tracks) {
        assert.deepEqual(t.issues,[]);
        assert.deepEqual(t.cues.map(c=>[c.pts,!!c.text]),[90000,360000,540000].flatMap(start=>{
            const pts=start+(t.page===889?9000:0);
            return [[pts,true],[pts+108000,false]];
        }));
    }
    const {service:program,carriers}=maps.get(101), videoPid=carriers.videos[0].pid;
    checkPCR(recording,program.pcr,81);
    const original=packets(mux), source={program,carriers,tracks,clock:clock([original])};
    assert.deepEqual(source.clock.pictures,Array.from({length:240},(_,i)=>3000*i));
    assert.equal(source.clock.audio.length,376);
    assert.equal(source.clock.audio[0][0],-1920);
    const otherAudio=probe(['-select_streams','p:202:a','-show_entries','stream=start_pts',mux]);
    assert.equal(otherAudio.streams[0].start_pts-original.video[0].pts,30720);
    assert.equal(source.clock.text.length,12);
    console.log('PASS selected program 101, excluded 202 with its later AAC, delayed captions and teletext loss');

    const high=await rendition('high',650,source), low=await rendition('low',180,source);
    assert.deepEqual(high.durations,low.durations);
    assert(high.peak>low.peak);
    for (const [i,p] of high.parts.entries()) {
        assert.equal(p.video[0].pts,low.parts[i].video[0].pts);
        assert.notEqual(p.video[0].data_hash,low.parts[i].video[0].data_hash);
    }
    const ladder=[high,low];
    write('master.m3u8',['#EXTM3U','#EXT-X-VERSION:3',...ladder.flatMap(v=>[
        '#EXT-X-STREAM-INF:BANDWIDTH='+v.peak+',RESOLUTION=640x360',v.name+'.m3u8']),''].join('\n'));
    const {programs}=probe(['-show_entries','program_tags=variant_bitrate:program_stream=codec_name','master.m3u8']);
    assert.deepEqual(programs.map(p=>Number(p.tags.variant_bitrate)),ladder.map(v=>v.peak));
    for (const p of programs) assert.deepEqual(p.streams.map(s=>s.codec_name),codecs);
    console.log('PASS local HLS master, two AVC rates, four aligned closed GOPs, AAC and all four text services');

    // First switch at 2 s while both caption channels still display text.
    const route=[high,low,high,low], offsets=referenceOffsets(route,videoPid);
    const raw=route.map((v,i)=>Buffer.from(v.chunks[i]));
    const naive=inspect(raw);
    const observed=await scan(raw,naive.maps.get(101));
    console.log('OBSERVED raw concatenation',naive.stats.cc,'counter gaps,',observed.warnings.join(', ')||'no warnings');

    // Raw counters may coincide on other encoders. Force exactly one counter
    // jump at 2 s by shifting every subsequent video counter by one.
    const mismatch=receive(raw,videoPid,offsets.map((n,i)=>i?(n+1)&15:n));
    const control=inspect(mismatch);
    assert.deepEqual(control.stats.pids.filter(p=>p.cc).map(p=>[p.pid,p.cc]),[[videoPid,1]]);
    const interrupted=await scan(mismatch,control.maps.get(101));
    assert.deepEqual(interrupted.warnings,['PID '+videoPid+' · Transport interruption']);
    for (const id of ['CC1','S1']) {
        const cue=interrupted.tracks.find(t=>t.id===id).cues[1];
        assert.equal(cue.pts,180000);
        assert.equal(cue.issue,'Video discontinuity.');
    }
    console.log('PASS forced counter gap at 2 s interrupted CC1 and S1');

    const switched=receive(raw,videoPid,offsets);
    await verify(switched,source);
    // Independently drop the outgoing tail, incoming head and an interior
    // video payload packet at each switch. Reuse the same reference offsets.
    for (let cut=1;cut<raw.length;cut++) {
        for (const [index,packet] of [[cut-1,-1],[cut,0],[cut,1]]) {
            const damaged=raw.slice(), part=raw[index];
            const at=videoPayloads(part,videoPid).at(packet);
            damaged[index]=Buffer.concat([part.subarray(0,at),part.subarray(at+188)]);
            const output=receive(damaged,videoPid,offsets);
            assert.deepEqual(inspect(output).stats.pids.filter(p=>p.cc).map(p=>[p.pid,p.cc]),[[videoPid,1]]);
            await assert.rejects(verify(output,source),/Continuity fault before remux/);
        }
    }
    console.log('PASS offline model at 2, 4 and 6 s, outgoing tail, incoming head and interior packet loss detected');

    // Feed the scripted media playlist to the HLS demuxer, then prove that
    // the return used each selected segment by checking every AVC packet hash.
    switched.forEach((chunk,i)=>write('take-'+i+'.ts',chunk));
    write('take.m3u8',high.playlist.map(l=>l.replace(/^high-0(\d)\.ts$/,'take-$1.ts')).join('\n')+'\n');
    encode(['-seg_format_options','fix_teletext_pts=0','-i','take.m3u8','-map','0','-c','copy',
        '-mpegts_service_id','101','-pcr_period','100','-f','mpegts','return.ts']);
    await verify([read('return.ts')],source);
    const returned=packets('return.ts');
    assert.deepEqual(clock([returned]),source.clock);
    const selected=route.flatMap((v,i)=>v.parts[i].video);
    assert.deepEqual(returned.video.map(p=>p.data_hash),selected.map(p=>p.data_hash));
    encode(['-i','return.ts','-map','0:v','-map','0:a','-f','null','-']);
    const {frames}=probe(['-show_entries','frame=media_type,pts','return.ts']);
    for (const kind of ['video','audio']) {
        const pts=frames.filter(f=>f.media_type===kind).map(f=>f.pts-returned.video[0].pts);
        assert.deepEqual(pts,kind==='video'?source.clock.pictures:source.clock.audio.map(a=>a[0]));
    }
    console.log('PASS TS return, 240 AVC pictures, 376 AAC frames, CC1, S1, 888 and 889 with exact relative PTS');
    console.log('PASS regenerated PCR at 100 ms intervals, 81 source samples and 80 delivered');
} finally {
    globalThis.fetch=originalFetch;
    rmSync(cwd,{recursive:true,force:true});
}
