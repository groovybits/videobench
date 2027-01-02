import assert from 'node:assert/strict';
const base=new URL('../../lab/videobench/',import.meta.url).href;
const {mountPacketMonitor,validPacketSnapshot,showPacketSnapshot,selectTransportVideo}=await import(base+'transport.js');
const {createPacketMeter}=await import(base+'transport-picture.js');
const {saveProgram,verifyPrograms}=await import(base+'result-store.js');
const raw=Buffer.from((await import(base+'demo-mpts.js')).default,'base64');
const file=new File([raw],'demo.ts'), dupFile=new File([raw],'demo.ts');
const els=new Map();
class Node {
    constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.style={};this.width=960;this.height=112;this.clientWidth=960;this.value='1';}
    get valueAsNumber(){return +this.value;}
    append(...nodes){this.children.push(...nodes);}
    add(...nodes){this.append(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    setAttribute(k,v){this[k]=v;}
    contains(){return false;}
    querySelector(){return new Node('section');}
    getContext(){return {fillRect(){},strokeRect(){},fillText(){}};}
    after(){}
}
globalThis.document={createElement:t=>new Node(t),addEventListener(){},getElementById:id=>{
 if(id==='ts-arrival-file')return null;
 if(!els.has(id))els.set(id,new Node(id));
 return els.get(id);
}};
globalThis.Option=Node;
const picks={a:{file,program:202,pid:512},b:{file,program:101,pid:256}}, seen={};
const meter=mountPacketMonitor(null,{onReading(side,d){seen[side]=d;}});
const source=createPacketMeter(file.size);
source.push(raw);
const data=source.finish();
const wait=['a','b'].map(side=>meter.scan(side,file));
for(const side of ['a','b'])assert.equal(meter.snapshot(side,picks[side]),null);
await Promise.all(wait);
const result={}, media={}, transport={}, graphHost=new Node('host');
for(const side of ['a','b']){
 const pick=picks[side];
 assert.equal(seen[side].programs,2);
 meter.follow(side,pick);
 const snap=result[side]=meter.snapshot(side,pick);
 assert(snap);
 assert.equal(snap.sourceBytes,file.size);
 assert.equal(snap.packets,data.packets);
 assert.deepEqual(snap.video,data.pids.find(t=>t.pid===pick.pid).bins);
 assert.deepEqual(snap.pcrMs,data.pids.find(t=>t.pid===pick.pid).pcr);
 assert.equal(snap.pcrPid,pick.pid);
 assert(snap.pcrMs.some(x=>x===null) && snap.pcrMs.some(Number.isFinite));
 const played=media[side]=await selectTransportVideo(file,pick.program,pick.pid);
 const program=transport[side]=await saveProgram({file,video:played,selection:pick,options:[pick]},played);
 assert(validPacketSnapshot(snap,program));
 assert.equal(meter.snapshot(side,{...pick,file:dupFile}),null);
 assert.equal(meter.snapshot(side,{...pick,pid:pick.pid+1}),null);
 assert.equal(meter.snapshot(side,{...pick,program:303}),null);
 const saved=structuredClone(snap);
 for(const change of [s=>s.sourceBytes++, s=>s.packets++, s=>s.program++, s=>s.pid++, s=>s.pcrPid=null,
    s=>s.scope='selected', s=>s.programs=0, s=>s.bins[1]++, s=>s.pcrMs[0]=-1, s=>s.pcrMs[1]=Infinity,
    s=>s.video[0]=s.bins[0]+1, s=>s.video.length=95, s=>delete s.video[5], s=>s.extra='stray',
    s=>s.video.fill(0), s=>s.errors[5]=-1, s=>s.errors[0]=1e9]) {
   const bad=structuredClone(snap); change(bad); assert(!validPacketSnapshot(bad,program),change.toString());
 }
 snap.video.fill(0);
 assert.deepEqual(meter.snapshot(side,pick),saved);
 result[side]=saved;
 showPacketSnapshot(graphHost,side,saved);
 const panel=graphHost.children.at(-1),cursor=panel.children.find(n=>n.tag==='input');
 assert.equal(panel.dataset.side,side);
 assert.equal(panel.children.filter(n=>n.tag==='canvas').length,2);
 cursor.value=String(saved.pcrMs.findIndex(x=>x===null)+1);
 cursor.oninput();assert.match(cursor['aria-valuetext'],/No PCR interval/);
 cursor.value=String(saved.pcrMs.findIndex(Number.isFinite)+1);
 cursor.oninput();assert.match(cursor['aria-valuetext'],/ms peak PCR spacing/);
}
assert(await verifyPrograms({originalFiles:true,transport},media,createPacketMeter));
assert.equal(result.a.programs,2);
assert.equal(meter.snapshot('b',picks.a),null);
assert.equal(meter.snapshot('a',picks.b),null);
assert.notDeepEqual(result.a.video,result.b.video);
assert(!validPacketSnapshot(result.a,transport.b));
els.get('ts-program').value='202';els.get('ts-program').onchange();
els.get('ts-stream').value='513';els.get('ts-stream').onchange();
assert.deepEqual(meter.snapshot('b',picks.b),result.b);
assert.deepEqual(meter.snapshot('a',picks.a),result.a);
meter.reset('a');
assert.equal(meter.snapshot('a',picks.a),null);
assert.deepEqual(meter.snapshot('b',picks.b),result.b);
await meter.scan('a',media.a,null,true);
assert.equal(meter.snapshot('a',{...picks.a,file:media.a}),null);
assert.equal(seen.a.selectedCopy,true);
assert.match(els.get('ts-meter-note').textContent,/Selected video copy/);
assert.deepEqual(meter.snapshot('b',picks.b),result.b);
const old=meter.scan('a',file);
await meter.scan('a',dupFile);
await old;
assert.equal(meter.snapshot('a',picks.a),null);
assert.deepEqual(meter.snapshot('a',{...picks.a,file:dupFile}),result.a);
console.log('PASS built-in MPTS A/B snapshot validation, independent PID, tampering, gaps, re-scan, selected copy, archived programs',data.packets);

// A Mac picker hands the bridge a playable remux. Inspect the *original*
// recording from the grant, including its leading bytes. The meter's
// independently selected graph must never change the playback program.
const sourceBytes=Buffer.concat([Buffer.from('prefix!'),raw]);
const remux=new File(['remux'],'Test (TS copy 1 · P202 · video only).mp4');
const mac=mountPacketMonitor({postMessage:async({op,side,offset})=>{
    assert.equal(op,'transportChunk');
    assert.equal(side,'a');
    return {size:sourceBytes.length,grant:'test',program:202,pid:512,leadingBytes:7,
        data:sourceBytes.subarray(offset,offset+524288).toString('base64')};
}});
await mac.scan('a',remux,true);
const textSource=mac.textSource('a');
assert.equal(textSource.file,null);
assert.equal(textSource.head,7);
assert.equal(textSource.original,true);
assert.deepEqual(textSource.choices.map(({program,pid})=>[program,pid]),[[202,512]]);
const g=mac.snapshot('a',{file:remux});
assert.deepEqual(g,{...result.a,sourceBytes:sourceBytes.length,leadingBytes:7});
const {validRemuxPackets,verifyTapeFolder}=await import(base+'result-store.js');
const reference={side:'a',label:remux.name,ext:'mp4'};
const entry={packets:{a:g}};
assert(validRemuxPackets(entry,[reference]));
for (const extra of [{label:'Wrong (TS copy 2 · P101).mp4'},{ext:'mov'},{side:'b'}])
    assert(!validRemuxPackets(entry,[{...reference,...extra}]));
assert(!validRemuxPackets({packets:{a:{...g,leadingBytes:188}}},[reference]));
assert(!validRemuxPackets({...entry,vmaf:{}},[reference]));
assert(!validRemuxPackets(entry,[{...reference,label:'master.mp4'}]));
assert(validRemuxPackets(entry,[{...reference,label:'master.mp4'}],true));
console.log('PASS native remux reads original boundaries and binds graph to the selected program');

// The track in the grant must belong to the remux program, even while
// the user is inspecting a different PID in the analyzer.
async function audioSnapshot(audioPID) {
    const meter=mountPacketMonitor({postMessage:async({offset})=>({
        size:sourceBytes.length,grant:'test',program:202,pid:512,leadingBytes:7,audioPID,
        data:sourceBytes.subarray(offset,offset+524288).toString('base64')
    })});
    await meter.scan('a',remux,true);
    return meter.snapshot('a',{file:remux});
}
assert.equal(await audioSnapshot(257),null);
assert.equal(await audioSnapshot(512),null);
const av=await audioSnapshot(513);
assert.deepEqual(av,{...g,audioPID:513,audio:data.pids.find(row=>row.pid===513).bins});
assert(!validRemuxPackets({packets:{a:av}},[reference]));
assert(validRemuxPackets({packets:{a:av}},[{...reference,label:'Test (TS copy 1 · P202).mp4'}]));
for(const change of [s=>delete s.audio,s=>delete s.audioPID,s=>s.audio=null,s=>s.audioPID=null,
    s=>s.audioPID=15,s=>s.audioPID=8191,s=>s.audioPID=s.pid,s=>s.audioPID=128.5,
    s=>s.audio.pop(),s=>s.audio.fill(0),s=>s.audio[0]=-1,s=>s.audio[0]=s.bins[0]-s.video[0]+1,
    s=>{s.pcrPid=s.audioPID;s.audio[0]=0;s.pcrMs[0]=1;}]) {
    const bad=structuredClone(av);
    change(bad);
    assert(!validPacketSnapshot(bad,bad),change.toString());
}
console.log('PASS selected service audio PID, section counts, cross-program, mismatched, missing and invalid audio');

if (process.env.TAPEDECK) {
    const {execFileSync}=await import('node:child_process'),fs=await import('node:fs');
    const {join}=await import('node:path'),{tmpdir}=await import('node:os');
    const dir=fs.mkdtempSync(join(tmpdir(),'tape-packets-'));
    const file=name=>join(dir,name);
    const cli=(cmd,...args)=>JSON.parse(execFileSync(process.env.TAPEDECK,
        [cmd,file('library'),...args],{stdio:'pipe'}));
    try {
        fs.writeFileSync(file('master.mp4'),'remux');
        fs.writeFileSync(file('copy.mp4'),'other');
        let {id}=cli('add','Test packets',file('master.mp4'),file('copy.mp4'));
        cli('open',id,'VB01',file('pair'));
        const path=file('pair/Tape.json'),pair=JSON.parse(fs.readFileSync(path));
        pair.decks[0].label=remux.name;
        pair.settings.packets={a:g};
        fs.writeFileSync(path,JSON.stringify(pair));
        id=cli('record',id,'VB01',file('pair')).id;
        const [review]=cli('reviews',id,'VB01');
        const out=file('out');
        cli('open',id,'VB01',out,'--review',review.review_id);
        const verified=await verifyTapeFolder(fs.readdirSync(out).map(name=>new File([fs.readFileSync(join(out,name))],name)));
        assert.deepEqual(verified.tape.settings.packets,entry.packets);
        assert.equal(verified.review.history.at(-1).pairs,0);
        console.log('PASS packet-only Mac review → Rust TapeDeck → browser receipt without invented pairs');
    } finally {
        fs.rmSync(dir,{recursive:true,force:true});
    }
}
