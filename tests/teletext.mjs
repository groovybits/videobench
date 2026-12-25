// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {createTeletextReader} from '../lab/videobench/teletext.js';

// Independent System B encoder. Pack bits in transmission order, with
// check bits at positions 1, 3, 5 and 7 (EN 300 706 §8).
function pack(bits) {
    return bits.reduce((byte,bit)=>(byte<<1)|bit,0);
}
function ham(n) {
    const a=n&1,b=(n>>1)&1,c=(n>>2)&1,d=(n>>3)&1;
    const x=1^a^c^d, y=1^a^b^d, z=1^a^b^c;
    return pack([x,a,y,b,z,c,1^x^a^y^b^z^c^d,d]);
}
function character(c) {
    const bits=Array.from({length:7},(_,i)=>(c.charCodeAt(0)>>i)&1);
    return pack([...bits,bits.reduce((p,b)=>p^b,1)]);
}
function unit(page,row,bytes,id) {
    const address=(row<<3)|(Math.floor(page/100)&7);
    assert.equal(bytes.length,40);
    return [id,44,0xe7,0xe4,ham(address),ham(address>>4),...bytes];
}
function header(page=888,{erase=true,sub=0,serial=false,subtitle=true,inhibit=false,option=0}={}) {
    const flags=Number(serial)|((option&4)>>1)|(option&2)<<1|(option&1)<<3;
    const h=[page%10,Math.floor(page/10)%10,sub&15,(sub>>4)&7|(erase?8:0),
        (sub>>7)&15,(sub>>11)&3|(subtitle?8:0),1|(inhibit?8:0),flags];
    return unit(page,0,[...h.map(ham),...Array(32).fill(character(' '))],subtitle?3:2);
}
function line(page,row,text,box=true) {
    const body=box?'\x0b\x0b'+text+'\x0a\x0a':text;
    return unit(page,row,Array.from(body.padEnd(40),character),box?3:2);
}
const pes=(...units)=>Uint8Array.from([0x10,...units.flat()]);
const descriptor={page:888,language:'eng',type:2};
const reader=()=>createTeletextReader(258,[descriptor]);
const transcript=track=>track.cues.map(c=>[c.pts,c.text]);
const change=()=>pes(header(),line(888,22,'Test'));
const first=2**33-123;
{
    const r=createTeletextReader(258,[descriptor,{page:889,language:'fra',type:5},descriptor]);
    r.push(first,pes([0xff,3,0,0,0],header(),line(888,22,'lower')));
    r.push(first,pes(line(888,20,'  upper'),header(889),line(889,19,'Bonjour')));
    r.push(first+10,pes(header(888,{erase:false}),line(888,22,'lower')));
    r.push(first+20,pes(line(888,22,'new')));
    r.push(first+30,pes(header(889)));
    r.push(first+300,pes(header()));
    const tracks=r.finish();
    assert.equal(tracks.length,2);
    const [a,b]=tracks;
    assert.equal(a.id,'TTX-258-888');
    assert.equal(a.kind,'teletext');
    assert.equal(b.language,'fra');
    assert.match(b.label,/889.*Hearing impaired/);
    assert.deepEqual(a.issues,[]);
    assert.deepEqual(b.issues,[]);
    assert.deepEqual(transcript(a),[[first,'upper\nlower'],[first+20,'upper\nnew'],[first+300,'']]);
    assert.deepEqual(transcript(b),[[first,'Bonjour'],[first+30,'']]);
    assert.deepEqual(a.cues[0].rows.map(({row,col})=>[row,col]),[[20,4],[22,2]]);
    assert.deepEqual(tracks,r.finish());
}
{
    // Parallel magazine acquisition can interleave rows from two pages.
    // Serial headers terminate it, even when the next page is not a subtitle.
    const r=reader();
    r.push(-2,pes(header(),line(888,11,'one'),header(125,{subtitle:false}),line(125,3,'page',false)));
    r.push(-1,pes(line(888,12,'two')));
    r.push(0,pes(header(456,{serial:true}),line(888,13,'leak'),line(456,9,'three')));
    r.push(1,pes(header(888,{serial:true,erase:false,sub:33}),line(456,9,'leak'),line(888,22,'subpage')));
    r.push(2,pes(header(888,{serial:true,erase:false,sub:33,inhibit:true})));
    r.push(3,pes(header(888,{serial:true,erase:false,sub:33})));
    const [a,b,c]=r.finish();
    assert.deepEqual(transcript(a),[[-2,'one'],[-1,'one\ntwo'],[1,'subpage'],[2,''],[3,'subpage']]);
    assert.deepEqual([b.language,b.page,c.page],['und',125,456]);
    assert.deepEqual(transcript(b),[[-2,'page']]);
    assert.deepEqual(transcript(c),[[0,'three']]);
}
{
    // Ignore boxed-out and concealed material, graphics, extension data,
    // superseded rows and the lower half of a double-height line.
    const r=reader();
    r.push(0,pes(header(),line(888,20,'outside\x0b\x0b\x0dTop\x0a\x0aoutside',false),
        line(888,21,'lower'),line(888,22,'\x18hidden\x02Text'),line(888,23,'\x11abc\x07#9'),
        line(888,26,'extension')));
    r.push(1,pes(line(888,22,'\x18hidden\x04Text')));
    r.push(2,pes(line(888,22,'\x18hidden\x04 Text')));
    r.push(3,pes(line(888,22,'  ')));
    const [a]=r.finish();
    assert.deepEqual(transcript(a),[[0,'Top\nText\n£9'],[1,'Top\nText\n£9'],[2,'Top\nText\n£9'],[3,'Top\n£9']]);
    assert.notEqual(a.cues[0].rows[1].style,a.cues[1].rows[1].style);
    assert.equal(a.cues[2].rows[1].col,a.cues[1].rows[1].col+1);
    assert.match(a.issues.join(' '),/Mosaic.*enhancements/);
}
{
    const r=reader();
    for (let option=0;option<8;option++) {
        r.push(option,pes(header(888,{option}),line(888,22,'@[')));
    }
    const [a]=r.finish();
    assert.deepEqual(a.cues.map(c=>c.text),['@←','§Ä','ÉÄ','é°','àë','¡á','čť','��']);
    assert.match(a.issues.join(' '),/Unsupported national/);
}
{
    // Every nibble, all single-bit corrections, and all double-bit errors.
    for (let n=0;n<16;n++) for (let bit=0;bit<8;bit++) {
        const r=reader(), packet=header(888,{sub:n});
        packet[8]^=1<<bit;
        packet[4]^=1<<bit;
        const row=line(888,22,'correct');
        row[5]^=1<<bit;
        r.push(0,pes(packet,row));
        const [a]=r.finish();
        assert.deepEqual(transcript(a),[[0,'correct']]);
        assert.match(a.issues.join(' '),/Corrected/);
        for (let other=bit+1;other<8;other++) {
            const damaged=reader(), h=header(888,{sub:n});
            h[8]^=1<<bit|1<<other;
            damaged.push(0,change());
            damaged.push(1,pes(h,line(888,22,'stale')));
            const [track]=damaged.finish();
            assert.deepEqual(transcript(track),[[0,'Test'],[1,'']]);
            assert.match(track.cues[1].issue,/Uncorrectable Hamming/);
        }
    }
}
{
    const r=reader();
    r.push(0,pes(header(),line(888,22,'\x01Red\x02Green  space')));
    r.push(null,pes(header()));
    r.push(-1,pes(header()));
    r.push(1,pes(line(888,22,'stale')));
    r.push(2,change());
    const [a]=r.finish();
    assert.deepEqual(transcript(a),[[0,'Red Green  space'],[1,''],[2,'Test']]);
    assert.match(a.cues[1].issue,/timestamp/);
    assert.deepEqual(a.cues[0].rows,[
        {row:22,col:3,text:'Red',style:1},{row:22,col:7,text:'Green  space',style:2}
    ]);
    r.close();
    assert.deepEqual(r.finish(),[]);
}
{
    const r=reader(), row=line(888,22,'Test');
    row[9]^=1;
    r.push(1,pes(header(),row));
    r.push(2,pes(line(888,22,'Test')));
    r.reset(3);
    r.push(4,pes(line(888,22,'stale')));
    r.push(5,change());
    const [a]=r.finish();
    assert.deepEqual(transcript(a),[[1,'T�st'],[2,'Test'],[3,''],[5,'Test']]);
    assert.match(a.cues[0].issue,/parity/);
    assert.equal(a.cues[1].issue,undefined);
    assert.match(a.cues[2].issue,/loss/);
}
{
    const bad=header();
    bad[4]^=3;
    const badFrame=header();
    badFrame[3]=0x27;
    for (const payload of [pes(bad),pes(badFrame),pes([3,0]),pes([3,44]),pes([2]),
        Uint8Array.of(0x20),new Uint8Array(0),new Uint8Array(65536)]) {
        const r=reader();
        r.push(1,change());
        r.push(2,payload);
        r.push(3,pes(line(888,22,'stale')));
        r.push(4,change());
        const [track]=r.finish();
        assert.deepEqual(transcript(track),[[1,'Test'],[2,''],[4,'Test']]);
        assert.ok(track.cues[1].issue);
    }
    const r=reader(), dataPage=header();
    dataPage[6]=ham(15);
    r.push(1,change());
    r.push(2,pes(dataPage,line(888,22,'not decimal')));
    assert.deepEqual(transcript(r.finish()[0]),[[1,'Test']]);
}
{
    const r=reader();
    r.push(1,pes(line(888,22,'No matching header')));
    const [a]=r.finish();
    assert.deepEqual(a.cues,[]);
    assert.match(a.issues.join(' '),/no decoded header/);
    const carousel=createTeletextReader(12);
    for (let page=100;page<900;page++) carousel.push(0,pes(header(page)));
    const tracks=carousel.finish();
    assert.equal(tracks.length,64);
    assert.match(tracks[0].issues.join(' '),/page limit/);
    const long=reader(), changes=[change(),pes(header(),line(888,22,'other'))];
    for (let n=0;n<20000;n++) long.push(n,changes[n%2]);
    const [t]=long.finish();
    assert.equal(t.cues.length,16385);
    assert.equal(t.cues.at(-1).text,'');
    assert.match(t.cues.at(-1).issue,/limit/);
}
console.log('PASS DVB teletext pages, timing, boxing, national subsets, Hamming, parity, loss and limits');
