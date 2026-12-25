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
async function blindReview() {
    const enabled=id=>el(id) && !el(id).disabled && el(id).getClientRects().length;
    el('tab-ratings').click();
    await wait(()=>enabled('blind-open'),'blind review unavailable on reopened tape');
    el('blind-open').click();
    await wait(()=>el('blind-review')?.open,'open blind review');
    const dialog=el('blind-review');
    for (const side of ['x','y']) {
        await wait(()=>enabled('blind-'+side),'preview '+side);
        el('blind-'+side).click();
    }
    for (const [side,grade] of [['x',4],['y',2]]) {
        const choices=()=>el('blind-score-'+side).querySelectorAll('button');
        await wait(()=>choices().length===5 && !choices()[grade-1].disabled,'rate '+side);
        if (/\bB[12]\b|\.mp4\b|\bCRF\s*\d/i.test(dialog.innerText))
            throw Error('Encode identity visible before blind reveal');
        choices()[grade-1].click();
    }
    const note=el('blind-note');
    note.value='Check the moving edge';
    note.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>enabled('blind-save'),'save blind round');
    el('blind-save').click();
    await wait(()=>enabled('blind-reveal'),'reveal blind round');
    el('blind-reveal').click();
    await wait(()=>['B1','B2'].every(slot=>el('blind-results').innerText.includes(slot)) &&
        el('blind-results').getClientRects().length,'both identities after reveal');
    el('blind-close').click();
    await wait(()=>!dialog.open,'close blind review');
    el('tab-report').click();
    await wait(()=>enabled('delivery-open'),'export review unavailable');
    el('delivery-open').click();
    await wait(()=>el('delivery-view').open &&
        (el('delivery-checks').innerText.match(/320 × 180/g)||[]).length===2 &&
        enabled('delivery-approve'),'read both local encodes');
    if (!el('delivery-save').disabled || !el('delivery-media').disabled) throw Error('Unapproved export');
    el('delivery-approve').click();
    if (el('delivery-save').disabled || el('delivery-media').disabled) throw Error('Approved export unavailable');
    el('delivery-close').click();
    await wait(()=>!el('delivery-view').open,'close export review');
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
        await blindReview();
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
