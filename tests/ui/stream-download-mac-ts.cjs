// The native picker keeps a TS recording behind a temporary playable MP4.
// Use a simulated selection ticket here. Swift checks the bytes on disk.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
require('./local-player.cjs')(async(p,fixture)=>{
    const q=id=>p.locator('#'+id), download=q('stream-download'),note=q('stream-download-note');
    const copy={name:'News (TS copy 1 · P101).mp4',mimeType:'video/mp4',buffer:readFileSync(fixture('a.mp4'))};
    const received=[];
    p.on('download',d=>received.push(d.suggestedFilename()));
    await p.addInitScript(()=>{
        window.calls=[];
        window.webkit={messageHandlers:{videoBenchCapture:{async postMessage(m) {
            if (m.op==='modelAvailability') return 'unsupported';
            if (m.op==='select' && m.pickerSlots) {
                window.picks=m.pickerSlots.map(slot=>slot.name);
                if (window.rejectList) return false;
            }
            if (m.op==='select' && m.previousSlot!==undefined) {
                window.restoreRequests.push([m.previousSlot,m.slot,m.originalSize ?? null]);
                return new Promise(resolve=>{window.resolveRestore=resolve});
            }
            if (m.op==='select' && m.name && m.name.includes('TS copy')) {
                const reply={selected:true,transportProgram:true};
                if (!window.ticket) return reply;
                return {...reply,originalTS:window.ticket,originalSize:275984};
            }
            if (m.op==='saveOriginalTS') {
                window.calls.push(m);
                if (window.delay) return new Promise(resolve=>{window.finish=resolve});
                return window.answer;
            }
            if (m.op==='transportChunk')return null;
            return true;
        }}}};
    });
    await p.reload();
    await q('options-open').click();
    for (const id of ['auto-mux','auto-preview','auto-vmaf','auto-audio','auto-ai'])
        await q(id).evaluate(el=>{el.checked=false;el.dispatchEvent(new Event('change'))});
    await q('options-close').click();
    async function open(side,ticket) {
        await p.evaluate(t=>window.ticket=t,ticket);
        await q(side).setInputFiles(copy);
        const info=q('format-'+side);
        await info.filter({hasText:'TS → MP4'}).click();
        assert.match(await q('format-fields').innerText(),/playback copy size/i);
    }
    await open('a','');
    assert(await download.isDisabled());
    assert.match(await note.innerText(),/preview only/i);
    await q('format-close').click();
    await open('b','first');
    assert.match(await note.innerText(),/Original TS.*All programs/);
    for (const [answer,expected] of [[false,/Canceled/],['exists',/already exists/],['changed',/tape changed/],[true,/Saved\./]]) {
        await p.evaluate(x=>window.answer=x,answer);
        await download.click();
        await note.filter({hasText:expected}).waitFor();
    }
    await p.evaluate(()=>{window.delay=true;window.again=document.getElementById('stream-download').onclick});
    await download.click();
    await p.waitForFunction(()=>!!window.finish);
    await q('format-close').click();
    await open('b','second');
    const before=await note.innerText();
    await p.evaluate(async()=>{window.delay=false;window.finish(true);await window.again()});
    assert.equal(await note.innerText(),before);
    await download.click();
    await note.filter({hasText:/Saved\./}).waitFor();
    await q('format-close').click();
    await open('a','third');
    await download.click();
    await note.filter({hasText:/Saved\./}).waitFor();
    const expected=Array(5).fill('first').concat('second','third');
    assert.deepEqual(await p.evaluate(()=>window.calls),
        expected.map(ticket=>({op:'saveOriginalTS',side:ticket==='third'?'a':'b',ticket})));
    // Simulate a slow native refusal with a still-playable MP4. B must keep
    // its old name, cue, selection and original recording throughout.
    await q('format-close').click();
    await p.evaluate(()=>{window.restoreRequests=[];window.ticket='retained'});
    await q('b').setInputFiles([copy,{...copy,name:'Night (TS copy 1 · P101).mp4'}]);
    const menu=q('variant');
    await menu.waitFor();
    await q('start-b').fill('0.625');
    async function unchanged() {
        assert.equal(await menu.inputValue(),'0');
        assert.equal(await q('name-b').getAttribute('title'),copy.name);
        assert.equal(await q('start-b').inputValue(),'0.625');
    }
    async function restore(index,answer) {
        await menu.selectOption(String(index));
        await p.waitForFunction(()=>!!window.resolveRestore);
        assert(await menu.isDisabled());
        if (index===1) await unchanged();
        await p.evaluate(result=>{
            const resume=window.resolveRestore;
            delete window.resolveRestore;
            resume(result);
        },answer);
        await p.waitForFunction(()=>!document.getElementById('variant').disabled);
    }
    await p.evaluate(()=>window.rejectList=true);
    await q('b').setInputFiles([{...copy,name:'Morning.mp4'},{...copy,name:'Afternoon.mp4'}]);
    await q('status').filter({hasText:'choose distinct takes'}).waitFor();
    assert.deepEqual(await p.evaluate(()=>window.picks),['Morning.mp4','Afternoon.mp4']);
    await unchanged();
    for (const bad of [false,null]) {
        await restore(1,bad);
        await unchanged();
        assert.match(await q('status').textContent(),/Could not reopen/);
    }
    await q('format-b').click();
    await note.filter({hasText:/Original TS/}).waitFor();
    await download.click();
    await note.filter({hasText:/Saved\./}).waitFor();
    assert.equal(await p.evaluate(()=>window.calls.at(-1).ticket),'retained');
    await q('format-close').click();
    const renewed={selected:true,transportProgram:true,originalTS:'night',originalSize:275984};
    await restore(1,renewed);
    assert.equal(await menu.inputValue(),'1');
    // A previously granted transport requires its full, correctly sized receipt.
    for (const insufficient of [true,{...renewed,originalSize:1}]) {
        await restore(0,insufficient);
        assert.equal(await menu.inputValue(),'1');
    }
    await restore(0,{...renewed,originalTS:'returned'});
    await unchanged();
    assert.deepEqual(await p.evaluate(()=>window.restoreRequests),
        [[0,1,null],[0,1,null],[0,1,null],[1,0,275984],[1,0,275984],[1,0,275984]]);
    await q('format-b').click();
    await note.filter({hasText:/Original TS/}).waitFor();
    await download.click();
    await note.filter({hasText:/Saved\./}).waitFor();
    assert.equal(await p.evaluate(()=>window.calls.at(-1).ticket),'returned');
    assert.deepEqual(received,[]);
    console.log('PASS Mac TS original tickets on both decks, delayed refusal, cue and download retention, and fresh original tickets.');
},'video');
