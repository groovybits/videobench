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
    assert.deepEqual(received,[]);
    console.log('PASS Mac TS original tickets on both decks, old bridge, same-name replacement and late completion.');
},'video');
