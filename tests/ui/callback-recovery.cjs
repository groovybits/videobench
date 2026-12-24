const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const test=require('node:test');
const path=require('node:path');
const player=fs.readFileSync(path.join(__dirname,'../../lab/videobench/bench.js'),'utf8');
const first=player.indexOf('function disputedPlaybackPairs(');
const last=player.indexOf('function coverageNote(',first);
assert(first>=0 && last>first);
const src=player.slice(first,last);
const dims={width:640,height:438};
const good=()=>[0,1,2,3,4].map(i=>({timeUs:i*33333,image:{...dims}}));
const pairs=rows=>rows.map((candidate,reference)=>({candidate,reference}));
function setup(){
 class File {size=123456}
 class ClipError extends Error {}
 const a=new File(),b=new File();
 const sequences=[good().filter((_,i)=>i!==2),good().filter((_,i)=>i!==2)];
 const metadata=[a,b].map(()=>({mime:'video/mp4',duration:0.2,callbackMisses:1,...dims}));
 const old={metadata,sequences,pairs:pairs([0,1,2,3])};
 const controllers=new AbortController(),signal=controllers.signal;
 const fresh=[a,b].map(()=>({samples:good(),metadata:{...dims,fileDecode:true,hlg:false}}));
 const fixture={a,b,fresh,old,controllers,starts:{a:0,b:0},calls:0,map:pairs([0,1,2,3,4])};
 const box=vm.createContext({
  sides:['a','b'],desktop:false,$:()=>({valueAsNumber:NaN}),recordings:{},localFiles:{a,b},fromURL:{},
  ClipError,File,EQUALITY_BYTES:256*1024**2,DECK_PIXELS:32*1024**2,check:s=>s.throwIfAborted(),status(){},
  async tsPreview(f,opt){fixture.calls++;assert(opt.movie);assert.equal(opt.pixelBudget,16*1024**2);assert.equal(opt.signal,signal);return fresh[f===a?0:1]},
  async compareWindows(rows,starts,s,signatures){assert(signatures);return fixture.map}
 });
 vm.runInContext(src,box);
 return {...{fixture,box},run:()=>box.retryMissedMP4(old,fixture.starts,signal)};
}
test('accepts only a whole rematch retaining both clocks',async()=>{
 const {fixture:f,run}=setup();
 const old=JSON.stringify(f.old),out=await run();
 assert.equal(out.pairs.length,5);assert.equal(out.metadata[1].previousSamples,4);
 assert.equal(out.metadata[0].playbackMisses,1);assert.equal(JSON.stringify(f.old),old);
 assert.equal(out.sequences[0],f.fresh[0].samples);assert.equal(out.sequences[1],f.fresh[1].samples);
});
for(const [name,change] of Object.entries({
 'explicit span':(_,b)=>b.$=()=>({valueAsNumber:3.2}), 'no missed callbacks':f=>f.old.metadata.forEach(m=>m.callbackMisses=0),
 'URL':(_,b)=>b.fromURL.a=true,'desktop':(_,b)=>b.desktop=true,
 'transport program':(_,b)=>b.recordings.a={}, 'explicit developer preview':f=>f.old.metadata[1].avc=true,
 'oversize file':f=>f.b.size=300*1024**2, 'already decoded':f=>f.old.metadata[0].decoded=4,
 'size budget':f=>f.old.sequences[0][0].image.width=60000, 'prior fallback':f=>f.old.metadata[0].fileFallback='failed',
 'nonzero start':f=>f.starts.a=1, 'overview':f=>f.old.metadata[0].overview=true,
 'different container':f=>f.old.metadata[0].mime='video/webm'
}))test('skips '+name,async()=>{const {fixture,box,run}=setup();change(fixture,box);assert.equal(await run(),undefined);assert.equal(fixture.calls,0)});
for(const [name,change] of Object.entries({
 'lost A time':f=>f.fresh[0].samples[1].timeUs+=10,'lost B time':f=>f.fresh[1].samples[1].timeUs+=10,
 'shifted prior pair despite count increase':f=>f.map[3].candidate=2,
 'no gain':f=>f.map.splice(2,1),'partial':f=>f.fresh[0].partial=true,
 'truncated':f=>f.fresh[1].truncated=true,'different transfer':f=>f.fresh[1].metadata.hlg=true,
 'different display size':f=>f.fresh[0].metadata.height++,
 'no extra timestamps':f=>f.fresh.forEach(c=>c.samples.splice(2,1)),
 'worker creation':(_,b)=>b.tsPreview=()=>{throw new Error('worker')},
 'optional matcher error':(_,b)=>b.compareWindows=()=>{throw new Error('matcher')},
 'unavailable decoder':(_,b)=>b.tsPreview=async()=>{throw new b.ClipError('unavailable')}
}))test('keeps original after '+name,async()=>{const {fixture,box,run}=setup();change(fixture,box);const snapshot=JSON.stringify(fixture.old);assert.equal(await run(),undefined);assert.equal(snapshot,JSON.stringify(fixture.old))});
test('stop during file read propagates',async()=>{
 const {fixture,box,run}=setup();
 box.tsPreview=async()=>{fixture.controllers.abort();throw new box.ClipError('stop')};
 await assert.rejects(run(),{name:'AbortError'});
});

test('two HLG files stay paired in signal space',async()=>{
 const {fixture,run}=setup();
 for (const c of fixture.fresh) c.metadata.hlg=true;
 const out=await run();
 assert.equal(out.pairs.length,5);
 assert(out.metadata.every(x=>x.hlg));
});
test('HLG first and SDR second preserve playback comparison',async()=>{
 const {fixture,run}=setup();fixture.fresh[0].metadata.hlg=true;
 assert.equal(await run(),undefined);
});
test('missing transfer flag preserves playback comparison',async()=>{
 const {fixture,run}=setup();delete fixture.fresh[0].metadata.hlg;
 assert.equal(await run(),undefined);
});
function passage(a=[0,2,3],b=[0,1,3]){
 const {box}=setup(),row=i=>({timeUs:Math.round(i*1000000/30)});
 const seq=[a.map(row),b.map(row)],fresh=[0,1].map(()=>[0,1,2,3].map(row));
 const prior=pairs([0,1,2]),next=pairs([0,1,2,3]);
 const run=()=>box.disputedPlaybackPairs(seq.map((s,d)=>box.playbackIndices(s,fresh[d])),
     prior,fresh,new Map(next.map(p=>[p.reference,p.candidate])));
 return {seq,fresh,prior,next,run};
}
for(const reverse of [false,true]) test('opposite missing callbacks, reverse='+reverse,()=>{
 const c=reverse?passage([0,1,3],[0,2,3]):passage();
 assert.deepEqual(c.run(),[c.prior[0],c.prior[2]]);
 assert.equal(c.prior.length,3);
});
test('same gap in both decks is not a disagreement',()=>{
 const c=passage([0,2,3],[0,2,3]);assert.deepEqual(c.run(),c.prior);
});
test('one skipped callback only',()=>{
 const c=passage([0,1,2],[0,1,3]);assert.deepEqual(c.run(),c.prior);
});
test('preserve pairs without independent anchors',()=>{
 for(const idx of [0,1,2,3]){
  const c=passage();c.next.splice(idx,1);assert.deepEqual(c.run(),c.prior);
 }
});
test('timing discontinuity preserves old map',()=>{
 const c=passage();c.fresh[1][2].timeUs+=3000;assert.deepEqual(c.run(),c.prior);
});
test('permit microsecond rounding',()=>{
 const c=passage();c.seq[0][1].timeUs+=1;c.seq[1][1].timeUs-=1;
 assert.deepEqual(c.run(),[c.prior[0],c.prior[2]]);
});
test('incomplete first or last anchor preserves original map',()=>{
 for(const i of [0,2]){
  const c=passage();c.prior.splice(i,1);assert.deepEqual(c.run(),c.prior);
 }
});
test('keep a real cut when direct pass skips a picture too',()=>{
 const c=passage();c.next[2].candidate=3;c.next.pop();assert.deepEqual(c.run(),c.prior);
});
test('disagreement returns the original timelines, omits only the disputed pair',async()=>{
 const {fixture:f,run}=setup(),c=passage();
 f.old.sequences=c.seq.map(s=>s.map(x=>({...x,image:{...dims}})));f.old.pairs=c.prior;
 f.fresh.forEach((clip,d)=>{clip.samples=c.fresh[d].map(x=>({...x,image:{...dims}}))});f.map=c.next;
 f.old.skipped=[true,true];f.old.windowCoverage=[[1,1,1],[1,1,1]];
 const restored=await run();assert.equal(restored.sequences,f.old.sequences);assert.deepEqual(restored.pairs,[c.prior[0],c.prior[2]]);
 assert.equal(restored.metadata[0].disputedPairs,1);assert.equal(restored.skipped,f.old.skipped);
 assert.equal(restored.windowCoverage,f.old.windowCoverage);assert.equal(f.old.pairs.length,3);
});

test('exact presentation time takes priority over an adjacent microsecond',async()=>{
 const {fixture:f,run}=setup();
 // A at 33333 now maps to the next B. The earlier A at 33332 cannot stand in.
 f.fresh[0].samples[1].timeUs=33332;
 f.fresh[0].samples[2].timeUs=33333;
 assert.equal(await run(),undefined);
});
test('rounding never conceals an ambiguous, duplicate or out-of-order picture',()=>{
 const {box}=setup();
 const rows=times=>times.map(timeUs=>({timeUs}));
 assert.equal(box.playbackIndices(rows([22]),rows([21,23])),null);
 assert.equal(box.playbackIndices(rows([21,22]),rows([21])),null);
 assert.equal(box.playbackIndices(rows([21]),rows([21,21])),null);
 assert.equal(box.playbackIndices(rows([21]),rows([22,21])),null);
 assert.deepEqual(Array.from(box.playbackIndices(rows([22,30]),rows([21,22,29]))),[1,2]);
});
