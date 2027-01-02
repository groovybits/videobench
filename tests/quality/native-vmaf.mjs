import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {mountVmaf,nativeQuality,nativeCSV} from '../../lab/videobench/quality.js';
const metrics={neg:81,vmaf:81,v1:80,legacy:83,cambi:1,cambi_source:.5,cambi_full_reference:.5,psnr_y:49,psnr_cb:48,psnr_cr:47,float_ssim:.97};
const fixture={
    source_sha256:['a'.repeat(64),'b'.repeat(64)],
    alignment:{reference_count:3,candidate_count:2,pairs:[[0,0,0],[2,1,1]]},
    models:{neg:'vmaf_v0.6.1neg',v1:'vmaf_v1.0.16_3d0h',legacy:'vmaf_v0.6.1'},
    frames:[{frameNum:0,metrics},{frameNum:1,metrics:{...metrics,neg:79,vmaf:79}}],
    vmaf_alias:'neg',pooled_metrics:{neg:{mean:777}}
};
const parsed=nativeQuality(JSON.stringify(fixture));
assert.equal(parsed.series[0].mean,80);
assert.equal(parsed.series[0].worst,1);
assert.equal(parsed.series.length,10);
assert(nativeCSV(parsed)[2].startsWith('1,2,1,1,79,80,83,'));
for(const breakReport of [
    t=>t.alignment.pairs.pop(),t=>t.alignment.pairs[1][0]=0,t=>t.alignment.pairs[0][1]=-1,
    t=>t.frames.splice(0,1),t=>t.alignment.reference_count=2,t=>t.alignment.candidate_count=65,
    t=>t.source_sha256[1]='0',t=>t.models.v1='wrong',t=>t.frames[1].metrics.vmaf=82,
    t=>delete t.frames[1].metrics.cambi,t=>t.frames[0].metrics.psnr_y='100'
]) {
    const t=structuredClone(fixture);breakReport(t);
    assert.throws(()=>nativeQuality(JSON.stringify(t)));
}
console.log('PASS native report, coverage, computed mean, gap indices, 11 malformed cases');

const direct=structuredClone(fixture);
direct.engine='videobench-mac-vmaf/2';
direct.working={sources:[[1920,1080],[1920,1080]],target:[1920,1080],rotation:[0,0],
    kernel:'identity',assumed709:[false,false],scoring_format:'yuv420p'};
assert.equal(nativeQuality(JSON.stringify(direct)).working.kernel,'identity');
for (const damage of [
    t=>t.engine='videobench-web-vmaf/2',t=>t.working.sources[0]=[640,360],
    t=>t.working.assumed709[1]=true,t=>t.working.rotation[1]=90,t=>t.working.signal='hlg-code-values',
    t=>t.working.diagnostic='hlg-code-values',t=>t.working.scoring_format='yuv422p',
    t=>t.alignment.candidate_count=65,t=>t.working.target=[1080,1920]
]) {
    const copy=structuredClone(direct);
    damage(copy);
    assert.throws(()=>nativeQuality(JSON.stringify(copy)));
}
console.log('PASS direct 1080p CLI profile and nine mismatched plans');

const scaled=structuredClone(fixture);
scaled.working={sources:[[640,360],[320,180]],target:[640,360],kernel:'bicubic',assumed709:[true,true]};
scaled.alignment.reference_count=scaled.alignment.candidate_count=192;
assert.equal(nativeQuality(JSON.stringify(scaled)).map.reference_count,192);
for (const damage of [
    r=>{r.working.target=[1920,1080];r.alignment.reference_count=456;}, r=>r.working.kernel='invalid',
    r=>r.working.assumed709=['false',false],r=>r.working.sources=[[320,180]],
    r=>r.working.target=[640,357],r=>r.alignment.candidate_count=4097
]) {
    const copy=structuredClone(scaled);
    damage(copy);
    assert.throws(()=>nativeQuality(JSON.stringify(copy)));
}
console.log('PASS scaled report and six malformed settings');

const long=structuredClone(scaled);
long.working.sources=[[1920,1080],[1920,1080]];
long.working.diagnostic='hlg-code-values';
long.working.assumed709=[false,false];
long.working.scaled_for_budget=true;
long.alignment.reference_count=long.alignment.candidate_count=4096;
assert.equal(nativeQuality(JSON.stringify(long)).working.diagnostic,'hlg-code-values');
long.working.scoring_format='yuv420p10le';
assert(nativeCSV(nativeQuality(JSON.stringify(long)))[1].endsWith(',hlg-base-layer-signal-only,640,360,yuv420p10le'));
assert(!nativeCSV(parsed)[0].includes('diagnostic'));
console.log('PASS longer source and bounded working picture');

const portrait=structuredClone(scaled);
Object.assign(portrait.working,{sources:[[3840,2160],[1080,1920]],rotation:[90,0],fit_hd:true,target:[1080,1920]});
assert.deepEqual(nativeQuality(JSON.stringify(portrait)).working.rotation,[90,0]);
for(const bad of [{sources:[[3842,2160],[1080,1920]]},{target:[2160,3840]},{rotation:[10,0]},
                   {rotation:[0]},{rotation:[90,'0']},{fit_hd:'yes'}]) {
  const damaged=structuredClone(portrait);
  Object.assign(damaged.working,bad);
  assert.throws(()=>nativeQuality(JSON.stringify(damaged)));
}
console.log('PASS portrait UHD report, rotation and scoring limits');

// Exercise graph controls with synthetic files and a stub native scorer.
class Element {
    children=[]; dataset={}; classList={toggle(){}};
    lastChild={}; firstElementChild={style:{}};
    append(child) { this.children.push(child); }
    replaceChildren() { this.children=[]; }
    setAttribute(key,value) { this[key]=value; }
    getAttribute(key) { return this[key] ?? null; }
    removeAttribute(key) { delete this[key]; }
    addEventListener() {}
    scrollIntoView() {}
    focus() {}
    showModal() { this.open=true; }
    close() { this.open=false; }
    getBoundingClientRect() { return {left:0,width:300}; }
    getContext() {
        return {clearRect(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},arc(){},fill(){}};
    }
}
const elements=new Map(), get=id=>{
    if (!elements.has(id)) elements.set(id,Object.assign(new Element(),{id}));
    return elements.get(id);
};
const doc=globalThis.document, win=globalThis.window;
try {
    globalThis.document={getElementById:get,createElement:()=>new Element()};
    globalThis.window=new Element();
    const localFiles={a:new File(['a'],'a.mp4'),b:new File(['b'],'b.mp4')};
    const source_sha256=['a','b'].map(s=>createHash('sha256').update(s).digest('hex'));
    const desktop={postMessage:async()=>({json:JSON.stringify({...direct,source_sha256})})};
    const panel=mountVmaf({desktop,localFiles,selected:{a:true,b:true},ready:()=>true,pause(){}});
    const find=cls=>get('vmaf-readings').children.find(el=>el.className===cls);
    const slider=()=>find('vm-position'), metric=()=>find('vm-actions').children[0];
    const close=()=>get('vmaf-close').onclick();
    assert.equal(panel.tapeSelection(),undefined);
    await panel.open(true);
    const graph=panel.tapeGraph(), evidence=panel.tapeEvidence('test');
    assert.equal(panel.tapeSelection(),undefined);
    find('vm-actions').children[1].onclick(); // Worst NEG is row 1, reference frame 2.
    assert.deepEqual(panel.tapeSelection(),{row:1,metric:'neg'});
    find('vm-models').children[1].onclick();
    assert.deepEqual(panel.tapeSelection(),{row:1,metric:'v1'});
    find('vm-trace').onclick({clientX:50});
    assert.deepEqual(panel.tapeSelection(),{row:0,metric:'v1'});
    slider().value='1';
    slider().oninput();
    metric().value=String(graph.columns.indexOf('psnr_y'));
    metric().onchange();
    close();
    const saved={row:1,metric:'psnr_y'};
    assert.deepEqual(panel.tapeSelection(),saved);
    panel.tapeSelection().row=0;
    panel.open();
    assert.match(slider()['aria-valuetext'],/^Pair 1, A 2, B 1, PSNR Y/);
    close();
    panel.openTapeGraph(evidence,graph,{row:1,metric:'legacy'});
    assert.match(slider()['aria-valuetext'],/^Pair 1, A 2, B 1, VMAF legacy/);
    slider().value='0';
    slider().oninput();
    close();
    for (const selection of [undefined,{row:2,metric:'v1'},{row:1,metric:'missing'}]) {
        panel.openTapeGraph(evidence,graph,selection);
        assert.match(slider()['aria-valuetext'],/^Pair 0, A 0, B 0, VMAF NEG/);
        close();
    }
    assert.deepEqual(panel.tapeSelection(),saved);
    assert.deepEqual(panel.tapeGraph(),graph);
    panel.open();
    await get('vmaf-run').onclick();
    assert.equal(panel.tapeSelection(),undefined);
    close();

    const hash=value=>createHash('sha256').update(value).digest('hex');
    const binding=[hash('original B'),hash('playback B')];

    async function checkPlayback({imported,suffix='',checks,file='playback B',source=binding[0],accepted}) {
        elements.clear();
        const files={a:new File(['a'],'a.mp4'),b:new File([file],`b${suffix}.mp4`)};
        const json=JSON.stringify({...direct,source_sha256:[hash('a'),source]});
        const calls=[];
        const desktop={postMessage:async({op})=>{
            calls.push(op);
            return {json,playbackChecks:checks};
        }};
        const panel=mountVmaf({desktop,localFiles:files,selected:{a:true,b:true},
            ready:()=>true,pause(){},isAV1Review:()=>!!suffix});
        panel.open();
        const state=()=>get('vmaf-feedback').dataset.state;
        if (imported) {
            get('vmaf-file').files=[new File([json],'quality.json')];
            get('vmaf-file').onchange();
            for (let attempt=0;state()==='busy' && attempt<100;attempt++) await delay(5);
        } else await get('vmaf-run').onclick();

        const label=`${imported?'import':'live'} ${files.b.name}`;
        assert.deepEqual(calls,imported?(suffix?['playbackChecks']:[]):['vmaf'],label);
        assert.equal(state(),accepted?'success':'error',label);
        assert.equal(!!panel.summary(),accepted,label);
        assert.match(get('vmaf-state').textContent,!accepted?/does not match deck B/:
            suffix?/Originals verified for scoring\. Displayed playback copy verified on B/:
                /^Both file digests match/,label);
        close();
    }

    for (const imported of [true,false]) {
        await checkPlayback({imported,source:binding[1],accepted:true});
        await checkPlayback({imported,source:binding[1],file:'changed B',accepted:false});
        for (const suffix of [' (AV1 playback)',' (4-2-2 playback)']) {
            const route={imported,suffix};
            const checks=[[],binding];
            await checkPlayback({...route,checks,accepted:true});
            await checkPlayback({...route,source:binding[1],accepted:false});
            await checkPlayback({...route,checks:[[],[binding[0]]],accepted:false});
            await checkPlayback({...route,checks:[[],[hash('stale original'),binding[1]]],accepted:false});
            await checkPlayback({...route,checks:[[],binding.slice().reverse()],accepted:false});
            await checkPlayback({...route,checks,file:'changed B',accepted:false});
        }
    }
    for (const review of ['MP4 review','H.264 segment review']) {
        for (const imported of [true,false]) {
            elements.clear();
            const files={a:new File(['a'],'a.mp4'),b:new File(['b'],'review')};
            const marked=files.b;
            const json=JSON.stringify({...direct,source_sha256:[hash('a'),hash('b')]});
            const panel=mountVmaf({desktop:{postMessage:async()=>({json})},localFiles:files,
                selected:{a:true,b:true},ready:()=>true,pause(){},
                scoreEvidence:file=>file===marked?review:null});
            panel.open();
            if (imported) {
                get('vmaf-file').files=[new File([json],'quality.json')];
                get('vmaf-file').onchange();
                for (let attempt=0;get('vmaf-feedback').dataset.state==='busy' && attempt<100;attempt++) await delay(5);
            } else await get('vmaf-run').onclick();
            assert.match(get('vmaf-state').textContent,new RegExp('Both file digests match · Scored B '+review));
            close();
            files.b=new File(['b'],'review');
            panel.open();
            assert.doesNotMatch(get('vmaf-state').textContent,/Scored B/);
            await get('vmaf-run').onclick();
            assert.match(get('vmaf-state').textContent,/^Both file digests match[.]/);
            close();
        }
    }
    console.log('PASS review evidence for live and imported scores and exact file switches');
    console.log('PASS imported and live playback bindings, ordinary files, and mismatched digests');
} finally {
    if (doc===undefined) delete globalThis.document;
    else globalThis.document=doc;
    if (win===undefined) delete globalThis.window;
    else globalThis.window=win;
}
console.log('PASS full-file graph selection, archive isolation, defaults and fresh scoring');
