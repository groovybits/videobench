// Input is the generated two-second Advanced browser TS result, 1080p24
// with a GOP up to 24 pictures and 48, 44.1 or 32 kHz stereo AAC. Use only generated data.
// Arguments: saved.ts [48000|44100|32000] [saved.zip [gop]]
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {localHls} from '../../lab/videobench/hls-local.js';

const data=new Uint8Array(readFileSync(process.argv[2]));
const audioHz=Number(process.argv[3] || 48000);
assert([32000,44100,48000].includes(audioHz));
// This FFmpeg AAC fixture has one priming packet plus the source samples.
const audioPackets=1+Math.ceil(2*audioHz/1024);
const track={frames:48,videoSeconds:2,copiedAudio:true,audioHz,audioPackets};
const {file,count}=localHls(data,track);
// Keep the fixed two-range control. An actual browser encoder can add
// key pictures between those requested. Verify those boundaries against
// the downloaded video packets instead of assuming constant GOPs.
let keys=[{pts:0},{pts:90000}];
if (process.argv[4]) {
    const gop=Number(process.argv[5] || 24);
    assert([16,24].includes(gop));
    const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file',
        '-select_streams','v:0','-show_entries','packet=pts,pos,flags','-of','json',process.argv[2]],{timeout:15000}));
    assert.equal(packets.length,track.frames);
    for (const [i,p] of packets.entries()) {
        assert.equal(p.pts-packets[0].pts,i*3750);
        if (i%gop===0) assert(p.flags.includes('K'),'Missing requested key picture '+i);
    }
    keys=packets.filter(p=>p.flags.includes('K'));
}
assert.equal(count,keys.length);
assert.equal(file.type,'application/zip');
const buf=Buffer.from(await file.arrayBuffer());
if (process.argv[4]) assert(buf.equals(readFileSync(process.argv[4])),'Download differs from local package');
let offset=0;
function entry(name) {
    assert.equal(buf.readUInt32LE(offset),0x04034b50);
    assert.equal(buf.readUInt16LE(offset+8),0);
    const length=buf.readUInt32LE(offset+18),n=buf.readUInt16LE(offset+26);
    assert.equal(length,buf.readUInt32LE(offset+22));
    assert.equal(buf.readUInt16LE(offset+28),0);
    assert.equal(buf.toString('utf8',offset+30,offset+30+n),name);
    offset+=30+n+length;
    return buf.subarray(offset-length,offset);
}
const list=entry('index.m3u8').toString();
assert(list.startsWith('#EXTM3U\n') && list.endsWith('#EXT-X-ENDLIST\n'));
assert(list.includes('#EXT-X-TARGETDURATION:1\n'));
const records=list.trimEnd().split('\n').slice(6,-1);
assert.equal(records.length,2*count);
const parts=[];
let byte=0;
for (const [i,key] of keys.entries()) {
    const end=keys[i+1]?.pts ?? keys[0].pts+180000;
    const name='part-'+String(i).padStart(5,'0')+'.ts';
    assert.equal(records[2*i],'#EXTINF:'+((end-key.pts)/90000).toFixed(6)+',');
    assert.equal(records[2*i+1],name);
    const part=entry(name);
    assert(part.length && part.length%188===0);
    if (process.argv[4]) {
        // An optional SDT, then PAT and PMT, immediately precede this key picture.
        assert([2*188,3*188].includes(Number(key.pos)-byte),'Incorrect segment start for '+name);
    }
    parts.push(part);
    byte+=part.length;
}
assert.equal(buf.readUInt32LE(offset),0x02014b50);
assert(Buffer.concat(parts).equals(Buffer.from(data)));
assert.throws(()=>localHls(data.subarray(0,data.length-1),track));
assert.throws(()=>localHls(data,{...track,frames:47}));
assert.throws(()=>localHls(data,{...track,audioPackets:audioPackets-1}));
assert.throws(()=>localHls(data,{...track,audioHz:audioHz===48000?44100:48000}));
assert.throws(()=>localHls(data,{...track,copiedAudio:false}));
// A random access flag on its own is insufficient. The second segment
// must carry both parameter sets followed by a real IDR access unit.
const changed=Buffer.from(data);
let idr=-1;
for (let i=parts[0].length;i<Math.min(changed.length-3,parts[0].length+65536);i++){
    if (!changed[i] && !changed[i+1] && changed[i+2]===1 && (changed[i+3]&31)===5) {
        idr=i;
        break;
    }
}
assert(idr>=parts[0].length && idr<parts[0].length+65536);
changed[idr+3]=(changed[idr+3]&0xe0)|1;
assert.throws(()=>localHls(changed,track));
console.log('PASS local HLS archive, '+count+' verified ranges, exact TS reconstruction and six refusal cases');
