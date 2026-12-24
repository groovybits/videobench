// Metadata only. The local video worker must still verify decoded pictures.
import {test} from 'node:test';
import {strict as assert} from 'node:assert';
import {File} from 'node:buffer';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {hlgPreviewCount} from '../../lab/videobench/quick-encode.js';

function words(...xs) {
    const data=Buffer.alloc(4*xs.length);
    xs.forEach((n,i)=>data.writeUInt32BE(n,4*i));
    return data;
}
const box=(name,...parts)=>Buffer.concat([words(8+parts.reduce((n,x)=>n+x.length,0)),Buffer.from(name),...parts]);
function mp4({tags=[9,18,9],full=false,codec='hvc1',count=60,scale=30,edit=0,fragment=false,duplicate=false}={}) {
    const color=box('colr',Buffer.from('nclx'),Buffer.from(tags.flatMap(n=>[0,n])),Buffer.from([full?128:0]));
    const entry=box(codec,Buffer.alloc(78),...(tags.length?[color]:[]),...(duplicate?[color]:[]));
    const table=box('stbl',box('stsd',words(0,1),entry),box('stts',words(0,1,count,1)),
        box('stsz',words(0,1,count)),box('ctts',words(0,1,count,0)));
    const media=box('mdia',box('hdlr',words(0,0),Buffer.from('vide')),box('mdhd',words(0,0,0,scale,count)),box('minf',table));
    const track=box('trak',box('edts',box('elst',words(0,1,count,edit,65536))),media);
    return new File([box('ftyp',Buffer.from('isom')),box('moov',box('mvhd',words(0,0,0,scale)),track),
        ...(fragment?[box('moof')]:[]),box('mdat',Buffer.alloc(512))],'input.mp4',{type:'video/mp4'});
}
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const source=bench.slice(bench.indexOf('async function hlgPreviewPair('),bench.indexOf('async function tsPreview('))
    .replace(/await import\('\.\/quick-encode\.js[^']*'\)/,'module');
const pair=(read=hlgPreviewCount)=>runInNewContext(source+'\nhlgPreviewPair',{
    module:{hlgPreviewCount:read}, check:s=>s.throwIfAborted(), AbortController, setTimeout, clearTimeout
});
test('two tagged tracks can use different clocks and counts',async()=>{
    const counts=await pair()(mp4(),mp4({codec:'avc1',count:4096,scale:60}),new AbortController().signal);
    assert.deepEqual({...counts},{a:60,b:4096});
});
for (const [name,settings] of Object.entries({
    SDR:{tags:[1,1,1]}, PQ:{tags:[9,16,9]}, matrix:{tags:[9,18,1]}, absent:{tags:[]},
    duplicate:{duplicate:true}, full:{full:true}, unknown:{codec:'vp09'}, shifted:{edit:1},
    fragmented:{fragment:true}, excessive:{count:4097}, long:{count:301,scale:1}, short:{count:2}
})) test(name+' keeps both decks on playback',async()=>{
    const signal=new AbortController().signal;
    assert.equal(await pair()(mp4(),mp4(settings),signal),undefined);
    assert.equal(await pair()(mp4(settings),mp4(),signal),undefined);
});
test('abort releases an outstanding metadata probe without trying the next file',async()=>{
    const controller=new AbortController();
    let reads=0;
    const read=(_f,signal)=>new Promise(resolve=>{
        reads++;
        signal.addEventListener('abort',()=>resolve(0),{once:true});
    });
    const pending=pair(read)(mp4(),mp4(),controller.signal);
    controller.abort();
    await assert.rejects(pending,{name:'AbortError'});
    assert.equal(reads,1);
});
