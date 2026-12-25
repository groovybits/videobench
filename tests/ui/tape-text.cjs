// The same TS bytes go through the shelf and a file picker. No reports.
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync}=require('node:fs');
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
    // Export the second that starts at A's first flash, with B half a
    // second late. The monitor selection must never authorize an export.
    await q('text-show').selectOption('a');
    await click('tab-report');
    const save=async id=>{
        const [download]=await Promise.all([p.waitForEvent('download'),click(id)]);
        return download.path();
    };
    const original=readFileSync(await save('download'));
    await click('copy-open');
    const burn=q('copy-captions');
    assert.equal(await burn.inputValue(),'');
    assert.match(await burn.innerText(),/A .*888[\s\S]*B .*888/);
    await q('copy-cursor').check();
    await q('copy-length').selectOption('1');
    await expect('copy-info',/30 pictures · 1\.000 s.*00:01\.000/);
    const preview=()=>q('copy-screen').evaluate(canvas=>canvas.toDataURL());
    const plain=await preview();
    await burn.selectOption('a');
    assert.notEqual(await preview(),plain);
    await burn.selectOption('b');
    assert.equal(await preview(),plain);
    const size=p.viewportSize();
    await p.setViewportSize({width:320,height:568});
    assert(await q('copy-review').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await p.setViewportSize(size);
    if (process.env.VIDEOBENCH_WEBKIT!=='1' || await q('copy-build').isEnabled()) {
        assert(await q('copy-build').isEnabled(),await text('copy-status'));
        const sample=async()=>{
            await click('copy-build');
            await q('copy-save').waitFor({timeout:40000});
            const path=await save('copy-save');
            const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_streams',path]));
            assert.equal(streams.length,1);
            assert.equal(streams[0].codec_name,'h264');
            assert.equal(Number(streams[0].nb_frames),30);
            assert.equal(Number(streams[0].duration),1);
            return execFileSync('ffmpeg',['-nostdin','-v','error','-i',path,'-vf',
                'scale=320:180:flags=area,crop=320:120:0:0,format=gray','-f','rawvideo','pipe:1'],{maxBuffer:2000000});
        };
        const late=await sample();
        await burn.selectOption('');
        assert.equal(await q('copy-save').getAttribute('href'),null);
        const off=await sample(), pixels=320*120;
        assert.equal(late.length,30*pixels);
        const changes=Array.from({length:30},(_,frame)=>late.subarray(frame*pixels,(frame+1)*pixels)
            .reduce((n,v,j)=>n+(Math.abs(v-off[frame*pixels+j])>60),0));
        assert(Math.max(...changes.slice(0,15))<10 && Math.min(...changes.slice(15))>10,changes.join(','));
        console.log('PASS 30 decoded pictures, B burn-in starts on picture 16, silent H.264 only');
        const sound=q('copy-sound');
        assert.equal(await sound.inputValue(),'');
        await sound.selectOption('a');
        await burn.selectOption('b');
        await click('copy-build');
        await p.waitForFunction(()=>!document.querySelector('#copy-save').hidden ||
            document.querySelector('#copy-status').textContent.includes('stopped'));
        assert(await q('copy-save').isVisible(),await text('copy-status'));
        const both=await save('copy-save');
        const tracks=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_streams',both])).streams;
        assert.deepEqual(tracks.map(t=>t.codec_name),['h264','aac']);
        assert.equal(Number(tracks[0].duration),1);
        assert(Number(tracks[1].start_time)>=0 && Number(tracks[1].start_time)<0.022);
        assert(Number(tracks[1].duration)>0.95 && Number(tracks[1].duration)<=1);
        console.log('PASS selected TS sound on A with text from B');
        await sound.selectOption('');
    }
    await burn.selectOption('a');
    await q('copy-view').selectOption('b');
    assert.equal(await burn.inputValue(),'');
    assert.equal(await burn.locator('option[value=a]').count(),0);
    await burn.selectOption('b');
    await click('copy-close');
    await click('copy-open');
    assert.equal(await burn.inputValue(),'');
    // Simulate a service replacement while the modal is open.
    await burn.selectOption('a');
    await q('text-service-a').evaluate(el=>{
        el.value='CC1';
        el.dispatchEvent(new Event('change'));
    });
    assert(await q('copy-review').isHidden());
    assert.equal(await burn.inputValue(),'');
    assert.equal(await q('copy-screen').evaluate(c=>c.width),1);
    assert.deepEqual(readFileSync(await save('download')),original);
    await click('tab-ts');
    await click('ts-tab-captions');
    assert.equal(await q('text-show').inputValue(),'a');
    await q('text-service-a').selectOption('TTX-258-888');
    await q('text-show').selectOption('b');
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
    const nativeView=await p.evaluateHandle(async()=>{
        const {mountTapeText}=await import('./tape-text.js?v=studio077');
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
        return view;
    });
    await click('ts-tab-captions');
    for(const k of 'ab') await ready(k,'TTX-258-888');
    await click('text-next');
    await expect('text-diff',/Start \+500 ms/);
    // Feed different clocks to the two decks. Missing, cleared, interrupted
    // and out-of-range B pictures never borrow A's text or a previous cue.
    const visible=await nativeView.evaluate(view=>{
        const canvas=document.createElement('canvas'), b=view.reviewOverlay('b');
        const check=timeUs=>b.render(canvas,[{timeUs:1000000},timeUs==null?null:{timeUs}]);
        const states=[null,1000000,1500000,2700000,4900000,5000000,5100000,9000000].map(check);
        document.getElementById('text-service-b').value='S1';
        return [...states,check(1500000),view.reviewOverlay('b').render(canvas,[null,{timeUs:1500000}])];
    });
    assert.deepEqual(visible,[false,false,true,false,true,false,true,false,false,true]);
    await nativeView.dispose();
    console.log('PASS direct caption and teletext selection, timing, interruption, recovery and multiplex program change on two decks.');
},'empty');
