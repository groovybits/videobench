// The same TS bytes go through the shelf and a file picker. No reports.
const assert=require('node:assert/strict');
const {writeFileSync}=require('node:fs');
const {gunzipSync}=require('node:zlib');
const {execFileSync}=require('node:child_process');
const {dirname}=require('node:path');
require('./local-player.cjs')(async(p,file)=>{
    const q=id=>p.locator('#'+id);
    const text=id=>q(id).textContent();
    const click=id=>q(id).click();
    const expect=async(id,pattern)=>assert.match(await text(id),pattern,id+' = '+await text(id));
    const ready=async(k,name)=>p.waitForFunction(([k,name])=>document.querySelector('#text-service-'+k)?.value===name,[k,name]);
    await click('show-signals');
    await p.locator('#signal-grid button[value=captions]').click();
    await click('demo-teletext');
    await q('tape-text').waitFor();
    assert.equal(await q('ts-tab-captions').getAttribute('aria-selected'),'true');
    await ready('a','TTX-258-888');
    await ready('b','TTX-258-888');
    await expect('text-issues-b',/interruption/);
    assert.equal(await text('text-issues-a'),'');
    for (const id of ['TTX-258-888','CC1','S1','TTX-258-889']) {
        for (const k of 'ab') await q('text-service-'+k).selectOption(id);
        while(!await q('text-prev').isDisabled())await click('text-prev');
        if(await text('text-clock')==='Start') await click('text-next');
        await expect('text-diff',id.endsWith('889')?/repeat/i:/Start \+500 ms · clear \+500 ms/);
        await click('text-next');
        for(const k of 'ab') await expect('text-cue-'+k,id.endsWith('889')?/TONE/:/FIRST FLASH/);
        assert(await q('tape-text').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    await q('text-service-a').selectOption('TTX-258-888');
    await q('text-service-b').selectOption('TTX-258-888');
    await p.locator('#text-transcript summary').click();
    const line=pattern=>p.locator('#text-lines button').filter({hasText:pattern}).first();
    if (process.env.SNAP) await q('tape-text').screenshot({path:process.env.SNAP});
    await line(/5\.000 s/).click();
    await expect('text-cue-b',/loss/);
    await click('text-next');
    await expect('text-cue-b',/NEXT FLASH/);
    await p.locator('#text-layout-a summary').click();
    await q('text-page-a').waitFor();
    await click('compare');
    await p.waitForFunction(()=>!document.querySelector('#show-tapes').disabled,null,{timeout:45000});
    assert.equal(await text('count'),'240',await text('status'));
    await click('tab-ts');
    await click('ts-tab-captions');
    await q('text-show').selectOption('a');
    await line(/1\.000 s/).click();
    await q('text-overlay').waitFor();
    await expect('text-link',/Nearest picture/);
    assert(await q('text-overlay').evaluate(canvas=>{
        const {data}=canvas.getContext('2d').getImageData(0,0,960,540);
        return data.some(n=>n===255);
    }));
    await q('text-show').selectOption('b');
    assert(await q('text-overlay').isHidden());
    await line(/1\.500 s/).click();
    await q('text-overlay').waitFor();
    await q('text-show').selectOption('');
    assert(await q('text-overlay').isHidden());
    const source=await import('../../lab/videobench/demo-teletext.js');
    const raw=gunzipSync(Buffer.from(source.default,'base64'));
    source.names.forEach((name,i)=>{
        const blocks=[];
        for(let j=i*8192;j<raw.length;j+=16384)blocks.push(raw.subarray(j,j+8192));
        writeFileSync(file(name),Buffer.concat(blocks).subarray(0,source.sizes[i]));
    });
    execFileSync('python3',['-IB','tests/ui/text-multiplex.py',dirname(file('multiplex.ts'))]);
    await click('ts-tab-overview');
    await q('ts-scan-a').setInputFiles(file('multiplex.ts'));
    await p.waitForFunction(()=>document.querySelector('#text-program-a').options.length===3);
    await click('ts-tab-captions');
    await q('text-program-a').selectOption('202:512');
    await ready('a','CC1');
    assert.equal(await q('ts-video-a').inputValue(),'202:512');
    await q('text-service-a').selectOption('TTX-514-888');
    await expect('text-issues-a',/PID 514/);
    await q('ts-video-a').selectOption('101:256');
    await ready('a','CC1');
    assert.equal(await q('text-program-a').inputValue(),'101:256');
    assert.equal(await text('text-issues-a'),'');
    await q('text-service-a').selectOption('TTX-258-888');
    await click('text-next');
    await expect('text-diff',/\+500 ms/);
    await click('eject-a');
    assert(await q('text-deck-a').isHidden());
    assert.equal(await q('text-service-b').inputValue(),'TTX-258-888');
    await click('eject-b');
    assert(await q('tape-text').isHidden());
    assert.equal(await text('text-lines'),'');
    // Simulate the Mac original-file grant. A playable copy would have
    // dropped the two teletext services. Split a packet at each boundary.
    await p.evaluate(async()=>{
        const {mountTapeText}=await import('./tape-text.js?v=studio074');
        const sample=await import('./demo-teletext.js');
        const raw=await new Response(new Blob([Uint8Array.from(atob(sample.default),x=>x.charCodeAt(0))])
            .stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        const native={postMessage:async({op,side,offset,grant})=>{
            if (op!=='transportChunk' || (offset && grant!==side))throw Error();
            const bytes=originals[side];
            return {program:7,pid:256,grant:side,leadingBytes:7,size:bytes.length,
                data:btoa(String.fromCharCode(...bytes.subarray(offset,offset+32233)))};
        }};
        const view=mountTapeText({native,seek:()=>false,stop:()=>{}});
        const originals={};
        for (const [i,k] of ['a','b'].entries()) {
            const blocks=[];
            for(let j=i*8192;j<raw.byteLength;j+=16384)blocks.push(raw.slice(j,j+8192));
            const bytes=originals[k]=new Uint8Array(7+sample.sizes[i]);
            bytes.set(new Uint8Array(await new Blob(blocks).slice(0,sample.sizes[i]).arrayBuffer()),7);
            view.load(k,{file:null,original:true,shift:132000,size:bytes.length,head:7,
                choices:[{program:7,pid:256,type:27,teletext:[{pid:258,pages:[{page:888,type:2,language:'eng'}]}]}]},
                {demo:true});
        }
        document.querySelector('#tab-ts').click();
    });
    await click('ts-tab-captions');
    for(const k of 'ab') await ready(k,'TTX-258-888');
    await click('text-next');
    await expect('text-diff',/Start \+500 ms/);
    console.log('PASS direct caption and teletext selection, timing, interruption, recovery and multiplex program change on two decks.');
},'empty');
