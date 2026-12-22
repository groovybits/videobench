// SPDX-License-Identifier: LGPL-2.1-or-later
// Offline test only. Do not pass end-user files. Presentation events and
// all timing and pixel decisions are made by the browser and VideoBench.
const assert=require('node:assert/strict');
const {execFileSync:run}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {join,resolve}=require('node:path');
const root=resolve(__dirname,'../..'),ui=join(root,'tests/ui');
const {signature,identify}=require(join(ui,'picture-oracle.cjs'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const player=readFileSync(join(root,'lab/videobench/bench.js'),'utf8');
const code=hash(player);
const poll=process.argv.includes('--poll');
const rate=Number(process.argv[2]||0.5);
assert([0.25,0.5].includes(rate));
function make(path,hole) {
    run('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i','testsrc2=size=192x108:rate=16:duration=2',
        ...(hole?['-vf',"select='not(eq(n,8))'"]:[]),'-fps_mode','passthrough','-an','-c:v','libx264',
        '-threads','1','-g','16','-bf','2','-sc_threshold','0','-movflags','+faststart',path]);
    const probe=entries=>JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0',
        '-show_entries',entries,'-of','json',path]));
    const packet=probe('packet=pts_time').packets.map(t=>Math.round(t.pts_time*1e6));
    const pts=probe('frame=pts_time').frames.map(t=>Math.round(t.pts_time*1e6));
    assert.notDeepEqual(packet,pts);
    assert.deepEqual(packet.sort((a,b)=>a-b),pts);
    assert.deepEqual(pts,Array.from({length:32},(_,i)=>i*62500).filter(t=>!hole||t!==500000));
    return pts;
}
function adapter(){
    let js=player;
    const key="function capture(file, mime, side, remote, signal, expected, seek, progress, startUs = 0, rate = .5) {";
    assert.equal(js.split(key).length,2);
    // Only the generated test page observes video events. An omitted
    // delivery keeps the native presentation number and PTS on all others.
    const open=player.indexOf(key);
    const split=player.indexOf('const video = document.createElement(\'video\');',open);
    assert(split>open);
    const position=player.indexOf('\n',split);
    js=js.slice(0,position)+`
        const log=window.trace;
        const info=()=>{if (!${poll}) return [null,null];const q=video.getVideoPlaybackQuality();
            return [q.totalVideoFrames,q.droppedVideoFrames]};
        const play=video.play.bind(video);
        video.play=()=>{log.play=info();return play()};
        video.addEventListener('loadedmetadata',()=>{log.metadata=info()},{once:true});
        const request=video.requestVideoFrameCallback.bind(video);
        video.requestVideoFrameCallback=fn=>request(function report(now,meta) {
            const pts=Math.round(meta.mediaTime*1e6);
            log.events.push([pts,meta.presentedFrames,...info(),Number(video.paused)]);
            if(pts===log.block) {
                log.omitted++;
                callback=request(report);
            } else fn(now,meta);
        });`+js.slice(position);
    return js+'\nwindow.probeCapture=capture;window.deckA=()=>files.a;window.testSig='+signature.toString()+';\n';
}
require(join(ui,'browser.cjs'))(async({p,fixture,requests,done})=>{
    const base=new URL('./',p.url()).href;
    const browser=p.context().browser();
    const engine=browser.browserType().name();
    const out={engine,version:browser.version(),sha256:code,rate,poll,runs:[]};
    await p.route(base+'bench.js?*',r=>r.fulfill({body:adapter(),contentType:'text/javascript'}));
    await p.reload();await done();
    const file=fixture('test.mp4'),gap=fixture('gap.mp4');
    const clocks=new Map([[file,make(file,false)],[gap,make(gap,true)]]);
    for(const [name,source,block] of [['whole',file,null],['sourceGap',gap,null],
                                        ['middleLoss',file,500000],['lastLoss',file,1937500]]) {
        await p.setInputFiles('#a',source);
        const pts=clocks.get(source);
        const {trace,frames,warning,meta}=await p.evaluate(async({block,rate})=>{
            window.trace={block,events:[],omitted:0};
            const file=window.deckA();
            const result=await window.probeCapture(file,'video/mp4','A',false,
                new AbortController().signal,undefined,false,()=>{},0,rate);
            return {trace:window.trace,warning:result.skipped,meta:result.metadata,
                frames:result.samples.map(s=>[s.timeUs,window.testSig(s.image),s.interrupted])};
        },{block,rate});
        const {ids,ambiguous}=identify(source,frames.map(r=>r[1]),
            {webkitPlayback:engine==='webkit'&&process.platform==='darwin'});
        const times=frames.map(r=>r[0]);
        const expected=pts.filter(t=>t!==block);
        const correct=times.filter((t,i)=>t===pts[ids[i]]).length;
        const events=trace.events;
        const count=events.at(-1)[1];
        const jumps=events.filter((r,i)=>i&&r[2]!==events[i-1][2]);
        const row={name,source:pts.length,callbacks:events.length,blocked:trace.omitted,retained:times.length,
            correct,ambiguous,missing:pts.filter(t=>!times.includes(t)),
            extra:times.filter(t=>!pts.includes(t)),interrupted:frames.filter(r=>r[2]).map(r=>r[0]),
            metadata:trace.metadata[0],atPlay:trace.play[0],first:events[0],last:events.at(-1),
            changes:jumps,total:meta.presented,presented:count,drops:meta.dropped,misses:meta.callbackMisses,
            corrections:meta.clockCorrections,warning};
        assert.equal(meta.retained,times.length);
        assert.equal(meta.countMismatch,meta.presented>meta.retained);
        if(meta.countMismatch) assert(warning);
        out.runs.push(row);
        console.error(name,correct,'/',expected.length,'correct, browser total',meta.presented,'warning',warning);
        row.pass=trace.omitted===Number(block!==null)&&correct===expected.length&&ambiguous===0&&
            JSON.stringify(expected)===JSON.stringify(times)&&(block===null||warning);
    }
    assert.deepEqual(requests,[]);
    console.log(JSON.stringify(out,null,2));
    assert(out.runs.every(r=>r.pass),'One or more probes had unexpected capture results');
});
