// SPDX-License-Identifier: LGPL-2.1-or-later
// Run from the checkout root with Node and Swift on macOS.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import vm from 'node:vm';

const adapter=readFileSync('desktop/macos/Sources/StandaloneDeliveryPlayer.swift','utf8');
const cache=mkdtempSync('./.movie-b-');
let js;
try {
    js=execFileSync('swift',['-module-cache-path',cache,'-D','VB_LIBAV_CHECK','-'],{
    input:adapter+`
enum DeliveryEncode { enum Failure: Error { case settings } }
let input = try Data(contentsOf: URL(fileURLWithPath: "lab/videobench/bench.js"))
FileHandle.standardOutput.write(try StandaloneDeliveryPlayer.adapt(input))
`,encoding:'utf8',maxBuffer:4*1024*1024
});
} finally {
    rmSync(cache,{recursive:true});
}
execFileSync(process.execPath,['--input-type=module','--check'],{input:js});
if (process.argv.includes('--emit-runtime')) {
    writeFileSync(1,js);
    process.exit(0);
}
function part(start,end) {
    const i=js.indexOf(start), j=js.indexOf(end,i);
    assert.ok(i>=0 && j>i,start);
    return js.slice(i,j);
}
const master=new File(['sample'],'720p24.mp4',{lastModified:123});
const capabilities={deliveryFromB:true,originalFileBVersion:1};
const ctx=vm.createContext({
    master,localFiles:{b:master},selected:{b:{}},capabilities,desktop:true,
    getRoute:()=>({input:'b',output:'b'}),fromURL:{},droppedB:false,recordings:{},
    nativePrograms:{},savedB:null,transportInput:()=>false,playbackProxy:()=>false,
    staleAV1Picks:new Set(),av1HistoryHold:()=>'',av1PriorFiles:()=>[master],
    fileRoute:true,fileReview:false,fileReason:'',audioBlock:'',issue:'',check:null,
    render:{disabled:false},active:null,input:'b',dest:'b',target:'b',file:null,
    directTS:false,reviewAV1:false,unchangedPlan:()=>true,variants:[],browserAVC:{}
});
const run=source=>vm.runInContext(source,ctx);
run([
    part('function deliveryToBReason','// Separate terminal'),
    part('function folderB()','const terminalHelp'),
    part('function originalMovieB()', 'function macTransportB('),
    part('const presets=[','// Keep saved preset 15'),
    'const deliveryEditor={originalMovieReviewB,originalAV1B,originalHLSB,originalFileB};'
].join('\n'));
const button=()=>run(`(()=>{
    const toB={hidden:true},quick=null,standard=false,hls=false,ts=false,hlsFromB=false,replacing=true,dst='B';
    let reason='';
    ${part('if (fileRoute) reason=fileReason','const offerTransport=')}
    ${part('const recordLabel=playableMovieB','why.dataset.state=')}
    return toB;
})()`);
const request=()=>run(`(()=>{
    const settings=active, mpeg2=false;
    ${part('const hlsFromB=!directTS && !file && !reviewAV1','if (directTS && (!desktop')}
    if (!reviewFromB) return null;
    ${part("const request={op:directTS?'encodeTransportToB'",'const f=await desktop.postMessage(request)')}
    return request;
})()`);
for (const index of [0,3]) {
    ctx.active={container:'mp4',codec:'h264',scan:'progressive',pixel:'yuv420p',audio:'aac',
        ...run('presets['+index+'][1]')};
    capabilities.movieReviewFromBVersion=1;
    const b=button();
    assert.equal(b.hidden,false);
    assert.equal(b.disabled,false);
    assert.equal(b.textContent,'Replace B');
    assert.deepEqual(structuredClone(request()),{op:'encodeDeliveryToB',settings:ctx.active,
        source:{name:master.name,size:master.size,modified:123}});
    ctx.unchangedPlan=()=>false;
    assert.equal(request(),null);
    ctx.unchangedPlan=()=>true;
    ctx.staleAV1Picks.add(ctx.selected.b);
    assert.equal(request(),null);
    ctx.staleAV1Picks.clear();
    ctx.active.audio='ac3';
    assert.equal(request(),null);
    ctx.active.audio='aac';
    delete capabilities.movieReviewFromBVersion;
    assert.equal(run('originalFileB(active,false)'),true);
    assert.equal(button().hidden,true);
    assert.equal(request(),null);
}
console.log('PASS MP4 B playback routing and stats fallback, presets 0 and 3');
capabilities.movieReviewFromBVersion=1;
for (const [codec,profile] of [['h264','high422'],['hevc','main422-10']]) {
    ctx.active={...ctx.active,codec,profile,pixel:'yuv422p10le'};
    assert.equal(button().disabled,false);
    assert.deepEqual(structuredClone(request()),{op:'encodeDeliveryToB',settings:ctx.active,
        source:{name:master.name,size:master.size,modified:123}});
    for (const edit of [{profile:'auto'},{scan:'tff'},{audio:'pcm'}]) {
        const plan=ctx.active;
        ctx.active={...plan,...edit};
        assert.equal(request(),null);
        ctx.active=plan;
    }
}
ctx.localFiles.b=new File(['review'],'output (4-2-2 playback).mp4',{lastModified:123});
assert.equal(run('originalMovieB()'),false);
assert.equal(request(),null);
console.log('PASS native 10-bit 4:2:2 MP4 B routing, profile guards and review-source refusal');
