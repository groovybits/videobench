// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/broadcast-roundtrip.mjs · Node 24, FFmpeg + FFprobe with libx264 and AAC.
// Local single-service transport and HLS VOD only. All media is generated for this run.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {createPacketMeter,readTransportAAC} from '../../lab/videobench/transport-picture.js';

// Use the same isolated command builder as the delivery editor, without loading the UI.
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const builder=bench.match(/\/\/ BEGIN DELIVERY ARGS([\s\S]+?)\/\/ END DELIVERY ARGS/);
assert(builder,'Missing deliveryArgs section');
const broadcast={service:101,pmtPid:4100,videoPid:513,audioPid:514,
    transportId:19,networkId:23,pcrPeriod:20,patPeriod:100,muxrate:3200};
const segmentMap={service:1,pmtPid:4096,videoPid:256,audioPid:257,transportId:1,networkId:65281};
function recipe(settings) {
    const plan={codec:'h264',size:'source',fps:'30',audio:'aac',audioRate:128,
        gop:60,bitrate:1500,maxrate:1800,speed:'veryfast',...settings};
    const args=Array.from(runInNewContext(builder[1]+'\ndeliveryArgs('+JSON.stringify(plan)+')',{},
        {timeout:1000,contextCodeGeneration:{strings:false,wasm:false}}));
    assert.equal(args.shift(),'ffmpeg');
    assert.equal(args[args.indexOf('-protocol_whitelist')+1],'file');
    assert.equal(args[args.indexOf('-i')+1],'input.mov');
    args[args.indexOf('-i')+1]='source.mp4';
    return args;
}
const ts=recipe({container:'ts',...broadcast}), hls=recipe({container:'hls',segment:2});
assert(ts.includes('-mpegts_service_id') && hls.includes('-hls_time'));
assert.deepEqual(ts.slice(-3),['-f','mpegts','output.ts']);
assert.deepEqual(hls.slice(-3),['-f','hls','output.m3u8']);

const dir=mkdtempSync(join(tmpdir(),'videobench-broadcast-'));
const read=name=>readFileSync(join(dir,name));
function run(name,args) {
    const installed=join('/opt/homebrew/bin',name);
    return execFileSync(existsSync(installed)?installed:name,args,
        {cwd:dir,timeout:30000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
}
const ff=(...args)=>run('ffmpeg',['-nostdin','-v','error','-xerror',...args]);
const input=name=>['-protocol_whitelist','file','-i',name];
const copy=name=>['-n',...input(name),'-map','0:v:0','-map','0:a:0','-c','copy'];
function probe(name) {
    const data=JSON.parse(run('ffprobe',['-v','error',...input(name),'-show_entries',
        'program=program_id,pmt_pid,pcr_pid:stream=codec_name,width,height,sample_rate,channels,time_base,id:'+
        'packet=stream_index,pts,dts,flags:packet_side_data=','-of','json']));
    const {streams,programs,packets}=data;
    assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac'],name);
    assert.deepEqual([streams[0].width,streams[0].height],[640,360],name);
    assert.deepEqual([streams[1].sample_rate,streams[1].channels],['48000',2],name);
    const tracks=streams.map(({time_base},i)=>{
        const [num,den]=time_base.split('/').map(Number);
        const ticks=n=>Math.round(n*90000*num/den);
        const list=packets.filter(p=>p.stream_index===i).map(p=>{
            assert(!p.flags.includes('C') && [p.pts,p.dts].every(Number.isSafeInteger),name);
            return {pts:ticks(p.pts),dts:ticks(p.dts),key:p.flags.includes('K')};
        });
        assert(list.length && list.every((p,j)=>!j || p.dts>list[j-1].dts),name+' decode clock');
        return list;
    });
    assert(tracks[0][0].key,name+' must start on a video keyframe');
    return {tracks,programs};
}
// A muxer can shift the starting clock. Allow one common offset for both tracks,
// retaining the audio lead, B-picture reordering and every keyframe boundary.
function checkCopy(name,source,copy) {
    const shift=copy[0][0].pts-source[0][0].pts;
    for (const [i,track] of copy.entries()) {
        assert.equal(track.length,source[i].length,name+' packet count '+i);
        for (const [j,p] of track.entries()) {
            const before=source[i][j];
            assert.equal(p.key,before.key,name+' key flag '+j);
            for (const field of ['pts','dts'])
                assert(Math.abs(p[field]-before[field]-shift)<=1,name+' '+field+' track '+i+' packet '+j);
        }
    }
    console.log('PASS',name,'· video/AAC packets',copy[0].length,copy[1].length,'· common offset',shift,'ticks at 90 kHz');
}
// FFprobe and the player report the service number. Check the transport and
// original network IDs independently in this fixture's short PAT and SDT.
function table(bytes,pid,tableId) {
    for (let i=0;i<bytes.length;i+=188) {
        const p=bytes.subarray(i,i+188);
        if ((p.readUInt16BE(1)&0x5fff)!==(0x4000|pid) || !(p[3]&16)) continue;
        const offset=p[3]&32 ? 5+p[4] : 4;
        const section=p.subarray(offset+1+p[offset]);
        if (section[0]===tableId) return section;
    }
    assert.fail('Missing table '+tableId+' on PID '+pid);
}
function scan(name,bytes,map) {
    const meter=createPacketMeter(bytes.length);
    for(let i=0;i<bytes.length;i+=65536) meter.push(bytes.subarray(i,i+65536));
    const data=meter.finish();
    for(const key of ['cc','tei','crc','invalid','duplicates','discontinuities','tail_bytes'])
        assert.equal(data[key],0,name+' '+key);
    const {service,pmtPid,videoPid,audioPid}=map;
    assert.deepEqual(data.programs,[{program:service,pmt:pmtPid,pcr:videoPid,streams:[
        {pid:videoPid,kind:'video',codec:'H.264'},{pid:audioPid,kind:'audio',codec:'AAC'}]}],name);
    const pat=table(bytes,0,0), sdt=table(bytes,17,0x42);
    assert.deepEqual([pat.readUInt16BE(3),sdt.readUInt16BE(3),sdt.readUInt16BE(8),sdt.readUInt16BE(11)],
        [map.transportId,map.transportId,map.networkId,service],name+' transport and network IDs');
    const clocks=data.pids.find(row=>row.pid===videoPid).pcr.filter(n=>n!==null);
    assert(clocks.length && clocks.every(n=>n>0 && n<=100),name+' PCR intervals');
    const rates=meter.rates(service);
    assert(rates && rates.bps(videoPid)>0 && rates.bps(audioPid)>0,name+' missing PCR window');
    const bps=Math.round((rates.last-rates.first)*188*8*27000000/rates.ticks);
    if (map.muxrate) {
        assert(data.pids.some(row=>row.pid===8191 && row.packets>0),name+' null stuffing');
        assert(Math.abs(bps-map.muxrate*1000)<=10,name+' measured mux bitrate '+bps);
    }
    console.log('PASS VideoBench',name,'·',data.packets,'TS packets · service',service,
        '· mux',bps,'b/s · peak PCR interval',Math.max(...clocks).toFixed(3),'ms');
}
async function analyze(name,map) {
    const bytes=read(name), {service,pmtPid,videoPid,audioPid}=map;
    scan(name,bytes,map);
    const {tracks,programs}=probe(name);
    assert.deepEqual(programs.map(p=>[p.program_id,p.pmt_pid,p.pcr_pid,p.streams.map(s=>Number(s.id))]),
        [[service,pmtPid,videoPid,[videoPid,audioPid]]],name+' FFprobe program');
    const audio=await readTransportAAC(new File([bytes],name,{type:'video/mp2t'}),service,videoPid);
    assert.deepEqual([audio.pid,audio.hz,audio.channels,audio.sizes.length],
        [audioPid,48000,2,tracks[1].length],name+' AAC');
    return tracks;
}

// Container headers, access-unit delimiters and parameter-set placement may change.
// Check the compressed VCL and AAC payloads separately without decoding the pictures.
function payloads(name) {
    const hash=(...args)=>{
        const bytes=ff(...input(name),...args,'pipe:1');
        assert(bytes.length>0,name+' missing elementary stream');
        return createHash('sha256').update(bytes).digest('hex');
    };
    return [hash('-map','0:v:0','-c:v','copy','-bsf:v','h264_mp4toannexb,filter_units=pass_types=1-5','-f','h264'),
        hash('-map','0:a:0','-c:a','copy','-f','adts')];
}
try {
    ff('-n','-f','lavfi','-i','testsrc2=size=640x360:rate=30:duration=6',
        '-f','lavfi','-i','sine=frequency=880:sample_rate=48000:duration=6',
        '-c:v','libx264','-preset','veryfast','-threads:v','2','-pix_fmt','yuv420p',
        '-g','60','-sc_threshold','0','-bf','2','-c:a','aac','-ac','2','-b:a','128k','source.mp4');
    const {tracks:source}=probe('source.mp4');
    assert.equal(source[0].length,180);
    assert.deepEqual(source[0].filter(p=>p.key).map(p=>p.pts),[0,180000,360000]);

    // The app's current AVC/AAC delivery recipe re-encodes the movie. Exercise
    // it separately from the copy-only path, which uses the same TS mux options.
    ff(...ts);
    const encoded=await analyze('output.ts',broadcast);
    assert.equal(encoded[0].length,180);
    assert(Math.abs(encoded[1].length-source[1].length)<=1,'Re-encoded AAC duration');
    const mux=ts.slice(ts.indexOf('-mpegts_service_id'),-1);
    ff(...copy('source.mp4'),'-bsf:v','h264_mp4toannexb',...mux,'broadcast.ts');
    checkCopy('MP4 → TS',source,await analyze('broadcast.ts',broadcast));

    // The source already has closed, two-second GOPs. Use the editor's VOD
    // mux options without encoder-only keyframe forcing. HLS assigns fresh PIDs.
    ff(...copy('broadcast.ts'),...hls.slice(hls.indexOf('-hls_time')));
    const playlist=read('output.m3u8').toString().trim().split(/\r?\n/);
    assert.equal(playlist[0],'#EXTM3U');
    assert.equal(playlist.at(-1),'#EXT-X-ENDLIST');
    for (const line of ['#EXT-X-PLAYLIST-TYPE:VOD','#EXT-X-INDEPENDENT-SEGMENTS','#EXT-X-TARGETDURATION:2'])
        assert(playlist.includes(line),line);
    const segments=playlist.filter(line=>!line.startsWith('#'));
    assert.deepEqual(segments,['output-00000.ts','output-00001.ts','output-00002.ts']);
    assert.deepEqual(playlist.filter(s=>s.startsWith('#EXTINF:')).map(s=>parseFloat(s.slice(8))),[2,2,2]);
    const joined=[[],[]];
    for (const segment of segments) {
        const tracks=await analyze(segment,segmentMap);
        assert.equal(tracks[0].length,60);
        tracks.forEach((track,i)=>joined[i].push(...track));
    }
    scan('HLS across segment boundaries',Buffer.concat(segments.map(read)),segmentMap);
    checkCopy('TS → HLS segments',source,joined);
    checkCopy('HLS playlist demux',source,probe('output.m3u8').tracks);
    ff(...copy('output.m3u8'),...mux,'returned.ts');
    checkCopy('HLS → TS',source,await analyze('returned.ts',broadcast));
    const original=payloads('source.mp4');
    for (const name of ['broadcast.ts','output.m3u8','returned.ts'])
        assert.deepEqual(payloads(name),original,name+' compressed payloads');
    console.log('PASS H.264 coded slices and AAC preserved through every copy step');
} finally {
    rmSync(dir,{recursive:true,force:true});
}
