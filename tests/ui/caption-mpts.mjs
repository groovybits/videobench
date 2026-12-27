// SPDX-License-Identifier: LGPL-2.1-or-later
// Run node tests/ui/caption-mpts.mjs with FFprobe installed. No network or output files.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {captionMultiplex} from '../../lab/videobench/demo-caption-mpts.js';
import * as flash from '../../lab/videobench/demo-flash.js';
import {createPacketMeter} from '../../lab/videobench/transport-picture.js';
import {createTextScan} from '../../lab/videobench/text-packets.js';

const bytes=await captionMultiplex();
assert.deepEqual(bytes,await captionMultiplex());
assert.equal(bytes.length%188,0);
const maps=new Map(), meter=createPacketMeter(bytes.length,maps);
meter.push(bytes);
const summary=meter.finish();
for (const key of ['cc','tei','invalid','crc','discontinuities','duplicates'])
    assert.equal(summary[key],0,key);
assert.deepEqual(summary.programs.map(p=>[p.program,p.pmt,p.pcr,p.streams.map(s=>s.pid)]),
    [[101,4096,256,[256,257,258]],[202,4097,512,[512,513]]]);

// Check the original flash-A A/V packets, including PCR and continuity counters.
// build-teletext-reels.py appends a final adaptation-only PCR for the
// teletext clear. Otherwise only the PID bits can change in the duplicate.
const raw=gunzipSync(Buffer.from(flash.default,'base64')), blocks=[];
for (let i=0;i<raw.length;i+=16384) blocks.push(raw.subarray(i,i+8192));
const deck=JSON.parse(flash.report).decks[0];
const original=Buffer.concat(blocks).subarray(0,deck.bytes);
assert.equal(createHash('sha256').update(original).digest('hex'),deck.sha256);
function av(ts,base) {
    const packets=[];
    for (let i=0;i<ts.length;i+=188) {
        const pid=(ts[i+1]&31)*256+ts[i+2];
        if (pid!==base && pid!==base+1) continue;
        const packet=Buffer.from(ts.subarray(i,i+188));
        packet[1]=(packet[1]&0xe0)|1;
        packets.push(packet);
    }
    return Buffer.concat(packets);
}
const source=av(original,256);
for (const base of [256,512]) {
    const packets=av(bytes,base);
    assert.equal(packets.length,source.length+188);
    assert.deepEqual(packets.subarray(0,source.length),source);
    const tail=packets.subarray(source.length);
    assert.equal(tail[3]&0x30,0x20);
    assert.equal(tail[4],183);
    assert.equal(tail[5],0x10);
}

const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','pipe','-f','mpegts',
    '-count_packets','-show_entries','program=program_id,pmt_pid,pcr_pid:program_tags=service_name:stream=id,codec_name,nb_read_packets',
    '-of','json','pipe:0'],{input:bytes,timeout:15000,encoding:'utf8'}));
assert.deepEqual(probe.programs.map(p=>[p.program_id,p.tags.service_name,p.pmt_pid,p.pcr_pid,
    p.streams.map(s=>[Number(s.id),s.codec_name,Number(s.nb_read_packets)])]),[
    [101,'CC + Teletext',4096,256,[[256,'h264',240],[257,'aac',376],[258,'dvb_teletext',12]]],
    [202,'CC only',4097,512,[[512,'h264',240],[513,'aac',376]]]
]);

const fetchBefore=globalThis.fetch;
globalThis.fetch=async url=>{
    const path=new URL(url);
    path.search='';
    assert.equal(path.href,new URL('../../lab/videobench/caption-core.wasm',import.meta.url).href);
    return new Response(readFileSync(path));
};
try {
    const flashes=['FIRST FLASH','NEXT FLASH','LAST FLASH'];
    const cues=(words,delay=0)=>[90000,360000,540000].flatMap((start,i)=>
        [[start+delay,words[i]],[start+delay+108000,'']]);
    for (const program of [101,202]) {
        const {carriers:{videos,teletext},changed}=maps.get(program);
        assert.ok(meter.rates(program));
        const scan=await createTextScan({...videos[0],teletext,changed});
        scan.push(bytes);
        const {tracks,warnings,end}=scan.finish();
        assert.deepEqual(warnings,[]);
        assert.equal(end,239*3000);
        const expected={CC1:cues(flashes),S1:cues(flashes)};
        if (program===101) Object.assign(expected,{888:cues(flashes),889:cues(Array(3).fill('(TONE)'),9000)});
        const actual={};
        for (const track of tracks) {
            const key=track.kind==='teletext'?track.page:track.id;
            assert(!Object.hasOwn(actual,key));
            assert.deepEqual(track.issues,[]);
            actual[key]=track.cues.map(c=>[c.pts,c.text]);
        }
        assert.deepEqual(actual,expected);
        console.log('PASS',program,Object.keys(actual).join(', '),'· 3 cues and 3 clears each');
    }
} finally {
    globalThis.fetch=fetchBefore;
}
console.log('PASS',summary.packets,'TS packets · two programs with original A/V and independent PCRs.');
