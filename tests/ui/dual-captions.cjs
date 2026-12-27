// SPDX-License-Identifier: LGPL-2.1-or-later
// Read only the generated flash reel's text packets. Supply independent
// monitor clocks directly, without preparing or scoring video previews.
const assert=require('node:assert/strict');
require('./local-player.cjs')(async p=>{
    const q=id=>p.locator('#'+id), show=q('text-show'), canvas=q('text-overlay');
    await p.setViewportSize({width:320,height:780});
    await q('tab-ts').click();
    await q('ts-tab-captions').click();
    const monitor=await p.evaluateHandle(async()=>{
        const {mountTapeText}=await import('./tape-text.js');
        const sample=await import('./demo-flash.js');
        const raw=await new Response(new Blob([Uint8Array.from(atob(sample.default),c=>c.charCodeAt(0))])
            .stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        const view=mountTapeText({seek:()=>false,stop:()=>{}});
        const canvas=document.getElementById('text-overlay'),ctx=canvas.getContext('2d');
        const clear=ctx.clearRect.bind(ctx),write=ctx.fillText.bind(ctx),lines=[];
        ctx.clearRect=(...args)=>{lines.length=0;clear(...args);};
        ctx.fillText=(text,x,y,...args)=>{lines.push({text,x,y});write(text,x,y,...args);};
        document.getElementById('empty').hidden=true;
        for(const [i,{program,pid,bytes}] of JSON.parse(sample.report).decks.entries()){
            const k='ab'[i],blocks=[];
            for(let j=i*8192;j<raw.byteLength;j+=16384) blocks.push(raw.slice(j,j+8192));
            const file=new Blob(blocks).slice(0,bytes);
            view.load(k,{file,size:bytes,head:0,choices:[{program,pid,type:27,teletext:[]}]},
                {follow:true,demo:true,initialTicks:135000});
            view.track(null,null);
            view.select(k,program+':'+pid);
        }
        return {view,lines};
    });
    for (const k of 'ab') await q('text-cue-'+k).filter({hasText:'FIRST FLASH'}).waitFor();
    assert.equal(await show.inputValue(),'');
    await show.selectOption('both');
    assert(await canvas.isHidden(),'text-only starting position must not imply a linked picture');
    const clock=(a,b)=>monitor.evaluate(({view,lines},[a,b])=>{
        view.track(a,b);
        return lines.map(row=>row.text);
    },[a,b]);
    const first='FIRST FLASH';
    assert.deepEqual(await clock(1000000,1000000),['A',first,'B','Waiting for first cue']);
    assert.deepEqual(await clock(1000000,1500000),['A',first,'B',first]);
    assert(await canvas.isVisible());
    const coords=await monitor.evaluate(({lines})=>lines);
    assert(coords[1].y+42<coords[3].y);
    assert(await canvas.evaluate(c=>c.getBoundingClientRect().right<=innerWidth));
    if (process.env.DUAL_CAPTION_VIEW) await canvas.screenshot({path:process.env.DUAL_CAPTION_VIEW});
    assert.equal(await monitor.evaluate(({view})=>view.reviewOverlay('both')),null);
    await q('text-service-b').selectOption('S1');
    assert.equal(await show.inputValue(),'both');
    await q('tape-text').locator('summary').first().click();
    assert.deepEqual(await clock(2700000,1500000),['A','Clear','B',first]);
    assert.deepEqual(await clock(null,1500000),['A','No picture','B',first]);
    assert.deepEqual(await clock(1000000,9000000),['A',first,'B','End of tape']);
    assert.deepEqual(await clock(null,null),[]);
    assert(await canvas.isHidden());
    await q('tape-text').locator('summary').first().click();
    await clock(1000000,1000000);
    await show.selectOption('b');
    assert(await canvas.isHidden());
    await show.selectOption('a');
    assert(await canvas.isVisible());
    await show.selectOption('');
    assert(await canvas.isHidden());
    await show.selectOption('both');
    await monitor.evaluate(({view})=>view.load('b',null));
    assert.equal(await show.inputValue(),'');
    assert.equal(await show.locator('[value=both]').count(),0);
    assert(await canvas.isHidden());
    assert(await canvas.evaluate(c=>!c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(Boolean)));
    await monitor.dispose();
    console.log('PASS simultaneous captions, flash start, independent clocks, clear, gap, single deck, off and eject');
},'empty');
