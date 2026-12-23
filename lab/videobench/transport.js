// SPDX-License-Identifier: LGPL-2.1-or-later
// Display the native pair map only. Browser preview samples use different clocks.
const mib = 1024 * 1024, cycle = 2 ** 33;
const int = (x, low, high) => Number.isSafeInteger(x) && low <= x && x <= high;
const raw = x => int(x, 0, cycle - 1);
const why = new Map([['Packet','Located'],['NoPes','No packet time'],['Ambiguous','Ambiguous time'],
    ['MissingFramePts','Missing picture time']]);

function check(ok, message) {
    if (!ok) throw new Error(message);
}

function readDeck(deck) {
    check(deck && typeof deck.sha256 === 'string' && /^[0-9a-f]{64}$/.test(deck.sha256) &&
        int(deck.bytes,188,256*mib) && deck.bytes%188===0 && int(deck.program,1,65535) &&
        int(deck.pid,1,8190) && Array.isArray(deck.frames) && int(deck.frames.length,1,4096),
        'Invalid recording identity, program, PID or picture count.');
    const offsets=new Set(), times=new Map();
    for (const row of deck.frames) {
        check(Array.isArray(row) && row.length===6, 'Invalid picture row.');
        const [pts, packet, offset, pes, dts, anchor]=row;
        check(why.has(anchor) && (pts===null ? anchor==='MissingFramePts' :
            Number.isSafeInteger(pts) && anchor!=='MissingFramePts'), 'Invalid picture timestamp.');
        if (pts!==null) {
            // One segment per deck. A repeated 33-bit time cannot identify a unique packet.
            const time=((pts%cycle)+cycle)%cycle;
            check(!times.has(time) || (anchor!=='Packet' && times.get(time)===anchor),
                'Conflicting anchors for the same picture time.');
            times.set(time,anchor);
        }
        if (anchor==='Packet') {
            check(int(packet,0,deck.bytes/188-1) && offset===packet*188 && !offsets.has(offset) &&
                raw(pes) && pes===((pts%cycle)+cycle)%cycle && (dts===null || raw(dts)),
                'Invalid transport packet position or timestamp.');
            offsets.add(offset);
        } else {
            check([packet,offset,pes,dts].every(x=>x===null),'Unresolved picture has packet data.');
        }
    }
}

// Return maximal gaps in displayed picture order, including heads and tails.
export function parseTransport(text) {
    check(typeof text==='string' && text.length<=2*mib,'Choose a transport report up to 2 MiB.');
    let doc;
    try { doc=JSON.parse(text); } catch { throw new Error('Could not read transport JSON.'); }
    check(doc?.format==='videobench.transport/1' && Array.isArray(doc.decks) &&
        doc.decks.length===2 && Array.isArray(doc.pairs) && doc.pairs.length<=4096,
        'Expected a GroovyVideoBench transport report.');
    const {decks,pairs}=doc;
    decks.forEach(readDeck);
    const next=[0,0], gaps=[[],[]];
    function advance(side,index) {
        if (index>next[side]) gaps[side].push([next[side],index-1]);
        next[side]=index+1;
    }
    for (const pair of pairs) {
        check(Array.isArray(pair) && pair.length===2 &&
            pair.every((x,s)=>int(x,next[s],decks[s].frames.length-1)),
            'Pair indices must increase within both recordings.');
        pair.forEach((x,s)=>advance(s,x));
    }
    decks.forEach((d,s)=>advance(s,d.frames.length));
    return {decks,pairs,gaps};
}

export async function verifyTransport(report, files, current=()=>true) {
    check(files.length===2 && files.every(Boolean),'Choose both original recordings in A and B order.');
    check(globalThis.crypto?.subtle,'File checks require HTTPS or localhost.');
    for (const [side,file] of files.entries()) {
        if (!current()) return false;
        const deck=report.decks[side], letter='AB'[side];
        const error='Recording '+letter+' does not match the report.';
        check(file.size===deck.bytes,error);
        const bytes=await file.arrayBuffer();
        if (!current()) return false;
        const hash=await crypto.subtle.digest('SHA-256',bytes);
        check(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')===deck.sha256,error);
    }
    return current();
}

export function mountTransport(pause) {
    const el=id=>document.getElementById('ts-'+id);
    const view=el('view'), file=el('file'), knobs=el('selector'), slider=el('position');
    const mode=el('mode'), state=el('status'), verify=el('verify');
    let data=null, ticket=0, range=null, verified=false;
    const note=text=>state.textContent=text;
    function draw() {
        const index=slider.valueAsNumber;
        const [side,start]=range || [];
        const pair=range ? [null,null] : data.pairs[index];
        if (range) pair[side]=start+index;
        el('label').textContent=(range?'Picture '+ 'AB'[side]+' '+pair[side]:'Pair '+(index+1)+' of '+data.pairs.length);
        el('prev').disabled=index===0;
        el('next').disabled=index>=Number(slider.max);
        for (const [s,i] of pair.entries()) {
            const card=el('deck-'+s), deck=data.decks[s];
            const values=card.querySelectorAll('dd');
            const frame=i===null?null:deck.frames[i];
            card.querySelector('h3').textContent='AB'[s]+' · '+(frame?'Picture '+i:'Unpaired');
            const [pts,packet,offset,pes,dts,anchor]=frame || [];
            const info=[deck.program,deck.pid,pts,packet,offset,pes,dts,frame?why.get(anchor):'No pair'];
            values.forEach((v,j)=>v.textContent=String(info[j]??'—'));
        }
    }
    function select() {
        const choice=mode.value;
        range=choice==='pairs'?null:choice.split('/').map(Number);
        slider.max=String(range?range[2]-range[1]:data.pairs.length-1);
        slider.min='0';
        slider.value='0';
        slider.disabled=slider.max==='0';
        draw();
    }
    function show() {
        mode.replaceChildren();
        if (data.pairs.length) mode.add(new Option('Matched pictures','pairs'));
        for (const [s,runs] of data.gaps.entries()) {
            for (const [a,b] of runs) {
                mode.add(new Option('Unpaired '+ 'AB'[s]+' · '+a+(a===b?'':'–'+b),[s,a,b].join('/')));
            }
        }
        mode.disabled=mode.length===1;
        const n=data.pairs.length;
        el('counts').textContent=n+(n===1?' pair':' pairs')+' · Unpaired A '+(data.decks[0].frames.length-n)+
            ' / B '+(data.decks[1].frames.length-n);
        knobs.hidden=false;
        el('help').open=false;
        select();
    }
    function clear() {
        ++ticket;
        data=null;
        verified=false;
        verify.hidden=knobs.hidden=true;
        mode.replaceChildren();
        for (const id of ['a','b','file']) el(id).value='';
        note('Open the JSON report from the native transport reader.');
    }
    async function checkInputs() {
        const id=++ticket;
        verified=false;
        knobs.hidden=true;
        note('Verifying both local recordings…');
        try {
            if (!await verifyTransport(data,[el('a').files[0],el('b').files[0]],()=>id===ticket)) return;
            verified=true;
            note('Both recordings match the report digests.');
            show();
        } catch (e) { if (id===ticket) note(e.message); }
    }
    async function read(input) {
        clear();
        const id=ticket;
        try {
            check(input.size<=2*mib,'Choose a report up to 2 MiB.');
            const text=await input.text();
            if (id!==ticket) return;
            data=parseTransport(text);
            verify.hidden=false;
            verify.open=false;
            note('Report only · Recordings unverified');
            show();
        } catch (e) { if (id===ticket) note(e.message); }
    }
    el('open').onclick=()=>{ pause();view.showModal();view.scrollTop=0; };
    el('close').onclick=()=>view.close();
    el('clear').onclick=clear;
    el('choose').onclick=()=>file.click();
    file.onchange=()=>{const input=file.files[0];if (input) read(input);};
    for (const key of ['a','b']) el(key).onchange=()=>{
        if (!data) return;
        ++ticket;
        verified=false;
        knobs.hidden=true;
        if (el('a').files.length && el('b').files.length) checkInputs();
        else note('Choose both original recordings in A and B order.');
    };
    el('unverify').onclick=()=>{
        ++ticket;
        el('a').value=el('b').value='';
        verified=false;
        verify.open=false;
        note('Report only · Recordings unverified');
        show();
    };
    view.addEventListener('close',()=>{
        if (!view.open && !verified && (knobs.hidden || el('a').files.length || el('b').files.length)) clear();
    });
    mode.onchange=select;
    slider.oninput=draw;
    el('prev').onclick=()=>{slider.stepDown();draw();};
    el('next').onclick=()=>{slider.stepUp();draw();};
    clear();
    return {clear};
}
