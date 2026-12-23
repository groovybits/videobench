const send = text => webkit.messageHandlers.tapeSmoke.postMessage(text);
const el = id => document.getElementById(id);
async function wait(check,label) {
    for(let i=0;i<200;i++) {
        if (check()) return;
        await new Promise(resolve=>setTimeout(resolve,40));
    }
    throw Error(label+' · '+el('status').textContent);
}
try {
    if (phase==='save') {
        for (const side of ['a','b']) {
            send(side);
            await wait(()=>el('name-'+side).textContent.endsWith('.mp4'),'pick '+side);
        }
        el('variant').value='1';
        el('variant').dispatchEvent(new Event('change'));
        el('start-a').value='0.125';
        el('start-b').value='0.25';
        el('span').value='1.25';
    } else {
        await wait(()=>el('status').textContent.includes('Tape opened.'),'open');
        if (!el('download').disabled || !el('status').textContent.includes('Saved preview in Tape.json') ||
            el('variant').options.length || el('start-a').valueAsNumber!==0.125 ||
            el('start-b').valueAsNumber!==0.25 || el('span').valueAsNumber!==1.25)
            throw Error('Wrong range, variant or stale report');
    }
    if (el('name-a').textContent!=='Master.mp4' || el('name-b').textContent!=='Second.mp4')
        throw Error('Wrong files');
    el('compare').click();
    await wait(()=>!el('download').disabled,'comparison');
    if (!el('activity-summary').textContent.includes('decoded samples')) throw Error('Native grants missing');
    send('compareDone');
} catch (error) { send(String(error)) }
