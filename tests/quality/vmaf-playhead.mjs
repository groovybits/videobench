import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mountVmaf,nativeQuality} from '../../lab/videobench/quality.js';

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
let known=true;
const panel=mountVmaf({
    desktop:{postMessage:async()=>({json:JSON.stringify(report)})},
    selected:{a:true,b:true},localFiles:files,ready:()=>true,pause(){},
    clockOrigin:(side,origin)=>known?origin:null,
    seekTime(side,us) {
        seeks.push([side,us]);
        if (us<50000) return false;
        panel.track(us,42000);
        return true;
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
assert.deepEqual(traces[0],{name:'VMAF NEG',side:0,unit:'points',scoreKey:'neg',candidateCount:2,quality:true,points:[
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
assert.deepEqual(seeks,[[0,75000]]);
assert.equal(readings()[3],'92.00');
const plot=find('vmaf-readings','vm-trace');
plot.onclick({clientX:150});
assert.equal(readings()[3],'—');
assert.equal(seeks.length,1);
key(plot,'ArrowLeft');
assert.deepEqual(seeks.at(-1),[0,5000]);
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
assert.deepEqual(seeks.at(-1),[0,75000]);
assert.deepEqual(readings(),['1','2','1','92.00']);
assert.equal(panel.frameScores(75000,42000).candidate,1);
const seekCount=seeks.length;
plot.onclick({clientX:150});
assert.match(find('vmaf-readings','vm-clock').textContent,/Unpaired A frame 1 · No score/);
assert.equal(seeks.length,seekCount);
known=false;
assert.deepEqual(panel.traces(),[]);
assert.equal(panel.frameScores(75000,42000),null);
canvas().onclick({clientX:250});
assert.equal(seeks.length,seekCount);
known=true;
files.b=new File(['other'],'b.mp4');
assert.deepEqual(panel.traces(),[]);
assert.equal(panel.frameScores(75000,42000),null);
canvas().onclick({clientX:250});
slider.oninput();
assert.equal(seeks.length,seekCount);
console.log('PASS verified timed VMAF, gaps, tab restore, edited clocks, seeks and stale file isolation');
