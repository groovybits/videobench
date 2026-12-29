// The simulated Mac picker supplies a saved AV1 grant. Hold the picture
// check open so no decoder, hardware or OS folder sheet is required.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {advanced}=require('./encoder-panels.cjs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id), stats=q('saved-b-stats');
    const name='output.webm', data=Buffer.from('generated file grant control');
    const saved={name,token:randomUUID(),modified:Date.now(),size:data.length,
        videoCodec:'av1',audioCodec:'opus',width:320,height:180,duration:2,bitrate:1100000};
    await p.addInitScript(saved=>{
        const r=window.savedTest={checks:0,scores:0,plays:0};
        const src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
        Object.defineProperty(HTMLMediaElement.prototype,'src',{...src,set(value){
            if (this.closest('#encoder-view') && value.startsWith('blob:')) {
                r.picture=this;
                return;
            }
            src.set.call(this,value);
        }});
        const load=HTMLMediaElement.prototype.load;
        HTMLMediaElement.prototype.load=function(...args) {
            if (this!==r.picture) return load.apply(this,args);
        };
        const play=HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play=function(...args){r.plays++;return play.apply(this,args);};
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            if(m.op==='modelAvailability')return 'unsupported';
            if(m.op==='deliveryCapabilities')return {encoders:['libsvtav1','libopus','libvpx-vp9','aac','libx264'],
                pixelFormats:{libsvtav1:['yuv420p'],'libvpx-vp9':['yuv420p'],libx264:['yuv420p']},muxers:['mp4','webm']};
            if(m.op==='encodeDeliveryFileB' && m.settings.codec==='av1' && m.settings.container==='webm')
                return {folder:'VideoBench Delivery',file:saved.name,files:1,savedB:saved};
            if(m.op==='selectSavedB')return m.token===saved.token;
            if(m.op==='verifySavedBPicture') {
                r.checks++;
                if(r.late)await new Promise(resolve=>r.finish=resolve);
                return r.allow && saved.token===m.token && m.size===saved.size && m.name===saved.name &&
                       (m.modified===saved.modified || m.modified===Math.floor(saved.modified/1000)*1000);
            }
            if(m.op==='vmaf'){r.scores++;throw Error('Stopped at native request');}
            return true;
        }}}};
    },saved);
    await p.reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(fixture('a.mp4'));
    await q('b').setInputFiles(fixture('b.mp4'));
    await q('encoder-open').click();
    await advanced(p);
    await q('delivery-preset').selectOption('5');
    await q('out-codec').selectOption('av1');
    await q('delivery-file-b').click();
    await stats.waitFor({state:'attached'});
    await q('encoder-close').click();
    const pick=async(allow,late=false)=>p.evaluate(({allow,late,saved,data})=>{
        Object.assign(window.savedTest,{allow,late});
        const picker=document.getElementById('saved-b-picker'),transfer=new DataTransfer();
        transfer.items.add(new File([data],saved.name,{type:'video/webm',lastModified:saved.modified}));
        picker.files=transfer.files;
        window.savedTest.pending=picker.onchange();
    },{allow,late,saved,data:data.toString()});
    const check=async enabled=>{
        await q('tab-vmaf').click();
        await q('vmaf-inspect').click();
        await q('vmaf-view').waitFor();
        assert.equal(await q('vmaf-run').isEnabled(),enabled);
        if(enabled) {
            assert.equal(await p.evaluate(()=>savedTest.scores),0);
            await q('vmaf-run').click();
            await q('vmaf-state').filter({hasText:'Stopped at native request'}).waitFor();
        }
        await q('vmaf-close').click();
    };
    await pick(false);
    await p.evaluate(()=>savedTest.pending);
    await check(false);
    // A picture failure after the operator has opened VMAF does not
    // change the original. Keep their color choice for this file only.
    await pick(true);
    await stats.getByRole('status').filter({hasText:'original now'}).waitFor();
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-options').locator('summary').click();
    await q('vmaf-assume').check();
    await p.evaluate(()=>{
        savedTest.picture.dispatchEvent(new Event('error'));
        return savedTest.pending;
    });
    assert(await q('vmaf-assume').isChecked(), 'same original lost the color choice');
    assert(await q('vmaf-options').evaluate(node=>node.open));
    assert(await q('vmaf-run').isEnabled());
    await q('vmaf-close').click();
    await pick(true);
    await stats.getByRole('status').filter({hasText:'original now'}).waitFor();
    assert(!(await q('vmaf-assume').isChecked()), 'new selection kept a stale color choice');
    assert(await q('play-b').isDisabled());
    assert(await p.evaluate(()=>savedTest.picture.isConnected));
    await check(true);
    await p.evaluate(()=>savedTest.pending);
    assert(await stats.isVisible() && await q('play-b').isDisabled());
    assert(await p.evaluate(()=>!savedTest.picture.isConnected));
    await pick(true,true);
    await p.waitForFunction(()=>!!savedTest.finish);
    await q('eject-b').click();
    await p.evaluate(()=>{savedTest.finish();return savedTest.pending;});
    await check(false);
    assert.equal(await q('name-a').textContent(),'a.mp4');
    assert.deepEqual(await p.evaluate(()=>[savedTest.checks,savedTest.scores,savedTest.plays]),[5,1,0]);
    console.log('PASS original verified before manual AV1 review, stalled picture detached, no autoplay or late grant');
});
