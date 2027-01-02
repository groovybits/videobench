import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mountVmaf,nativeQuality,visitPreviewPair} from '../../lab/videobench/quality.js';
import {cadenceReport,cadenceRows,mountCadence,readout} from '../../lab/videobench/cadence.js';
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
    style={setProperty(){}};
    constructor(tag) { this.tag=tag; }
    append(child) { this.children.push(child); }
    replaceChildren() { this.children=[]; }
    querySelectorAll(tag) {
        return this.children.flatMap(child=>[...(child.tag===tag ? [child] : []),...child.querySelectorAll(tag)]);
    }
    setAttribute(key,value) { this[key]=value; }
    getAttribute(key) { return this[key] ?? null; }
    removeAttribute(key) { delete this[key]; }
    addEventListener(key,fn) { this[key==='close'?'close-event':key]=fn; }
    scrollIntoView() {}
    focus() { document.activeElement=this; }
    blur() { if (document.activeElement===this) document.activeElement=document.body; }
    contains(n) { return n===this || this.children.some(child=>child.contains?.(n)); }
    get isConnected() { return true; }
    closest() { return null; }
    showModal() { this.open=true; }
    close() { this.open=false; document.activeElement=document.body; this['close-event']?.(); }
    getBoundingClientRect() { return {left:0,width:300}; }
    getContext() {
        return {drawImage(){},putImageData(){},clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){}};
    }
}
const elements=new Map(), get=id=>{
    if (!elements.has(id)) elements.set(id,new Element());
    return elements.get(id);
};
globalThis.document={getElementById:get,createElement:tag=>new Element(tag),querySelector:()=>null,body:new Element()};
globalThis.window=new Element();
get('vmaf-assume').checked=false;
const files={a:new File(['a'],'a.mp4'),b:new File(['b'],'b.mp4')};
const seeks=[];
const sequences=[[6000,35000,75000],[0,42000,50000]].map(clock=>clock.map(timeUs=>({timeUs})));
const verified=[{reference:2,candidate:1}];
const preview={sequences,pairs:verified};
assert.equal(visitPreviewPair({...preview,sequences:[sequences[0],[]]},[75000,42000],
    ()=>assert.fail('A deck without pictures must not seek')),'No current verified preview pair');
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const handler=name=>bench.match(new RegExp('^function '+name+'\\([\\s\\S]*?^}', 'm'))[0];
const gapMoves=[];
const bindGap=new Function('result','localFiles','reviewSteps','moves','trackGap',`
    const sides=['a','b'], completed={files:{...localFiles}}, task=null, movie=null;
    const sameComparison=()=>true, player={stop:()=>moves.push('stop'),view:()=>'a'};
    let review, gapStep;
    const setReview=()=>{review=reviewSteps(result);};
    const reviewVisit=i=>{
        gapStep=review.steps[i];
        moves.push(gapStep.indices);
        trackGap(...gapStep.indices.map((n,side)=>result.sequences[side][n]?.timeUs??null));
    };
    const visit=()=>{throw Error('A gap seek visited a pair');};
    ${handler('scorePreviewIssue')}
    ${handler('seekTime')}
    return ${handler('seekScoreGap')};
`);
const seekGap=bindGap(preview,files,reviewSteps,gapMoves,(a,b)=>panel.track(a,b,false));
let known=true;
let candidateShift=0;
const started=Promise.withResolvers(), finished=Promise.withResolvers();
let pauses=0;
const panel=mountVmaf({
    desktop:{postMessage({op}) {
        assert.equal(op,'vmaf');
        started.resolve();
        return finished.promise;
    }},
    selected:{a:true,b:true},localFiles:files,ready:()=>true,pause(){pauses++;},
    clockOrigin:(side,origin)=>known?origin+(side?candidateShift:0):null,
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
const scoring=panel.runAfterCompare();
await started.promise;
assert(!get('vmaf-view').open);
const pending=get('vmaf-state').textContent;
get('vmaf-inspect').onclick();
assert(get('vmaf-view').open);
assert.match(pending,/Matching and scoring/);
assert.equal(get('vmaf-state').textContent,pending);
assert.equal(get('vmaf-meter').hidden,false);
assert(get('vmaf-run').hidden);
finished.resolve({json:JSON.stringify(report)});
assert(await scoring);
assert(get('vmaf-view').open);
assert(get('vmaf-meter').hidden);
assert.equal(get('vmaf-readings').hidden,false);
assert.equal(pauses,0);
assert.deepEqual(seeks,[]);
console.log('PASS inline Inspect shows progress and opens the finished report on the active pair');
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
assert.match(status(),/Source time \(µs\) · A 75001 \/ B 41999/);
panel.track(75002,42000);
assert.match(status(),/No matching score/);
panel.track(75000,0);
assert.equal(readings()[3],'—');
panel.track(75000,42000,false);
assert.match(status(),/No score/);
panel.track(null,null,false);
assert.equal(status(),'No preview picture · No score · Source time (µs) · A — / B —');
assert.equal(canvas().getAttribute('aria-valuetext'),status());
assert.deepEqual(readings(),['—','—','—','—']);
assert.deepEqual(seeks,[]);
panel.track(35000,null);
assert.deepEqual(readings(),['—','1','—','—']);
const gapGuidance='← Nearest scored A frame 0 · → Nearest scored A frame 2';
assert.equal(status(),'Unpaired A frame 1 · No score · Source time (µs) · A 35000 / B — · '+gapGuidance);
assert.equal(canvas().getAttribute('aria-valuetext'),status());
key(canvas(),'ArrowRight');
assert.deepEqual(seeks,[[75000,42000]]);
assert.equal(readings()[3],'92.00');
const plot=find('vmaf-readings','vm-trace');
const plotClock=()=>find('vmaf-readings','vm-clock').textContent;
plot.getBoundingClientRect=()=>({left:28,width:73});
plot.onclick({clientX:64.5});
assert.deepEqual(readings(),['—','1','—','—']);
assert.equal(seeks.length,1);
assert.deepEqual(gapMoves.splice(0),['stop',[1,null]]);
assert.equal(plotClock(),'Unpaired A frame 1 · No score · Source time (µs) · A 35000 / B — · '+gapGuidance+
    ' · Report time (µs) · A 30000 / B —');
assert.equal(plot.getAttribute('aria-valuetext'),plotClock());
key(plot,'ArrowRight');
assert.deepEqual(seeks,[[75000,42000],[75000,42000]]);
assert.deepEqual(readings(),['1','2','1','92.00']);
assert.equal(plotClock(),'Preview · Source time (µs) · A 75000 / B 42000 · Report time (µs) · A 70000 / B 42000');
console.log('PASS generated VMAF graph moves from unpaired A 35000 µs to verified A 75000 / B 42000 µs');
key(plot,'ArrowLeft');
assert.equal(seeks.length,2);
assert.match(find('vmaf-readings','vm-clock').textContent,/Outside preview/);
// The preview can expose a gap picture with no matching report timestamp.
sequences[0][1].timeUs=35002;
assert.equal(seekGap(35002),null);
assert.deepEqual(gapMoves.splice(0),['stop',[1,null]]);
assert.deepEqual(readings(),['—','—','—','—']);
assert.match(plotClock(),/Preview gap · No score · Source time \(µs\) · A 35002 \/ B —/);
key(plot,'ArrowRight');
assert.deepEqual(seeks.slice(2),[[75000,42000]]);
assert.deepEqual(readings(),['1','2','1','92.00']);
assert.match(plotClock(),/Preview · Source time \(µs\) · A 75000 \/ B 42000/);
sequences[0][1].timeUs=35000;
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
candidateShift=1000;
sequences[1][1].timeUs+=candidateShift;
assert.equal(seekPicture(2),'Preview clocks changed');
assert.equal(seekPicture(1),'Preview clocks changed');
assert.deepEqual(gapMoves,[]);
assert.equal(seeks.length,beforeGraphSeek+1);
assert.equal(panel.traces()[0].seekPicture(2),null);
assert.deepEqual(seeks.at(-1),[75000,43000]);
sequences[1][1].timeUs-=candidateShift;
candidateShift=0;
panel.track(75000,42000);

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

// Make both boundary pairs available and end B at its last measured picture.
sequences[0][0].timeUs=5000;
preview.pairs=[{reference:0,candidate:0},...verified];
const afterLastMeasured=sequences[1].pop();
assert.equal(panel.traces()[0].points.at(-1).otherUs,42000);
assert.equal(visitPreviewPair(preview,[75000,75000],
    ()=>assert.fail('A time beyond B moved the preview')),'Outside preview range');
const reversedClock={
    sequences:[[5000,75000,35000],[0,42000]].map(times=>times.map(timeUs=>({timeUs}))),
    pairs:[{reference:1,candidate:1}],
};
const clockVisits=[];
const visitClock=times=>visitPreviewPair(reversedClock,times,row=>clockVisits.push(row));
assert.equal(visitClock([75000,42000]),null);
assert.equal(visitClock([74999,42000]),null);
reversedClock.sequences[0].push({timeUs:75000});
assert.equal(visitClock([75000,42000]),'No matching verified preview pair');
assert.equal(visitClock([74999,42000]),'No matching verified preview pair');
assert.deepEqual(clockVisits,[0,0]);
const endSeek=seeks.length;
assert.equal(panel.traces()[0].seekPicture(2),null);
assert.deepEqual(seeks.slice(endSeek),[[75000,42000]]);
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
sequences[1].push(afterLastMeasured);
sequences[0][0].timeUs=6000;
preview.pairs=verified;

const seekCount=seeks.length;
canvas().onclick({clientX:150});
assert.match(status(),/Unpaired A frame 1 · No score · Source time \(µs\) · A 35000 \/ B —/);
assert.deepEqual(gapMoves.splice(0),['stop',[1,null]]);
const gapStatus=status();
assert.deepEqual(readings(),['—','1','—','—']);
assert.equal(canvas().getAttribute('aria-valuenow'),'1');
get('bay-vmaf').benchactive();
assert.equal(status(),gapStatus);
assert.equal(canvas().getAttribute('aria-valuenow'),'1');
sequences[0][1].timeUs++;
plot.onclick({clientX:150});
assert.match(find('vmaf-readings','vm-clock').textContent,/No matching preview gap/);
assert.deepEqual(gapMoves,[]);
sequences[0][1].timeUs--;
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
const oldCanvas=canvas(), oldDetailClock=find('vmaf-readings','vm-clock');
const overviewReading=oldCanvas.getAttribute('aria-valuetext');
const detailReading=oldDetailClock.textContent;
const lateTap=Promise.resolve().then(()=>key(oldCanvas,'End'));
get('bay-vmaf').hidden=true;
await lateTap;
assert.equal(seeks.length,seekCount);
assert.equal(oldCanvas.getAttribute('aria-valuetext'),overviewReading);
get('bay-vmaf').hidden=false;
files.b=new File(['other'],'b.mp4');
plot.focus();
panel.changed();
assert.equal(document.activeElement,document.body);
assert.equal(canvas(),undefined);
assert.deepEqual(panel.traces(),[]);
assert.equal(panel.frameScores(75000,42000),null);
oldCanvas.onclick({clientX:0});
slider.value='0';
slider.oninput();
assert.equal(oldCanvas.getAttribute('aria-valuetext'),overviewReading);
assert.equal(oldDetailClock.textContent,detailReading);
assert.equal(seekPicture(2),'Sources changed');
assert.equal(seeks.length,seekCount);
files.b=originalB;
panel.changed();
assert.match(status(),/Scored pair · A 2 \/ B 1/);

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
const partial={...report,alignment:{...report.alignment,reference_count:5,candidate_count:3,
    times_us:[[...times[0],110000,150000],[...times[1],82000]]}};
input.files=[new File([JSON.stringify(partial)],'quality.json')];
input.onchange();
await opened;
assert.equal(feedback.dataset.state,'success');
const interval='Scored-pair interval · A frames 0–2 / B frames 0–1 · Unscored tail · A frames 3–4 / B frame 2';
for (const id of ['vmaf-readings','vmaf-overview']) {
    assert.equal(find(id,'vm-score-interval').textContent,interval);
}
assert.deepEqual(find('vmaf-readings','vm-coverage').children.map(n=>n.textContent),
    ['A · 2/5 scored · 3 unscored','B · 2/3 scored · 1 unscored']);
sequences[0].splice(1,1);
preview.pairs=[{reference:1,candidate:1}];
key(canvas(),'End');
assert.deepEqual(seeks.slice(seekCount),[[75000,42000]]);

// A short video-only preview reaches an unscored tail through Cadence.
const silentPreview={...preview,audioTracks:[null,null],
    sequences:[[...sequences[0],{timeUs:155000}],sequences[1].slice(0,2)]};
const seekSilentGap=bindGap(silentPreview,files,reviewSteps,[],(a,b)=>panel.track(a,b,false));
const cadenceHost=new Element('section');
const silentCadence=mountCadence(cadenceHost,{inspectGap(side,index){
    assert.equal(side,0);
    assert.equal(seekSilentGap(silentPreview.sequences[side][index].timeUs),null);
    silentCadence.gap(side,index);
}});
silentCadence.show(silentPreview);
const cadenceSlider=cadenceHost.children[0].children.find(n=>n.className==='cd-slider');
cadenceSlider.value=String(cadenceReport(silentPreview).columns.findIndex(col=>col.samples[0]===2));
cadenceSlider.oninput();
assert.match(cadenceSlider.getAttribute('aria-valuetext'),/A · Preview sample 3 · Source time 0\.155000 s/);
assert.match(status(),/No score · Source time \(µs\) · A 155000 \/ B —/);
const tailStatus=status();
const tailSeekCount=seeks.length;
for (const graph of [canvas(),find('vmaf-readings','vm-trace')]) {
    key(graph,'ArrowRight');
    assert.equal(graph.getAttribute('aria-valuenow'),'4');
}
assert.equal(seeks.length,tailSeekCount,'Right at the unscored tail must keep the selected picture');
assert.equal(status(),tailStatus);
key(canvas(),'ArrowLeft');
assert.deepEqual(seeks.slice(tailSeekCount),[[75000,42000]]);
assert.match(status(),/Source time \(µs\) · A 75000 \/ B 42000/);
console.log('PASS video-only cadence tail stays at A 155000 µs on Right and returns to A 75000 / B 42000 µs on Left');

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
    assert.equal(seeks.length,tailSeekCount+1);
}
for (const timeUs of [74999,75001]) {
    paired.timeUs=unpaired.timeUs=timeUs;
    assert.equal(visitPreviewPair(preview,[75000,42000],reject),'No matching verified preview pair');
}
console.log('PASS saved partial VMAF shows A frames 0–2 and unscored tail 3–4, preserving verified graph navigation');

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

// Read the saved graph while B is missing, then relink with new File objects.
elements.clear();
globalThis.window=new Element();
const remaining={a:new File(['a'],'a.mp4')};
const relinkMoves=[];
const relinkStarts=JSON.parse(savedStarts);
const relinkPreview={starts:relinkStarts,metadata:[{decoded:true},{decoded:true}],truncated:[true,true],
    sequences:sourceClocks.map((clock,side)=>clock.filter(us=>us>=relinkStarts[side?'b':'a'])
        .map(timeUs=>({timeUs}))),pairs:[{reference:1,candidate:0,mse:0}],encodeOrder:true};
const visitRelinkedPair=new Function('result','$','readout','player','vmaf',`
    let hiddenGap;
    const gapStep=null, review=null;
    const drawStrip=()=>{}, show=()=>{}, updateInstruments=()=>{}, wipe=()=>{};
    const viewer={track(){}}, tapeText={track(){}};
    ${bench.match(/^const time = sample => .*$/m)[0]}
    ${bench.match(/^const offset = .*$/m)[0]}
    ${bench.match(/^const psnr = .*$/m)[0]}
    return ${handler('visit')};
`)(relinkPreview,get,readout,{draw:(a,b)=>relinkMoves.push([a.timeUs,b.timeUs])},
    {track:(a,b)=>reloaded.track(a,b)});
let hasPreviewClock=false;
const relinkOrigin=bindClock(relinkPreview,nativeDesktop,remaining);
const autoStarted=Promise.withResolvers(), autoReply=Promise.withResolvers();
const reloaded=mountVmaf({localFiles:remaining,ready:()=>true,pause(){},
    selected:{a:true,b:true},desktop:{postMessage({op}) {
        assert.equal(op,'vmaf');
        autoStarted.resolve();
        return autoReply.promise;
    }},
    clockOrigin:(side,origin)=>hasPreviewClock ? relinkOrigin(side,origin) : null,
    seekPair:stamps=>visitPreviewPair(relinkPreview,stamps,visitRelinkedPair)});
async function importSavedReport(json=trimmedReport) {
    const feedback=get('vmaf-feedback');
    const opened=new Promise(resolve=>{feedback.scrollIntoView=()=>{
        if (['success','error'].includes(feedback.dataset.state)) resolve(feedback.dataset.state);
    };});
    const file=get('vmaf-file');
    file.files=[new File([json],'quality.json')];
    file.onchange();
    return opened;
}
reloaded.open();
const lowReport=JSON.stringify({...JSON.parse(trimmedReport),frames:[report.frames[0],
    {...report.frames[1],metrics:{...report.frames[1].metrics,neg:0,vmaf:0}}]});
assert.equal(await importSavedReport(lowReport),'success');
assert.equal(get('vmaf-state').textContent,'Report only · Missing source B');
const detachedPlot=find('vmaf-readings','vm-trace');
detachedPlot.onclick({clientX:150});
assert.match(find('vmaf-readings','vm-clock').textContent,/No score · Missing source B/);
find('vmaf-readings','vm-actions').children.find(n=>n.textContent==='Worst pair').onclick();
assert.deepEqual(readings(),['1','2','1','0.00']);
assert.match(detachedPlot.getAttribute('aria-valuetext'),/Missing source B/);
assert.equal(reloaded.summary(),null);
assert.equal(reloaded.measurements(),null);
assert.deepEqual(reloaded.traces(),[]);
remaining.b=new File(['wrong contents'],'b.mp4');
reloaded.changed();
assert.equal(await importSavedReport(lowReport),'error');
assert.deepEqual(readings(),['1','2','1','0.00']);
assert.deepEqual(relinkMoves,[]);

remaining.b=new File(['b'],'b.mp4');
reloaded.changed();
hasPreviewClock=true;
reloaded.track(5000,11000);
assert.equal(await importSavedReport(lowReport),'success');
assert.deepEqual(readings(),['1','2','1','0.00']);
assert.deepEqual(relinkMoves,[]);
find('vmaf-readings','vm-position').oninput();
assert.deepEqual(relinkMoves,[[75000,53000]]);
get('vmaf-view').close();

delete remaining.b;
reloaded.changed();
hasPreviewClock=false;
relinkMoves.length=0;
const savedOpener=new Element();
reloaded.openTapeGraph({counts:[3,2],target:[640,360],kernel:'bicubic',signal:'bt709',
    format:'yuv420p',assumed709:[false,false],source_sha256:report.source_sha256},
    {columns:['neg'],rows:[[0,0,0,80],[2,1,1,0]]},undefined,savedOpener);
assert.equal(find('vmaf-readings','vm-score-interval').textContent,
    'Scored-pair interval · A frames 0–2 / B frames 0–1');
const savedPlot=find('vmaf-readings','vm-trace');
const savedClock=find('vmaf-readings','vm-clock');
const action=find('vmaf-readings','vm-actions').children.find(n=>n.className?.includes('vm-picture'));
key(savedPlot,'End');
assert.deepEqual(readings(),['1','2','1','0.00']);
assert.equal(action.disabled,true);
assert.match(savedClock.textContent,/Missing source B/);
assert.equal(action.getAttribute('aria-describedby'),savedClock.id);
action.onclick();

remaining.b=new File(['wrong contents'],'b.mp4');
reloaded.changed();
assert.equal(action.disabled,true);
assert.match(savedClock.textContent,/Relink and verify both source files/);
assert.equal(await importSavedReport(),'error');
assert.match(get('vmaf-state').textContent,/Report does not match deck B/);
assert.equal(action.disabled,true);
action.onclick();
assert.deepEqual(relinkMoves,[]);

remaining.b=new File(['b'],'b.mp4');
reloaded.changed();
assert.equal(action.disabled,true);
const checking=importSavedReport(lowReport);
assert.equal(action.disabled,true);
assert.equal(await checking,'success');
assert.equal(action.disabled,true);
assert.match(savedClock.textContent,/No current verified preview pair/);
savedPlot.onclick({clientX:150});
assert.deepEqual(readings(),['—','1','—','—']);
assert.match(savedClock.textContent,/No score · No current verified preview pair/);
hasPreviewClock=true;
reloaded.track(5000,11000);
reloaded.recall();
assert.equal(action.disabled,true);
assert.match(savedPlot.getAttribute('aria-valuetext'),/No score · Saved graph has no preview time for this frame/);
action.onclick();
key(savedPlot,'ArrowRight');
assert.equal(action.disabled,false);
assert.strictEqual(find('vmaf-readings','vm-trace'),savedPlot);
assert.deepEqual(readings(),['1','2','1','0.00']);
assert.deepEqual(relinkMoves,[]);
relinkPreview.sequences[1][0].timeUs=53001;
action.onclick();
assert.deepEqual(relinkMoves,[[75000,53001]]);
assert.equal(get('clock-a').textContent,'A 2 · 0.075 s');
assert.equal(get('clock-b').textContent,'B 1 · 0.053 s');
assert.equal(savedClock.textContent,'Picture opened · Source time (µs) · A 75000 / B 53001');
delete remaining.b;
reloaded.changed();
assert.equal(action.disabled,true);
assert.match(savedClock.textContent,/Missing source B/);
assert.deepEqual(readings(),['1','2','1','0.00']);

// A new File identity requires verification while the saved graph is open.
remaining.b=new File(['b'],'b.mp4');
reloaded.changed();
relinkMoves.length=0;
savedPlot.focus();
key(savedPlot,'Home');
const automatic=reloaded.runAfterCompare();
await autoStarted.promise;
assert.equal(find('vmaf-readings','vm-trace'),savedPlot);
// Model Tab's native focus transfer, then use the production slider handler.
const savedSlider=find('vmaf-readings','vm-position');
savedSlider.focus();
key(savedSlider,'End');
assert.deepEqual(readings(),['1','2','1','0.00']);
assert.equal(action.disabled,true);
autoReply.resolve({json:lowReport});
assert.equal(await automatic,true);
assert.equal(find('vmaf-readings','vm-position'),savedSlider);
assert.equal(document.activeElement,savedSlider);
assert.deepEqual(readings(),['1','2','1','0.00']);
assert.equal(get('vmaf-value').textContent,'40.00');
assert.equal(get('vmaf-state').textContent,'Saved VMAF · Sources verified for picture review');
assert.equal(action.disabled,false);
assert.deepEqual(relinkMoves,[]);
action.onclick();
assert.deepEqual(relinkMoves,[[75000,53001]]);

get('vmaf-view').close();
assert.equal(document.activeElement,savedOpener);
console.log('PASS saved VMAF and deck clocks show the visited pair after independent starts and source verification');

// A failed score on one take must leave the retry free to bind another
// same-name take, even when both takes have identical picture clocks.
elements.clear();
globalThis.window=new Element();
const alternateB=new File(['alternate encode'],'b.mp4');
const inputs={a:originalA,b:originalB};
const digest=async file=>createHash('sha256').update(await file.bytes()).digest('hex');
const alternateReport={...report,source_sha256:await Promise.all([originalA,alternateB].map(digest)),
    frames:report.frames.map(frame=>({...frame,metrics:{...frame.metrics,neg:65,vmaf:65}}))};
let attempts=0;
const retryMoves=[];
const assume709=get('vmaf-assume');
assume709.checked=false;
const retryPanel=mountVmaf({localFiles:inputs,selected:{a:true,b:true},ready:()=>true,pause(){},
    desktop:{postMessage:async({op})=>{
        assert.equal(op,'vmaf');
        const scored=attempts++===0?report:alternateReport;
        return {json:JSON.stringify({...scored,engine:'videobench-mac-vmaf/2'})};
    }},
    clockOrigin:(_side,origin)=>origin,
    seekPair:stamps=>{retryMoves.push(stamps);retryPanel.track(...stamps);return null;}
});
const reviewInfo=new Function('vmaf','counter','offset','psnr',
    'return '+handler('reviewInfo'))(retryPanel,()=>'',()=>'',()=>'');
const reviewPair={sequences:[[{timeUs:75000}],[{timeUs:42000}]],pairs:[{reference:0,candidate:0}]};
const overlay=()=>reviewInfo(reviewPair,{pair:0,indices:[0,0]},'neg').lines.join(' · ');
assert(await retryPanel.runAfterCompare());
const [earlierGraph]=retryPanel.traces();
const originalEvidence=retryPanel.tapeEvidence('fixture');
assert.deepEqual(originalEvidence.source_sha256,await Promise.all([originalA,originalB].map(digest)));
assert.match(overlay(),/VMAF NEG 92\.00/);

// Force a new run on the original take and reject the returned B digest.
assume709.checked=true;
assume709.onchange();
assert.equal(await retryPanel.runAfterCompare(),false);
assert.match(get('vmaf-state').textContent,/Report does not match deck B/);
assert.deepEqual(retryPanel.traces(),[]);
assert.match(overlay(),/No linked file score/);
assert.doesNotMatch(overlay(),/VMAF/);
assert.equal(earlierGraph.seekPicture(2),'No current verified preview pair');

inputs.b=alternateB;
const variant=new Element();
variant.focus();
retryPanel.changed();
assert.equal(document.activeElement,variant);
assert.deepEqual(retryPanel.traces(),[]);
assert.doesNotMatch(overlay(),/VMAF/);
assert(await retryPanel.runAfterCompare());
assert.equal(attempts,3);
assert.deepEqual(retryPanel.tapeEvidence('fixture').source_sha256,alternateReport.source_sha256);
assert.strictEqual(inputs.a,originalA);
assert.strictEqual(inputs.b,alternateB);
assert.equal(retryPanel.traces()[0].points[2].value,65);
assert.match(overlay(),/VMAF NEG 65\.00/);
assert.doesNotMatch(overlay(),/92\.00/);
assert.equal(earlierGraph.seekPicture(2),'Sources changed');
assert.deepEqual(retryMoves,[]);
const freshGraph=canvas();
freshGraph.focus();
key(freshGraph,'Home');
assert.deepEqual(retryMoves.splice(0),[[5000,0]]);
assert.match(status(),/Preview .*NEG 65/);
key(freshGraph,'End');
assert.deepEqual(retryMoves.splice(0),[[75000,42000]]);
const savedAlternate=JSON.parse(JSON.stringify({score:retryPanel.tapeEvidence('fixture'),
    graph:retryPanel.tapeGraph(),selection:retryPanel.tapeSelection()}));
assert.deepEqual(savedAlternate.selection,{row:1,metric:'neg'});

inputs.b=originalB;
retryPanel.changed();
assert.equal(document.activeElement,document.body);
assert.deepEqual(retryPanel.tapeEvidence('fixture').source_sha256,originalEvidence.source_sha256);
assert.match(overlay(),/VMAF NEG 92\.00/);
assert.equal(earlierGraph.seekPicture(2),'Score belongs to an earlier comparison');
assert.deepEqual(retryMoves,[]);
assert.equal(retryPanel.traces()[0].seekPicture(2),null);
assert.deepEqual(retryMoves,[[75000,42000]]);
console.log('PASS failed score and retry on another B take preserve both digests and retire the old graph');

retryMoves.length=0;
retryPanel.openTapeGraph(savedAlternate.score,savedAlternate.graph,savedAlternate.selection);
const alternatePlot=find('vmaf-readings','vm-trace');
const alternateAction=find('vmaf-readings','vm-actions').children.find(n=>n.className?.includes('vm-picture'));
assert.deepEqual(readings(),['1','2','1','65.00']);
retryPanel.recall();
const historicalStatus='Saved VMAF · Relink and verify both source files';
assert.equal(get('vmaf-state').textContent,historicalStatus);
assert(await retryPanel.runAfterCompare());
assert.equal(get('vmaf-state').textContent,historicalStatus);
assert.equal(attempts,3);
assert.equal(alternateAction.disabled,true);
key(alternatePlot,'Home');
assert.deepEqual(readings(),['0','0','0','65.00']);
alternateAction.onclick();
assert.deepEqual(retryMoves,[]);
assert.deepEqual(retryPanel.traces()[0].points[2],{timeUs:75000,otherUs:42000,value:92,gap:false});
get('vmaf-view').close();
console.log('PASS restored B-take score remains historical while the active take recalls its own score');

// Reopening the report during a same-file comparison keeps keyboard review
// attached when the result switches from the edited clock to a zeroed decode.
elements.clear();
const retargetFiles={a:originalA,b:originalB};
const retargetMoves=[];
const resultAt=(origin,fileDecode)=>({
    sequences:[[origin,30000+origin,70000+origin],[0,42000]].map(clock=>clock.map(timeUs=>({timeUs}))),
    pairs:[{reference:0,candidate:0},{reference:2,candidate:1}],
    metadata:[{decoded:true,fileDecode},{decoded:true,fileDecode}]
});
let currentResult=resultAt(5000,false), comparing=false;
const sourceOrigin=new Function('read',`
    const desktop=true, isTransportPreview=()=>false, localFiles={}, sides=['a','b'];
    let result;
    return (side,origin)=>{result=read();return clockOrigin(side,origin);};
    ${handler('clockOrigin')}
`)(()=>currentResult);
const retargetPanel=mountVmaf({
    desktop:{postMessage:async()=>({json:JSON.stringify(report)})},
    localFiles:retargetFiles,selected:{a:true,b:true},ready:()=>!comparing,pause(){},
    clockOrigin:sourceOrigin,
    seekPair:stamps=>visitPreviewPair(currentResult,stamps,i=>{
        const {reference,candidate}=currentResult.pairs[i];
        const pair=[currentResult.sequences[0][reference].timeUs,currentResult.sequences[1][candidate].timeUs];
        retargetMoves.push(pair);
        retargetPanel.track(...pair);
    })
});
assert(await retargetPanel.runAfterCompare());
const [editedTrace]=retargetPanel.traces();
retargetPanel.resetInline();
comparing=true;
retargetPanel.queue(true);
get('vmaf-inspect').onclick();
assert(get('vmaf-view').open);
assert(get('vmaf-run').disabled);
const activePlot=find('vmaf-readings','vm-trace');
activePlot.focus();
key(activePlot,'Home');
assert.deepEqual(retargetMoves,[]);
currentResult=resultAt(0,true);
retargetPanel.track(70000,42000);
comparing=false;
retargetPanel.queue(false);
retargetPanel.recall();
assert.equal(document.activeElement,find('vmaf-readings','vm-trace'));
assert.deepEqual(readings(),['1','2','1','92.00']);
assert.equal(editedTrace.seekPicture(2),'Preview clocks changed');
assert.deepEqual(retargetMoves,[]);
key(document.activeElement,'Home');
assert.deepEqual(retargetMoves,[[0,0]]);
assert.match(find('vmaf-readings','vm-clock').textContent,/Preview · Source time \(µs\) · A 0 \/ B 0/);
console.log('PASS open VMAF report retains keyboard review on the same files after the preview clock resets');

// A B-only cadence gap between two scored runs, on independent source clocks.
{
    const offsets=[80000,360000];
    const times_us=[[0,40000,80000,120000],[0,40000,60000,80000,120000]];
    const stamps=times_us.map((clock,k)=>clock.map(t=>t+offsets[k]));
    const mapped=[[0,0,0],[1,1,0],[2,3,0],[3,4,0]];
    const pairs=mapped.map(([reference,candidate])=>({reference,candidate}));
    const result={pairs,sequences:stamps.map(clock=>clock.map(timeUs=>({timeUs})))};
    const localFiles={a:new File(['a'],'a.mp4'),b:new File(['b'],'b.mp4')};
    const json=JSON.stringify({...report,
        alignment:{reference_count:4,candidate_count:5,pairs:mapped,times_us},
        frames:mapped.map((_,frameNum)=>({...report.frames[0],frameNum}))});
    elements.clear();
    globalThis.window=new Element();
    const root=new Element('section'), visits=[];
    const cadence=mountCadence(root,{seek,inspectGap(side,i){
        assert.deepEqual([side,i],[1,2]);
        cadence.gap(side,i);
        quality.track(null,stamps[side][i],false);
    }});
    function seek(i) {
        const {reference,candidate}=pairs[i];
        const pair=[stamps[0][reference],stamps[1][candidate]];
        visits.push(pair);
        cadence.update(i);
        quality.track(...pair);
    }
    const quality=mountVmaf({localFiles,ready:()=>true,pause(){},clockOrigin:side=>offsets[side],
        seekPair:times=>visitPreviewPair(result,times,seek)});
    cadence.show(result);
    quality.open();
    assert.equal(await importSavedReport(json),'success');
    const slider=root.children[0].children.find(n=>n.className==='cd-slider');
    const graph=find('vmaf-readings','vm-trace');
    const coverage=find('vmaf-readings','vm-coverage');
    const caption=find('vmaf-readings','vm-selected-interval');
    const overviewCaption=find('vmaf-overview','vm-selected-interval');
    for (const [arrow,pair,interval] of [
        ['ArrowLeft',[120000,400000],'A frames 0–1 / B frames 0–1'],
        ['ArrowRight',[160000,440000],'A frames 2–3 / B frames 3–4']
    ]) {
        slider.value=String(cadenceReport(result).ranges[0].first);
        slider.oninput();
        assert.match(slider.getAttribute('aria-valuetext'),/Gap 1\/1.*B.*0\.420000 s/);
        assert.match(graph.getAttribute('aria-valuetext'),/No score.*A — \/ B 420000/);
        assert.equal(caption.hidden,true);
        assert.equal(overviewCaption.hidden,true);
        key(graph,arrow);
        assert.deepEqual(visits.at(-1),pair);
        for (const label of [caption,overviewCaption]) {
            assert.equal(label.hidden,false);
            assert.equal(label.textContent,'Selected scored interval · '+interval);
        }
        assert.deepEqual(coverage.children.map(n=>n.textContent),['A · 4/4 scored · 0 unscored','B · 4/5 scored · 1 unscored']);
    }
    assert.deepEqual(visits,[[120000,400000],[160000,440000]]);
    console.log('PASS B-only gap at 420000 µs resumes at the nearest scored pair in either direction');
}

// One second of encoder-order events. The identical A pictures at 0 and 1
// are separate inputs. Output 1 is sourced from input 2.
{
    const clocks=[60,24].map(rate=>Array.from({length:rate},(_,i)=>Math.round(i*1e6/rate)));
    const sources=clocks[1].map((_,i)=>Math.floor(i*60/24));
    const sequences=clocks.map((clock,side)=>clock.map((timeUs,i)=>({timeUs,
        image:{width:1,height:1,data:Uint8ClampedArray.of(side?sources[i]:i===1?0:i,0,0,255)}})));
    const names=['a','b'];
    const bytes=sequences.map(seq=>JSON.stringify(seq));
    const localFiles=Object.fromEntries(names.map((name,i)=>[name,new File([bytes[i]],name+'.mp4')]));
    const provenance={schema:'videobench.encode-order.v1',sources,repeated:0,dropped:36};
    const schedule={file:localFiles.a,output:localFiles.b,times:clocks,provenance};
    const metadata=sequences.map(({length})=>({fileDecode:true,wholeMovie:true,decoded:length,retained:length}));
    const previewOrder=new Function('activeSchedule','localFiles',`return ${handler('previewEncodeOrder')}`);
    const pairs=previewOrder(()=>schedule,localFiles)(schedule,sequences,metadata);
    assert.deepEqual(pairs[1],{reference:2,candidate:1});
    const result={sequences,pairs,metadata,encodeOrder:provenance};
    const json=JSON.stringify({...report,engine:'videobench-web-vmaf/2',
        source_sha256:bytes.map(data=>createHash('sha256').update(data).digest('hex')),
        alignment:{reference_count:60,candidate_count:24,pairs:pairs.map(p=>[p.reference,p.candidate]),
            times_us:clocks,provenance},frames:pairs.map((_,frameNum)=>({...report.frames[0],frameNum}))});
    elements.clear();
    globalThis.window=new Element();
    const visits=[], gapVisits=[];
    const seek=i=>{
        const {reference,candidate}=pairs[i];
        const stamps=[clocks[0][reference],clocks[1][candidate]];
        visits.push(stamps);
        cadence.update(i);
        quality.track(...stamps);
    };
    const seekGap=bindGap(result,localFiles,reviewSteps,gapVisits,(a,b)=>{
        cadence.gap(0,clocks[0].indexOf(a));
        quality.track(a,b,false);
    });
    const root=new Element('section');
    const cadence=mountCadence(root,{seek});
    const cadenceElement=cls=>root.children[0].children.find(n=>n.className==='cd-'+cls);
    const quality=mountVmaf({localFiles,ready:()=>true,pause(){},scheduleFor:()=>schedule,
        clockOrigin:bindClock(result,null,localFiles),seekGap,
        seekPair:stamps=>visitPreviewPair(result,stamps,seek)});
    cadence.show(result);
    quality.open();
    assert.equal(await importSavedReport(json),'success');
    const plot=find('vmaf-readings','vm-trace');
    plot.onclick({clientX:7.5});
    assert.deepEqual(gapVisits,['stop',[1,null]]);
    assert.match(plot.getAttribute('aria-valuetext'),/Encoder skipped A frame 1 · No score · Source time \(µs\) · A 16667 \/ B —/);
    const slider=cadenceElement('slider');
    assert.match(slider.getAttribute('aria-valuetext'),/Encoder skipped input.*A · Preview sample 2 · Source time 0\.016667 s/);
    cadenceElement('nav').children.find(n=>n.className==='cd-after').onclick();
    assert.deepEqual(visits,[[33333,41667]]);
    assert.deepEqual(readings(),['1','2','1','80.00']);
    assert.match(slider.getAttribute('aria-valuetext'),/A · Preview sample 3 · Source time 0\.033333 s.*B · Preview sample 2 · Source time 0\.041667 s/);
    plot.onclick({clientX:7.5});
    key(plot,'ArrowRight');
    assert.deepEqual(visits,[[33333,41667],[33333,41667]]);
    assert.match(plot.getAttribute('aria-valuetext'),/Source time \(µs\) · A 33333 \/ B 41667/);
    const rows=cadenceRows(cadenceReport(result),result).map(row=>row.split(','));
    assert.deepEqual(rows[2].slice(1,12),['skipped','','1','2','2','16667','16667','','','','']);
    console.log('PASS 60-to-24 encoder order: skipped A 16667 µs, then A2 33333 µs / B1 41667 µs');
}

// One selected repeat in a second of letterboxed 24-to-50 encoder events.
{
    const clocks=[24,50].map(rate=>Array.from({length:rate},(_,i)=>Math.round(i*1e6/rate)));
    const sources=clocks[1].map((_,i)=>Math.floor(i*24/50));
    const sequences=clocks.map(clock=>clock.map(timeUs=>({timeUs})));
    const bytes=clocks.map(clock=>JSON.stringify(clock));
    const [a,b]=bytes.map((data,i)=>new File([data],i+'.mp4'));
    const localFiles={a,b};
    const provenance={schema:'videobench.encode-order.v1',sources,repeated:26,dropped:0};
    const rectangle=[0,60,640,360];
    const schedule={file:a,output:b,times:clocks,provenance,rectangle};
    const metadata=sequences.map(({length})=>({fileDecode:true,wholeMovie:true,decoded:length,retained:length}));
    metadata[1].encoderRectangle=rectangle;
    const previewOrder=new Function('activeSchedule','localFiles',`return ${handler('previewEncodeOrder')}`);
    const pairs=previewOrder(()=>schedule,localFiles)(schedule,sequences,metadata);
    const result={sequences,pairs,metadata,encodeOrder:provenance};
    const json=JSON.stringify({...report,engine:'videobench-web-vmaf/2',
        source_sha256:bytes.map(data=>createHash('sha256').update(data).digest('hex')),
        working:{...report.working,sources:[[640,360],[640,480]],active_picture_b:rectangle},
        alignment:{reference_count:24,candidate_count:50,pairs:pairs.map(p=>[p.reference,p.candidate]),
            times_us:clocks,provenance},frames:pairs.map((_,frameNum)=>({...report.frames[frameNum===1?1:0],frameNum}))});
    elements.clear();
    globalThis.window=new Element();
    const visits=[];
    const seek=i=>{
        const {reference,candidate}=pairs[i];
        const stamps=[clocks[0][reference],clocks[1][candidate]];
        visits.push(stamps);
        cadence.update(i);
        quality.track(...stamps);
    };
    const root=new Element('section');
    const review=reviewSteps(result);
    const seekTime=new Function('result','review','visit','inspect',`
        const sides=['a','b'], player={stop(){},view:()=>'b'};
        let gapStep;
        const reviewVisit=i=>{gapStep=review.steps[i];inspect(gapStep.indices);};
        return ${handler('seekTime')};
    `)(result,review,seek,([left,right])=>{
        assert.deepEqual([left,right],[null,4]);
        cadence.gap(1,right);
        quality.track(null,clocks[1][right],false);
    });
    const cadence=mountCadence(root,{seek,inspectGap:(side,i)=>seekTime(side,clocks[side][i],i)});
    const quality=mountVmaf({localFiles,ready:()=>true,pause(){},scheduleFor:()=>schedule,
        clockOrigin:bindClock(result,null,localFiles),
        seekPair:stamps=>visitPreviewPair(result,stamps,seek)});
    cadence.show(result);
    quality.open();
    assert.equal(await importSavedReport(json),'success');
    const slider=root.children[0].children.find(n=>n.className==='cd-slider');
    const repeatColumn=String(cadenceReport(result).columns.findIndex(c=>c.samples[1]===4));
    slider.value=repeatColumn;
    slider.oninput();
    assert.match(slider.getAttribute('aria-valuetext'),/Encoder repeated output.*B · Preview sample 5 · Source time 0\.080000 s/);
    const plot=find('vmaf-readings','vm-trace');
    assert.match(plot.getAttribute('aria-valuetext'),/No score · Source time \(µs\) · A — \/ B 80000/);
    assert.deepEqual(visits,[]);
    key(plot,'ArrowLeft');
    assert.deepEqual(visits,[[41667,60000]]);
    assert.deepEqual(readings(),['1','1','3','92.00']);
    const area=find('vmaf-readings','vm-working vm-comparison-area');
    assert.equal(area?.textContent,'B active picture 640 × 360 at 0, 60 from the top left · Bars excluded from comparison, retained in the file.');
    assert.equal(plot.getAttribute('aria-describedby'),area.id);
    assert.equal(find('vmaf-readings','vm-position').getAttribute('aria-describedby'),area.id);
    assert.match(slider.getAttribute('aria-valuetext'),/A · Preview sample 2 · Source time 0\.041667 s.*B · Preview sample 4 · Source time 0\.060000 s/);
    slider.value=repeatColumn;
    slider.oninput();
    key(plot,'ArrowRight');
    assert.deepEqual(visits,[[41667,60000],[83333,100000]]);
    console.log('PASS letterboxed 24-to-50 B4 repeat at 80000 µs returns to the 640 × 360 active-picture score at A1 41667 / B3 60000 µs');
}

// Opt in with node tests/quality/vmaf-playhead.mjs --mixed-rate-pts.
if (process.argv.includes('--mixed-rate-pts')) {
    const folder=mkdtempSync(join(tmpdir(),'videobench-pts-'));
    const run=(bin,args)=>execFileSync(bin,args,{cwd:folder,encoding:'utf8',timeout:15000});
    try {
        const origins=[80000,360000], rates=[25,30], audioOffsets=[120000,40000];
        const dropped=[6,13];
        const retained=[[...Array(12).keys()],[...Array(15).keys()].filter(n=>!dropped.includes(n))];
        const videoTimes=retained.map((indices,side)=>indices.map(n=>Math.round(n*1e6/rates[side])));
        const clips=rates.map((rate,side)=>{
            const name=(side?'b':'a')+'.mov';
            run(process.env.VB_FFMPEG??'ffmpeg',['-v','error','-f','lavfi','-i',
                `testsrc2=size=320x240:rate=${rate}:duration=0.48`,
                '-itsoffset',String(audioOffsets[side]/1e6),'-f','lavfi','-i',
                'sine=frequency=440:sample_rate=48000:duration=0.4','-map','0:v','-map','1:a',
                '-vf',side?'select=not('+dropped.map(n=>`eq(n\\,${n})`).join('+')+')':'null','-fps_mode','vfr',
                '-c:v','mpeg4','-bf','2','-c:a','pcm_s16le','-video_track_timescale','1000000',
                '-output_ts_offset',String(origins[side]/1e6),name]);
            return {name,bytes:readFileSync(join(folder,name))};
        });
        const declared=(name,stream)=>JSON.parse(run(process.env.VB_FFPROBE??'ffprobe',[
            '-v','error','-select_streams',stream+':0','-show_frames','-show_entries','frame=pts_time',
            '-of','json',name])).frames.map(f=>Math.round(Number(f.pts_time)*1e6));
        const pts=clips.map(({name})=>declared(name,'v'));
        assert.deepEqual(pts,videoTimes.map((times,side)=>times.map(t=>t+origins[side])));
        assert.deepEqual(clips.map(({name},side)=>declared(name,'a')[0]-pts[side][0]),audioOffsets);

        const result={sequences:pts.map(clock=>clock.map(timeUs=>({timeUs}))),
            metadata:rates.map(()=>({decoded:true})),
            pairs:[{reference:0,candidate:0},{reference:10,candidate:11}]};
        const reportJSON=JSON.stringify({...report,
            source_sha256:clips.map(({bytes})=>createHash('sha256').update(bytes).digest('hex')),
            alignment:{reference_count:12,candidate_count:13,pairs:[[0,0,0],[10,11,1]],times_us:videoTimes},
            working:{...report.working,sources:[[320,240],[320,240]],target:[320,240],
                decks:origins.map(origin_us=>({origin_us}))}});
        const [a,b]=clips.map(({name,bytes})=>new File([bytes],name));
        const localFiles={a,b}, desktop={postMessage:async()=>({json:reportJSON})};
        elements.clear();
        globalThis.window=new Element();
        let visited;
        const panel=mountVmaf({desktop,localFiles,selected:{a:true,b:true},ready:()=>true,pause(){},
            clockOrigin:bindClock(result,desktop,localFiles),
            seekPair:times=>visitPreviewPair(result,times,i=>{
                const {reference,candidate}=result.pairs[i];
                visited=[pts[0][reference],pts[1][candidate]];
                panel.track(...visited);
            }),
            seekGap:timeUs=>{
                assert.equal(timeUs,pts[0][5]);
                visited=[timeUs,null];
                panel.track(...visited,false);
                return null;
            }});
        await panel.open(true);
        assert.equal(get('vmaf-feedback').dataset.state,'success',get('vmaf-state').textContent);
        const [trace]=panel.traces();
        assert.deepEqual(trace.points.map(p=>p.timeUs),pts[0]);
        assert.deepEqual(trace.points[5],{timeUs:280000,otherUs:null,value:null,gap:false});
        assert.equal(trace.points[10].otherUs,pts[1][11]);
        const plot=find('vmaf-readings','vm-trace');
        const ctx=plot.getContext('2d');
        let marker;
        ctx.fillRect=(x,y,w,h)=>{if (ctx.fillStyle==='#ffc197') marker=x+w/2;};
        plot.getContext=()=>ctx;
        const expectedMarker=us=>plot.width/pts[0].length*(pts[0].indexOf(us)+.5);
        assert.equal(trace.seekPicture(5),null);
        assert.deepEqual(visited,[280000,null]);
        assert.equal(marker,expectedMarker(visited[0]));
        assert.equal(plot.getAttribute('aria-valuenow'),'5');
        assert.match(plot.getAttribute('aria-valuetext'),/No score · Source time \(µs\) · A 280000 \/ B —/);
        key(plot,'ArrowRight');
        assert.deepEqual(visited,[480000,760000]);
        assert.equal(marker,expectedMarker(visited[0]));
        assert.equal(plot.getAttribute('aria-valuenow'),'10');
        assert.match(plot.getAttribute('aria-valuetext'),/Source time \(µs\) · A 480000 \/ B 760000/);

        const cadence=cadenceRows(cadenceReport(result),result).slice(1).map(row=>row.split(','));
        assert.deepEqual(cadence.find(row=>row[6]==='280000').slice(5,11),['6','280000','40000','','','']);
        assert.equal(cadence.find(row=>row[6]==='480000')[9],'760000');
        console.log('PASS mixed-rate video PTS: marker A 280000 µs / no B picture, then A 480000 / B 760000 µs');
    } finally {
        rmSync(folder,{recursive:true,force:true});
    }
}

// Opt in with node tests/quality/vmaf-playhead.mjs --native-offset.
if (process.argv.includes('--native-offset')) {
    const root=fileURLToPath(new URL('../../',import.meta.url));
    const folder=mkdtempSync(root+'.vmaf-offset-');
    const brew=process.arch==='arm64'?'/opt/homebrew':'/usr/local';
    const env={...process.env,
        VB_FFMPEG:process.env.VB_FFMPEG??brew+'/opt/ffmpeg/bin/ffmpeg',
        VB_FFPROBE:process.env.VB_FFPROBE??brew+'/opt/ffmpeg/bin/ffprobe',
        VB_FRAMEALIGN:process.env.VB_FRAMEALIGN??brew+'/opt/framealign/bin/framealign',
        VB_PATCHED:process.env.VB_PATCHED??brew+'/opt/ffmpeg-phalign/bin/ffmpeg-phalign',
        VB_MODEL:process.env.VB_MODEL??brew+'/opt/libvmaf/share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json'};
    const run=(bin,args)=>execFileSync(bin,args,{cwd:folder,env,encoding:'utf8',timeout:60000});
    try {
        const names=['reference.mp4','candidate.mp4'];
        for (const [side,name] of names.entries()) {
            const color='setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';
            run(env.VB_FFMPEG,['-hide_banner','-loglevel','error','-f','lavfi','-i',
                'testsrc2=size=640x360:rate=25:duration=1.28',
                '-vf',(side?'trim=start_frame=4,setpts=PTS-STARTPTS,':'')+color,
                '-c:v','libx264','-threads','1','-crf',side?'24':'16','-pix_fmt','yuv420p',
                '-movflags','+write_colr',
                '-output_ts_offset',side?'0.36':'0.08',name]);
        }
        writeFileSync(folder+'/settings.json','{}');
        run('python3',['-B',root+'tools/scaled_vmaf.py',...names]);
        const saved=readFileSync(folder+'/quality.json');
        const clocks=names.map(name=>JSON.parse(run(env.VB_FFPROBE,['-v','error','-select_streams','v:0',
            '-show_entries','frame=best_effort_timestamp_time','-of','json',name])).frames
            .map(frame=>Math.round(Number(frame.best_effort_timestamp_time)*1e6)));
        assert.deepEqual(clocks.map(clock=>clock[0]),[80000,360000]);
        const reference=12, candidate=8;
        const cuts=[6,3];
        const sequences=clocks.map((clock,side)=>clock.slice(cuts[side]).map(timeUs=>({timeUs})));
        const result={sequences,metadata:[{decoded:true},{decoded:true}],truncated:[true,true],
            starts:{a:sequences[0][0].timeUs,b:sequences[1][0].timeUs},
            pairs:[{reference:reference-cuts[0],candidate:candidate-cuts[1]}]};
        const [a,b]=names.map(name=>new File([readFileSync(folder+'/'+name)],name));
        const localFiles={a,b};
        elements.clear();
        globalThis.window=new Element();
        const desktop={};
        let sought, visited;
        const panel=mountVmaf({desktop,localFiles,ready:()=>true,pause(){},
            clockOrigin:bindClock(result,desktop,localFiles),
            seekPair(times) {
                sought=times;
                return visitPreviewPair(result,times,i=>{
                    visited=[result.pairs[i].reference,result.pairs[i].candidate];
                    panel.track(...visited.map((position,side)=>sequences[side][position].timeUs));
                });
            }});
        panel.open();
        const done=Promise.withResolvers();
        const feedback=get('vmaf-feedback');
        feedback.scrollIntoView=()=>{if (['success','error'].includes(feedback.dataset.state)) done.resolve();};
        get('vmaf-file').files=[new File([saved],'quality.json')];
        get('vmaf-file').onchange();
        await done.promise;
        assert.equal(feedback.dataset.state,'success',get('vmaf-state').textContent);
        const [trace]=panel.traces(), point=trace.points[reference];
        assert.equal(point.timeUs,clocks[0][reference],'Graph uses A source presentation time');
        assert.equal(point.otherUs,clocks[1][candidate],'Graph uses the paired B source clock');
        assert(Number.isFinite(point.value));
        assert.equal(trace.seekPicture(reference),null);
        assert.equal(sought[0],560000,'Seek uses A source presentation time');
        assert.equal(sought[1],680000,'Seek uses the independently offset B clock');
        assert.equal(visited[1],5,'Seek lands at the paired B position in the trimmed preview');
        sought=visited=undefined;
        const plot=find('vmaf-readings','vm-trace');
        const {left,width}=plot.getBoundingClientRect();
        plot.onclick({clientX:left+width*(reference+.5)/clocks[0].length});
        assert.deepEqual(sought,[560000,680000],'Selecting the report plot seeks both source clocks');
        assert.deepEqual(visited,[6,5],'Selecting the report plot visits the same trimmed preview pair');
        assert.deepEqual(readings().slice(1,3),['12','8']);
        console.log('PASS native saved VMAF selected A PTS 560000 µs and B PTS 680000 µs at trimmed B index 5');
    } finally {
        rmSync(folder,{recursive:true,force:true});
    }
}
