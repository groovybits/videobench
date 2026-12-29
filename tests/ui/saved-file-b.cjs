// SPDX-License-Identifier: LGPL-2.1-or-later
// Exercise the standalone Mac UI handshake with metadata and a synthetic JPEG.
// Native file writing, media validation and the OS folder picker are separate.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id);
    const action=q('delivery-file-b'), stats=q('saved-b-stats'), preset=q('delivery-preset');
    // Use a fresh example identifier for the simulated one-use Mac bridge response.
    const savedB={name:'output.mp4',size:76876543,modified:1798498800000,
        token:randomUUID(),videoCodec:'h264',width:1280,height:720,
        audioCodec:'aac',duration:120,bitrate:5000000};
    const reply={folder:'VideoBench Delivery 2026-12-28',file:savedB.name,files:1,savedB};
    await p.addInitScript(reply=>{
        const bridge=window.testDelivery={calls:[],plays:0};
        // The preview can use a detached media element outside the document.
        const play=HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play=function(...args) {
            bridge.plays++;
            return play.apply(this,args);
        };
        // Simulate a missing picture decoder without corrupting the original.
        const load=HTMLMediaElement.prototype.load;
        HTMLMediaElement.prototype.load=function(...args) {
            if (bridge.noPicture && this.closest('#encoder-view') && this.hasAttribute('src')) {
                this.onerror();
                return;
            }
            return load.apply(this,args);
        };
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(msg) {
            if (msg.op==='modelAvailability') return 'unsupported';
            if (msg.op==='deliveryCapabilities') return {
                encoders:['libx264','aac','prores_ks','pcm_s16le','libvpx-vp9','libopus'],
                muxers:['mp4','mov','mpegts','webm','mxf','hls'],
                pixelFormats:{libx264:['yuv420p'],prores_ks:['yuv422p10le'],'libvpx-vp9':['yuv420p']}
            };
            if (msg.op==='select' && msg.source!=='delivery') return true;
            bridge.calls.push(msg);
            if (msg.op==='vmaf') throw Error('Stopped at native request');
            if (msg.op==='verifySavedBPicture') return bridge.current;
            if (msg.op==='canStopDelivery') return msg.requestId===bridge.id;
            if (msg.op==='stopAndSaveDelivery') {
                if (msg.requestId!==bridge.id) return false;
                if (bridge.mode==='partial') bridge.finish();
                return true;
            }
            if (msg.op==='encodeDeliveryFileB') {
                if (bridge.mode==='partial' || (bridge.mode==='late' && msg.settings.container==='mp4')) {
                    bridge.id=msg.requestId;
                    await new Promise(resolve=>bridge.finish=resolve);
                    return {...reply,file:'partial.mp4',savedB:{...reply.savedB,name:'partial.mp4',duration:1.5}};
                }
                if (bridge.mode==='picker') return {...reply,savedB:{...reply.savedB,
                    size:bridge.size,modified:reply.savedB.modified+789}};
                if (bridge.mode==='failed') throw Error('Could not save the movie.');
                if (bridge.mode==='cancelled') return null;
                if (bridge.mode==='savedOnly') return {...reply,savedB:null};
                if (bridge.mode==='late') await new Promise(resolve=>bridge.finish=resolve);
                return reply;
            }
            if (msg.op==='selectSavedB') return bridge.mode!=='refused';
            if (msg.op==='savedBStill') {
                if (!bridge.still) return null;
                const image=document.createElement('canvas');
                image.width=64;
                image.height=36;
                const ctx=image.getContext('2d');
                ctx.fillStyle='#00ff00';
                ctx.fillRect(0,0,64,36);
                return {base64:image.toDataURL('image/jpeg').split(',')[1]};
            }
            return true;
        }}}};
    },reply);
    await p.reload();
    await q('options-open').click();
    await q('auto-preview').uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(fixture('sound-a.mp4'));
    await q('b').setInputFiles(fixture('b.mp4'));
    const names=()=>p.locator('#name-a, #name-b').allTextContents();
    const original=['sound-a.mp4','b.mp4'];
    assert.deepEqual(await names(),original);
    const cues=()=>Promise.all(['start-a','start-b','span-seconds'].map(id=>q(id).inputValue()));
    await q('start-a').fill('0.125');
    await q('start-b').fill('0.25');
    await q('span').fill('1.25');
    const previous=await cues();
    await q('encoder-open').click();
    await q('delivery-mode').click();
    await p.evaluate(()=>window.testDelivery.plays=0);
    await preset.selectOption('1'); // HLS is a package, not a single saved file.
    assert(await action.isHidden() || await action.isDisabled());
    // Exercise the picker stub for every eligible container. A cancelled
    // picker must leave the current tapes in place for the next attempt.
    async function attempt(mode,container) {
        await action.waitFor();
        await p.evaluate(mode=>{
            Object.assign(window.testDelivery,{mode,calls:[],finish:null});
        },mode);
        await action.click();
        await p.waitForFunction(()=>window.testDelivery.calls.some(m=>m.op==='encodeDeliveryFileB'));
        if (mode==='late') {
            await p.waitForFunction(()=>!!window.testDelivery.finish);
            if (container==='mp4') await q('encoder-save-partial').click();
            else assert(await q('encoder-save-partial').isHidden());
            await q('encoder-stop').click();
            await p.evaluate(()=>window.testDelivery.finish());
        }
        await q('encoder-stop').waitFor({state:'hidden'});
        const calls=await p.evaluate(()=>window.testDelivery.calls);
        const delivery=calls.filter(m=>/^encodeDelivery|^select/.test(m.op));
        const handoff=mode==='refused'||mode==='ok';
        assert.deepEqual(delivery.map(m=>m.op),handoff?['encodeDeliveryFileB','selectSavedB']:['encodeDeliveryFileB'],mode);
        const {settings}=delivery[0];
        assert.equal(settings.container,container);
        if (container==='mp4') assert.deepEqual([settings.codec,settings.audio,settings.size],['h264','aac','1280x720']);
        if (handoff) assert.deepEqual(delivery[1],{op:'selectSavedB',token:savedB.token});
        if (mode==='late') {
            assert(calls.some(m=>m.op==='cancelEncode'));
            if (container==='mp4') assert.match(await q('delivery-feedback').textContent(),/partial\.mp4.*Review cancelled.*B is unchanged/);
        }
        if (mode!=='ok') {
            assert.deepEqual(await names(),original,mode);
            assert(await stats.isHidden(),mode);
        }
    }
    for (const [index,container] of [[15,'ts'],[13,'mov'],[5,'webm'],[8,'mxf'],[14,'mp4']]) {
        await preset.selectOption(String(index));
        await attempt('cancelled',container);
        if (container==='mov') await attempt('late',container);
    }
    await q('delivery-picture').locator('summary').first().click();
    await q('out-trimStart').fill('0.375');
    await q('out-trimLength').fill('1.125');
    for (const mode of ['failed','savedOnly','late','refused']) {
        await attempt(mode,'mp4');
        assert.deepEqual(await cues(),previous);
    }
    await attempt('ok','mp4');
    assert.deepEqual(await cues(),['0.375','0','1.125']);
    if (await q('encoder-view').isVisible()) await q('encoder-close').click();
    await stats.waitFor();
    assert.deepEqual(await names(),[original[0],savedB.name]);
    assert.match(await q('ready-b').textContent(),/Saved file/);
    for(const id of ['report-guide','gi-idle-help']) {
        assert.match(await q(id).textContent(),/saved on disk/i);
        assert.doesNotMatch(await q(id).textContent(),/add an encode/i);
    }
    assert.equal(await q('report-action').textContent(),'View B statistics');
    await q('report-action').click();
    assert(await stats.evaluate(box=>document.activeElement===box));
    const text=await stats.innerText();
    assert.match(text,/1280\s*[×x]\s*720/);
    assert.match(text,/H\.?264/i);
    const size=text.match(/([0-9]+(?:\.[0-9]+)?)\s*MiB/i);
    assert(size && Math.abs(Number(size[1])-savedB.size/1048576)<0.5,text);
    assert.equal(await p.evaluate(()=>window.testDelivery.plays),0);
    const still=stats.getByRole('button',{name:'Show still'});
    const canvas=stats.locator('canvas');
    const requests=()=>p.evaluate(()=>window.testDelivery.calls.filter(m=>m.op==='savedBStill'));
    assert.deepEqual(await requests(),[]);
    assert(await canvas.isHidden());
    await still.click();
    await stats.getByRole('status').filter({hasText:/unavailable.*kept/i}).waitFor();
    assert.deepEqual(await names(),[original[0],savedB.name]);
    assert((await stats.innerText()).includes(size[0]));
    assert(await canvas.isHidden());
    await p.evaluate(()=>window.testDelivery.still=true);
    await still.click();
    await canvas.waitFor();
    assert.deepEqual(await requests(),Array(2).fill({op:'savedBStill',token:savedB.token}));
    const [width,height,r,g,b]=await canvas.evaluate(el=>[el.width,el.height,
        ...el.getContext('2d').getImageData(32,18,1,1).data]);
    assert.deepEqual([width,height],[64,36]);
    assert(g>220 && r<30 && b<30);
    assert.equal(await p.evaluate(()=>window.testDelivery.plays),0);
    await q('show-tapes').click();
    assert.match(await q('shelf-b').innerText(),/output.mp4.*Stats only/);
    assert.match(await q('tape-message').innerText(),/B is saved on disk.*eject B/);
    assert(await q('mac-save-tape').isDisabled());
    assert.equal(await p.evaluate(()=>window.groovyTape.snapshot()),false);
    await q('close-tapes').click();
    await q('encoder-open').click();
    assert.equal(await q('encoder-run').textContent(),'Replace B');
    await q('delivery-mode').click();
    await preset.selectOption('14');
    assert.equal(await q('delivery-to-b').textContent(),'Replace B');
    await q('encoder-close').click();
    await q('eject-b').click();
    assert.equal(await stats.count(),0);
    assert.equal(await canvas.count(),0);
    assert.doesNotMatch(await q('report-guide').textContent(),/saved on disk/i);
    assert.equal(await q('name-a').textContent(),original[0]);
    assert.equal(await q('eject-b').isDisabled(),true);
    // The WKOpenPanel projection is exact to one second on some Macs. A
    // nearby arbitrary timestamp must fail, and even a valid projection needs
    // a fresh native identity check after the video verification promise.
    const movie=require('node:fs').readFileSync(fixture('sound-a.mp4'));
    await p.evaluate(size=>Object.assign(window.testDelivery,{mode:'picker',current:false,size,calls:[]}),movie.length);
    await q('encoder-open').click();
    await q('delivery-mode').click();
    await preset.selectOption('14');
    await q('delivery-picture').evaluate(el=>el.open=true);
    await q('out-trimStart').fill('0');
    await q('out-trimLength').fill('0');
    await action.click();
    await stats.waitFor({state:'attached'});
    await q('encoder-close').click();
    assert.deepEqual(await cues(),['0','0','']);
    const picks=()=>p.evaluate(()=>window.testDelivery.calls.filter(m=>m.op==='verifySavedBPicture'));
    async function picture(modified) {
        await p.evaluate(async({base64,modified})=>{
            const picker=document.getElementById('saved-b-picker'), bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
            const transfer=new DataTransfer();
            transfer.items.add(new File([bytes],'output.mp4',{type:'video/mp4',lastModified:modified}));
            picker.files=transfer.files;
            await picker.onchange();
        },{base64:movie.toString('base64'),modified});
    }
    await picture(savedB.modified+200);
    assert.deepEqual(await picks(),[]);
    assert(await stats.isVisible());
    await picture(savedB.modified);
    assert.deepEqual(await picks(),[{op:'verifySavedBPicture',token:savedB.token,
        name:'output.mp4',size:movie.length,modified:savedB.modified}]);
    assert(await stats.isVisible());
    const scoreRequests=()=>p.evaluate(()=>window.testDelivery.calls.filter(m=>m.op==='vmaf').length);
    const showOptions=async()=>{
        await q('tab-vmaf').click();
        await q('vmaf-inspect').click();
        await q('vmaf-view').waitFor();
    };
    // A missing decoder alone grants nothing. An exact saved original can
    // reach the native quality request without becoming a playable tape.
    await p.evaluate(()=>window.testDelivery.noPicture=true);
    await picture(savedB.modified);
    await showOptions();
    assert(await q('vmaf-run').isDisabled());
    await q('vmaf-close').click();
    await p.evaluate(()=>window.testDelivery.current=true);
    await picture(savedB.modified);
    assert.match(await stats.innerText(),/Playback unavailable.*VMAF.*original/);
    assert.equal(await scoreRequests(),0);
    assert.equal(await p.evaluate(()=>window.groovyTape.snapshot()),false);
    assert.equal(await p.evaluate(()=>window.testDelivery.plays),0);
    await showOptions();
    assert.match(await q('vmaf-b').innerText(),/output\.mp4/);
    await q('vmaf-run').click();
    await q('vmaf-state').filter({hasText:'Stopped at native request'}).waitFor();
    assert.equal(await scoreRequests(),1);
    await q('vmaf-close').click();
    assert(await stats.isVisible());
    // A refused recheck must drop the score-only File, even with the same
    // basename, length, timestamp and bytes. A playable retry still works.
    await p.evaluate(()=>window.testDelivery.current=false);
    await picture(savedB.modified);
    await showOptions();
    assert(await q('vmaf-run').isDisabled());
    assert.doesNotMatch(await q('vmaf-b').innerText(),/output\.mp4/);
    await q('vmaf-close').click();
    await p.evaluate(()=>Object.assign(window.testDelivery,{noPicture:false,current:true}));
    await picture(savedB.modified);
    assert.equal((await picks()).length,5);
    assert.equal(await scoreRequests(),1);
    console.log('PASS saved original reaches manual native VMAF without playback, stale grant clears it');
    assert.doesNotMatch(await q('report-guide').textContent(),/saved on disk/i);
    assert.equal(await stats.count(),0);
    assert.equal(await p.evaluate(()=>window.testDelivery.plays),0);
    await q('show-tapes').click();
    assert(await q('mac-save-tape').isEnabled());
    assert.match(await q('shelf-b').innerText(),/output.mp4/);
    assert.doesNotMatch(await q('shelf-b').innerText(),/Stats only/);
    await q('close-tapes').click();
    await q('encoder-open').click();
    await q('delivery-mode').click();
    await preset.selectOption('14');
    await q('delivery-picture').evaluate(el=>el.open=true);
    await q('out-trimStart').fill('0.125');
    await q('out-trimLength').fill('12');
    await p.evaluate(()=>Object.assign(window.testDelivery,{mode:'partial',calls:[],finish:null}));
    await action.click();
    const savePartial=q('encoder-save-partial');
    await savePartial.waitFor();
    assert.equal(await q('encoder-stop').textContent(),'Cancel encoding');
    for (const control of [savePartial,q('encoder-stop')]) {
        assert(await control.evaluate(el=>{
            const bounds=el.getBoundingClientRect(), dialog=el.closest('dialog').getBoundingClientRect();
            return bounds.left>=dialog.left && bounds.right<=dialog.right && el.scrollWidth<=el.clientWidth+1;
        }));
    }
    await savePartial.click();
    assert.equal(await p.evaluate(()=>window.testDelivery.plays),0);
    await stats.waitFor({state:'attached'});
    await q('encoder-close').click();
    const calls=await p.evaluate(()=>window.testDelivery.calls);
    const delivered=calls.find(m=>m.op==='encodeDeliveryFileB');
    assert(Number.isSafeInteger(delivered.requestId));
    assert.deepEqual(calls.filter(m=>m.op==='stopAndSaveDelivery' || m.op==='cancelEncode'),
        [{op:'stopAndSaveDelivery',requestId:delivered.requestId}]);
    assert.deepEqual(await names(),[original[0],'partial.mp4']);
    assert.deepEqual(await cues(),['0.125','0','']);
    assert.match(await stats.innerText(),/Partial recording/);
    assert.match(await stats.innerText(),/1\.50 s/);
    assert(await savePartial.isHidden());
    console.log('PASS distinct stop and save, matching request, partial name and stats, no stale trim duration');
    console.log('PASS saved B occupancy, stats-only save guard, rounded time, stale native file and opening a verified picture');
    console.log('PASS Mac saved-file stub, cancellation, late reply, metadata above 48 MiB, missing still, still without playback and eject');
});
