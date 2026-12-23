// Deterministic hiding during a desktop playback fallback. No player shims in production.
const assert = require('node:assert/strict');
const src = require('node:fs').readFileSync(require('node:path').join(__dirname,'../../lab/videobench/bench.js'),'utf8');
const slice = (a,b) => src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const doc = new EventTarget();
function hide(value) {
    doc.hidden = value;
    doc.dispatchEvent(new Event('visibilitychange'));
}
const setup = desktop => require('node:vm').runInNewContext([
    slice('function check(signal)','function grid('),
    slice('async function captureVisible','async function localClips'),
    'captureVisible'
].join('\n'),{document:doc, desktop, AbortController, status:()=>{}, display:()=>{}});
const tick = () => new Promise(r=>setImmediate(r));
(async()=>{
    const run=setup(true);
    let controller = new AbortController(), attempts=0;
    hide(false);
    const read = signal=>new Promise((resolve,reject)=>{
        attempts++;
        if (attempts===3) return resolve('complete');
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
    const done = run(controller.signal,'B',read);
    for (const i of [1,2]) {
        hide(true);
        await tick();
        assert.equal(attempts,i);
        hide(false);
        await tick();
    }
    assert.equal(await done,'complete');
    assert.equal(attempts,3);
    hide(true);
    const waiting = run(controller.signal,'A',read);
    controller.abort();
    await assert.rejects(waiting,{name:'AbortError'});
    hide(false);
    assert.equal(attempts,3);
    controller = new AbortController();
    const active = run(controller.signal,'B',read);
    controller.abort();
    await assert.rejects(active,{name:'AbortError'});
    assert.equal(attempts,4);
    await assert.rejects(run(new AbortController().signal,'B',()=>Promise.reject(new Error('decoder error'))),/decoder error/);
    const web = setup(false), s = new AbortController().signal;
    assert.equal(await web(s,'A',used=>used),s);
    console.log('PASS interrupted playback, resume twice, cancel waiting/active, decoder errors, unmodified web signal.');
})().catch(e=>{console.error(e);process.exitCode=1;});
