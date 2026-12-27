// SPDX-License-Identifier: LGPL-2.1-or-later
// Simulated requests only. No clips, model downloads, analysis or network service.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
    await p.evaluate(async()=>{
        const {mountModelActivity}=await import('./report-model.js?v=studio0613');
        const withRequest=mountModelActivity(document.querySelector('#tab-gsi'));
        window.beginMeterRequest=()=>{
            const controller=new AbortController();
            const task={stop:()=>controller.abort()};
            task.finished=withRequest(controller.signal,()=>new Promise((resolve,reject)=>{
                task.finish=resolve;
                task.fail=()=>reject(Error('test failure'));
            })).catch(()=>null);
            return task;
        };
    });
    const read=()=>p.evaluate(()=>['.ai-meter i','.ai-scale'].map(selector=>{
        const bar=getComputedStyle(document.querySelector(selector),'::after');
        return [bar.content!=='none',bar.animationName];
    }));
    const layout=()=>p.locator('.instrument-label').evaluate(e=>[e.scrollWidth<=e.clientWidth+1,
        ...Array.from(e.children,c=>[c.offsetLeft,c.offsetTop,c.offsetWidth,c.offsetHeight])]);
    const check=async(active,animating=active)=>{
        const bar=[active,animating?'ai-meter-pulse':'none'];
        assert.deepEqual(await read(),[bar,bar]);
    };
    for(const [width,finish] of [[320,'silver'],[390,'macroblock'],[1024,'silver'],[1440,'dark']]){
        await p.setViewportSize({width,height:900});
        await p.evaluate(f=>document.body.dataset.finish=f,finish);
        const before=await layout();
        assert(before[0] && before[2][2]>38,'meter fits at '+width);
        await check(false);
        await p.evaluate(()=>{window.first=beginMeterRequest();window.second=beginMeterRequest();});
        await check(true);
        assert.deepEqual(await layout(),before);
        await p.evaluate(()=>{first.stop();first.finish();return first.finished;});
        await check(true);
        await p.evaluate(()=>{second.fail();return second.finished;});
        await check(false);
    }
    await p.emulateMedia({reducedMotion:'reduce'});
    await p.evaluate(()=>{window.third=beginMeterRequest();});
    await check(true,false);
    await p.evaluate(()=>{third.stop();});
    await check(false);
    await p.evaluate(()=>{third.finish();return third.finished;});
    await p.evaluate(()=>{const done=beginMeterRequest();done.finish();return done.finished;});
    await check(false);
    console.log('PASS both AI scales, pending requests, late response, cancel, failure, success, reduced motion, fixed geometry at four widths');
},'empty');
