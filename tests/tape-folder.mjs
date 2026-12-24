// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with Node 22+. Generated in memory. No decoder or contact with a tape server.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyTapeFolder} from '../lab/videobench/result-store.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
const selected=(name,text,path='')=>{
    const f=new File([text],name);
    Object.defineProperty(f,'webkitRelativePath',{value:path&&path+'/'+name});
    return f;
};
function files(change=()=>{},dir='') {
    const a=selected('A.mp4','master',dir), b=selected('B.mov','chosen',dir);
    const tape={format:'groovy-tape/1',decks:[
        {side:'a',label:'master.mp4',bytes:a.size,sha256:hash('master'),ext:'mp4'},
        {side:'b',label:'VB02.mov',bytes:b.size,sha256:hash('chosen'),ext:'mov'}
    ],settings:{sides:['a','b'],startMs:[1000,0],lengthMs:2000,preview:{
        timesUs:[[1000000,1040000,1080000],[0,40000]],pairs:[[0,0],[2,1]],
        skipped:[false,false],partial:[false,false],truncated:[false,false],seek:false}}};
    const r={schema:'ensomnia.review.v1',tape_id:hash('revision'),variant:'VB02',
        tracks:[{id:'VB01',sha256:hash('other'),bytes:5},
            {id:'VB02',sha256:hash('chosen'),bytes:b.size,attempts:2,frames:48,elapsed_ms:120}],
        recipe:null,history:[{variant:'VB02',parent:hash('original'),pairs:2}]};
    change(tape,r);
    const raw=JSON.stringify(tape);
    r.tape_sha256=hash(raw);
    return [a,b,selected('Tape.json',raw,dir),selected('Review.json',JSON.stringify(r),dir)];
}
const valid=files(undefined,'example');
const result=await verifyTapeFolder([...valid].reverse());
assert.equal(result.media.a,valid[0]);
assert.equal(result.media.b,valid[1]);
assert.deepEqual(result.tape.settings.preview.pairs,[[0,0],[2,1]]);
assert.equal(result.review.tracks[1].attempts,2);
await verifyTapeFolder(files((t,r)=>{
    delete t.settings.preview;
    r.history=[];
    r.recipe={schema:'videobench.sweep.v1',variants:[{crf:0,preset:'fast'},{preset:'slow',bitrate_kbps:512}],
        seconds:2,start_seconds:1};
}));
for (const change of [
    t=>t.settings.preview.timesUs[0]=[0,1,1],
    t=>t.settings.preview.pairs[1][0]=3,
    t=>t.settings.preview.pairs[1][1]=0,
    t=>t.settings.preview.skipped[1]='yes',
    t=>t.settings.startMs[0]=-1,
    t=>t.settings.experiment={rates:[1,2]},
    t=>t.decks[0].label='../reference.mp4',
    t=>t.decks[1].side='a',
    t=>t.decks[1].sha256=hash('other'),
    (_,r)=>r.recipe={schema:'videobench.sweep.v1',seconds:'end',variants:[{preset:'fast',crf:7},{preset:'fast',crf:3,path:'other'}]},
    (_,r)=>r.tracks[0].id='VB02',
    (_,r)=>r.tracks[0].attempts=-3,
    (_,r)=>r.history[0].pairs=3,
    (_,r)=>r.history[0].parent='unknown',
    (_,r)=>r.variant='VB01',
]) await assert.rejects(verifyTapeFolder(files(change)),Error);

for (const group of [
    valid.slice(1),[...valid,valid[0]],[...valid.slice(1),selected('A.mp4','master','other')],
    [...valid,selected('A.mov','other','example')], [...valid.slice(1),selected('A.mp4','xxxxxx','example')],
    [...valid.slice(0,2),selected('Tape.json','{}','example'),valid[3]]
]) await assert.rejects(verifyTapeFolder(group),Error);
console.log('PASS TapeDeck folder import, cues, history, preserved gap, hashes, mismatched decks and malformed previews');
