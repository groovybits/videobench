// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/caption-reader.mjs. No network or recordings required.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCaptionReader} from '../lab/videobench/caption-reader.js';

const url=new URL('../lab/videobench/caption-core.wasm',import.meta.url);
const moduleBytes=readFileSync(url);
assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(moduleBytes)),[]);
const originalFetch=globalThis.fetch;
let loads=0;
globalThis.fetch=async (source,options)=>{
    assert.equal(source.pathname,url.pathname);
    assert.equal(options.credentials,'omit');
    assert.equal(options.mode,'same-origin');
    assert.equal(options.redirect,'error');
    return new Response(++loads===1?moduleBytes.subarray(1):moduleBytes);
};
await assert.rejects(createCaptionReader(0x1b),/version mismatch/);
await assert.rejects(createCaptionReader(0x10),/Unsupported/);
const cancelled=await createCaptionReader(2);
cancelled.close();
globalThis.fetch=originalFetch;
assert.equal(loads,2);

const odd=n=>n.toString(2).replaceAll('0','').length%2?n:n|128;
const pair=(a,b,field=0)=>[0xfc|field,odd(a),odd(b)];
const text=s=>Array.from(s,c=>c.charCodeAt(0));
const ga94=words=>[...text('GA94'),3,0x40|words.length,255,...words.flat(),255];
function carrier(codec,words,suffix=false) {
    const cc=ga94(words);
    if (codec===2) return Uint8Array.of(0,0,1,0xb2,...cc);
    const t35=[0xb5,0,0x31,...cc];
    // Extended SEI type/size, emulation prevention, then ATSC data.
    const dummy=[0xff,1,0xff,1,0,0,3,1,...Array(253).fill(42)];
    return Uint8Array.of(0,0,0,1,...(codec===0x1b?[6]:[suffix?80:78,1]),
        ...dummy,4,t35.length,...t35,128);
}
const define=s=>[0x98,0x38,0x80,0,1,11,9,...text(s)];
function packet(seq,...blocks) {
    const p=[];
    for (const [service,bytes] of blocks) {
        p.push(Math.min(7,service)*32+bytes.length);
        if (service>6) p.push(service);
        p.push(...bytes);
    }
    if (!(p.length%2)) p.push(0);
    p.unshift(seq*64+(p.length+1)/2);
    const words=[];
    for (let i=0;i<p.length;i+=2) words.push([i?0xfe:0xff,p[i],p[i+1]]);
    return words;
}

const start=2**33-3000;
const swap=pair(0x14,0x2f), clear=pair(0x14,0x2c);
const paint=pair(0x14,0x29), ok=pair(79,75);
const load=[pair(0x14,0x20),pair(0x11,0x40),ok];
const first=packet(0,[1,define('LIVE')],[9,define('EAST')]);
for (const codec of [0x1b,0x24,2]) {
    const reader=await createCaptionReader(codec);
    // Decode order crosses the 33-bit wrap. Completion appears before the
    // opening 708 packet and before 608 pop-on text in the transport.
    reader.push(start+3000,carrier(codec,[swap,...first.slice(4)],true));
    const payload=carrier(codec,[...load,...first.slice(0,4)]);
    for (let i=0;i<payload.length;i++) reader.push(start,payload.subarray(i,i+1));
    reader.push(start+6000,carrier(codec,[swap])); // repeated swap ignored
    reader.push(start+9000,carrier(codec,[clear,...packet(1,[1,[0x8c,1]],[9,[0x88,1]])]));
    const services=reader.finish();
    assert.deepEqual(services.map(t=>t.id),['CC1','S1','S9']);
    for (const [i,track] of services.entries()) {
        const value=['OK','LIVE','EAST'][i];
        assert.equal(track.kind,i?'708':'608');
        assert.deepEqual(track.cues,[
            {pts:start+3000,text:value,rows:[{row:1,col:0,text:value,style:i?63:0}]},
            {pts:start+9000,text:'',rows:[]}
        ]);
        assert.deepEqual(track.issues,[]);
    }
    const a=await createCaptionReader(codec), b=await createCaptionReader(codec);
    for (let i=0;i<4;i++) {
        const f=i>>1;
        a.push(i,carrier(codec,[pair(0x14+f+8*(i%2),0x29,f),pair(49+i,0,f)]));
    }
    b.push(1,carrier(codec,[ok]));
    assert.deepEqual(b.finish(),[],'hidden screen stays hidden on a second reader');
    assert.deepEqual(a.finish().map(t=>[t.id,t.cues[0].text]),[
        ['CC1','1'],['CC2','2'],['CC3','3'],['CC4','4']
    ]);
}

const reader=await createCaptionReader(0x1b);
reader.push(0,carrier(0x1b,[paint,ok,...packet(0,[1,define('A')])]));
reader.push(1,carrier(0x1b,[[0xfc,0,0],...packet(2,[9,define('B')])]));
reader.push(2,carrier(0x1b,packet(3,[1,define('NEW')]))); // sequence recovery
reader.push(3,carrier(0x1b,packet(0,[9,[0x8d,1]]))); // unsupported delay
reader.reset(4);
reader.push(5,carrier(0x1b,[ok,...first.slice(4)])); // continuation after reset
const [cc,one,nine]=reader.finish();
assert.deepEqual(cc.cues.map(c=>[c.pts,c.text]),[[0,'OK'],[4,'']]);
assert.match(cc.cues[1].issue,/discontinuity/);
assert.match(cc.issues.join(' '),/parity/);
assert.deepEqual(one.cues.map(c=>[c.pts,c.text]),[[0,'A'],[1,''],[2,'NEW'],[4,'']]);
assert.match(one.cues[1].issue,/sequence/);
assert.match(one.issues.join(' '),/without a packet/);
assert.match(nine.cues[1].issue,/Unsupported/);

// A missing marker, wrong registration, cc_valid=0, malformed trailing bits
// or GA94 inside an ordinary slice must not create a screen.
const invalid=await createCaptionReader(0x1b);
for (const edit of [
    b=>b[b.length-2]=0, b=>b[b.length-15]=0, b=>b[b.length-8]=0xf8,
    b=>b[b.length-1]=0x81, b=>b[4]=5, b=>b[4]=0x86,
    b=>b[b.length-10]=2
]) {
    const bytes=carrier(0x1b,[paint,ok]);
    edit(bytes);
    invalid.push(0,bytes);
}
assert.deepEqual(invalid.finish(),[]);

// A lost digital fragment must not clear a later independent 608 cue.
// Anchor damage to the last digital word, preserving styles and glyphs.
const broken=await createCaptionReader(0x24);
broken.push(300,carrier(0x24,packet(0,[63,[...define('H'),0x90,5,128,0xe9]])));
broken.push(400,carrier(0x24,packet(1,[63,[0x88,1]]).slice(0,1)));
broken.push(900,carrier(0x24,[paint,ok]));
const [analog,digital]=broken.finish();
assert.deepEqual(analog.cues.map(c=>[c.pts,c.text]),[[900,'OK']]);
assert.equal(digital.id,'S63');
assert.equal(digital.cues[0].text,'Hé');
assert.deepEqual(digital.cues[0].rows.map(r=>[r.row,r.col,r.style]),[[1,0,63],[1,1,127]]);
assert.match(digital.cues[1].issue,/Incomplete/);
assert.equal(digital.cues[1].pts,400);

const bounded=await createCaptionReader(2);
assert.throws(()=>{
    for (let i=0;i<10;i++) bounded.push(0,carrier(2,Array(31).fill(ok)));
},/shorter selection/);
bounded.close();
console.log('PASS direct AVC, HEVC and MPEG-2 captions, CC1–4, 708 S1/S9, B pictures, assembly, loss and reset.');
