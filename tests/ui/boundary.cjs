// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated, unnumbered, independently encoded sources. The reference edit
// map stays in Node. The browser only sees decoded RGB and media timestamps.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {join}=require('node:path');
const run=require('./browser.cjs');
const bridge=readFileSync(process.env.VIDEOBENCH_FIXTURE_BRIDGE);
const digest=b=>createHash('sha256').update(b).digest('hex');
assert.equal(digest(bridge),'a0b168517fc80af47a4816aab9c174668b7d17e02c562b9217357e99da45a4dc');
const stress=process.argv.includes('--stress');
const edgeCheck=process.argv.includes('--edge');
const contextCheck=edgeCheck || process.argv.includes('--context');
const width=96,height=54,bytes=width*height*3,N=540;
const seq=n=>Array.from({length:n},(_,i)=>i);
const original=seq(N);
const ff=(args,input)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n','-threads','1',...args],
    {input,maxBuffer:16*1024*1024});

// Flat and textured moving shapes at different speeds. No clocks, ID
// strips, text or side metadata are painted on the pictures.
function picture(n) {
    if(stress) n=n*1.27+319;
    const buf=Buffer.alloc(bytes);
    const x1=48+32*Math.sin(n*.084),y1=27+16*Math.cos(n*.116);
    const x2=48+36*Math.cos(n*.062),y2=27+18*Math.sin(n*.131);
    const pan=n*.81;
    for (let y=0,i=0;y<height;y++) for (let x=0;x<width;x++) {
        const tile=((Math.floor((x+pan)/12)+Math.floor((y+pan*.4)/10))&1)*40;
        const dot=(x-x1)**2+(y-y1)**2<110;
        const box=Math.abs(x-x2)<12 && Math.abs(y-y2)<6;
        buf[i++]=dot?239:box?28:38+tile+x;
        buf[i++]=dot?119:box?197:22+tile+y*2;
        buf[i++]=dot?26:box?187:124+tile;
    }
    return buf;
}

function encode(path,ids,crf,gop) {
    const buf=Buffer.concat(ids.map(picture));
    ff(['-f','rawvideo','-pix_fmt','rgb24','-video_size',width+'x'+height,'-framerate','24','-i','pipe:0',
        '-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-crf',String(crf),
        '-g',String(gop),'-sc_threshold','0','-bf','2','-threads:v','1',path],buf);
    const frames=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
        '-show_entries','frame=best_effort_timestamp_time','-of','json',path])).frames;
    const times=frames.map(r=>Math.round(+r.best_effort_timestamp_time*1e6));
    assert.deepEqual(times,ids.map((_,i)=>Math.round(i*1e6/24)));
    const pixels=ff(['-i',path,'-fps_mode','passthrough','-threads:v','1','-f','rawvideo','-pix_fmt','rgb24','-']);
    assert.equal(pixels.length,bytes*ids.length);
    return {times,raw:pixels.toString('base64')};
}

function summarize(baseline,trial,reference,candidate) {
    const key=([i,j,d])=>[i,j,d].join('/');
    const keep=new Set(trial.map(key)), old=new Set(baseline.map(key));
    const unique=ids=>{
        const map=new Map();
        ids.forEach(id=>map.set(id,map.has(id)?null:true));
        return map;
    };
    const a=unique(reference),b=unique(candidate);
    const eligible=reference.filter(id=>a.get(id)&&b.get(id)).length;
    const out={eligible,prior:0,wrongBefore:0,uncertainBefore:0,correct:0,wrong:0,uncertain:0,
        missed:0,gained:0,lost:0,newWrong:0,newUncertain:0};
    const kind=(i,j)=>reference[i]!==candidate[j]?'wrong':a.get(reference[i])&&b.get(candidate[j])?'correct':'uncertain';
    for(const row of baseline) {
        const type=kind(...row);
        out[type==='correct'?'prior':type+'Before']++;
        if(!keep.has(key(row))) out.lost++;
    }
    let last=[-1,-1];
    for(const row of trial) {
        const [i,j]=row;
        assert(i>last[0] && j>last[1] && i<reference.length && j<candidate.length);
        last=row;
        const type=kind(i,j);
        out[type]++;
        if(!old.has(key(row))) out[{correct:'gained',wrong:'newWrong',uncertain:'newUncertain'}[type]]++;
    }
    out.missed=eligible-out.correct;
    return out;
}

run(async({p,fixture,done,requests})=>{
    const base=new URL('./',p.url()).href;
    const js=readFileSync(join(__dirname,'../../lab/videobench/bench.js'),'utf8');
    await p.route(base+'edge-retry.mjs',r=>r.fulfill({contentType:'text/javascript',path:join(__dirname,'edge-retry.mjs')}));
    await p.route(base+'window-retry.mjs',r=>r.fulfill({contentType:'text/javascript',path:join(__dirname,'window-retry.mjs')}));
    await p.route(base+'bridge.mjs',r=>r.fulfill({contentType:'text/javascript',body:bridge}));
    await p.route(base+'bench.js?*',r=>r.fulfill({contentType:'text/javascript',
        body:js+"\nimport {bridgeWindows} from './bridge.mjs';\nimport {retryEdit} from './window-retry.mjs';import {retryEdge} from './edge-retry.mjs';window.methods={bridgeWindows,compareWindows,retryEdit,retryEdge};"}));
    await p.reload();await done();
    const load=async(deck,data)=>p.evaluate(({deck,data:{raw,times},width,height})=>{
        const pixels=atob(raw);
        let index=0;
        window[deck]=times.map(timeUs=>{
            const image=new ImageData(width,height);
            for(let k=0;k<image.data.length;k+=4){
                for(let c=0;c<3;c++) image.data[k+c]=pixels.charCodeAt(index++);
                image.data[k+3]=255;
            }
            return {timeUs,image,interrupted:false};
        });
    },{deck,data,width,height});
    const engine=p.context().browser();
    const results={engine:engine.browserType().name(),version:engine.version(),stress,cases:[]};
    await load('master',encode(fixture('master.mp4'),original,14,48));
    for (const [name,lead] of [['below',31],['edge',32],['over',33],['shift',60],['delete',60],
            ['insert',60],['replace',60],['repeat',60],['tail',60],['different',0]]) {
        const ids=seq(lead).map(i=>-1-i).concat(original);
        const foreign=seq(12).map(i=>2000+i);
        const at=stress?lead+229:lead+244;
        if(name==='delete') ids.splice(at,12);
        if(name==='insert') ids.splice(at,0,...foreign);
        if(name==='replace') ids.splice(at,12,...foreign);
        if(name==='repeat') ids.splice(at,12,...Array(12).fill(at-lead-1));
        if(name==='tail') ids.splice(-12,12,...foreign);
        if(name==='different') ids.splice(0,N,...seq(N).map(i=>i+5000));
        await load('other',encode(fixture(name+'.mp4'),ids,stress?29:24,stress?30:60));
        const item={name,lead};
        for(const reverse of [false,true]){
            const [prior,initial,trial,repeated,shifted,edge]=await p.evaluate(async ({reverse,contextCheck,edgeCheck})=>{
                const {compareWindows,bridgeWindows,retryEdit}=window.methods;
                const {signal}=new AbortController();
                const parts=reverse?[window.other,window.master]:[window.master,window.other];
                const prior=await compareWindows(parts,{a:0,b:0},signal);
                const initial=await bridgeWindows(parts,prior,compareWindows,signal);
                const trial=await retryEdit(parts,initial,compareWindows,signal);
                const runs=[prior,initial,trial];
                if(contextCheck) {
                    runs.push(await retryEdit(parts,trial,compareWindows,signal));
                    runs.push(await retryEdit(parts,trial,compareWindows,signal,true));
                }
                if(edgeCheck) runs.push(await window.methods.retryEdge(parts,runs.at(-1),compareWindows,signal));
                return runs.map(rows=>rows.map(p=>[p.reference,p.candidate,p.distance]));
            },{reverse,contextCheck,edgeCheck});
            const inputs=reverse?[ids,original]:[original,ids];
            const score=summarize(prior,trial,...inputs);
            score.initial=summarize(prior,initial,...inputs).correct;
            const retry=summarize(initial,trial,...inputs);
            score.retryLost=retry.lost;
            if(contextCheck){
                score.repeated=summarize(trial,repeated,...inputs);
                score.shifted=summarize(trial,shifted,...inputs);
                score.added=shifted.filter(([i])=>!trial.some(([j])=>i===j)).map(([i,j])=>[i,j]);
                for(const extra of [score.repeated,score.shifted]){
                    assert.equal(extra.lost+extra.wrong+extra.uncertain,0,name+' retry');
                }
            }
            if(edgeCheck){
                score.edge=summarize(shifted,edge,...inputs);
                score.edgeAdded=edge.filter(([i])=>!shifted.some(([j])=>i===j));
                assert.equal(score.edge.wrong+score.edge.uncertain+score.edge.lost,0,name+' edit endpoint');
            }
            score.holes=trial.flatMap(([i,j],k)=>k && (i!==trial[k-1][0]+1 || j!==trial[k-1][1]+1)?
                [[trial[k-1][0]+1,i-trial[k-1][0]-1,j-trial[k-1][1]-1]]:[]);
            item[reverse?'reverse':'forward']=score;
        }
        results.cases.push(item);
    }
    assert.deepEqual(requests,[]);
    console.log(JSON.stringify(results,null,2));
    for(const row of results.cases) for(const dir of ['forward','reverse']){
        const r=row[dir];
        assert.equal(r.wrongBefore+r.uncertainBefore+r.wrong+r.uncertain+r.lost+r.retryLost,0,row.name+' '+dir);
        assert.equal(r.correct,r.prior+r.gained);
    }
    for(const dir of ['forward','reverse']){
        const sum=k=>results.cases.reduce((count,r)=>count+r[dir][k],0);
        assert.equal(sum('eligible'),4811);
        assert(sum('correct')>sum('initial'),dir+' should recover more than the equal-gap retry');
    }
});
