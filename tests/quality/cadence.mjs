// SPDX-License-Identifier: LGPL-2.1-or-later
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cadenceReport, cadenceRows, nativeCadence, mountCadence} from '../../lab/videobench/cadence.js';
import {reviewSteps} from '../../lab/videobench/scopes.js';

const frames = (hz, count, id=i=>i, start=0) => Array.from({length:count}, (_,i) => ({
    timeUs:start+Math.round(i*1e6/hz),
    image:{width:1,height:1,data:new Uint8ClampedArray([id(i),20,30,255])},
}));
const pair = (reference,candidate=reference) => ({reference,candidate});
const pairs = count => Array.from({length:count},(_,i)=>pair(i));
const a = frames(24,25,undefined,1500000);
const b = frames(30,31,i=>Math.floor(i*4/5),7100000);
const anchors = a.map((_,i)=>pair(i,Math.ceil(i*5/4)));
const up = {sequences:[a,b], pairs:anchors};
const report = cadenceReport(up);
assert.equal(report.clocks[0].hz,24);
assert.equal(report.clocks[1].hz,30);
assert.match(report.comparison,/Possible rate conversion · 4 A : 5 B/);
assert.equal(report.ranges.length,6);
assert.equal(report.columns.filter(c=>c.state==='repeat').length,6);
assert.equal(report.columns[1].neighbor,0);
assert.deepEqual(report.columns[1].samples,[null,1]);
assert.deepEqual(report.matched,anchors.map(p=>p.candidate));
const down = cadenceReport({sequences:[frames(30,31),a],
    pairs:anchors.map(p=>pair(p.candidate,p.reference))});
assert.match(down.comparison,/5 A : 4 B/);
assert.equal(down.columns.filter(c=>c.state==='drop').length,6);
const extra = cadenceReport({...up,sequences:[a,frames(30,31)]});
assert.equal(extra.columns.filter(c=>c.state==='insert').length,6);

const rows = cadenceRows(report,up).map(line=>line.split(','));
assert.equal(rows.length,32);
assert(rows.every(line=>line.length===rows[0].length));
const field = (i,k)=>rows[i][rows[0].indexOf(k)];
assert.equal(field(1,'a_time_us'),'1500000');
assert.equal(field(2,'b_time_us'),'7133333');
assert.equal(field(2,'a_sample'),'');
assert.equal(field(2,'pair_before'),'1');
assert.equal(field(2,'pair_after'),'2');
assert.equal(field(2,'repeat_neighbor'),'1');

// A single skip with a closed clock gap is not a frame-rate conversion.
const cut = {sequences:[frames(8,24),frames(8,23)],pairs:pairs(23).map((_,i)=>pair(i<9 ? i:i+1,i))};
const demo = cadenceReport(cut);
assert.match(demo.comparison,/Similar rates/);
assert.equal(demo.columns[9].state,'drop');
assert.deepEqual(demo.columns[9].samples,[9,null]);
assert.deepEqual(demo.ranges[0].counts,[1,0]);

// Preserve leading and trailing samples and keep unequal bilateral holes
// separate. An exact duplicate on an unanchored edge is still ambiguous.
const mixed = {sequences:[frames(30,11,()=>10),frames(30,8,()=>10)],
    pairs:[pair(1,0),pair(5,2),pair(6,3),pair(9,4)]};
const m = cadenceReport(mixed);
assert.deepEqual(m.ranges.map(r=>r.counts),[[1,0],[3,1],[2,0],[1,3]]);
assert.deepEqual(m.ranges.map(r=>r.reason),['edge','both','','edge']);
assert.deepEqual(m.columns.map(c=>c.state).filter(x=>x==='unknown').length,9);
for (const k of [0,1]) {
    assert.deepEqual(m.columns.map(c=>c.samples[k]).filter(i=>i!=null),mixed.sequences[k].map((_,i)=>i));
}
assert(m.columns.every(c=>c.state==='pair' || c.samples.includes(null)));
assert.equal(m.ranges[0].before,null);
assert.equal(m.ranges.at(-1).after,null);
const one = cadenceReport({sequences:[a,b],pairs:[pair(2,3)]});
assert(one.columns.every(c=>['pair','unknown'].includes(c.state)));

for (const override of [{seek:true}, {skipped:[true,false]}, {partial:[false,true]},
    {sequences:[a,b.map((s,i)=>i===4?{...s,interrupted:true}:s)]}]) {
    const r = cadenceReport({...up,...override});
    assert.equal(r.limited,true);
    assert.match(r.comparison,override.seek ? /Preview only/ : /Capture limited/);
    assert(r.columns.every(c=>['pair','unknown'].includes(c.state)));
}
assert.match(cadenceReport({...up,truncated:[true,true]}).comparison,/Possible rate conversion/);
const variable = b.map((s,i)=>i>=10 ? {...s,timeUs:s.timeUs+33333} : s);
const irregular = cadenceReport({...up,sequences:[a,variable]});
assert.equal(irregular.clocks[1].outliers,1);
assert.match(irregular.comparison,/Uneven spacing/);
assert(irregular.columns.every(c=>['pair','unknown'].includes(c.state)));
const speed = cadenceReport({sequences:[a,frames(30,25)], pairs:pairs(25)});
assert.match(speed.comparison,/Different pacing/);
const sparse = cadenceReport({...up,pairs:anchors.filter((_,i)=>!(i%3))});
assert.match(sparse.comparison,/Too few shared/);

const independent = {sequences:[a,b],pairs:[]};
for (const seq of [[a,b],[[],b],[a,[]]]) {
    const result = {...independent,sequences:seq};
    const c = cadenceReport(result);
    assert.equal(c.columns.length,0);
    assert.equal(c.ranges.length,0);
    assert.match(c.comparison,/Independent clocks/);
    const csv = cadenceRows(c,result);
    assert.equal(csv.length,seq[0].length+seq[1].length+1);
    assert(csv.slice(1).every(line=>line.startsWith(',solo,,,,')));
}
const decoded = seq=>({pts:seq.map(s=>s.timeUs/1000)});
assert.match(nativeCadence([decoded(a),decoded(b)]),/4 A : 5 B.*requires aligned pictures/);
assert.match(nativeCadence([decoded(a),decoded(variable)]),/irregular/);
assert.match(nativeCadence([decoded(a),{pts:[0,40,40]}]),/increasing PTS/);
assert.match(nativeCadence([decoded(a),decoded(frames(24000/1001,24))]),/within 1%/);
assert.equal(cadenceReport({sequences:[frames(60,240),frames(60,240)],pairs:[pair(0)]}).columns.length,479);

// Small DOM substitute exercises the no-canvas fallback and callback contract
// without using a browser, video files or a network.
class Element {
    children=[];
    style={setProperty(){}};
    constructor(tag) { this.tag=tag; }
    append(n) { this.children.push(n); }
    replaceChildren(...children) { this.children=children; }
    closest() { return null; }
    focus() { document.activeElement=this; }
    blur() { if (document.activeElement===this) document.activeElement=null; }
    contains(n) { return n===this || this.children.some(child=>child.contains?.(n)); }
    setAttribute(k,v) { this[k]=v; }
    getBoundingClientRect() { return {left:0,width:100}; }
    setPointerCapture() {}
    getContext() { return null; }
    querySelectorAll(key) {
        return this.children.flatMap(n=>[...(n.tag===key || n.className===key?[n]:[]),...n.querySelectorAll(key)]);
    }
}
const original = globalThis.document;
try {
    globalThis.document={createElement:tag=>new Element(tag)};
    const root = new Element('section'), seeks = [];
    const bay = {hidden:false};
    root.closest=()=>bay;
    const find = key=>root.querySelectorAll('cd-'+key)[0];
    let saved, stops=0;
    let current;
    const panel = mountCadence(root,{seek:i=>{seeks.push(i);panel.update(i);},
        isCurrent:source=>current==null || source===current,
        stop:()=>stops++,saveRows:rows=>{saved=rows;}});
    const full = seq=>({fileDecode:true,wholeMovie:true,decoded:seq.length,retained:seq.length});
    panel.show({...up,metadata:[full(a),{}]});
    const cards=root.querySelectorAll('cd-clock cd-a').concat(root.querySelectorAll('cd-clock cd-b'));
    assert.match(cards[0].children[0].textContent,/24\.000 decoded fps/);
    assert.equal(cards[0].children.length,2);
    assert.match(cards[1].children[0].textContent,/30\.000 preview samples\/s/);
    assert.match(cards[1].children[2].textContent,/See the tape label for video fps/);
    panel.show({...up,seek:true,metadata:[full(a),full(b)]});
    for (const card of root.querySelectorAll('cd-clock cd-a').concat(root.querySelectorAll('cd-clock cd-b')))
        assert.match(card.children[2].textContent,/See the tape label for video fps/);
    panel.show(up);
    const repeatSlider=find('slider');
    repeatSlider.value='1';
    repeatSlider.oninput();
    const gapClock=repeatSlider['aria-valuetext'];
    const [missingClock,presentClock]=root.querySelectorAll('cd-time');
    assert.equal(missingClock.textContent,'A · — No paired sample');
    assert.match(presentClock.textContent,/B · Preview sample 2 · Source time 7\.133333 s/);
    const [missingRail]=root.querySelectorAll('cd-rail');
    missingRail.onpointerdown({isPrimary:true,button:0,clientX:150/report.columns.length});
    assert.equal(repeatSlider.value,'1');
    assert.equal(repeatSlider['aria-valuetext'],gapClock);
    assert.match(gapClock,/Possible repeat of B #1/);
    assert.deepEqual(seeks,[]);
    assert.equal(stops,1);
    for (const [direction,pairIndex,column] of [['before',0,'0'],['after',1,'2']]) {
        const button=find(direction);
        assert.equal(button.hidden,false);
        assert.equal(button.textContent,'Nearest '+direction+' · Pair '+(pairIndex+1));
        button.onclick();
        assert.equal(seeks.pop(),pairIndex);
        assert.equal(repeatSlider.value,column);
        repeatSlider.value='1';
        repeatSlider.oninput();
    }
    stops=0;
    panel.show(cut);
    assert.equal(find('review-rate'),undefined);
    panel.update(0);
    find('next').onclick();
    assert.equal(find('slider').value,'9');
    assert.match(find('index').textContent,/Possible B skip/);
    assert.equal(stops,1);
    assert.equal(seeks.length,0);
    find('after').focus();
    find('after').onclick();
    assert.equal(seeks.at(-1),9);
    assert.equal(find('slider').value,'10');
    assert.equal(document.activeElement,find('slider'));
    assert.match(document.activeElement['aria-valuetext'],/^Pair 10\/23/);
    find('prev').onclick();
    const before=find('before');
    before.focus();
    before.onclick();
    assert.equal(seeks.at(-1),8);
    assert.equal(document.activeElement,find('slider'));
    find('save').onclick();
    assert.equal(saved.length,25);
    const oldActions=[find('prev').onclick,find('after').onclick,find('slider').oninput];
    const beforeStale=[seeks.length,stops,find('slider').value];
    const lateAction=Promise.resolve().then(oldActions[0]);
    bay.hidden=true;
    await lateAction;
    assert.deepEqual([seeks.length,stops,find('slider').value],beforeStale);
    bay.hidden=false;
    current=independent;
    for (const action of oldActions) action();
    assert.deepEqual([seeks.length,stops,find('slider').value],beforeStale);
    const staleSlider=find('slider');
    staleSlider.focus();
    panel.show(independent);
    assert.equal(document.activeElement,null);
    independent.side=1;
    panel.update(0);
    const start=seeks.length, firstSlider=find('slider');
    const home={key:'Home',preventDefault(){},stopPropagation(){}};
    staleSlider.onkeydown(home);
    firstSlider.focus();
    firstSlider.onkeydown(home);
    assert.deepEqual(seeks.slice(start),[0]);
    assert.match(firstSlider['aria-valuetext'],/B · Preview sample 1 · Source time/);
    panel.update(27);
    assert.equal(find('slider').max,'30');
    assert.match(find('time').textContent,/B · Preview sample 28 · Source time 8\.000000 s/);
    find('slider').value='4';
    find('slider').oninput();
    assert.equal(seeks.at(-1),4);
    const variant=new Element('select');
    variant.focus();
    panel.clear();
    assert.equal(document.activeElement,variant);
    panel.update(2);
    assert.equal(root.children.length,0);

    const audio={sampleRate:48000,channels:[{rms:Float32Array.of(.25)}]};
    const audioDeck={sequences:[a,[]],pairs:[],side:0,audioTracks:[null,audio]};
    const soloPanel=mountCadence(root,{seek:i=>seeks.push(i),
        cueGap:()=>assert.fail('Independent cadence has no gap to cue')});
    current=audioDeck;
    soloPanel.show(audioDeck);
    assert.match(find('slider')['aria-valuetext'],/Deck A · Sample 1\/25/);
    const beforeAudio=seeks.length;
    audioDeck.side=1;
    soloPanel.update(0);
    assert.equal(find('index').textContent,'Deck B · No preview pictures');
    assert.equal(find('slider')['aria-valuetext'],find('index').textContent);
    assert.equal(find('slider').disabled,true);
    find('slider').oninput();
    find('next').onclick();
    assert.equal(seeks.length,beforeAudio);
    audioDeck.side=0;
    soloPanel.update(1);
    assert.equal(find('slider').disabled,false);
    assert.match(find('slider')['aria-valuetext'],/A · Preview sample 2 · Source time/);
    soloPanel.show({...audioDeck,sequences:[[a[0]],[]]});
    const onlySample=find('slider');
    assert.equal(onlySample.disabled,false);
    onlySample.onkeydown(home);
    assert.deepEqual(seeks.slice(beforeAudio),[0]);
    soloPanel.show({...audioDeck,sequences:[[],[]]});
    assert.equal(find('index').textContent,'No preview pictures for cadence.');
    assert.equal(find('slider'),undefined);
    current=null;

    const gaps=[];
    const partial={...mixed,partial:[true,true]};
    const partialPanel=mountCadence(root,{seek:i=>seeks.push(i),inspectGap:(side,n)=>{
        gaps.push([side,n]);
        partialPanel.gap(side,n);
    }});
    partialPanel.show(partial);
    const columns=cadenceReport(partial).columns;
    const rails=root.querySelectorAll('cd-rail');
    for (const side of [0,1]) {
        const i=columns.findIndex(c=>c.pair==null && c.samples[side]!=null);
        const n=columns[i].samples[side];
        const left=24, width=67;
        for (const rail of rails) rail.getBoundingClientRect=()=>({left,width});
        const event={isPrimary:true,button:0,clientX:left+width*(i+.5)/columns.length};
        rails[1-side].onpointerdown(event);
        assert.equal(gaps.length,side);
        rails[side].onpointerdown(event);
        assert.deepEqual(gaps.at(-1),[side,n]);
        const seconds=(partial.sequences[side][n].timeUs/1e6).toFixed(6);
        assert(find('slider')['aria-valuetext'].includes('Preview sample '+(n+1)+' · Source time '+seconds+' s'));
    }

    const shortB={sequences:[frames(25,3),frames(25,2)],pairs:pairs(2)};
    partialPanel.show(shortB);
    const beforeTail=seeks.length;
    const tailSlider=find('slider');
    tailSlider.value=tailSlider.max;
    tailSlider.oninput();
    assert.deepEqual(gaps.at(-1),[0,2]);
    assert.equal(find('after').hidden,true);
    assert.equal(find('before').hidden,false);
    find('after').onclick();
    assert.equal(seeks.length,beforeTail);
    find('before').onclick();
    assert.deepEqual(seeks.slice(beforeTail),[1]);

    // Review is optional. An independent deck never asks for a plan.
    let plan=null, asked, runs=0;
    const review = mountCadence(root,{seek:i=>seeks.push(i),saveRows:rows=>{saved=rows;},
        reviewRate:result=>{asked=result;return plan;}});
    review.show(independent);
    assert.equal(asked,undefined);
    review.show(up);
    assert.equal(asked,up);
    assert.equal(find('review-rate'),undefined);
    assert.equal(find('rate-review'),undefined);
    plan={reason:'Choose a shorter excerpt.'};
    review.show(cut);
    assert.equal(find('review-rate'),undefined);
    assert.equal(find('rate-review').querySelectorAll('cd-warning')[0].textContent,plan.reason);
    assert.equal(find('rate-deck'),undefined);

    // Reversing 24→30 flips the reused IDs. None of these extra links enter
    // the original gap navigation, accepted pairs or exported sample rows.
    const links=b.map((_,i)=>pair(Math.floor(i*4/5),i));
    const flip=p=>pair(p.candidate,p.reference);
    for (const reverse of [false,true]) {
        const result=reverse ? {sequences:[b,a],pairs:anchors.map(flip)} : up;
        const originalRows=cadenceRows(cadenceReport(result),result);
        const originalPairs=result.pairs.map(p=>({...p}));
        plan={run:async()=>{runs++;return {links:reverse ? links.map(flip) : links};}};
        review.show(result);
        assert.equal(runs,Number(reverse));
        assert.equal(find('rate-review'),undefined);
        const button=find('review-rate');
        assert.equal(button.textContent,'Review repeats');
        await button.onclick();
        assert.equal(find('review-rate'),undefined);
        const section=find('rate-review');
        assert.equal(section['aria-label'],'Rate map');
        assert.match(section.querySelectorAll('h3')[0].textContent,/31 links · Unscored/);
        const decks=section.querySelectorAll('cd-rate-deck').map(e=>e.textContent);
        const side=reverse?'B':'A';
        assert.equal(decks[Number(reverse)],side+' · 25 of 25 distinct samples mapped (100%) · 6 extra uses · 0 unmapped');
        assert.match(decks[1-Number(reverse)],/31 of 31 distinct samples mapped \(100%\) · 0 extra uses · 0 unmapped/);
        assert.equal(section.querySelectorAll('summary')[0].textContent,'Reused samples (6)');
        assert.equal(find('rate-ids').textContent,[1,5,9,13,17,21].map(i=>side+' #'+i+' × 2').join(', '));
        assert.match(find('rate-note').textContent,/gaps and measurements unchanged.*cannot prove frame loss or interpolation/);
        find('next').onclick();
        assert.match(find('index').textContent,/Gap 1\/6/);
        find('save').onclick();
        assert.deepEqual(saved,originalRows);
        assert.deepEqual(result.pairs,originalPairs);
        assert(!('rateReview' in result));
    }

    // A failed attempt leaves a retry button. A sample used three times
    // contributes two extra uses and counts only once towards coverage.
    let fail=true;
    plan={run:async()=>{
        if (fail) { fail=false; throw Error('worker failed'); }
        return {links:[pair(0,0),pair(0,1),pair(0,2)]};
    }};
    review.show(up);
    await find('review-rate').onclick();
    assert.equal(find('review-rate').disabled,false);
    assert.match(find('rate-status').textContent,/Try again/);
    await find('review-rate').onclick();
    assert.equal(find('rate-ids').textContent,'A #1 × 3');
    assert.match(find('rate-deck').textContent,/1 of 25 .*\(4%\) · 2 extra uses · 24 unmapped/);
    plan={run:async()=>({links:[pair(0,b.length)]})};
    review.show(up);
    await find('review-rate').onclick();
    assert.equal(find('rate-review'),undefined);
    assert.equal(find('review-rate').disabled,false);
    plan={run:async()=>({links:[]})};
    review.show(cut);
    await find('review-rate').onclick();
    assert.match(find('rate-deck').textContent,/0 of 24 .*0 extra uses · 24 unmapped/);
    assert.equal(find('rate-review').querySelectorAll('details').length,0);
    plan={run:async()=>({reason:'No rate map in this build.'})};
    review.show(cut);
    await find('review-rate').onclick();
    assert.equal(find('rate-review').querySelectorAll('cd-warning')[0].textContent,'No rate map in this build.');

    // Simulate workers that finish after switching comparisons and clearing.
    const pending=[];
    plan={run:signal=>new Promise(resolve=>pending.push({resolve,signal}))};
    review.show(up);
    const detachedReview=find('review-rate');
    review.show(up);
    await detachedReview.onclick();
    assert.equal(pending.length,0);
    const startReview=find('review-rate').onclick;
    bay.hidden=true;
    await startReview();
    assert.equal(pending.length,0);
    bay.hidden=false;
    const first=startReview();
    assert.equal(find('review-rate').disabled,true);
    assert.match(find('rate-status').textContent,/Checking/);
    await find('review-rate').onclick();
    assert.equal(pending.length,1);
    review.show(cut);
    assert(pending[0].signal.aborted);
    const second=find('review-rate').onclick();
    pending[0].resolve({links});
    await first;
    assert.equal(find('rate-review'),undefined);
    assert.equal(find('review-rate').disabled,true);
    review.clear();
    assert(pending[1].signal.aborted);
    pending[1].resolve({links:[]});
    await second;
    assert.equal(root.children.length,0);
} finally {
    if (original===undefined) delete globalThis.document;
    else globalThis.document=original;
}

// Use the monitor and report handlers with the same generated gap ranges.
const bench=readFileSync(new URL('../../lab/videobench/bench.js',import.meta.url),'utf8');
const handler=name=>bench.match(new RegExp('^function '+name+'\\([\\s\\S]*?^}', 'm'))[0];
const timeline={valueAsNumber:0}, moves=[];
const monitor=new Function('reviewSteps','$','player','reviewVisit','seekTime','viewer',`
    let result, review, gapStep, picturePosition=0, task=null, movie=null;
    const setReview=()=>{review=reviewSteps(result);};
    ${handler('currentCadence')}
    ${handler('cueGap')}
    ${handler('openCadenceFinding')}
    return {load(data,step){result=data;setReview();gapStep=review.steps[step];},cueGap,openCadenceFinding};
`)(reviewSteps,()=>timeline,{stop:()=>moves.push('stop')},index=>moves.push(index),
    (...args)=>{moves.push(args);return true;},{openAt:side=>moves.push(side)});
const steps=reviewSteps(mixed);
const [first,second,,last]=steps.gaps;
for (const [from,back,to] of [[first,true,last],[last,false,first],[second+1,true,first]]) {
    timeline.valueAsNumber=from+1;
    monitor.load(mixed,from);
    monitor.cueGap(back,mixed);
    assert.deepEqual(moves.splice(0),['stop',to]);
}
monitor.openCadenceFinding(mixed,0,0);
monitor.openCadenceFinding(mixed,steps.gaps.length-1,1);
assert.deepEqual(moves.splice(0),[[0,mixed.sequences[0][0].timeUs,0],0,
    [1,mixed.sequences[1][5].timeUs,5],1]);
monitor.load({...mixed},first);
monitor.cueGap(false,mixed);
monitor.openCadenceFinding(mixed,0,0);
assert.deepEqual(moves,[]);
console.log('Cadence checks passed conversions, repeated and missing samples, edge runs, timing limits, native clocks, independent decks, CSV, gap jumps, rate review and cancellation.');
