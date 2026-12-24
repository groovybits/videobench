// Runs only in the temporary test copy. Leave the real player, visibility state,
// queue and CSV generator untouched. Intercept the save before its native panel.
const el = id => document.getElementById(id);
const send = payload => webkit.messageHandlers.backgroundSmoke.postMessage(payload);
const fail = e => send({error: String(e)});
const cancelled = phase === 'cancel';
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
if (document.hidden || !el('show-tapes') || el('show-tapes').disabled) throw Error('Window is not ready');
if (phase === 'warm') {
    if (el('variant').options.length !== 2) throw Error('Native file list missing');
    el('variant').value = '1';
    el('variant').dispatchEvent(new Event('change'));
    if (el('name-b').textContent !== 'variant.mp4' || !el('download').disabled)
        throw Error('Changed B retained a stale result');
} else for (const [i, side] of ['a','b'].entries()) {
    await new Promise((resolve,reject)=>{
        const timer = setTimeout(()=>reject(Error('Picker timeout '+side)),5000);
        el(side).addEventListener('change',()=>{clearTimeout(timer);resolve();},{once:true});
        send({pick:side});
    });
    if (el('name-'+side).textContent !== clips[i].name) throw Error('Wrong clip for '+side);
}
if (phase==='excerpt') {
    for(const [i,side] of ['a','b'].entries()) el('start-'+side).value=clips[i].start;
    el('span').value='4';
}
if (el('compare').disabled) throw Error('Deck selection failed');
if (phase === 'source') {
    el('watch').click();
    const until=performance.now()+8000;
    const sources=()=>Array.from(el('originals').querySelectorAll('video'));
    while (performance.now()<until && (sources().length!==2 || sources().some(v=>v.paused || v.currentTime<.05)))
        await wait(20);
    if (sources().length!==2 || sources().some(v=>v.paused)) throw Error('Playback did not start');
    send({started:true});
    while (!document.hidden && performance.now()<until) await wait(25);
    const start=sources().map(v=>v.currentTime);
    await wait(600);
    const time=Number(el('timeline').value)/1000;
    if (!document.hidden || time<start[0]+.25)
        throw Error('Covered transport stopped: '+JSON.stringify({start,time}));
    send({resume:true,hidden:document.hidden});
    while (document.hidden && performance.now()<until) await wait(25);
    await wait(250);
    const now=Number(el('timeline').value)/1000;
    const actual=sources().map(v=>v.currentTime);
    if (document.hidden || now<=time || actual.length!==2 ||
        actual.some(t=>t<time || Math.abs(t-now)>.15))
        throw Error('Playback did not resume together: '+JSON.stringify({start,time,now,actual}));
    send({resumed:true,hidden:document.hidden});
    return true;
}
let hiddenDuringComparison = false;
function visibility() {
    if (document.hidden && el('show-tapes').disabled) {
        hiddenDuringComparison = true;
        if (cancelled) el('stop').click();
    }
}
document.addEventListener('visibilitychange', visibility);
function csv() {
    const create = URL.createObjectURL;
    const click = HTMLAnchorElement.prototype.click;
    let saved;
    try {
        URL.createObjectURL = blob => {
            if (blob.type === 'text/csv') saved = blob;
            return create.call(URL, blob);
        };
        HTMLAnchorElement.prototype.click = function() {
            if (this.download !== 'videobench-pairs.csv') throw Error('Unexpected download');
        };
        el('download').click();
    } finally {
        HTMLAnchorElement.prototype.click = click;
        URL.createObjectURL = create;
    }
    if (!saved) throw Error('No report blob');
    return saved.text();
}
const observer = new MutationObserver(async () => {
    if (el('show-tapes').disabled) return;
    observer.disconnect();
    document.removeEventListener('visibilitychange', visibility);
    try {
        const status = el('status').textContent;
        if (!hiddenDuringComparison || !document.hidden)
            throw Error('Did not finish during a real page hide: ' + status);
        if (cancelled) {
            if (!/cancelled/i.test(status) || !el('results').hidden || el('count').textContent)
                throw Error('Cancel exposed a result or failed: ' + status);
            send({phase, hidden:document.hidden});
        } else {
            if (el('results').hidden || (phase!=='excerpt' && el('count').textContent !== '32') || el('download').disabled)
                throw Error('Missing pairs: ' + status + ' / ' + el('count').textContent);
            if (!el('activity-summary').textContent.includes('decoded samples'))
                throw Error('Both decks must use native decoding');
            if (phase === 'warm' && !el('sampling-note').textContent.includes('Reused local A'))
                throw Error('Reference decoded twice');
            const rows=await csv();
            if (phase==='excerpt') {
                send({phase,hidden:document.hidden,csv:rows});
                return;
            }
            const first=Number(el('timeline').value);
            el('play').click();
            await wait(600);
            if (Number(el('timeline').value)<=first+2)
                throw Error('Matched playback stopped while hidden');
            send({phase, hidden:document.hidden, csv:rows});
        }
    } catch (e) { fail(e); }
});
observer.observe(el('show-tapes'), {attributes:true, attributeFilter:['disabled']});
el('compare').click();
if (!el('show-tapes').disabled) throw Error('Comparison never started');
return true;
