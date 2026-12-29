// SPDX-License-Identifier: LGPL-2.1-or-later
// One local deck. The document visibility events are simulated, but the
// monitor, independent picture analysis and report are the real player.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const run=require('./browser.cjs');

run(async({p,click,done,fixture,text})=>{
    const q=id=>p.locator('#'+id);
    const clip={name:'example.mp4',mimeType:'video/mp4',
        buffer:Buffer.from((await import('../../lab/videobench/demo-hardcuts-master.js')).default,'base64')};
    // Same displayed filename, different duration, dimensions and pictures.
    const replacement=fixture('replacement.mp4');
    execFileSync('ffmpeg',['-v','error','-nostdin','-n','-f','lavfi','-i','testsrc2=s=320x180:r=24:d=1.5',
        '-an','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',replacement]);
    const jobs=[];
    p.on('worker',worker=>{
        if (/\/(?:quality-worker|worker)\.js\b/.test(worker.url())) jobs.push(worker.url());
    });
    const load=(file=clip)=>q('a').setInputFiles(file);
    const counts=()=>p.evaluate(()=>({...window.activity}));
    const visibility=hidden=>p.evaluate(hidden=>window.setHidden(hidden),hidden);
    const returnToTab=async()=>{await visibility(true);await visibility(false);};
    const settle=()=>p.waitForTimeout(1250); // Longer than the 900 ms single-deck delay.
    async function setup(){
        await p.reload();
        await done();
        await click('options-open');
        for(const id of ['auto-vmaf','auto-audio','auto-mux','auto-ai'])await q(id).uncheck();
        await q('auto-preview').check();
        await click('options-close');
        await p.evaluate(()=>{
            window.setHidden=hidden=>{
                Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
                Object.defineProperty(document,'visibilityState',{configurable:true,value:hidden?'hidden':'visible'});
                document.dispatchEvent(new Event('visibilitychange'));
                if(!hidden)window.dispatchEvent(new Event('focus'));
            };
            const state=window.activity={starts:0,reports:0,played:0};
            for(const [id,key] of [['stop','starts'],['results','reports']]){
                const node=document.getElementById(id);
                new MutationObserver(records=>{
                    // Removing hidden exposes either a new job or a completed report.
                    state[key]+=records.filter(r=>r.oldValue!==null).length;
                }).observe(node,{attributes:true,attributeFilter:['hidden'],attributeOldValue:true});
            }
            document.addEventListener('timeupdate',e=>{
                const video=e.target;
                if(video.matches('#originals video') && !video.seeking)
                    state.played=Math.max(state.played,video.currentTime);
            },true);
        });
    }
    async function unchanged(label){
        const before=await counts();
        await returnToTab();
        await visibility(false);
        await settle();
        const after=await counts();
        assert.equal(after.starts,before.starts,label);
        assert.equal(after.reports,before.reports,label);
        assert(await q('stop').isHidden(),label);
    }
    async function report(label,short=false){
        await q('results').waitFor({timeout:16000});
        assert.match(await text('sampling-note'),/Independent inspection/);
        assert.equal(await text('unpaired-b'),'Empty');
        const n=parseInt(await text('unpaired-a'),10);
        assert(n>=3 && (!short || n<=36),label+' '+n+' samples');
        assert.equal((await counts()).reports,1,label);
        assert.deepEqual(jobs,[],'No matching or scoring worker');
        await unchanged('Repeat focus must keep the completed report');
        console.log('PASS',label,n,'samples',await counts());
    }
    async function playing(button='play-a'){
        await click(button);
        await p.waitForFunction(()=>{
            const v=document.querySelector('#originals video');
            return v && !v.paused && v.currentTime>.2 && v.videoWidth===640 &&
                document.getElementById('play-a').getAttribute('aria-pressed')==='true';
        });
        assert(await q('results').isHidden());
        await p.waitForFunction(()=>window.activity.played>2,null,{timeout:6000});
        assert(await q('results').isHidden(),'Keep the original on screen during playback');
        await p.waitForFunction(()=>window.activity.played>3.4,null,{timeout:5000});
        await p.waitForFunction(()=>document.getElementById('play-a').getAttribute('aria-pressed')==='false');
    }

    async function midRead(){
        await p.waitForFunction(()=>{
            const v=document.querySelector('#decoding video');
            return v && !v.paused && v.currentTime>.9 && v.currentTime<1.8;
        },null,{timeout:6000});
        const video=await p.locator('#decoding video').elementHandle();
        await visibility(true);
        const at=await video.evaluate(v=>v.currentTime);
        console.log('Hidden at',at,await text('placeholder'),await text('status'));
        await p.waitForTimeout(450);
        assert(await q('results').isHidden());
        assert(await video.evaluate((v,t)=>v.paused && Math.abs(v.currentTime-t)<.08,at));
        return video;
    }
    const cases={
        async pending(){
            await load();
            await visibility(true);
            await settle();
            assert.equal((await counts()).starts,0);
            await visibility(false);
            await report('Return after the pending timer elapsed while hidden');
            assert.equal((await counts()).starts,1);
        },
        async running(){
            // A decoder with no samples yet must release and retry once.
            await p.evaluate(()=>{
                document.addEventListener('loadstart',function first(e){
                    if(!e.target.matches('#decoding video'))return;
                    document.removeEventListener('loadstart',first,true);
                    window.setHidden(true);
                },true);
            });
            await load({...clip,mimeType:'application/octet-stream'});
            await p.waitForFunction(()=>document.hidden,null,{timeout:5000});
            await q('stop').waitFor({state:'hidden'});
            assert(await q('results').isHidden());
            assert.equal((await counts()).starts,1);
            await visibility(false);
            await report('Retry an initial read interrupted before its first sample');
            assert.equal((await counts()).starts,2);
        },
        async pause(){
            await load();
            await click('stop');
            await done();
            await click('play-a');
            await p.waitForFunction(()=>window.activity.played>.45);
            assert(await q('stop').isVisible());
            await click('play-a');
            await p.waitForFunction(()=>document.getElementById('play-a').getAttribute('aria-pressed')==='false',
                null,{timeout:1200});
            await report('Deck Pause still works during background analysis');
        },
        async opening(){
            await load();
            await click('stop');
            await done();
            await p.evaluate(()=>{
                document.addEventListener('loadstart',function first(e){
                    if(!e.target.matches('#originals video'))return;
                    document.removeEventListener('loadstart',first,true);
                    window.setHidden(true);
                },true);
            });
            await click('play-a');
            await p.waitForFunction(()=>document.hidden,null,{timeout:5000});
            await q('stop').waitFor({state:'hidden'});
            await visibility(false);
            await report('Focus after Play was interrupted while opening');
        },
        async retained(){
            await load();
            const reader=await midRead();
            await visibility(false);
            await p.waitForFunction(v=>v.isConnected && !v.paused && v.currentTime>2,reader,{timeout:4000});
            await report('The same decoder continues after a mid-read interruption');
            // Restarting at the parked position without the early samples would
            // leave at most 93 of this 120-picture clip.
            assert(parseInt(await text('unpaired-a'),10)>95);
            assert.equal((await counts()).starts,1);
        },
        async main(){
            await load();
            await click('stop');
            await done();
            await playing('watch');
            await report('Main Play restarts automatic analysis too');
        },
        async stop(){
            await load();
            await click('stop');
            await done();
            await unchanged('Explicit Stop must survive visibility and focus');
            assert.equal((await counts()).reports,0);
            await playing();
            await report('Play A after Stop plays the original and restores analysis');
        },
        async replace(){
            await load();
            await midRead();
            await load({...clip,buffer:readFileSync(replacement)});
            await visibility(false);
            await report('Only the shorter same-name replacement is inspected',true);
            assert.equal((await counts()).starts,2);
        },
        async off(){
            await load();
            await click('options-open');
            await q('auto-preview').uncheck();
            await click('options-close');
            await unchanged('Opt-out must cancel the pending job');
            assert.equal((await counts()).starts,0);
            await playing();
            await unchanged('Opt-out must survive playback');
            assert.equal((await counts()).reports,0);
            assert(await q('results').isHidden());
            assert(await q('inspect-a').isVisible());
            console.log('PASS opt-out survives return and Play',await counts());
        }
    };
    const selected=process.argv[2];
    if(selected)assert(Object.hasOwn(cases,selected),'Unknown case '+selected);
    for(const [name,check] of Object.entries(cases)){
        if(selected && selected!==name)continue;
        await setup();
        try {await check();}
        catch(error){console.error(name,await counts(),await text('status'));throw error;}
    }
    assert.deepEqual(jobs,[]);
},{reels:true});
