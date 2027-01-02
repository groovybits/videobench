import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mountVmaf,nativeQuality,visitPreviewPair} from '../../lab/videobench/quality.js';
import {reviewSteps} from '../../lab/videobench/scopes.js';

// Different media clocks, one omitted A picture, and a leading edit on A.
const times=[[0,30000,70000],[0,42000]];
const report={
    source_sha256:['a','b'].map(s=>createHash('sha256').update(s).digest('hex')),
    alignment:{reference_count:3,candidate_count:2,pairs:[[0,0,0],[2,1,1]],times_us:times},
    models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},
    vmaf_alias:'neg',working:{sources:[[640,360],[640,360]],target:[640,360],
        kernel:'bicubic',assumed709:[false,false],decks:[{origin_us:5000},{origin_us:0}]},
    frames:[80,92].map((neg,frameNum)=>({frameNum,metrics:{neg,vmaf:neg,v1:80,legacy:83,
        cambi:1,cambi_source:.5,cambi_full_reference:.5,psnr_y:49,psnr_cb:48,psnr_cr:47,float_ssim:.97}}))
};
for (const times_us of [null,[],[times[0]],[[0,10],times[1]],[[0,9,8],times[1]],
    [times[0],[0,0]],[times[0],[-1,4]],[times[0],[0,1.5]],[times[0],[0,2**53]]]) {
    assert.throws(()=>nativeQuality(JSON.stringify({...report,alignment:{...report.alignment,times_us}})));
}

class Element {
    children=[]; dataset={}; classList={toggle(){}}; lastChild={}; firstElementChild={style:{}};
    append(child) { this.children.push(child); }
    replaceChildren() { this.children=[]; }
    setAttribute(key,value) { this[key]=value; }
    getAttribute(key) { return this[key] ?? null; }
    removeAttribute(key) { delete this[key]; }
    addEventListener(key,fn) { this[key]=fn; }
    scrollIntoView() {}
    focus() {}
    showModal() { this.open=true; }
    getBoundingClientRect() { return {left:0,width:300}; }
    getContext() {
        return {drawImage(){},clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){}};
    }
}
const elements=new Map(), get=id=>{
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
};
globalThis.document={getElementById:get,createElement:()=>new Element()};
globalThis.window=new Element();
const files={a:new File(['a'],'a.mp4'),b:new File(['b'],'b.mp4')};
const seeks=[];
const sequences=[[6000,35000,75000],[0,42000,50000]].map(clock=>clock.map(timeUs=>({timeUs})));
const verified=[{reference:2,candidate:1}];
const preview={sequences,pairs:verified};
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const handler=name=>bench.match(new RegExp('^function '+name+'\\([\\s\\S]*?^}', 'm'))[0];
const gapMoves=[];
const seekGap=new Function('result','localFiles','reviewSteps','moves',`
    const sides=['a','b'], completed={files:{...localFiles}}, task=null, movie=null;
    const sameComparison=()=>true, player={stop:()=>moves.push('stop'),view:()=>'a'};
    let review, gapStep;
    const setReview=()=>{review=reviewSteps(result);};
    const reviewVisit=i=>{gapStep=review.steps[i];moves.push(gapStep.indices);};
    const visit=()=>{throw Error('A gap seek visited a pair');};
    ${handler('scorePreviewIssue')}
    ${handler('seekTime')}
    return ${handler('seekScoreGap')};
`)(preview,files,reviewSteps,gapMoves);
let known=true;
const panel=mountVmaf({
    desktop:{postMessage:async()=>({json:JSON.stringify(report)})},
    selected:{a:true,b:true},localFiles:files,ready:()=>true,pause(){},
    clockOrigin:(side,origin)=>known?origin:null,
    seekGap,
    seekPair(times) {
        return visitPreviewPair(preview,times,i=>{
            const {reference,candidate}=preview.pairs[i];
            const pair=[sequences[0][reference].timeUs,sequences[1][candidate].timeUs];
            seeks.push(pair);
            panel.track(...pair);
        });
    }
});
const find=(id,cls)=>get(id).children.find(n=>n.className===cls);
const canvas=()=>find('vmaf-overview','vm-playhead');
const status=()=>find('vmaf-overview','vm-clock').textContent;
const readings=()=>find('vmaf-readings','vm-readout').children.map(c=>String(c.children[1].textContent));
const key=(el,key)=>el.onkeydown({key,preventDefault(){},stopPropagation(){}});
panel.track(75000,42000);
await panel.open(true);
const traces=panel.traces();
assert.equal(traces.length,10);
const {seekPicture,...trace}=traces[0];
assert.deepEqual(trace,{name:'VMAF NEG',side:0,unit:'points',scoreKey:'neg',candidateCount:2,quality:true,points:[
    {timeUs:5000,value:80,otherUs:0,gap:false},{timeUs:35000,value:null,otherUs:null,gap:false},
    {timeUs:75000,value:92,otherUs:42000,gap:false}]});
assert.equal(traces.find(t=>t.name==='PSNR Y').unit,'dB');
assert.deepEqual(readings(),['1','2','1','92.00']);
assert.match(status(),/Preview .*NEG 92/);
const matched=panel.frameScores(75000,42000);
assert.equal(matched.reference,2);
assert.equal(matched.candidate,1);
assert.equal(matched.metrics.neg,'92.00');
assert.equal(matched.metrics.float_ssim,'0.97000');
assert.equal(matched.metrics.psnr_y,'49.00');
assert.deepEqual(panel.frameScores(75001,41999),matched);
for(const stamps of [[75002,42000],[75000,0],[35000,42000],[5000,null]])
  assert.equal(panel.frameScores(...stamps),null);
panel.track(75001,41999);
assert.match(status(),/1 µs/);
panel.track(75002,42000);
assert.match(status(),/No matching score/);
panel.track(75000,0);
assert.equal(readings()[3],'—');
panel.track(75000,42000,false);
assert.match(status(),/No score/);
panel.track(35000,null);
assert.deepEqual(readings(),['—','1','—','—']);
key(canvas(),'ArrowRight');
assert.deepEqual(seeks,[[75000,42000]]);
assert.equal(readings()[3],'92.00');
const plot=find('vmaf-readings','vm-trace');
plot.onclick({clientX:150});
assert.equal(readings()[3],'—');
assert.equal(seeks.length,1);
key(plot,'ArrowLeft');
assert.equal(seeks.length,1);
assert.match(find('vmaf-readings','vm-clock').textContent,/Outside preview/);
get('bay-vmaf').hidden=true;
panel.track(5000,0);
get('bay-vmaf').hidden=false;
get('bay-vmaf').benchactive();
assert.match(status(),/Preview .*NEG 80/);
// Selecting a scored report row uses A's edited clock and lands on its
// mapped B frame, not the same-numbered frame or an adjacent gap.
const slider=find('vmaf-readings','vm-position');
slider.value='1';
slider.oninput();
assert.deepEqual(seeks.at(-1),[75000,42000]);
assert.deepEqual(readings(),['1','2','1','92.00']);
assert.equal(panel.frameScores(75000,42000).candidate,1);
const beforeGraphSeek=seeks.length;
assert.equal(seekPicture(2),null);
assert.deepEqual(seeks.slice(beforeGraphSeek),[[75000,42000]]);

assert.equal(seekPicture(1),null);
assert.deepEqual(gapMoves.splice(0),['stop',[1,null]]);
sequences[0][1].timeUs++;
assert.equal(seekPicture(1),'No matching preview gap');
sequences[0][1].timeUs--;
preview.pairs=[{reference:1,candidate:0},...verified];
assert.equal(seekPicture(1),'No matching preview gap');
preview.pairs=verified;
const originalB=files.b;
files.b=new File(['other'],'b.mp4');
assert.equal(seekPicture(1),'No current preview gap');
files.b=originalB;
assert.deepEqual(gapMoves,[]);

// Make both boundary pairs available for the graph navigation checks.
sequences[0][0].timeUs=5000;
preview.pairs=[{reference:0,candidate:0},...verified];
for (const graph of [canvas(),plot]) {
    assert.equal(graph.tabIndex,0);
    assert.equal(graph.getAttribute('role'),'slider');
    assert(graph.getAttribute('aria-label'));
    for (const width of [760,240]) {
        const left=18;
        graph.getBoundingClientRect=()=>({left,width});
        for (const [edge,arrow,offset,frame,pair] of [
            ['Home','ArrowLeft',0,'0',[5000,0]],
            ['End','ArrowRight',width,'2',[75000,42000]],
        ]) {
            const start=seeks.length;
            key(graph,edge);
            const label=graph.getAttribute('aria-valuetext');
            assert.match(label,/Preview/);
            key(graph,arrow);
            graph.onclick({clientX:left+offset,pointerType:'touch'});
            assert.deepEqual(seeks.slice(start),[pair,pair,pair]);
            assert.equal(graph.getAttribute('aria-valuenow'),frame);
            assert.equal(graph.getAttribute('aria-valuetext'),label);
        }
    }
    delete graph.getBoundingClientRect;
}
sequences[0][0].timeUs=6000;
preview.pairs=verified;

const seekCount=seeks.length;
plot.onclick({clientX:150});
assert.match(find('vmaf-readings','vm-clock').textContent,/Unpaired A frame 1 · No score/);
assert.equal(seeks.length,seekCount);
for (const [pairs,message] of [[[],/No current verified preview pair/],
    [[{reference:2,candidate:2}],/No matching verified preview pair/]]) {
  preview.pairs=pairs;
  slider.oninput();
  assert.match(find('vmaf-readings','vm-clock').textContent,message);
    assert.match(seekPicture(2),message);
  assert.equal(seeks.length,seekCount);
}
preview.pairs=verified;
const reject=()=>assert.fail('Unmapped measurement moved the preview');
assert.equal(visitPreviewPair(preview,[74998,42000],reject),'No matching verified preview pair');
assert.equal(visitPreviewPair(preview,[75002,42000],reject),'Outside preview range');
assert.equal(visitPreviewPair(preview,[75001,41999],i=>assert.equal(i,0)),null);
known=false;
assert.deepEqual(panel.traces(),[]);
assert.equal(panel.frameScores(75000,42000),null);
canvas().onclick({clientX:250});
assert.match(status(),/No current verified preview pair/);
assert.equal(seeks.length,seekCount);
known=true;
files.b=new File(['other'],'b.mp4');
assert.deepEqual(panel.traces(),[]);
assert.equal(panel.frameScores(75000,42000),null);
canvas().onclick({clientX:250});
slider.oninput();
assert.match(status(),/Sources changed/);
assert.match(find('vmaf-readings','vm-clock').textContent,/Sources changed/);
assert.equal(seekPicture(2),'Sources changed');
assert.equal(seeks.length,seekCount);

// A saved report with the same picture clocks and names must still match
// both current file digests before its rows can link to the preview.
const originalA=files.a;
for (const side of ['b','a']) {
    files.a=side==='a'?new File(['other'],'a.mp4'):originalA;
    files.b=new File([side==='b'?'other':'b'],'b.mp4');
    panel.changed();
    const rejected=new Promise(resolve=>{get('vmaf-feedback').focus=resolve;});
    const input=get('vmaf-file');
    input.files=[new File([JSON.stringify(report)],'quality.json')];
    input.onchange();
    await rejected;
    assert.match(get('vmaf-state').textContent,new RegExp('Report does not match deck '+side.toUpperCase()));
    assert(get('vmaf-readings').hidden);
    assert.deepEqual(panel.traces(),[]);
    assert.equal(panel.frameScores(75000,42000),null);
}
assert.equal(seeks.length,seekCount);

// Import the partial report with its original generated sources. The preview
// skips an earlier A sample, so the same picture has a different index.
files.a=originalA;
files.b=new File(['b'],'b.mp4');
panel.changed();
const feedback=get('vmaf-feedback');
const opened=new Promise(resolve=>{
    feedback.scrollIntoView=()=>{
        if (['success','error'].includes(feedback.dataset.state)) resolve();
    };
});
const input=get('vmaf-file');
input.files=[new File([JSON.stringify(report)],'quality.json')];
input.onchange();
await opened;
assert.equal(feedback.dataset.state,'success');
sequences[0].splice(1,1);
preview.pairs=[{reference:1,candidate:1}];
key(canvas(),'End');
assert.deepEqual(seeks.slice(seekCount),[[75000,42000]]);

// An unpaired A sample has the same clock as the paired sample, but
// a different identity. Placement in the array cannot break that tie.
const paired=sequences[0][1];
const unpaired={timeUs:paired.timeUs};
for (const [first,second] of [[paired,unpaired],[unpaired,paired]]) {
    sequences[0].splice(1,2,first,second);
    preview.pairs=[{reference:sequences[0].indexOf(paired),candidate:1}];
    key(canvas(),'End');
    assert.match(status(),/No matching verified preview pair/);
    const savedTrace=panel.traces()[0];
    assert.match(savedTrace.seekPicture(2),/No matching verified preview pair/);
    assert.equal(seeks.length,seekCount+1);
}
for (const timeUs of [74999,75001]) {
    paired.timeUs=unpaired.timeUs=timeUs;
    assert.equal(visitPreviewPair(preview,[75000,42000],reject),'No matching verified preview pair');
}
console.log('PASS verified timed VMAF, graph navigation and saved report with ambiguous sample clocks');

// Trim each deck on its own clock. The full-file pair A2/B1 becomes
// preview A1/B0. Reopening the same report must still seek that pair.
const trimmedReport=JSON.stringify({...report,working:{...report.working,
    decks:[{origin_us:5000},{origin_us:11000}]}});
const savedStarts=JSON.stringify({a:30000,b:50000});
const sourceClocks=[[5000,35000,75000],[11000,53000]];
const nativeDesktop={postMessage:async()=>({json:trimmedReport})};
const bindClock=new Function('result','desktop','localFiles',`
    const sides=['a','b'], isTransportPreview=()=>false;
    return ${handler('clockOrigin')};
`);
async function trimmedGraph(reload) {
    elements.clear();
    globalThis.window=new Element();
    const localFiles={a:new File(['a'],'a.mp4'),b:new File(['b'],'b.mp4')};
    const starts=JSON.parse(savedStarts);
    const sequences=sourceClocks.map((clock,side)=>clock
        .map((timeUs,index)=>({timeUs,index})).filter(({timeUs})=>timeUs>=starts[side?'b':'a']));
    const result={starts,sequences,metadata:[{decoded:true},{decoded:true}],truncated:[true,true],
        pairs:[{reference:1,candidate:0}]};
    let accepted;
    const panel=mountVmaf({desktop:nativeDesktop,selected:{a:true,b:true},localFiles,
        ready:()=>true,pause(){},clockOrigin:bindClock(result,nativeDesktop,localFiles),
        seekPair:times=>visitPreviewPair(result,times,i=>{
            const {reference,candidate}=result.pairs[i];
            const pair=[sequences[0][reference],sequences[1][candidate]];
            accepted=pair.map(({index,timeUs})=>[index,timeUs]);
        })});
    await panel.open(!reload);
    const feedback=get('vmaf-feedback');
    if (reload) {
        assert.deepEqual(panel.traces(),[]);
        const imported=new Promise(resolve=>{feedback.scrollIntoView=()=>{
            if (['success','error'].includes(feedback.dataset.state)) resolve();
        };});
        const file=get('vmaf-file');
        file.files=[new File([trimmedReport],'quality.json')];
        file.onchange();
        await imported;
    }
    assert.equal(feedback.dataset.state,'success',get('vmaf-state').textContent);
    const [trace]=panel.traces();
    assert.equal(trace.seekPicture(2),null);
    const {timeUs,otherUs,value}=trace.points[2];
    return {accepted,point:[timeUs,otherUs,value]};
}
const beforeReload=await trimmedGraph(false);
assert.deepEqual(beforeReload,{accepted:[[2,75000],[1,53000]],point:[75000,53000,92]});
assert.deepEqual(await trimmedGraph(true),beforeReload);
console.log('PASS graph evidence reopens on the same accepted picture with independent deck trims');
