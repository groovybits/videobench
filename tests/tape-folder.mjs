// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with Node 22+. Set TAPEDECK to test the local Rust CLI with synthetic files.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {measuredTapeSettings,nativeQueueFiles,tapeVmaf,verifyTapeFolder} from '../lab/videobench/result-store.js';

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
// Two saved results may have the same coverage. Match the selected identity
// on both documents and scope it to the selected track.
const first=hash('first review'), last=hash('last review'), other=hash('other review');
function pinned(change=()=>{}) {
    return files((t,r)=>{
        t.review_id=first;
        r.schema='ensomnia.review.v2';
        r.selected_review_id=first;
        r.history[0].review_id=first;
        r.history.push({variant:'VB01',parent:hash('second'),pairs:2,review_id:other},
                       {variant:'VB02',parent:hash('third'),pairs:1,review_id:last});
        change(t,r);
    });
}
const older=await verifyTapeFolder(pinned());
assert.equal(older.review.selected_review_id,first);
assert.deepEqual(older.tape.settings.preview.pairs,[[0,0],[2,1]]);
await verifyTapeFolder(pinned((t,r)=>{
    t.review_id=r.selected_review_id=last;
    t.settings.preview.pairs.pop();
}));
await verifyTapeFolder(pinned((t,r)=>{
    t.review_id=r.selected_review_id=null;
    r.history=r.history.filter(h=>h.variant!=='VB02');
    delete t.settings.preview;
}));
for(const change of [
    (t,r)=>{r.history[2].pairs=2;r.selected_review_id=last;},
    (t,r)=>{t.review_id=r.selected_review_id=other;},
    (t,r)=>{t.review_id=r.selected_review_id=hash('missing');},
    (t,r)=>{t.review_id=r.selected_review_id=null;},
    (t,r)=>{t.review_id=r.selected_review_id=last;},
    (_,r)=>r.history[1].review_id=first,
    (_,r)=>delete r.history[0].review_id,
    (_,r)=>delete r.selected_review_id,
    (_,r)=>r.schema='ensomnia.review.v1',
    t=>delete t.review_id,
]) await assert.rejects(verifyTapeFolder(pinned(change)),Error);
console.log('PASS selected history, equal-count swap, missing, duplicate and cross-track review IDs');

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

const hashes=[hash('master'),hash('chosen')];
const score={
    schema:'videobench.vmaf.v1',scope:'full-files',engine:'videobench-web-vmaf/2',
    version:'3.2.1',player:'0.5.10+26c4e9ae',source_sha256:hashes,
    models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},
    mean_milli:{neg:91734,v1:94600,legacy:95010},counts:[48,47],scored:46,target:[640,360],
    signal:'bt709',assumed709:[false,false],kernel:'bicubic',format:'yuv420p'
};
assert.equal(tapeVmaf(score,hashes),true);
assert.equal(tapeVmaf({...score,engine:'videobench-mac-vmaf/2',version:'100.10.0',player:'0.5.10',
    counts:[4096,4096],scored:4096,mean_milli:{neg:0,v1:100000,legacy:1},target:[360,640],
    signal:'hlg-code-values',kernel:'lanczos',format:'yuv444p12le'},hashes),true);
assert.equal(tapeVmaf({...score,assumed709:[true,false],target:[1080,1920],kernel:'bilinear',
    format:'yuv422p10le',player:'1.2.3+'+'a'.repeat(40)},hashes),true);
assert.equal(tapeVmaf({...score,counts:[1,1],scored:1,target:[320,180]},hashes),true);
const direct={...score,engine:'videobench-mac-vmaf/2',kernel:'identity',target:[1920,1080],assumed709:[false,false]};
assert(tapeVmaf(direct,hashes));
for (const change of [{engine:score.engine},{counts:[65,47]},{target:[1080,1920]},
    {assumed709:[true,false]},{format:'yuv420p10le'},{signal:'hlg-code-values'}])
    assert(!tapeVmaf({...direct,...change},hashes));
for (const absent of Object.keys(score)) {
    const incomplete={...score};
    delete incomplete[absent];
    assert.equal(tapeVmaf(incomplete,hashes),false,absent);
}
for (const invalid of [undefined,null,[],[hashes[0]],hashes.toReversed(),[...hashes,hashes[0]]])
    assert.equal(tapeVmaf(score,invalid),false);
for (const malformed of ['a'.repeat(63),hashes[0].toUpperCase(),[hashes[0]]]) {
    const source=[malformed,hashes[1]];
    assert.equal(tapeVmaf({...score,source_sha256:source},source),false);
}
for (const [key,values] of Object.entries({
    schema:['videobench.vmaf.v2'],scope:['preview','live','proxy'],program_id:[1],timesUs:[[1,2]],
    engine:['videobench-web-vmaf/1'],version:['3.2','3.2.1+abcdef0','1234.2.1',['3.2.1']],
    player:['1.2.3+abcdef','1.2.3+ABCDEF0','1.2.3+'+'a'.repeat(41),['1.2.3']],
    source_sha256:[hashes.toReversed(),[hashes[0],hash('other')],[hashes[0]],[...hashes,hashes[1]]],
    models:[null,{...score.models,v1:score.models.legacy},{...score.models,extra:'other'}],
    mean_milli:[{neg:0,v1:0},...[-1,100001,1.5,'1',null].map(neg=>({...score.mean_milli,neg})),
        {...score.mean_milli,extra:1}],
    counts:[[0,47],[48,47.5],[46],[48,47,49],[4097,46]],scored:[0,48,1.5,'1'],
    target:[[320,178],[318,180],[1082,1082],[180,1922],[641,360],[640,360,2],['640',360]],
    signal:['hlg','hdr'],assumed709:[[0,false],[true],[true,true,false]],kernel:['nearest'],
    format:['yuv411p','yuv420p8','yuv422p10be',['yuv420p']]
})) for (const value of values) assert.equal(tapeVmaf({...score,[key]:value},hashes),false,key);
assert.equal(tapeVmaf({...score,counts:[46,4096],target:[642,360]},hashes),false);
assert.equal(tapeVmaf({...score,signal:'hlg-code-values',assumed709:[false,true]},hashes),false);
console.log('PASS full-file VMAF evidence, exact fields, source order, bounds, pixel budget and HLG assumptions');

// The receipt is recomputed for each mutation. A self-consistent receipt
// must still fail if the score is detached from the pair or its review.
const measured=pinned((t,r)=>{
    t.settings.vmaf=score;
    t.settings.preview.pairs=[];
    r.history[0].pairs=0;
});
const reopened=await verifyTapeFolder(measured.toReversed());
assert.equal(reopened.tape.settings.preview.pairs.length,0);
assert.deepEqual(reopened.tape.settings.vmaf,score);
const settings=reopened.tape.settings;
assert.equal(measuredTapeSettings(settings,hashes),true);
assert.equal(measuredTapeSettings(result.tape.settings,hashes),true);
// A full-file chart uses file IDs. The preview here has no matches and
// cannot supply missing points. The graph deliberately skips reference 15.
const graph={schema:'videobench.vmaf-graph.v1',
    columns:['neg','v1','legacy','psnr_y','psnr_cb','psnr_cr','float_ssim',
        'cambi_full_reference','cambi_source','cambi','integer_adm2','integer_motion3'],
    rows:Array.from({length:score.scored},(_,i)=>
        [i+Number(i>=15),i,2,91.734,94.6,95.01,40,42,43,.96,0,1,1,.98,.6])};
const scoredGraph={...settings,vmaf_graph:graph};
assert(measuredTapeSettings(scoredGraph,hashes));
const withGraph=await verifyTapeFolder(pinned(t=>Object.assign(t.settings,{vmaf:score,vmaf_graph:graph})));
assert.deepEqual(withGraph.tape.settings.vmaf_graph,graph);
const withPosition={...scoredGraph,preview:result.tape.settings.preview};
const selection={previewPair:1,quality:{row:15,metric:'integer_motion3'}};
for (const pick of [selection,{previewPair:0},{quality:{row:0,metric:'neg'}}])
    assert(measuredTapeSettings({...withPosition,selection:pick},hashes));
const gapSelection={gapStep:1,quality:selection.quality};
const gapTape=await verifyTapeFolder(pinned(t=>Object.assign(t.settings,{vmaf:score,vmaf_graph:graph,selection:gapSelection})));
assert.deepEqual(gapTape.tape.settings.selection,gapSelection);
assert(!measuredTapeSettings({...withPosition,selection:{...gapSelection,previewPair:0}},hashes));
assert(!measuredTapeSettings({...withPosition,selection:{...gapSelection,gapStep:2}},hashes));
assert(measuredTapeSettings({...scoredGraph,selection:gapSelection},hashes),'A captured preview can consist entirely of gaps');
assert(!measuredTapeSettings({...scoredGraph,preview:null,selection:gapSelection},hashes));
const retained=await verifyTapeFolder(pinned(t=>Object.assign(t.settings,{vmaf:score,vmaf_graph:graph,selection})));
assert.deepEqual(retained.tape.settings.selection,selection);
for (const pick of [null,{},[],{previewPair:2},{previewPair:1.5},{previewPair:-1},{previewPair:true},
    {previewPair:null},{...selection,url:'extra'},{quality:null},{quality:{}},{quality:{row:0}},
    {quality:{row:1,metric:'missing'}},{quality:{row:0,metric:'neg',label:'extra'}},
    {quality:{row:1.2,metric:'v1'}},{quality:{row:score.scored,metric:'v1'}}])
    assert(!measuredTapeSettings({...withPosition,selection:pick},hashes),JSON.stringify(pick));
assert(!measuredTapeSettings({...scoredGraph,selection},hashes),'No preview pairs');
assert(!measuredTapeSettings({...settings,selection:{quality:selection.quality}},hashes),'Missing graph');
assert(measuredTapeSettings({...scoredGraph,preview:null,selection:{quality:selection.quality}},hashes));
console.log('PASS independent preview and graph positions, sparse rows, metric keys and missing selections');
const channel=[[-.2,.4,.13],[0,0,0]];
const deck={sampleRate:48000,frames:48000,binFrames:24000,channels:[channel]};
const audio={decks:[deck,{...deck,channels:[channel,channel]}],driftUs:[0,null,-2300]};
const stereo=await verifyTapeFolder(pinned(t=>t.settings.audio=audio));
assert.deepEqual(stereo.tape.settings.audio,audio);
const acceptsAudio=(a,p=withPosition.preview)=>measuredTapeSettings({...withPosition,preview:p,audio:a},hashes);
assert(acceptsAudio(audio));
assert(acceptsAudio({decks:[null,deck],driftUs:[]}));
for (const invalid of [null,{}, {...audio,envelope:[1]}, {...audio,decks:new Array(2)},
    {...audio,decks:[deck,null]}, {decks:[null,null],driftUs:[]},
    ...[[0],[null,null],[null,2,1],[0,1,null,1,2],[1,2000001],[0,1.2],[0,'1'],new Array(2)].map(driftUs=>({...audio,driftUs})),
    ...[{sampleRate:7999},{frames:0},{binFrames:1},{syncEnvelope:[1]},
        {channels:[]},{channels:[channel,channel,channel]}, {channels:[new Array(2)]},
        ...[[0,0,.1],[1,0,.5],[-.5,.4,-1],[-17,1,1],[0,1,Infinity],[0,1],new Array(3)].map(b=>({channels:[[b,channel[0]]]}))
    ].map(extra=>({...audio,decks:[deck,{...deck,...extra}]}))]) assert(!acceptsAudio(invalid));
for (const change of [{seek:true},{partial:[false,true]},{pairs:[]}]) assert(!acceptsAudio(audio,{...withPosition.preview,...change}));
assert(!acceptsAudio(audio,null));
console.log('PASS saved audio levels, incomplete decks and discontinuous drift windows');
// The middle picture on A has no match. Keep its levels, but never carry
// hash distances or still duration across the capture gap.
const picture={side:0,metric:'luma',decks:[
    [[null,null,26000,1100,500,0,0],[null,null,10500,300,80000,0,1],[3,12,76000,900,120,0,0]],
    [[null,null,23000,2700,1100,0,0],[0,0,23000,2700,1100,40000,0]]
]};
const changed=structuredClone(picture);
changed.side=1;
changed.metric='peak';
changed.decks[1][1]=[7,42,91000,3300,50,0,0];
const reports=[{...withPosition,selection,audio,picture},
    {...withPosition,selection:{previewPair:0},audio:{...audio,driftUs:[0,3200]},picture:changed}];
for (const report of reports) {
    const opened=await verifyTapeFolder(pinned(t=>t.settings=report));
    assert.deepEqual(opened.tape.settings,report);
}
const invalidGap=structuredClone(reports[0]);
invalidGap.picture.decks[0][1][0]=4;
await assert.rejects(verifyTapeFolder(pinned(t=>t.settings=invalidGap)),/Invalid saved/);
for (const mutate of [
    p=>p.metric='unknown', p=>p.side=2, p=>p.decks[0].splice(1,1),
    p=>p.decks[1][1][5]=40001, p=>p.decks[1][0][6]=2
]) {
    const bad=structuredClone(reports[0]);
    mutate(bad.picture);
    assert(!measuredTapeSettings(bad,hashes));
}
console.log('PASS both picture clocks, unpaired samples, metric and gap validation');

if (process.env.TAPEDECK) {
    const {execFileSync}=await import('node:child_process');
    const fs=await import('node:fs'), {join}=await import('node:path'), {tmpdir}=await import('node:os');
    const dir=fs.mkdtempSync(join(tmpdir(),'tape-graphs-'));
    const file=name=>join(dir,name);
    const cli=(cmd,...args)=>JSON.parse(execFileSync(process.env.TAPEDECK,
        [cmd,file('library'),...args],{stdio:'pipe'}));
    try {
        fs.writeFileSync(file('master.mp4'),'master');
        fs.writeFileSync(file('chosen.mov'),'chosen');
        let {id}=cli('add','Saved graphs',file('master.mp4'),file('chosen.mov'));
        cli('open',id,'VB01',file('pair'));
        const path=file('pair/Tape.json'), pair=JSON.parse(fs.readFileSync(path));
        function record(settings) {
            fs.writeFileSync(path,JSON.stringify({...pair,settings}));
            return cli('record',id,'VB01',file('pair')).id;
        }
        assert.throws(()=>record(invalidGap),/Choose a measured VideoBench/);
        for (const report of reports) id=record(report);
        const reviews=cli('reviews',id,'VB01');
        assert.equal(reviews.length,2);
        assert.notEqual(reviews[0].review_id,reviews[1].review_id);
        for (const [i,{review_id}] of reviews.entries()) {
            const out=file('revision'+i);
            cli('open',id,'VB01',out,'--review',review_id);
            const opened=await verifyTapeFolder(fs.readdirSync(out).map(name=>selected(name,fs.readFileSync(join(out,name)))));
            assert.equal(opened.review.selected_review_id,review_id);
            assert.deepEqual(opened.tape.settings,reports[i]);
        }
        console.log('PASS Rust CLI opens both revisions with their own picture samples, selected metric and audio');
    } finally {
        fs.rmSync(dir,{recursive:true,force:true});
    }
}

const readings=[[0,0],[64,65025]];
const vote={type:'detail',score:4,pair:2};
const ratings=[vote,{type:'sync',score:1,pair:null}];
assert(measuredTapeSettings({...withPosition,readings,ratings},hashes));
assert(measuredTapeSettings({...result.tape.settings,readings},hashes));
assert(measuredTapeSettings({...result.tape.settings,ratings},hashes));
for (const invalid of [null,[],[vote,...Array(128).fill(vote)],new Array(2),[null],[{}],
    [{...vote,pair:0}],[{...vote,pair:3}],[{...vote,pair:false}],[{...vote,type:'notes'}],
    [{...vote,score:6}],[{...vote,score:'5'}],[{...vote,name:'extra'}],[{type:'detail',score:1}]])
    assert(!measuredTapeSettings({...withPosition,ratings:invalid},hashes));
for (const invalid of [null,[],new Array(2),[[0,0]],[[0,0],[0,0,1]],[[.1,0],[1,0]],
    [[65,0],[1,0]],[[0,-1],[0,0]],[[1,null],[0,0]],[[1,Infinity],[0,0]],[[0,0],[0,65026]]])
    assert(!measuredTapeSettings({...withPosition,readings:invalid},hashes));
for (const extra of [{readings},{ratings}])
    assert(!measuredTapeSettings({...scoredGraph,preview:null,...extra},hashes));
console.log('PASS saved preview readings and personal ratings require a valid matching preview');
for (const mutate of [
    s=>delete s.vmaf, s=>s.vmaf_graph=null, s=>s.vmaf_graph.extra='unexpected',
    (_,g)=>g.schema='invalid', (_,g)=>g.columns[3]='vmaf', (_,g)=>g.columns.pop(),
    (_,g)=>g.columns[10]='integer_motion3', (_,g)=>g.columns.splice(10,2,'integer_aim','integer_adm2'),
    (_,g)=>g.rows.pop(), (_,g)=>delete g.rows[2], (_,g)=>delete g.rows[0][7],
    (_,g)=>g.rows[1][0]=0, (_,g)=>g.rows[2][1]=1, (_,g)=>g.rows.at(-1)[1]=47,
    (_,g)=>g.rows[0][2]=65, (_,g)=>g.rows[0][3]=91, (_,g)=>g.rows[0][4]=101,
    (_,g)=>g.rows[0][5]='95.01', (_,g)=>g.rows[0][6]=Infinity, (_,g)=>g.rows[0][7]=10001
]) {
    const sample=structuredClone(scoredGraph);
    mutate(sample,sample.vmaf_graph);
    assert.equal(measuredTapeSettings(sample,hashes),false,String(mutate));
}
console.log('PASS saved VMAF graph, sparse source IDs, model means, optional diagnostics and malformed evidence');
assert.equal(measuredTapeSettings(settings,hashes.toReversed()),false);
for (const preview of [null,undefined]) {
    const only={...settings,preview};
    assert.equal(measuredTapeSettings(only,hashes),true);
    assert.equal(measuredTapeSettings(only,hashes.toReversed()),false);
    delete only.vmaf;
    assert.equal(measuredTapeSettings(only,hashes),false);
    const scored=await verifyTapeFolder(pinned((t,r)=>{
        t.settings.preview=preview;
        t.settings.vmaf=score;
        r.history[0].pairs=0;
    }));
    assert.equal(scored.tape.settings.preview,preview);
    assert.deepEqual(scored.tape.settings.vmaf,score);
}
console.log('PASS VMAF without preview is bound to the verified pair and selected review');
for (const invalid of [
    {preview:null,vmaf:null},{preview:null,experiment:{}},{vmaf:null},{sides:['b','a']},{startMs:[-1,0]},{lengthMs:0},{run:{}},
    {experiment:{rates:[10,20],pairIndex:0,mse:1,distance:1}},
    {preview:{...settings.preview,pairs:[[3,0]]}},
    {preview:{...settings.preview,pairs:new Array(1)}},
    {preview:{...settings.preview,pairs:[,[0,0]]}},
    {preview:{...settings.preview,timesUs:[new Array(1),[0]]}},
    {preview:{...settings.preview,timesUs:[[1,1],[0]]}}
]) assert.equal(measuredTapeSettings({...settings,...invalid},hashes),false);
await assert.rejects(verifyTapeFolder(files(t=>t.settings.vmaf=score)),/VMAF/);
for (const change of [
    t=>t.settings.vmaf=null,
    t=>t.settings.vmaf={...score,source_sha256:hashes.toReversed()},
    t=>t.settings.vmaf={...score,programs:[1,2]},
    t=>t.settings.vmaf={...score,scored:0},
    t=>delete t.settings.preview,
    (t,r)=>{delete t.settings.preview;r.history=[];t.review_id=r.selected_review_id=null;},
    (t,r)=>{delete t.settings.preview;r.history=[];t.review_id=r.selected_review_id=null;t.settings.vmaf=null;},
]) await assert.rejects(verifyTapeFolder(pinned((t,r)=>{t.settings.vmaf=score;change(t,r);})),/VMAF/);
for (const [i,deck] of ['A','B'].entries()) {
    const altered=measured.slice();
    altered[i]=selected(altered[i].name,'xxxxxx');
    await assert.rejects(verifyTapeFolder(altered),new RegExp('Deck '+deck+' has changed'));
}
console.log('PASS zero preview matches with full-file scores, missing evidence, reversed sources and changed media');

// A worker's source and variant are verified, but have no saved measurements.
const recipe={schema:'videobench.sweep.v1',variants:[{preset:'fast',crf:20}],seconds:'end'};
const sweep=JSON.stringify(recipe);
const source={bytes:6,sha256:hashes[0]};
const variant={id:'VB01',bytes:6,sha256:hashes[1],codec:'h264',width:640,height:360,
    manifest_sha256:hash('manifest'),attempts:1,frames:47};
const receipt=JSON.stringify({schema:'videobench.queue-tape.v1',source,sweep_sha256:hash(sweep),variants:[variant]});
const worker={format:'groovy-tape/1',decks:[
    {side:'a',label:'master.mp4',ext:'mp4',...source},
    {side:'b',label:'VB01.mp4',ext:'mp4',bytes:6,sha256:hashes[1]}
],settings:{sides:['a','b'],startMs:[0,0],lengthMs:null}};
const queue={queue_sha256:hash(receipt),variant:'VB01',history:[],tracks:[variant],recipe};
const clips=[selected('A.mp4','master'),selected('B.mp4','chosen')];
const workerFiles=()=>[...clips,selected('Queue.json',receipt),selected('sweep.json',sweep),
    selected('Tape.json',JSON.stringify(worker))];
await verifyTapeFolder(workerFiles());
assert.deepEqual(nativeQueueFiles({...worker,queue},clips),clips);
for (const settings of [{vmaf:score},{vmaf:null},{vmaf_graph:graph},{vmaf:score,vmaf_graph:graph},{selection},{picture},{readings},{ratings}]) {
    worker.settings={sides:['a','b'],startMs:[0,0],lengthMs:null,...settings};
    await assert.rejects(verifyTapeFolder(workerFiles()),/VMAF/);
    assert.equal(nativeQueueFiles({...worker,queue},clips),null);
}
console.log('PASS worker queue rejects injected scores in browser and native handoff');
