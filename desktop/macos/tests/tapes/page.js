const send = text => webkit.messageHandlers.tapeSmoke.postMessage(text);
const el = id => document.getElementById(id);
async function wait(check,label) {
    for(let i=0;i<200;i++) {
        if (check()) return;
        await new Promise(resolve=>setTimeout(resolve,40));
    }
    throw Error(label+' · '+el('status').textContent+' · '+el('encoder-status').textContent);
}
async function pick(side) {
    send(side);
    await wait(()=>el('name-'+side).textContent.endsWith('.mp4'),'pick '+side);
}
function switchTo(index) {
    el('variant').value=String(index);
    el('variant').dispatchEvent(new Event('change'));
}
async function compare() {
    el('compare').click();
    await wait(()=>!el('download').disabled,'comparison');
    if (!el('activity-summary').textContent.includes('decoded samples')) throw Error('Native grants missing');
}
async function single() {
    if (phase==='save') {
        await pick('a');
        await pick('b');
        switchTo(1);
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
    await compare();
    el('show-tapes').click();
    if (!el('mac-save-pair').hidden) throw Error('Manual clips became a generated pair');
    el('close-tapes').click();
}
async function checkPair(index) {
    const snapshot=JSON.parse(await window.groovyTape.snapshot(true));
    const run=snapshot?.run;
    if (el('variant').options.length!==2 || el('variant').selectedIndex!==index ||
        el('start-a').valueAsNumber!==0.125 || el('start-b').valueAsNumber!==[0.125,0.25][index] ||
        el('span').valueAsNumber!==1.25 || run?.active!==index || run.tracks.length!==2 ||
        run.tracks.some((t,i)=>t.cueMs!==[125,250][i] || !t.preview?.pairs.length ||
            t.readings?.length!==t.preview.pairs.length)) throw Error('Missing pair, grants, measurements or cues');
    el('show-tapes').click();
    if (el('mac-save-pair').hidden || el('mac-save-pair').disabled) throw Error('Cannot save pair');
    el('close-tapes').click();
}
async function pair() {
    if (phase==='savePair') {
        await pick('a');
        el('encoder-open').click();
        el('encoder-help').open=true;
        document.querySelector('.encoder-switch button').click(); // Add B2
        document.querySelector('.direct-profiles button').click(); // CRF 28 instead of 22
        el('encoder-run').click();
        await wait(()=>!document.querySelector('.encode-done').hidden,'encoding');
        el('encoder-close').click();
        el('start-a').value='0.125';
        el('start-b').value='0.125';
        el('span').value='1.25';
        await compare();
        switchTo(1);
        el('start-b').value='0.25';
        await compare();
        await checkPair(1);
    } else {
        await wait(()=>el('variant').options.length===2 && !el('report-run').hidden,'open both');
        await checkPair(1);
        switchTo(0);
        await checkPair(0);
        if (!el('download').disabled) throw Error('Archive activated stale pixels');
    }
}
try {
    if (phase.endsWith('Pair')) await pair();
    else await single();
    send('compareDone');
} catch (error) { send(String(error)) }
