// SPDX-License-Identifier: LGPL-2.1-or-later
import { drawTransportPicture, packetCount, createPacketMeter, incompleteVideoPES, matchesPCR, matchesPicturePTS, metadataMaxBytes, scanMetadata, selectTransportVideo } from './transport-picture.js?v=studio1815';
import { audioDiscontinuityFinding, cuePacketFinding, seiPacketFinding, packetFinding, packetPictureClock, nearestPacketPicture, withinPacketPictureRange } from './packet-finding.js?v=studio023';
import { validPacketSnapshot } from './result-store.js?v=studio110';
import { createTextScan } from './text-packets.js?v=studio074';
export { selectTransportVideo, validPacketSnapshot };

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
    const packets=deck && packetCount(deck);
    check(packets>0 && typeof deck.sha256 === 'string' && /^[0-9a-f]{64}$/.test(deck.sha256) &&
        int(deck.program,1,65535) &&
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
            check(int(packet,0,packets-1) && offset===packet*188 && !offsets.has(offset) &&
                raw(pes) && pes===((pts%cycle)+cycle)%cycle && (dts===null || raw(dts)),
                'Invalid transport packet position or timestamp.');
            offsets.add(offset);
        } else {
            check([packet,offset,pes,dts].every(x=>x===null),'Unresolved picture has packet data.');
        }
    }
}

const cueKinds=new Map([['Out','Out'],['In','In'],['ImmediateOut','Immediate out'],
    ['ImmediateIn','Immediate in'],['Cancel','Cancel'],['TimeSignal','Time signal']]);
const cueErrors=new Map([['length','Invalid length'],['header','Invalid header'],['crc','CRC mismatch'],
    ['protected_or_version','Protected or unsupported version'],['unspecified_length','Unspecified length'],
    ['stuffing','Invalid stuffing'],['components','Component splice unsupported'],
    ['unsupported_command','Unsupported command'],['incomplete','Incomplete section'],['pointer','Invalid pointer']]);

function validateCues({cues=[],cue_errors:errors=[],cue_descriptors:descriptors=[]},pids,packets) {
    const valid=ok=>check(ok,'Invalid SCTE-35 cue or section error.');
    valid(Array.isArray(cues) && Array.isArray(errors));
    function span(r,n) {
        valid(Array.isArray(r) && r.length===n && int(r[0],0,packets-1) && int(r[1],r[0],packets-1) &&
            int(r[2],1,8190) && pids.has(r[2]));
    }
    for (const r of errors) { span(r,4); valid(cueErrors.has(r[3])); }
    for (const r of cues) {
        span(r,10);
        const [,,,kind,id,pts,adjust,time,duration,auto]=r;
        valid(cueKinds.has(kind) && (kind==='TimeSignal' ? id===null : int(id,0,0xffffffff)));
        valid(raw(adjust) && (pts===null ? time===null :
            (kind==='Out'||kind==='In'||kind==='TimeSignal') && raw(pts) && time===(pts+adjust)%cycle));
        valid(duration===null ? auto===null :
            kind!=='Cancel' && kind!=='TimeSignal' && raw(duration) && (auto===0 || auto===1));
    }
    const byte=x=>int(x,0,255), next=new Map();
    valid(Array.isArray(descriptors));
    for (const r of descriptors) {
        valid(Array.isArray(r) && r.length===13);
        const [index,n,tag,status,id,type,duration,num,count,sub,total,upid,length]=r;
        valid(int(index,0,cues.length-1) && cues[index][3]==='TimeSignal' &&
            n===(next.get(index)||0) && n<=2036 && byte(tag) && (tag===2 || status==='Unsupported'));
        next.set(index,n+1);
        if (status==='Segment') {
            valid(int(id,0,0xffffffff) && [type,num,count,upid,length].every(byte) &&
                (duration===null || int(duration,0,2**40-1)) &&
                ((sub===null && total===null) || ([0x34,0x36,0x38,0x3a].includes(type) && byte(sub) && byte(total))));
        } else if (status==='Cancel') valid(int(id,0,0xffffffff) && r.slice(5).every(x=>x===null));
        else valid(['Unsupported','Components','Identifier','Length'].includes(status) && r.slice(4).every(x=>x===null));
    }
}

function signedClock(ticks) {
    const d=((ticks%cycle)+cycle)%cycle;
    return d===cycle/2 ? null : d>cycle/2 ? d-cycle : d;
}

// Use the raw 33-bit PES clock already checked against each signed picture
// time. Subtracting very large unwrapped JS timestamps could lose precision.
function pictureOffset(decks,pairs) {
    let offset=null;
    for (const [i,j] of pairs) {
        const a=decks[0].frames[i], b=decks[1].frames[j];
        if (a[5]!=='Packet' || b[5]!=='Packet') continue;
        const step=signedClock(b[3]-a[3]);
        if (step===null || (offset!==null && offset!==step)) return null;
        offset=step;
    }
    return offset;
}

// Mirror transport/examples/cue_diff.py. One group per splice event ID,
// independent of PID. A time signal has no splice ID, even when it carries
// a separately numbered segmentation descriptor. Retain the original rows.
export function compareCues({decks,pairs}) {
    const byEvent=new Map(), other=[], offset=pictureOffset(decks,pairs);
    const reports=decks.map(d=>d.transport);
    reports.forEach((t,side)=>{
        const descriptors=new Map();
        for (const row of t?.cue_descriptors || []) {
            if (!descriptors.has(row[0])) descriptors.set(row[0],[]);
            descriptors.get(row[0]).push(row);
        }
        function unpaired(r,kind,items=[]) {
            const sides=[[],[]];
            sides[side].push(r);
            other.push({id:null,kind,sides,descriptors:items});
        }
        (t?.cues || []).forEach((r,i)=>{
            const id=r[4];
            if (id===null) { unpaired(r,'TimeSignal',descriptors.get(i)); return; }
            if (!byEvent.has(id)) byEvent.set(id,{id,sides:[[],[]]});
            byEvent.get(id).sides[side].push(r);
        });
        for (const r of t?.cue_errors || []) unpaired(r,'Error');
    });
    const groups=[...byEvent.values()].sort((a,b)=>a.id-b.id).concat(other);
    for (const g of groups) {
        const counts=g.sides.map(rows=>new Set(rows.map(r=>JSON.stringify(r.slice(3)))).size);
        g.repeats=g.sides.map((rows,s)=>rows.length-counts[s]);
        g.cancels=g.sides.map(rows=>rows.filter(r=>r[3]==='Cancel').length);
        g.pictureDelta=offset;
        g.delta=null;
        const [a,b]=g.sides.map(rows=>rows[0]);
        if (g.kind==='Error') g.state='Section error';
        else if (g.id===null) g.state='No splice event ID';
        else if (g.cancels.some(Boolean)) g.state='Cancelled';
        else if (!a || !b) {
            const side=a?1:0;
            g.state=(reports[side]?.cues?'Missing ':'Unreported ')+'AB'[side];
        } else if (counts.some(n=>n>1)) g.state='Ambiguous';
        else if (a[3]!==b[3] || a[8]!==b[8] || a[9]!==b[9]) g.state='Command changed';
        else if (a[7]===null || b[7]===null) g.state='No scheduled PTS';
        else if (offset===null) g.state='No consistent picture offset';
        else {
            const corrected=b[7]-a[7]-offset;
            g.delta=signedClock(corrected);
            g.wrapped=g.delta!==null && g.delta!==corrected;
            g.state=g.delta===null?'Ambiguous half-cycle':g.delta?'Shifted':'Same time';
        }
    }
    return groups;
}

function validateCounters(deck) {
    const t=deck.transport;
    const packets=packetCount(deck), modulus=cycle*300, totals=new Map(), events=new Map();
    const valid=ok=>check(ok,'Inconsistent transport counters or clock window.');
    const row=(r,n)=>valid(Array.isArray(r) && r.length===n);
    valid(t && [t.pids,t.events,t.pcr,t.rates,t.tables].every(Array.isArray));
    let count=0, prior=-1;
    for (const r of t.pids) {
        row(r,5);
        const [pid,n,cc,pcr,tei]=r;
        valid(int(pid,prior+1,8191) && int(n,1,packets) && [cc,pcr,tei].every(x=>int(x,0,n)));
        totals.set(pid,{n,cc:0,tei:0,pcr:0});
        prior=pid;
        count+=n;
    }
    valid(count===packets && totals.has(deck.pid));
    validateCues(t,totals,packets);
    let barrier=-1, clock=null;
    for (const r of t.tables) {
        row(r,7);
        const [i,kind,program,pmt,pcr,patV,pmtV]=r;
        valid(int(i,barrier+1,packets-1));
        if (kind==='Invalidated') valid(r.slice(2).every(x=>x===null));
        else valid((kind==='Initial'||kind==='Changed') && program===deck.program &&
            int(pmt,1,8190) && int(pcr,0,8191) && int(patV,0,31) && int(pmtV,0,31));
        clock=pcr;
        barrier=i;
    }
    if ('carriage' in t) {
        valid(Array.isArray(t.carriage));
        const snapshots=new Set(t.tables.filter(r=>r[1]!=='Invalidated').map(r=>r[0]));
        let index=-1;
        for (const r of t.carriage) {
            row(r,7);
            const [i,pid,kind,lang,type,mag,page]=r;
            valid(snapshots.has(i) && i>=index && int(pid,1,8190) && pid!==deck.pid);
            index=i;
            if (kind==='DVB' || kind==='VBI') {
                valid(typeof lang==='string' && /^[a-z]{3}$/.test(lang) && int(type,0,31) &&
                    int(mag,1,8) && int(page,0,99));
            } else {
                valid(['VANC','SMPTE2038','AncHint','InvalidDVB','InvalidVBI'].includes(kind) &&
                    r.slice(3).every(item=>item===null));
            }
        }
    }
    prior=-1;
    const kinds=['cc','tei','discontinuity','invalid_pcr'];
    for (const r of t.events) {
        row(r,4);
        const [i,pid,kind,value]=r, total=totals.get(pid), rank=kinds.indexOf(kind);
        valid(int(i,prior,packets-1) && total && rank>=0);
        const event=events.get(i) || {pid,rank:-1};
        valid(event.pid===pid && rank>event.rank && value===(rank<2 ? ++total[kind] : 1));
        event.rank=rank;
        event[kind]=true;
        events.set(i,event);
        barrier=Math.max(barrier,i);
        prior=i;
    }
    // Reconstruct the final uninterrupted PCR segment, including short wraps.
    let first=-1,last=-1,samples=0,ticks=0,raw=0;
    prior=-1;
    for (const r of t.pcr) {
        row(r,3);
        const [i,pid,x]=r, event=events.get(i);
        valid(int(i,prior+1,packets-1) && totals.has(pid) && (!event || event.pid===pid) &&
            int(x,0,modulus-1+(event?.invalid_pcr || event?.tei ? 212 : 0)));
        prior=i;
        totals.get(pid).pcr++;
        if (event) event.pcr=true;
        if (i<barrier || pid!==clock || event?.invalid_pcr || event?.tei) continue;
        const step=(x+modulus-raw)%modulus;
        if (!samples || !step || step>2700000) { first=i; ticks=0; samples=1; }
        else { ticks+=step; samples++; }
        last=i;
        raw=x;
    }
    for (const e of events.values()) valid(!e.invalid_pcr || e.pcr);
    for (const [pid,,cc,pcr,tei] of t.pids) {
        const a=totals.get(pid);
        valid(a.cc===cc && a.pcr===pcr && a.tei===tei);
    }
    if (t.window===null) return valid(!t.rates.length);
    row(t.window,4);
    valid(samples>=3 && clock!==8191 && t.window.every((x,j)=>x===[clock,first,last,ticks][j]));
    // Native whole-bit apportionment. Each extra bit goes to a larger remainder
    // or, for equal remainders, a smaller PID. Compare the boundary in one pass.
    const scale=188n*8n*27000000n, d=BigInt(ticks);
    let up=null, down=-1n, sum=0n, clockPackets=0;
    count=0;
    prior=-1;
    for (const r of t.rates) {
        row(r,3);
        const [pid,n,bps]=r;
        valid(int(pid,prior+1,8191) && int(n,1,totals.get(pid)?.n) && int(bps,0,Number.MAX_SAFE_INTEGER));
        const num=BigInt(n)*scale, extra=BigInt(bps)-num/d;
        const rank=(num%d)*8192n+BigInt(8191-pid);
        valid(extra===0n || extra===1n);
        if (extra===1n) { if (up===null || rank<up) up=rank; }
        else if (rank>down) down=rank;
        if (pid===clock) clockPackets=n;
        prior=pid;
        count+=n;
        sum+=BigInt(bps);
    }
    valid(clockPackets>=samples-1 && clockPackets<totals.get(clock).n && count===last-first &&
        sum===(BigInt(count)*scale+d/2n)/d && (up===null || up>down));
}

// Return maximal gaps in displayed picture order, including heads and tails.
export function parseTransport(text) {
    check(typeof text==='string' && text.length<=2*mib && new TextEncoder().encode(text).length<=2*mib,
        'Choose a transport report up to 2 MiB.');
    let doc;
    try { doc=JSON.parse(text); } catch { throw new Error('Could not read transport JSON.'); }
    check(doc?.format==='videobench.transport/1' && Array.isArray(doc.decks) &&
        doc.decks.length===2 && Array.isArray(doc.pairs) && doc.pairs.length<=4096,
        'Expected a VideoBench transport report.');
    const {decks,pairs}=doc;
    decks.forEach(readDeck);
    decks.forEach(validateSei);
    decks.forEach(validateCaptions);
    decks.forEach(validateDigital);
    if (decks.some(d=>'transport' in d)) decks.forEach(validateCounters);
    decks.forEach(validateFileEvidence);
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

async function verifyRecording(deck,file,side,current) {
    check(globalThis.crypto?.subtle,'File checks require HTTPS or localhost.');
    const letter='AB'[side], error='Recording '+letter+' does not match the report.';
    check(file.size===deck.bytes,error);
    const bytes=new Uint8Array(await file.arrayBuffer());
    if (!current()) return;
    if (deck.tail_bytes) check(bytes[packetCount(deck)*188]===0x47,
        'Recording '+letter+' has no sync byte at the start of the incomplete final packet.');
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    if (!current()) return;
    check(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')===deck.sha256,error);
    return bytes;
}

export async function verifyTransport(report, files, current=()=>true, onVerified) {
    check(files.length===2 && files.every(Boolean),'Choose both original recordings in A and B order.');
    for (const [side,file] of files.entries()) {
        if (!current()) return false;
        const bytes=await verifyRecording(report.decks[side],file,side,current);
        if (!bytes) return false;
        if (onVerified) await onVerified(side,bytes);
    }
    return current();
}

// Original packet order can run backwards as we step through decoded B pictures.
function lastAt(rows, packet) {
    if (packet==null) return null;
    let lo=0, hi=rows.length;
    while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if (rows[mid][0]<=packet) lo=mid+1;
        else hi=mid;
    }
    return rows[lo-1];
}

// The two axes use each recording's own packet coordinates. Only a saved
// picture ID can change the selection. Error flags never create a new pair.
function pictureTargets(data,side) {
    const targets=new Array(data.decks[side].frames.length);
    data.pairs.forEach((pair,i)=>targets[pair[side]]=['pairs',i]);
    for (const [a,b] of data.gaps[side]) {
        const key=[side,a,b].join('/');
        for (let i=a;i<=b;i++) targets[i]=[key,i-a];
    }
    return targets;
}

function mountStrip(canvas, data, side, jump) {
    const {frames,transport}=data.decks[side];
    const count=packetCount(data.decks[side]);
    const targets=pictureTargets(data,side);
    const points=frames.flatMap((row,i)=>row[1]===null?[]:[[row[1],i]])
        .sort((a,b)=>a[0]-b[0]);
    canvas.width=900;
    canvas.height=100;
    const ctx=canvas.getContext('2d');
    const x=p=>Math.round(p*(canvas.width-1)/Math.max(1,count-1));
    for (const [packet,i] of points) {
        const paired=targets[i][0]==='pairs';
        ctx.fillStyle=paired?'#82e9cf':'#ffc181';
        ctx.fillRect(x(packet)-2,paired?10:45,5,31);
    }
    ctx.fillStyle='#ff7a80';
    for (const [packet] of transport.events) ctx.fillRect(x(packet)-2,80,6,20);
    for (const [packet,,,,,status] of data.decks[side].tables_detail||[])
        if (status!=='ok') ctx.fillRect(x(packet)-2,80,6,20);
    if (!points.length) {
        canvas.hidden=true;
        return ()=>{};
    }
    const background=ctx.getImageData(0,0,canvas.width,canvas.height);
    canvas.tabIndex=0;
    canvas.setAttribute('role','slider');
    canvas.setAttribute('aria-label','AB'[side]+' · Jump by packet to a located picture');
    canvas.setAttribute('aria-valuemin','0');
    canvas.setAttribute('aria-valuemax',String(count-1));
    let position=-1;
    function choose(i) {
        jump(...targets[points[i][1]]);
    }
    canvas.onclick=e=>{
        const rect=canvas.getBoundingClientRect();
        const packet=(e.clientX-rect.left-canvas.clientLeft)/canvas.clientWidth*(count-1);
        const j=points.findIndex(([p])=>p>=packet);
        if (j<0) choose(points.length-1);
        else choose(j && packet-points[j-1][0]<=points[j][0]-packet ? j-1 : j);
    };
    canvas.onkeydown=e=>{
        const last=points.length-1;
        const next={Home:0,End:last,ArrowLeft:position-1,ArrowRight:position+1,
            ArrowDown:position-1,ArrowUp:position+1}[e.key];
        if (!Number.isInteger(next)) return;
        e.preventDefault();
        choose(Math.max(0,Math.min(next,last)));
    };
    return (packet,event=false)=>{
        ctx.putImageData(background,0,0);
        position=points.findIndex(([p])=>p===packet);
        canvas.setAttribute('aria-valuenow',String(packet??0));
        canvas.setAttribute('aria-valuetext',event?'Event packet '+packet:position<0?'No selected packet':
            'Picture '+points[position][1]+', packet '+packet);
        if (position<0 && !event) return;
        ctx.fillStyle='#fff';
        ctx.fillRect(x(packet)-3,0,7,100);
    };
}

// One PMT can advertise several pages on the same PID, or a PID with no
// recorded packets. Expire the whole set when that snapshot ceases to apply.
export function carriageLabel([,pid,kind,lang,type,mag,page]) {
    const label='PID '+pid+' · ';
    if (kind==='DVB' || kind==='VBI') {
        return label+kind+' teletext · '+lang+' · Page '+mag+String(page).padStart(2,'0')+' · Type '+type;
    }
    const labels={VANC:'VANC registration',SMPTE2038:'SMPTE 2038 descriptor',
        AncHint:'Empty ancillary descriptor',InvalidDVB:'Invalid DVB descriptor',InvalidVBI:'Invalid VBI descriptor'};
    return label+labels[kind];
}

function mountCarriage(add,rows,letter) {
    const byTable=new Map();
    for (const row of rows) {
        if (!byTable.has(row[0])) byTable.set(row[0],[]);
        byTable.get(row[0]).push(row);
    }
    const title=add('p'), picker=add('select'), info=add('p');
    title.className='ts-clock';
    picker.setAttribute('aria-label',letter+' private stream descriptor');
    info.className='ts-carriage';
    let previous;
    return table=>{
        if (previous===table && previous!==undefined) return;
        previous=table;
        picker.replaceChildren();
        const list=byTable.get(table?.[0])||[];
        title.textContent='PMT descriptors · '+(!table || table[1]==='Invalidated'?'Unavailable':
            list.length?list.length+' listed':'None listed');
        picker.hidden=list.length<2;
        info.textContent='';
        picker.onchange=null;
        if (!list.length) return;
        if (!picker.hidden) {
            const options=document.createDocumentFragment();
            for (const row of list) options.append(new Option(carriageLabel(row)));
            picker.append(options);
        }
        picker.onchange=()=>{info.textContent=carriageLabel(list[Math.max(0,picker.selectedIndex)]);};
        picker.onchange();
    };
}

// File observations are optional so older reports retain their original meaning.
// A valid table section or an audio timestamp never creates a picture match.
function validateFileEvidence(deck) {
    const packets=packetCount(deck);
    const valid=ok=>check(ok,'Invalid transport track or table evidence.');
    if (deck.audio===undefined && deck.tables_detail===undefined) return;
    valid(deck.transport && Array.isArray(deck.transport.pids));
    const pids=new Map(deck.transport.pids.map(([pid,n])=>[pid,n]));
    if ('audio' in deck) {
        valid(Array.isArray(deck.audio) && deck.audio.length<=256);
        let pid=0;
        const offsets=new Set();
        for (const track of deck.audio) {
            valid(Array.isArray(track) && track.length===5);
            const [next,codec,rate,channels,anchors]=track;
            valid(int(next,pid+1,8190) && next!==deck.pid && typeof codec==='string' && /^[a-z0-9_]{1,48}$/.test(codec) &&
                (rate===null || int(rate,1,768000)) && (channels===null || int(channels,1,256)) &&
                Array.isArray(anchors) && anchors.length<=(pids.get(next)??0));
            pid=next;
            const times=new Set();
            let previous=-1;
            for (const item of anchors) {
                valid(Array.isArray(item) && item.length===2 && int(item[0],previous+1,packets-1) &&
                    raw(item[1]) && !times.has(item[1]) && !offsets.has(item[0]));
                previous=item[0];
                times.add(item[1]);
                offsets.add(previous);
            }
        }
        valid(!deck.frames.some(row=>offsets.has(row[1])));
    }
    if ('tables_detail' in deck) {
        valid(Array.isArray(deck.tables_detail));
        let end=-1;
        for (const section of deck.tables_detail) {
            valid(Array.isArray(section) && section.length===7);
            const [first,last,pid,id,version,status,services]=section;
            valid(int(first,0,packets-1) && int(last,Math.max(end,first),packets-1) && pids.has(pid) &&
                (pid===0 || pid===17 || (int(pid,32,8190) && pid!==deck.pid)) &&
                (id===null || int(id,0,255)) && Array.isArray(services) && services.length<=253);
            end=last;
            if (status==='ok') {
                valid(int(version,0,31) && (pid===17 ? id===66 || id===70 : pid===0 ? id===0 :
                    id===2 && services.length===1 && services[0]===deck.program));
                let service=0;
                for (const n of services) {valid(int(n,service+1,65535));service=n;}
            } else valid(['crc','incomplete','invalid','continuity'].includes(status) &&
                version===null && !services.length);
        }
    }
}

// The enclosing short recording has one clock segment. A transport fault
// between two actual observations makes a relative reading ambiguous.
function barrier(deck,pid,left,right) {
    const first=Math.min(left,right), last=Math.max(left,right);
    return deck.transport.events.some(([packet,stream,kind])=>packet>=first && packet<=last &&
        (stream===pid || stream===deck.pid || kind==='discontinuity' || kind==='invalid_pcr')) ||
        deck.transport.tables.some(([packet,kind])=>packet>=first && packet<=last && kind!=='Initial');
}

export function nearestAudio(deck,track,picture) {
    const row=deck.frames[picture];
    if (!track || !row || row[5]!=='Packet') return null;
    let found=null;
    for (const [packet,pts] of track[4]) {
        const ticks=signedClock(pts-row[3]);
        if (ticks===null) continue;
        if (!found || Math.abs(ticks)<Math.abs(found.ticks) ||
            (Math.abs(ticks)===Math.abs(found.ticks) && ticks<found.ticks)) found={packet,pts,ticks};
    }
    return found && !barrier(deck,track[0],row[1],found.packet) ? found : null;
}

// Describe the two first PES starts against the first matched video pair.
// No claim about content sync, decoder priming, or common audio is implied.
export function trackStart(data,tracks) {
    const first=data.pairs[0];
    if (!first) return null;
    const values=data.decks.map((d,s)=>{
        const frame=d.frames[first[s]], track=tracks[s], audio=track?.[4][0];
        if (!audio || frame[5]!=='Packet' || barrier(d,track[0],frame[1],audio[0])) return null;
        return signedClock(audio[1]-frame[3]);
    });
    if (values.includes(null)) return null;
    const delta=values[1]-values[0];
    return Math.abs(delta)<cycle/2 ? [...values,delta] : null;
}

const clockMs=ticks=>(ticks>0?'+':'')+Number((ticks/90).toFixed(3))+' ms';

function mountAudio(data,active,note) {
    const choices=[], redraw=[];
    const enabled=data.decks.some(d=>d.audio!==undefined);
    active.hidden=!enabled;
    note.hidden=!enabled;
    note.textContent='';
    active.replaceChildren();
    if (!enabled) return ()=>{};
    function compare() {
        const start=trackStart(data,choices);
        note.textContent=(start?'First verified audio PTS relative to picture pair 1 · A '+clockMs(start[0])+
            ' · B '+clockMs(start[1])+' · B − A '+clockMs(start[2])+' ('+start[2]+' ticks)':
            'First verified audio PTS comparison unavailable')+
            '. These are packet timestamps. Encoder delay and trimming can change them independently of lip sync.';
    }
    for (const [s,d] of data.decks.entries()) {
        const article=document.createElement('article');
        const make=(tag,text='')=>{
            const child=document.createElement(tag);
            child.textContent=text;
            article.append(child);
            return child;
        };
        active.append(article);
        const side='AB'[s];
        make('h3',side+' · Audio');
        if (!d.audio?.length) {
            make('p',d.audio?'No audio track listed':'Audio unmeasured');
            continue;
        }
        const select=make('select');
        select.setAttribute('aria-label',side+' audio PID');
        for (const [pid,codec] of d.audio) select.add(new Option('PID '+pid+' · '+codec.toUpperCase(),String(pid)));
        const label=make('p'), detail=make('p');
        detail.className='ts-clock';
        let index=null;
        function show(picture) {
            index=picture;
            const found=nearestAudio(d,choices[s],picture);
            detail.textContent=found?'Nearest PTS '+found.pts+' · Packet '+found.packet+' · '+
                clockMs(found.ticks)+' from picture '+index:(picture===null?'No picture selected':'No reliable audio timestamp');
        }
        select.onchange=()=>{
            const track=choices[s]=d.audio[select.selectedIndex];
            label.textContent=(track[2]??'—')+' Hz · '+(track[3]??'—')+' ch · '+track[4].length+' PES timestamps';
            show(index);
            compare();
        };
        select.onchange();
        redraw.push(pair=>show(pair[s]));
    }
    compare();
    return pair=>redraw.forEach(update=>update(pair));
}

export function nearestPicture(deck,packet) {
    let best=null;
    for (const [id,f] of deck.frames.entries()) {
        if (f[5]!=='Packet') continue;
        const distance=Math.abs(packet-f[1]);
        if (!best || distance<best.distance || (distance===best.distance && f[1]<best.packet))
            best={id,packet:f[1],pts:f[0],distance};
    }
    return best;
}

const sectionNames=new Map([[0,'PAT'],[2,'PMT'],[66,'SDT'],[70,'Other SDT']]);
const sectionStatus=new Map([['crc','CRC error'],['incomplete','Incomplete'],['invalid','Invalid'],
    ['continuity','Continuity error'],['ok','CRC valid']]);

function mountSections(add,deck,letter,seek) {
    const sections=deck.tables_detail;
    if (!sections) return;
    const issues=sections.filter(r=>r[5]!=='ok');
    const label=add('p',sections.length+' table sections · '+issues.length+' flagged');
    label.className='ts-clock';
    if (!sections.length) return;
    const view=add('select');
    view.setAttribute('aria-label',letter+' table sections');
    const sets=[];
    function group(rows,name) {
        if (!rows.length) return;
        sets.push(rows);
        view.add(new Option(name+' · '+rows.length));
    }
    group(issues,'Flagged');
    group(sections,'All sections');
    for (const [id,name] of sectionNames) group(sections.filter(r=>r[3]===id),name);
    const slider=add('input');
    slider.type='range';
    slider.min=0;
    slider.setAttribute('aria-label',letter+' section index');
    const detail=add('p');
    detail.className='ts-section-info';
    const go=add('button');
    go.type='button';
    go.className='console-key ts-section-jump';
    const current=()=>sets[view.selectedIndex];
    slider.oninput=()=>{
        const [start,end,pid,id,version,status,services]=current()[slider.valueAsNumber];
        const pos=start===end?start:start+'–'+end;
        const desc=(sectionNames.get(id)??'Table '+(id??'—'))+' · PID '+pid+' · Packet '+pos+
            ' · '+sectionStatus.get(status);
        detail.textContent=desc+(version===null?'':' · v'+version+' · Programs '+(services.join(', ')||'—'));
        slider.setAttribute('aria-valuetext',desc);
        const point=nearestPicture(deck,start);
        go.disabled=!point;
        go.textContent=point?'Go to picture '+point.id+' · PTS '+point.pts:'No located picture';
        go.onclick=point?()=>seek(point.id):null;
    };
    view.onchange=()=>{
        slider.max=current().length-1;
        slider.disabled=current().length===1;
        slider.value=0;
        slider.oninput();
    };
    view.onchange();
}

function tailNote(deck) {
    const n=deck.tail_bytes;
    return 'Incomplete final packet · '+n+(n===1?' byte':' bytes')+' excluded';
}

function mountCounters(card, data, side, jump, evidence) {
    const deck=data.decks[side], letter='AB'[side];
    const {pids,events,tables,pcr,window:period,rates}=deck.transport;
    card.replaceChildren();
    function add(type, text='') {
        const el=document.createElement(type);
        el.textContent=text;
        card.append(el);
        return el;
    }
    add('h3',letter+' · '+packetCount(deck)+' packets');
    if (deck.tail_bytes) add('p',tailNote(deck));
    const point=mountStrip(add('canvas'),data,side,jump);
    add('p',pids.length+' PIDs · '+pcr.length+' PCR samples');
    const total=i=>pids.reduce((sum,row)=>sum+row[i],0);
    add('p',total(2)+' continuity errors · '+total(4)+' transport errors');
    const clocks=new Map();
    for (const row of pcr) {
        const pid=row[1];
        if (!clocks.has(pid)) clocks.set(pid,[]);
        clocks.get(pid).push(row);
    }
    const clock=add('p');
    clock.className='ts-clock';
    const clockJump=add('button');
    clockJump.type='button';
    clockJump.className='console-key ts-pcr-jump';
    if (period) {
        const [pid,start,end,ticks]=period;
        const bps=rates.reduce((sum,row)=>sum+row[2],0);
        add('p','Multiplex '+bps+' bit/s · PCR PID '+pid+' · packets '+(start+1)+'–'+end+' · '+ticks+' ticks');
    } else add('p','Rate unavailable · No confirmed continuous window');
    const select=add('select');
    select.setAttribute('aria-label',letter+' packet identifier');
    const options=document.createDocumentFragment();
    for (const [pid] of pids) options.append(new Option('PID '+pid+(pid===deck.pid?' · Video':''),String(pid)));
    select.append(options);
    const detail=add('p');
    select.value=String(deck.pid);
    select.onchange=()=>{
        const [pid,n,cc,samples,tei]=pids[select.selectedIndex];
        const rate=rates.find(r=>r[0]===pid);
        detail.textContent=n+' packets · '+cc+' CC · '+tei+' TEI · '+samples+' PCR'+
            (rate?' · '+rate[2]+' bit/s over '+rate[1]+' packets':'');
    };
    select.onchange();
    const carriage=data.decks.some(d=>d.transport.carriage?.length)?
        mountCarriage(add,deck.transport.carriage||[],letter):null;
    const names={cc:'Continuity count',tei:'Transport error count',
        discontinuity:'Discontinuity flag',invalid_pcr:'Invalid PCR'};
    const history=[...events,...tables].sort((a,b)=>a[0]-b[0]);
    const targets=pictureTargets(data,side);
    if (history.length) {
        const event=add('p');
        const slider=add('input');
        slider.type='range';
        slider.setAttribute('aria-label',letter+' packet and table events');
        slider.min=0;
        slider.max=history.length-1;
        slider.disabled=history.length===1;
        slider.value=0;
        const seek=add('button');
        seek.type='button';
        seek.className='console-key ts-event-jump';
        slider.oninput=()=>{
            const i=slider.valueAsNumber;
            const [n,key,kind,x,y,pat,pmt]=history[i];
            const label=typeof key==='number'?names[kind]+' '+x+' · PID '+key:
                key==='Invalidated'?'Tables invalidated':key+' · Program '+kind+' · PMT PID '+x+
                ' · PCR PID '+y+' · PAT v'+pat+' · PMT v'+pmt;
            const videoCC=key===deck.pid && kind==='cc', videoTEI=key===deck.pid && kind==='tei';
            const measured=videoCC && evidence?.incompletePES?.get(n);
            event.textContent='Event '+(i+1)+'/'+history.length+' · Packet '+n+' · '+label+
                (videoCC || videoTEI?' · Byte '+n*188:'')+
                (measured?' · CC expected '+measured.expected+', saw '+measured.observed+
                    ' · Next video PES at packet '+measured.packet+' is incomplete ('+
                    measured.size+' of '+measured.length+' declared bytes)':'');
            slider.setAttribute('aria-valuetext',event.textContent);
            point(n,true);
            const scoped=typeof key!=='number' || key===deck.pid || evidence?.serviceEvents?.has(n);
            const target=scoped && !videoCC && !videoTEI?nearestPicture(deck,n):null;
            seek.disabled=!target;
            seek.textContent=target?'Go to picture '+target.id+' · PTS '+target.pts+
                (typeof key==='number' && key!==deck.pid?' · Program '+deck.program+' context':''):
                videoCC?'No reliable frame at this continuity error':
                videoTEI?'Reliable picture PTS unavailable at this TEI flag':
                !scoped?'No verified link to Program '+deck.program:'No located picture';
            seek.onclick=target?()=>jump(...targets[target.id]):null;
        };
        slider.oninput();
    }
    mountSections(add,deck,letter,id=>jump(...targets[id]));
    return packet=>{
        point(packet);
        const table=lastAt(tables,packet);
        carriage?.(table);
        const row=lastAt(clocks.get(table?.[4])||[],packet);
        const flag=lastAt(events,packet);
        const sample=row && row[0]>=table[0] && (!flag || row[0]>flag[0]) ? row : null;
        clock.textContent='Picture packet '+(packet??'—')+' · Prior PCR '+
            (sample?sample[2]+' at packet '+sample[0]:'—');
        const target=nearbyPCRPicture(evidence?.pcrPictures,sample,packet);
        clockJump.hidden=!target;
        clockJump.textContent=target?'Go to picture '+target.id+' · PTS − PCR '+clockMs(target.ticks/300)+
            ' ('+(target.ticks>0?'+':'')+target.ticks+' ticks at 27 MHz)':'';
        clockJump.onclick=target?()=>jump(...targets[target.id]):null;
    };
}

function verifiedPCRPictures(bytes,deck,scan,meter) {
    const [pid,first,last,ticks]=deck.transport.window;
    const service=scan.programs.find(row=>row.program===deck.program);
    if (service?.pcr!==pid || !service.streams.some(row=>row.pid===deck.pid && row.kind==='video') ||
        !meter.stableProgram(deck.program)) return;
    const run=meter.rates(deck.program);
    if (!run || run.first!==first || run.last!==last || run.ticks!==ticks) return;
    const samples=deck.transport.pcr.filter(row=>row[1]===pid && row[0]>=first && row[0]<=last);
    if (samples.length!==run.samples || !samples.every(row=>matchesPCR(bytes,row))) return;
    const modulus=cycle*300, origin=samples[0][2];
    const elapsed=time=>(time-origin+modulus)%modulus;
    const pictures=[];
    for (const [id,frame] of deck.frames.entries()) {
        if (frame[0]===null) return;
        const time=elapsed(((frame[0]%cycle+cycle)%cycle)*300);
        if (time>ticks) continue;
        const usable=frame[5]==='Packet' && frame[1]>=first && frame[1]<=last;
        if (usable && !matchesPicturePTS(bytes,deck.pid,frame)) return;
        pictures.push([time,usable?id:null]);
    }
    pictures.sort((a,b)=>a[0]-b[0]);
    return {first,last,pictures,times:new Map(samples.map(row=>[row,elapsed(row[2])]))};
}

function nearbyPCRPicture(span,sample,packet) {
    if (!span || packet<span.first || packet>span.last) return null;
    const time=span.times.get(sample);
    if (time===undefined) return null;
    const after=span.pictures.findIndex(([pts])=>pts>=time);
    if (after<0) return null;
    const [next,id]=span.pictures[after];
    if (next===time) return id===null?null:{id,ticks:0};
    if (!after) return null;
    const [prev,priorID]=span.pictures[after-1];
    if (next-time===time-prev) return null;
    const target=next-time<time-prev?{id,ticks:next-time}:{id:priorID,ticks:prev-time};
    return target.id===null?null:target;
}

// Compare only recorded message structure. No payload bytes are exported.
const seiKinds=new Map([
    ['RegisteredT35',['Registered T.35',4]],['Unregistered',['Unregistered user data',5]],
    ['Cea608',['CEA-608 marker',4]],['Cea708',['CEA-708 marker',4]],['CeaMixed',['CEA-608 / 708 markers',4]],
    ['Hdr10Plus',['HDR10+ marker',4]],['MasteringDisplay',['Mastering display',137,24]],
    ['ContentLight',['Content light',144,4]],['AlternativeTransfer',['Transfer characteristic',147,1]],
    ['Other',['Other']]
]);
const seiNals=new Map([['Avc','AVC'],['HevcPrefix','HEVC prefix'],['HevcSuffix','HEVC suffix']]);
const captionMarker=row=>['Cea608','Cea708','CeaMixed'].includes(row[8]);

// Hosted players forbid page connections. Use the same local decoder worker as
// the captions tab. Send only the bounded, verified snapshot of this program.
async function readCaptionTrack(bytes,track) {
    if (typeof Worker==='undefined') {
        const scan=await createTextScan(track);
        scan.push(bytes);
        return scan.finish();
    }
    const worker=new Worker(new URL('./text-worker.js?v=studio074',import.meta.url),{type:'module'});
    try {
        return await new Promise((resolve,reject)=>{
            const failed=()=>reject(Error('Caption evidence unavailable.'));
            worker.onerror=event=>{event.preventDefault();failed();};
            worker.onmessageerror=failed;
            worker.onmessage=({data})=>{
                if (data?.result) resolve(data.result);
                else if (!Number.isFinite(data?.progress)) failed();
            };
            worker.postMessage({file:new Blob([bytes]),size:bytes.byteLength,head:0,track});
        });
    } finally {
        worker.terminate();
    }
}

async function readSeiCaption(bytes,deck,evidence) {
    const markers=[...evidence.seiPictures].filter(row=>captionMarker(row) && row[8]!=='Cea708');
    if (!markers.length) return;
    const {tracks,warnings,origin}=await readCaptionTrack(bytes,{pid:deck.pid,type:27,teletext:[]});
    const track=tracks.find(t=>t.id==='CC1');
    if (warnings.length || !track || track.issues.length) return;
    const cue=track.cues.find(c=>c.text);
    if (!cue) return;
    const pts=((origin+cue.pts)%cycle+cycle)%cycle;
    const rows=markers.filter(row=>row[4]===pts);
    const [row]=rows;
    // Several verified messages can belong to the same picture.
    if (row && rows.every(other=>other[0]===row[0])) return {row,text:cue.text};
}

export async function verifyTransportEvidence(report,files,current=()=>true) {
    check(files.length===2 && files.every(Boolean),'Choose both original recordings in A and B order.');
    const evidence=[], errors=[];
    for (const [side,file] of files.entries()) {
        if (!current()) return;
        const deck=report.decks[side];
        let bytes;
        try { bytes=await verifyRecording(deck,file,side,current); }
        catch (error) { errors[side]=error; continue; }
        if (!bytes) return;
        const metadata=deck.transport?.cues?.length || deck.sei?.some(row=>row[0]!==null && row[5]==='Avc');
        const pcrWindow=deck.transport?.window;
        const events=deck.transport?.events||[];
        const requested=new Set(events.filter(([,pid,kind])=>pid===deck.pid && kind==='cc').map(([packet])=>packet));
        const checkService=events.some(([,pid])=>pid!==deck.pid);
        if (bytes.length>8*mib || (!pcrWindow && !checkService && !requested.size && (!metadata || bytes.length%188))) continue;
        try {
            const faults=new Map();
            const meter=createPacketMeter(bytes.length,null,false,pcrWindow || checkService?[deck.program]:[],requested.size?
                (packet,pid,expected,observed)=>{
                    if (pid===deck.pid && requested.has(packet)) faults.set(packet,{expected,observed});
                }:undefined);
            meter.push(bytes);
            const scan=meter.finish();
            const observed=evidence[side]=(metadata && bytes.length%188===0 ? scanMetadata(bytes,scan,deck):null) || {};
            if (observed.cues?.every(cue=>!cue.error) && !scan.discontinuities) {
                const service=scan.programs.find(p=>p.program===deck.program);
                const cue=service?.streams.find(t=>t.kind==='cue');
                if (cue && service.streams.some(t=>t.kind==='video' && t.pid===deck.pid) &&
                    !scan.programs.some(p=>p!==service && p.streams.some(t=>t.pid===cue.pid))) {
                    observed.verifiedCueEvents={pid:cue.pid,rows:observed.cues};
                }
            }
            if (checkService && meter.stableProgram(deck.program)) {
                const service=scan.programs.find(p=>p.program===deck.program);
                if (service?.streams.some(t=>t.kind==='video' && t.pid===deck.pid)) {
                    const members=new Set(service.streams.map(t=>t.pid));
                    if (service.pcr!==8191) members.add(service.pcr);
                    observed.serviceEvents=new Set(events.filter(([packet,pid])=>{
                        const offset=packet*188;
                        return pid!==deck.pid && members.has(pid) &&
                            ((bytes[offset+1]&31)<<8 | bytes[offset+2])===pid;
                    }).map(([packet])=>packet));
                }
            }
            if (pcrWindow) observed.pcrPictures=verifiedPCRPictures(bytes,deck,scan,meter);
            if (faults.size) observed.incompletePES=incompleteVideoPES(bytes,deck.pid,faults);
            if (observed?.seiPictures?.size) observed.seiCaption=await readSeiCaption(bytes,deck,observed);
        } catch { /* Keep report diagnostics when the evidence cannot be verified. */ }
    }
    if (current()) return {evidence,errors};
}

export function seiCaptionComparison(data,evidence) {
    const changes=data.decks.map((_,side)=>{
        const caption=evidence?.[side]?.seiCaption;
        const target=caption && pictureTargets(data,side)[caption.row[0]];
        return target && {...caption,target};
    });
    return changes.every(Boolean) ? changes : null;
}

function validateSei(deck) {
    if (!('sei' in deck)) return;
    const valid=ok=>check(ok,'Invalid SEI record or picture association.');
    valid(Array.isArray(deck.sei));
    const packets=packetCount(deck);
    let previous=-1, messages=0, isAvc;
    for (const row of deck.sei) {
        valid(Array.isArray(row) && row.length===9);
        const [id,packet,offset,pes,pts,nal,type,size,kind]=row;
        valid(int(packet,0,packets-1) && int(offset,packet*188+4,(packet+1)*188-1) &&
            offset>=previous && int(pes,0,packet) && (pts===null || raw(pts)) && seiNals.has(nal) &&
            int(type,0,0xffffff) && int(size,0,65536) && seiKinds.has(kind));
        messages=offset===previous?messages+1:1;
        isAvc??=nal==='Avc';
        valid(messages<=256 && isAvc===(nal==='Avc'));
        previous=offset;
        const [,expected,bytes]=seiKinds.get(kind);
        valid((expected===undefined || type===expected) && (bytes===undefined || bytes===size));
        if (id===null) continue;
        valid(int(id,0,deck.frames.length-1) && deck.frames[id][5]==='Packet' &&
            deck.frames[id][1]===pes && deck.frames[id][3]===pts);
    }
}

export function compareSei(a,b) {
    if (!a || !b) return 'No two-sided comparison';
    if (!a.length && !b.length) return 'No messages on this pair';
    if (!a.length || !b.length) return 'Messages only on '+(a.length?'A':'B');
    // A remux may move packet addresses and change the clock origin.
    const signature=rows=>rows.map(row=>row.slice(6).join('/')).sort().join('|');
    return signature(a)===signature(b)?'Same message types and sizes':'Message structure differs';
}

function mountSei(panel,data,jump,changes,evidence) {
    const sides=data.decks.map(d=>d.sei);
    panel.hidden=!sides.some(Boolean);
    panel.replaceChildren();
    if (panel.hidden) return null;
    function add(parent,tag,text='') {
        const el=document.createElement(tag);
        el.textContent=text;
        parent.append(el);
        return el;
    }
    const counts=sides.map((rows,i)=>'AB'[i]+' '+(rows?.length??'—'));
    add(panel,'summary','Picture metadata · SEI · '+counts.join(' / '));
    if (changes) {
        add(panel,'h3','First verified CC1 changes');
        changes.forEach(({row,text,target},side)=>{
            add(panel,'p','AB'[side]+' · Picture '+row[0]+' · PTS '+row[4]+' · '+text);
            const button=add(panel,'button','Go to CC1 change on '+'AB'[side]);
            button.type='button';
            button.className='console-key';
            button.onclick=()=>jump(...target);
        });
    }
    const status=add(panel,'p');
    status.id='ts-sei-status';
    const cards=add(panel,'div');
    cards.className='ts-decks';
    const readers=sides.map((rows,side)=>{
        const card=add(cards,'article'), letter='AB'[side];
        const title=add(card,'h3',letter);
        if (!rows) { add(card,'p','Not measured'); return ()=>null; }
        const grouped=new Map();
        for (const row of rows) {
            if (!grouped.has(row[0])) grouped.set(row[0],[]);
            grouped.get(row[0]).push(row);
        }
        const targets=pictureTargets(data,side);
        const ids=[...grouped.keys()].filter(id=>id!==null &&
            (!evidence || grouped.get(id).some(row=>evidence[side]?.seiPictures?.has(row)))).sort((a,b)=>a-b);
        const info=add(card,'p'), position=add(card,'p');
        const next=add(card,'button','Next message');
        const seek=add(card,'button','Next picture with SEI');
        for (const button of [next,seek]) {
            button.type='button';
            button.className='console-key';
            button.setAttribute('aria-label',button.textContent+' on '+letter);
        }
        const unknown=grouped.get(null)||[];
        if (unknown.length) add(card,'p',unknown.length+' without a picture anchor');
        return id=>{
            title.textContent=letter+(id===null?' · Unpaired':' · Picture '+id);
            const list=id===null?[]:grouped.get(id)||[];
            let cursor=0;
            function describe() {
                position.textContent='';
                if (!list.length) {
                    info.textContent=id===null?'No picture selected':'No recorded SEI';
                    return;
                }
                const [,packet,offset,,,nal,type,size,kind]=list[cursor];
                info.textContent=(cursor+1)+'/'+list.length+' · '+seiKinds.get(kind)[0]+' · '+
                    seiNals.get(nal)+' · Type '+type+' · '+size+' bytes';
                position.textContent='Packet '+packet+' · Byte '+offset;
            }
            next.hidden=list.length<2;
            next.onclick=()=>{cursor=(cursor+1)%list.length;describe();};
            seek.hidden=!ids.length || (ids.length===1 && ids[0]===id);
            seek.onclick=seek.hidden?null:()=>jump(...targets[ids.find(k=>id===null || k>id)??ids[0]]);
            describe();
            return id===null?null:list;
        };
    });
    add(panel,'p','SEI messages are linked by the original picture timestamp and packet. Equal labels and sizes do not establish identical contents. Caption markers do not verify the text.');
    return pair=>{status.textContent=compareSei(...readers.map((read,i)=>read(pair[i])));};
}

function validateCaptions(deck) {
    if (!('captions' in deck)) return;
    const c=deck.captions;
    const valid=ok=>check(ok,'Invalid CEA-608 service, screen or picture change.');
    valid(c?.format==='cea608/1' && Array.isArray(c.changes) && c.changes.length<=4*deck.frames.length &&
        int(c.parity_errors,0,4096*31*2) && int(c.unresolved,0,4096*31));
    let previous=-1;
    for (const change of c.changes) {
        valid(Array.isArray(change) && change.length===3);
        const [picture,service,runs]=change;
        valid(int(picture,0,deck.frames.length-1) && deck.frames[picture][5]==='Packet' && int(service,1,4) &&
            4*picture+service>previous && Array.isArray(runs) && runs.length<=480);
        previous=4*picture+service;
        let end=0;
        for (const run of runs) {
            valid(Array.isArray(run) && run.length===4);
            const [line,col,style,text]=run;
            // One visible scalar per cell. Exclude controls, bidi overrides,
            // isolated surrogates, combining marks and line separators.
            valid(int(line,0,14) && int(col,0,31) && int(style,0,15) &&
                typeof text==='string' && int(text.length,1,64) && !/[\p{C}\p{M}\p{Z}]/u.test(text.replaceAll(' ','')));
            const start=32*line+col;
            valid(start>=end);
            end=start+Array.from(text).length;
            valid(end<=32*(line+1));
        }
    }
}

// Digital service numbers are independent of CC1–CC4. Only completed packets
// can create visible windows. Corruption can also invalidate a previous screen.
function validateDigital(deck) {
    if (!('digital' in deck)) return;
    const d=deck.digital, limit=4096*31;
    const valid=ok=>check(ok,'Invalid CEA-708 packet, service or window.');
    const row=(r,n)=>Array.isArray(r) && r.length===n;
    const anchored=i=>int(i,0,deck.frames.length-1) && deck.frames[i][5]==='Packet';
    valid(d?.format==='cea708/1' && int(d.unresolved,0,limit) &&
        Array.isArray(d.packets) && d.packets.length<=limit &&
        Array.isArray(d.errors) && d.errors.length<=limit &&
        Array.isArray(d.changes) && d.changes.length<=Math.min(limit,63*deck.frames.length));
    valid(!d.unresolved || (!d.packets.length && !d.changes.length && !d.errors.length));
    const completed=new Set(), losses=new Set(), first=new Map();
    let end=-1;
    for (const packet of d.packets) {
        valid(row(packet,4));
        const [start,last,sequence,blocks]=packet;
        valid(anchored(start) && anchored(last) && start>=end && last>=start &&
            int(sequence,0,3) && Array.isArray(blocks) && blocks.length<=63);
        end=last;
        let size=0;
        for (const block of blocks) {
            valid(row(block,2) && int(block[0],1,63) && int(block[1],1,31));
            size+=block[1]+(block[0]<7?1:2);
            if (!first.has(block[0])) first.set(block[0],last);
            completed.add(last*64+block[0]);
        }
        valid(size<=127);
    }
    let previousError=-1;
    for (const error of d.errors) {
        valid(row(error,3));
        const [id,reason,n]=error;
        valid(anchored(id) && id>=previousError && (reason==='unsupported' ? int(n,1,63) && completed.has(id*64+n) :
            n===0 && ['truncated','sequence','orphan','block'].includes(reason)));
        previousError=id;
        losses.add(id*64+n);
    }
    let previous=-1;
    for (const change of d.changes) {
        valid(row(change,3));
        const [id,n,windows]=change;
        valid(anchored(id) && int(n,1,63) && first.get(n)<=id);
        const key=id*64+n;
        valid(key>previous);
        previous=key;
        if (windows===null) {
            valid(losses.has(key) || losses.has(id*64));
            continue;
        }
        valid(completed.has(key) && Array.isArray(windows) && windows.length<=8);
        let prior=-1;
        for (const window of windows) {
            valid(row(window,9));
            const [index,priority,relative,v,h,origin,height,width,runs]=window;
            valid(int(index,prior+1,7) && int(priority,0,7) && int(relative,0,1) &&
                int(v,0,relative?99:74) && int(h,0,relative?99:209) && int(origin,0,8) &&
                int(height,1,15) && int(width,1,42) && Array.isArray(runs) && int(runs.length,1,height*width));
            prior=index;
            let cursor=0;
            for (const run of runs) {
                valid(row(run,4));
                const [line,col,style,text]=run;
                // Decoder emits one basic Latin, G1 or musical-note glyph per cell.
                valid(int(line,0,height-1) && int(col,0,width-1) && int(style,0,255) &&
                    typeof text==='string' && int(text.length,1,width-col) &&
                    !/[^\x20-\x7e\xa1-\xac\xae-\xff\u266a]/u.test(text) && line*width+col>=cursor);
                cursor=line*width+col+text.length;
            }
        }
    }
}

function digitalTrack(deck,n) {
    const d=deck.digital;
    if (!d) return {rows:[],missing:'Digital captions unmeasured'};
    if (d.unresolved) return {rows:[],missing:'Unresolved digital timing'};
    const packets=d.packets.filter(p=>p[3].some(b=>b[0]===n));
    if (!packets.length) return {rows:[],missing:d.errors.some(e=>!e[2])?
        'Service '+n+' unknown after packet errors':'No service '+n+' observed'};
    const errors=d.errors.filter(e=>!e[2] || e[2]===n);
    return {rows:d.changes.filter(r=>r[1]===n),packets:packets.map(([a,b,seq])=>[b,a,seq]),errors};
}

// Compare the ages of the two latest screen changes at a saved pair. This
// removes different PTS origins without guessing a match for a change in a gap.
function screenAt(deck,track,id) {
    const {rows,missing,packets,errors}=track;
    if (id===null || missing) return {note:id===null?'No picture selected':missing,screen:null};
    const [start,,content]=lastAt(rows,id) || [null,null,[]];
    const error=errors && lastAt(errors,id);
    if (content===null || (error && (start===null || error[0]>start))) {
        const note=error?.[1]==='unsupported'?'Unsupported service command':
            error?.[1]==='sequence'?'Digital screen unavailable · Sequence gap':'Digital screen unavailable';
        return {note:note+' · Picture '+(error?.[0]??start),screen:null};
    }
    const frame=deck.frames[id], change=deck.frames[start];
    const pts=change?.[0]??null;
    let age=null;
    if (pts!==null && frame[5]==='Packet') {
        const ticks=signedClock(frame[0]%cycle-pts%cycle);
        if (ticks!==null && ticks>=0) age=ticks;
    }
    const cells=[];
    function add(runs,window='') {
        for (const [line,col,style,text] of runs) {
            let pos=(packets?42:32)*line+col;
            for (const glyph of text) {
                cells.push({pos:packets?window+':'+pos:pos,style,glyph});
                pos++;
            }
        }
    }
    if (packets) {
        for (const w of content) add(w[8],w.slice(1,8).join(','));
    } else add(content);
    return {screen:{start,pts,age,cells,runs:content,packet:packets && lastAt(packets,id)}};
}

function compareScreens(screens) {
    const [a,b]=screens;
    const differences=[];
    let delta=null;
    if (a && b) {
        const sameText=a.cells.length===b.cells.length && a.cells.every((c,i)=>c.glyph===b.cells[i].glyph);
        if (!sameText) differences.push('Text');
        // Splitting a run into adjacent runs does not change visible cells.
        if (a.cells.some((c,i)=>b.cells[i] && c.style!==b.cells[i].style)) differences.push('Style');
        if (a.cells.some((c,i)=>b.cells[i] && c.pos!==b.cells[i].pos)) differences.push('Placement');
        if (sameText && a.age!==null && b.age!==null) {
            delta=a.age-b.age;
            if (delta) differences.push('Timing');
        }
    }
    return {screens,differences,delta};
}

// The native picture maps define navigation too. Between two anchors visit
// unpaired A and B changes separately. Only one target is needed when both
// services changed on a matched pair. Neither gaps nor caption text add pairs.
export function captionTimeline(data,service) {
    const digital=String(service).startsWith('d');
    const tracks=data.decks.map(d=>digital?digitalTrack(d,Number(service.slice(1))):{
        rows:(d.captions?.changes||[]).filter(row=>row[1]===Number(service)),
        missing:d.captions?null:'Not measured'
    });
    const ranks=data.decks.map(d=>new Array(d.frames.length));
    let rank=0;
    const next=[0,0];
    for (const pair of [...data.pairs,ranks.map(r=>r.length)]) {
        for (const s of [0,1]) while (next[s]<pair[s]) ranks[s][next[s]++]=rank++;
        for (const s of [0,1]) if (next[s]<ranks[s].length) ranks[s][next[s]++]=rank;
        rank++;
    }
    const positions=new Map();
    tracks.forEach(({rows},s)=>{
        const targets=pictureTargets(data,s);
        for (const [id] of rows) positions.set(ranks[s][id],targets[id]);
    });
    const changes=[...positions].sort((a,b)=>a[0]-b[0]).map(([rank,target],i)=>[rank,target,i]);
    return pair=>{
        const position=pair[0]===null?ranks[1][pair[1]]:ranks[0][pair[0]];
        const before=lastAt(changes,position-1);
        const after=lastAt(changes,position);
        const views=data.decks.map((d,s)=>screenAt(d,tracks[s],pair[s]));
        return {
            ...compareScreens(views.map(v=>v.screen)), notes:views.map(v=>v.note),
            previous:before?.[1],
            next:changes[after?after[2]+1:0]?.[1]
        };
    };
}

// Keep the text legible independently of the display size. Style changes
// within a word must not insert spaces. Each occupied row gets its own line.
function captionLines(runs) {
    const lines=[];
    for (const [row,col,,text] of runs) {
        const line=lines[row]||'';
        lines[row]=line+' '.repeat(col-Array.from(line).length)+text;
    }
    return lines.filter(Boolean).map(line=>line.trim()).join('\n');
}

export function digitalTranscript(windows) {
    return windows.map(w=>captionLines(w[8])).join('\n\n');
}

// Approximate placement in a 42 × 15 safe area. Keep the raw anchors in
// comparison data, even where fitting a window moves its preview on screen.
function drawDigital(grid,windows) {
    function svgElement(parent,tag,attrs) {
        const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
        for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,String(v));
        parent.append(el);
        return el;
    }
    const body=document.createDocumentFragment();
    const svg=svgElement(body,'svg',{class:'ts-digital-grid','aria-hidden':'true',viewBox:'0 0 420 225',preserveAspectRatio:'none'});
    const fit=(value,max)=>Math.max(0,Math.min(value,max));
    // Lower priority numbers appear in front. Preserve the exported order.
    for (const w of [...windows].sort((a,b)=>b[1]-a[1] || b[0]-a[0])) {
        const [id,,relative,v,h,origin,height,width,runs]=w;
        const x=fit(420*h/(relative?99:209)-(origin%3)*width*5,420-width*10);
        const y=fit(225*v/(relative?99:74)-Math.floor(origin/3)*height*7.5,225-height*15);
        const group=svgElement(svg,'g',{'data-window':id,transform:'translate('+x+' '+y+')'});
        for (const [line,col,style,text] of runs) {
            const color=[4,2,0].map(shift=>85*((style>>shift)&3));
            const length=text.length*10;
            svgElement(group,'rect',{x:col*10,y:line*15,width:length,height:15,fill:'#000','fill-opacity':0.9});
            const glyphs=svgElement(group,'text',{x:col*10,y:line*15+12,fill:'rgb('+color.join(',')+')',
                'font-style':style&64?'italic':'normal','text-decoration':style&128?'underline':'none',
                textLength:length,lengthAdjust:'spacingAndGlyphs'});
            glyphs.textContent=text;
        }
    }
    grid.replaceChildren(body);
}

function drawCaption(screen,reading) {
    const lines=document.createDocumentFragment();
    let index=0;
    for (let row=0;row<15;row++) {
        const line=document.createElement('div');
        line.className='ts-caption-row';
        let column=0;
        while (reading.runs[index]?.[0]===row) {
            const [,start,style,text]=reading.runs[index++];
            if (column<start) line.append(' '.repeat(start-column));
            const span=document.createElement('span');
            span.className='ts-cc-color-'+(style&7)+(style&8?' ts-cc-underline':'');
            span.textContent=text;
            line.append(span);
            column=start+Array.from(text).length;
        }
        if (column<32) line.append(' '.repeat(32-column));
        lines.append(line);
    }
    screen.replaceChildren(lines);
}

// Scope every decode to the selected picture and the verified File objects.
// Paint offscreen so an old result can never reappear after a seek or reset.
function captionPicture(screen,label,file,deck,enabled) {
    let current=null, job;
    return id=>{
        const wanted=enabled() && file && id!==null ? id : null;
        if (wanted===current) return;
        current=wanted;
        // Keep the same caption coordinates while the next picture decodes.
        screen.classList.toggle('ts-with-picture',wanted!==null);
        job?.abort();
        screen.querySelector('canvas')?.remove();
        label.textContent='';
        if (wanted===null) return;
        const canvas=document.createElement('canvas');
        canvas.setAttribute('aria-hidden','true');
        job=new AbortController();
        const {signal}=job;
        label.textContent='Decoding picture '+id+'…';
        const timer=setTimeout(async()=>{
            try {
                await drawTransportPicture(file,deck,id,canvas,signal);
                if (signal.aborted) return;
                screen.style.setProperty('--picture-ratio',String(canvas.width/canvas.height));
                screen.prepend(canvas);
                label.textContent='Verified source · Picture '+id;
            } catch {
                if (!signal.aborted) label.textContent='Picture unavailable · Captions only';
            }
        },100);
        signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
    };
}

function mountCaptions(panel,data,jump,files,initialService) {
    panel.replaceChildren();
    const hasDigital=data.decks.some(d=>d.digital &&
        (d.digital.packets.length || d.digital.errors.length || d.digital.unresolved));
    panel.hidden=!hasDigital && !data.decks.some(d=>d.captions);
    if (panel.hidden) return null;
    function add(parent,tag,text='',style='') {
        const el=document.createElement(tag);
        el.textContent=text;
        if (style) el.className=style;
        parent.append(el);
        return el;
    }
    const standards=hasDigital?(data.decks.some(d=>d.captions)?'CEA-608 / 708':'CEA-708'):'CEA-608';
    add(panel,'summary','Closed captions · '+standards);
    // On narrow screens the full picture cards stack. Keep both cue states
    // together above the controls, even when picture decoding is unavailable.
    const pairText=add(panel,'div','','ts-current-cc');
    const currentText=['A','B'].map(side=>{
        const line=add(pairText,'div');
        add(line,'b',side);
        return add(line,'span');
    });
    const nav=add(panel,'div','','ts-caption-nav');
    const service=add(nav,'select');
    service.id='ts-cc-service';
    service.setAttribute('aria-label','Caption service');
    let first;
    if (data.decks.some(d=>d.captions)) for (let n=1;n<=4;n++) {
        const counts=data.decks.map(d=>d.captions?.changes.filter(r=>r[1]===n).length);
        if (counts.some(Boolean)) first??=n;
        service.add(new Option('CC'+n+' · A '+(counts[0]??'—')+' / B '+(counts[1]??'—'),String(n)));
    }
    if (hasDigital) {
        const services=new Set();
        const totals=data.decks.map((deck,s)=>{
            const d=deck.digital;
            if (!d) return 'AB'[s]+' unmeasured';
            for (const packet of d.packets) for (const [n] of packet[3]) services.add(n);
            return 'AB'[s]+' '+(d.unresolved?d.unresolved+' unresolved words':
                d.packets.length+' packets · '+d.errors.length+(d.errors.length===1?' error':' errors'));
        });
        add(panel,'p','CEA-708 · '+totals.join(' / ')+(services.size?'':' · No service decoded'),'ts-digital-summary');
        for (const n of [...services].sort((a,b)=>a-b)) {
            const counts=data.decks.map(d=>d.digital?.changes.filter(r=>r[1]===n).length);
            first??='d'+n;
            service.add(new Option('708 S'+n+' · A '+(counts[0]??'—')+' / B '+(counts[1]??'—'),'d'+n));
        }
    }
    if (!service.length) {
        nav.remove();
        return null;
    }
    service.value=String(initialService??first??1);
    const prev=add(nav,'button','Previous change','console-key'), next=add(nav,'button','Next change','console-key');
    prev.type=next.type='button';
    prev.id='ts-cc-prev';
    next.id='ts-cc-next';
    const overlay=add(panel,'button','Show pictures','console-key');
    overlay.id='ts-cc-overlay';
    overlay.type='button';
    overlay.disabled=!files || typeof VideoDecoder==='undefined';
    overlay.setAttribute('aria-pressed','false');
    add(panel,'p',!files?'Check both original recordings above to show pictures.':
        overlay.disabled?'This browser cannot decode the local recording.':'AVC previews use the recorded timestamps. Colors can vary, especially with untagged video.');
    const status=add(panel,'p');
    status.id='ts-cc-status';
    status.setAttribute('role','status');
    const cards=add(panel,'div','','ts-decks');
    // Size the transcript once per report, including blank cues, service
    // changes and missing screens. Longer transcripts scroll within the card.
    const long=runs=>runs.some(([row,col,,text])=>row!==runs[0][0] || col-runs[0][1]+text.length>20);
    const multiline=data.decks.some(d=>
        d.digital?.changes.some(([,,windows])=>windows && (windows.length>1 || windows.some(w=>long(w[8])))) ||
        (!overlay.disabled && d.captions?.changes.some(([,,runs])=>long(runs))));
    if (multiline) cards.classList.add('ts-multiline');
    const views=data.decks.map((d,s)=>{
        const card=add(cards,'article'), heading=add(card,'h3');
        const holder=add(card,'div','','ts-caption-holder');
        const screen=add(holder,'div','','ts-caption-screen');
        screen.id=s?'ts-cc-b':'ts-cc-a';
        const grid=add(screen,'div','','ts-caption-grid');
        const slot=add(card,'div','','ts-caption-transcript');
        slot.hidden=!hasDigital && overlay.disabled;
        const transcript=add(slot,'div');
        transcript.id=screen.id+'-text';
        const message=add(card,'p','','ts-picture-note');
        message.hidden=overlay.disabled;
        const picture=captionPicture(screen,message,files?.[s],d,
            ()=>panel.open && overlay.getAttribute('aria-pressed')==='true');
        const info=add(card,'p','','ts-caption-info');
        const details=add(card,'p','','ts-caption-errors');
        let prior=null, priorText;
        return (reading,id,note)=>{
            const digital=service.value.startsWith('d');
            heading.textContent='AB'[s]+' · '+(id===null?'Unpaired':'Picture '+id);
            info.textContent=note || (reading.start===null?'No earlier change':(reading.cells.length?'Changed':'Cleared')+
                ' on picture '+reading.start+' · PTS '+(reading.pts??'—'));
            const packet=reading?.packet;
            details.textContent=digital?(packet?'Sequence '+packet[2]+' · Packet pictures '+packet[1]+'–'+packet[0]:''):
                d.captions?'Parity errors '+d.captions.parity_errors+' · Unresolved '+d.captions.unresolved:'';
            const text=reading ? (digital?digitalTranscript(reading.runs):captionLines(reading.runs)) : '';
            const state=text || note || (!reading?'Unavailable':reading.start===null?'Waiting for first cue':'Clear');
            if (currentText[s].textContent!==state) currentText[s].textContent=state;
            picture(reading?id:null);
            // The full-size 608 grid is readable on its own. The overlay
            // scales to the video, so also show a normal-size copy below it.
            const showText=digital || overlay.getAttribute('aria-pressed')==='true';
            if (prior===reading?.runs && priorText===showText) return;
            prior=reading?.runs;
            priorText=showText;
            transcript.textContent=showText?text:'';
            transcript.hidden=!transcript.textContent;
            slot.scrollTop=0;
            screen.hidden=!reading;
            if (!reading) grid.replaceChildren();
            else if (digital) drawDigital(grid,reading.runs);
            else drawCaption(grid,reading);
        };
    });
    add(panel,'p','Service counts show screen changes. Δ compares the latest changes against the selected picture pair. Positive means B changed later.');
    if (data.decks.some(d=>d.captions?.parity_errors || d.captions?.unresolved)) {
        add(panel,'p','Some CEA-608 data was skipped. A blank CC1–CC4 screen can mean a change was missed.');
    }
    if (hasDigital) add(panel,'p','708 timing uses completed packets. Window positions in the preview are approximate.');
    let selected, read=captionTimeline(data,service.value);
    function draw(pair) {
        selected=pair;
        const {screens,differences,delta,previous,next:following,notes}=read(pair);
        prev.disabled=!previous;
        next.disabled=!following;
        prev.onclick=()=>jump(...previous);
        next.onclick=()=>jump(...following);
        if (!screens.every(Boolean)) status.textContent=pair.includes(null)?'Unpaired picture · No comparison':
            notes.map((note,s)=>note?'AB'[s]+' · '+note:'').filter(Boolean).join(' / ');
        else {
            const summary=differences.length?'Differences · '+differences.join(', '):
                screens[0].cells.length?'Same visible screen':'Both screens blank';
            status.textContent=summary+(delta===null?' · Timing unavailable':
                ' · Δ '+(delta>0?'+':'')+Number((delta/90).toFixed(3))+' ms ('+delta+' ticks)');
        }
        views.forEach((show,s)=>show(screens[s],pair[s],notes[s]));
    }
    service.onchange=()=>{read=captionTimeline(data,service.value);draw(selected);};
    function toggle(on) {
        overlay.setAttribute('aria-pressed',String(on));
        overlay.textContent=on?'Hide pictures':'Show pictures';
        if (selected) draw(selected);
    }
    overlay.onclick=()=>toggle(overlay.getAttribute('aria-pressed')!=='true');
    panel.ontoggle=()=>{ if (!panel.open) toggle(false); };
    draw.stop=()=>toggle(false);
    draw.dispose=()=>{toggle(false);panel.ontoggle=null;};
    return draw;
}

// A scheduled cue can identify a picture only through the recorded PES clock.
// Packet proximity does not establish when an immediate or untimed cue occurs.
export function cuePicture(deck, row) {
    return pictureAtCueTime(deck,row[7]);
}
function pictureAtCueTime(deck,time) {
    if (!raw(time)) return null;
    const id=deck.frames.findIndex(frame=>frame[5]==='Packet' && frame[3]===time);
    return id<0 || deck.frames.some((frame,i)=>i!==id && frame[5]==='Packet' && frame[3]===time)?null:id;
}

function verifiedCueOffset(group,evidence) {
    if (group.state!=='No consistent picture offset') return null;
    const times=group.sides.map((rows,side)=>{
        const measured=evidence?.[side]?.verifiedCueEvents;
        if (!measured || rows.length!==1) return null;
        const [,packet,pid,kind,id,,,pts]=rows[0];
        const events=measured.rows.filter(cue=>cue.id===id);
        if (pid===measured.pid && events.length===1 && events[0].packet===packet &&
            events[0].kind===kind && events[0].pts===pts) return pts;
        return null;
    });
    return times.includes(null)?null:signedClock(times[1]-times[0]);
}

function mountCues(panel,data,jump,evidence) {
    panel.replaceChildren();
    const reports=data.decks.map(d=>d.transport);
    panel.hidden=!reports.some(t=>t?.cues || t?.cue_errors);
    if (panel.hidden) return;
    function add(parent,tag,text='',style='') {
        const node=document.createElement(tag);
        node.textContent=text;
        if (style) node.className=style;
        parent.append(node);
        return node;
    }
    function button(parent,text,action) {
        const btn=add(parent,'button',text,'console-key');
        btn.type='button';
        btn.onclick=action;
        return btn;
    }
    const groups=compareCues(data);
    const counts=reports.map((t,s)=>'AB'[s]+' '+(t.cues?.length??'—')).join(' / ');
    const errors=reports.reduce((n,t)=>n+(t.cue_errors?.length||0),0);
    add(panel,'summary','Recorded SCTE-35 cues · '+counts+(errors?' · Errors '+errors:''));
    if (!groups.length) {
        add(panel,'p','No cue observations in this report.');
        return;
    }
    const nav=add(panel,'div','','ts-scrub');
    const prev=button(nav,'◀',()=>{slider.stepDown();draw();});
    const label=add(nav,'label');
    const title=add(label,'span');
    const slider=add(label,'input');
    slider.type='range';
    slider.min=0;
    slider.max=groups.length-1;
    slider.value=0;
    slider.disabled=groups.length===1;
    const next=button(nav,'▶',()=>{slider.stepUp();draw();});
    prev.id='ts-cue-prev';
    next.id='ts-cue-next';
    title.id='ts-cue-label';
    prev.setAttribute('aria-label','Previous cue');
    next.setAttribute('aria-label','Next cue');
    const status=add(panel,'p');
    status.id='ts-cue-status';
    status.setAttribute('role','status');
    const clock=groups[0].pictureDelta;
    add(panel,'p','Picture offset B − A · '+(clock===null?'Unresolved':clock+' ticks')).id='ts-cue-clock';
    const cards=add(panel,'div','','ts-decks');
    function descriptors(card,items,letter) {
        let index=0;
        const line=add(card,'p','','ts-descriptor');
        const hex=n=>'0x'+n.toString(16).toUpperCase().padStart(2,'0');
        function show() {
            const [,,tag,status,id,type,duration,num,count,sub,total,upid,length]=items[index];
            let text='Descriptor '+(index+1)+'/'+items.length+' · ';
            if (status==='Segment') text+='Segment ID '+id+' · Type '+hex(type)+' · '+num+'/'+count+
                (sub===null?'':' · Subsegment '+sub+'/'+total)+
                (duration===null?'':' · '+duration+' ticks')+' · UPID '+hex(upid)+' ('+length+' bytes)';
            else if (status==='Cancel') text+='Segment ID '+id+' cancelled';
            else text+='Tag '+hex(tag)+' · '+({Components:'Component scope unsupported',
                Length:'Invalid length',Identifier:'Unexpected identifier',Unsupported:'Unsupported tag'})[status];
            line.textContent=text;
        }
        if (items.length>1) button(card,'Next descriptor',()=>{
            index=(index+1)%items.length;
            show();
        }).setAttribute('aria-label','Next descriptor on '+letter);
        show();
    }
    function detail(g,rows,s) {
        const card=add(cards,'article'), letter='AB'[s];
        const heading=add(card,'h3',letter);
        if (!rows.length) {
            add(card,'p',reports[s].cues?'No corresponding record':'Cues not reported');
            return;
        }
        const location=add(card,'p'), timing=add(card,'p');
        const go=button(card,'',null);
        const targets=pictureTargets(data,s);
        const cancelledPIDs=new Set(rows.filter(row=>row[3]==='Cancel').map(row=>row[2]));
        let index=0;
        function show() {
            const [first,last,pid,kind,,pts,adjust,time,duration,auto]=rows[index];
            heading.textContent=letter+' · PID '+pid+(g.cancels[s]?' · Cancelled':'');
            location.textContent=(first===last?'Packet '+first:'Packets '+first+'–'+last)+
                (rows.length>1?' · Record '+(index+1)+'/'+rows.length:'');
            const candidate=g.kind==='Error'?null:cuePicture(data.decks[s],rows[index]);
            const measured=evidence?.[s];
            const id=!cancelledPIDs.has(pid) && measured?.cuePictures?.has(rows[index]) ? candidate : null;
            const target=targets[id];
            go.disabled=!target;
            go.textContent=target?'Go to picture '+id+' · Program '+data.decks[s].program+' · Exact PTS '+time:
                g.kind==='Error'?'Section error · no cue time':
                    time===null?'No scheduled cue time':
                        measured?.discontinuousCues?.has(rows[index])?'Cue picture blocked · Transport clock discontinuity':
                        candidate===null?'No picture with exact cue PTS':
                        'Cue and picture program evidence unavailable';
            go.onclick=target?()=>{
                if (!panel.hidden && !go.disabled) jump(...target);
            }:null;
            if (g.kind==='Error') { timing.textContent=cueErrors.get(kind); return; }
            let text=cueKinds.get(kind);
            if (time!==null) text+=' · PTS '+time+' ('+(time/90000).toFixed(3)+' s)'+
                (adjust?' · '+pts+' + '+adjust+(pts+adjust>=cycle?' wrapped':''):'');
            else if (kind!=='Cancel') text+=' · No scheduled PTS';
            if (duration!==null) text+=' · Duration '+duration+' ticks · Auto return '+(auto?'on':'off');
            timing.textContent=text;
        }
        if (g.repeats[s]) add(card,'p',g.repeats[s]+(g.repeats[s]===1?' repeat':' repeats'));
        if (rows.length>1) button(card,'Next record',()=>{
            index=(index+1)%rows.length;
            show();
        }).setAttribute('aria-label','Next record on '+letter);
        show();
        if (g.descriptors?.length) descriptors(card,g.descriptors,letter);
    }
    function draw() {
        const index=slider.valueAsNumber, g=groups[index];
        prev.disabled=index===0;
        next.disabled=index===groups.length-1;
        title.textContent=(index+1)+'/'+groups.length+' · '+
            (g.id===null?(cueKinds.get(g.kind)||'Section error'):'Event '+g.id);
        slider.setAttribute('aria-valuetext',title.textContent);
        const sign=g.delta>0?'+':'';
        status.textContent=g.delta===null?g.state+' · Δ PTS unavailable':
            g.state+' · Δ B − A against pictures '+sign+Number((g.delta/90).toFixed(3))+' ms ('+sign+g.delta+' ticks)'+
            (g.wrapped?' · Across wrap':'');
        const cueOffset=verifiedCueOffset(g,evidence);
        if (cueOffset!==null) status.textContent=g.state+' · Verified cue PTS B − A · '+
            clockMs(cueOffset)+' ('+(cueOffset>0?'+':'')+cueOffset+' ticks)';
        cards.replaceChildren();
        g.sides.forEach((rows,s)=>detail(g,rows,s));
    }
    slider.oninput=draw;
    draw();
    add(panel,'p','Δ compares scheduled times for the same splice event ID after subtracting the matched picture offset. '+
        'Clocks use 90 kHz ticks. A signal alone cannot confirm a break.');
}

// Report A/B are the report's own files, independent of the active scan.
// Never attach them to a playing deck by filename, PID or program number.
function observation(panel,text,tag='p',alert=false) {
    const node=document.createElement(tag);
    node.textContent=text;
    if (alert) node.className='ts-alert';
    panel.append(node);
}
function reportObservations(el,data,verification,evidence,openReport,jump,changes) {
    for (const kind of ['scte35','sei']) {
        const panel=el('report-'+kind), cue=kind==='scte35';
        panel.replaceChildren();
        panel.hidden=!data;
        el('open-'+kind).textContent=data?'Review separate report':'Open transport report…';
        if (!data) continue;
        observation(panel,'Separate report · '+verification,'h3');
        data.decks.forEach((deck,i)=>{
            const add=text=>observation(panel,text);
            add('Report '+'AB'[i]+' · Program '+deck.program+' · Video PID '+deck.pid);
            if (cue) {
                const {cues,cue_errors:errors}=deck.transport||{};
                add('Cues '+(cues?.length??'unreported')+' · Section errors '+(errors?.length??'unreported'));
                for (const [packet,,pid,command,id,,,pts] of cues?.slice(0,3)||[])
                    add('Packet '+packet+' · PID '+pid+' · '+cueKinds.get(command)+(id===null?'':' · Event '+id)+
                        (pts===null?'':' · Adjusted PTS '+pts+' (90 kHz)'));
                if (cues?.length>3) add('First three shown. Review the report for all records.');
                if (errors?.length) {
                    const [packet,,pid,reason]=errors[0];
                    add('First section error · Packet '+packet+' · PID '+pid+' · '+cueErrors.get(reason));
                }
            } else if (deck.sei) {
                const pictures=new Set(), counts=new Map();
                let first=null, unlinked=0;
                for (const row of deck.sei) {
                    const [id,,,,,,,,type]=row;
                    counts.set(type,(counts.get(type)??0)+1);
                    if (!captionMarker(row)) continue;
                    if (id===null) { unlinked++; continue; }
                    pictures.add(id);
                    if (!first || id<first[0]) first=row;
                }
                add(deck.sei.length+' SEI messages · '+pictures.size+' pictures with caption markers');
                if (counts.size) add([...counts].map(([type,n])=>seiKinds.get(type)[0]+' × '+n).join(' · '));
                if (unlinked) add(unlinked+' marker messages without a verified picture position.');
                if (first) add((unlinked?'First linked picture ':'First marked picture ')+first[0]+' · Packet '+first[1]+' · PTS '+first[4]+' (90 kHz)');
                const linked=evidence?.[i]?.seiPictures?.values().next().value;
                const target=linked && pictureTargets(data,i)[linked[0]];
                if (target) {
                    const [id,packet,byte,,pts]=linked;
                    const button=document.createElement('button');
                    button.type='button';
                    button.className='console-key';
                    button.textContent='Go to '+'AB'[i]+' picture '+id+' · Packet '+packet+' · Byte '+byte+' · Exact PTS '+pts;
                    button.setAttribute('aria-haspopup','dialog');
                    button.setAttribute('aria-controls','ts-view');
                    button.onclick=()=>openReport('sei',()=>jump(...target));
                    panel.append(button);
                }
            } else add('SEI unreported');
        });
        if (!cue && data.decks.some(deck=>deck.sei?.some(captionMarker))) {
            if (changes) {
                const button=document.createElement('button');
                button.type='button';
                button.className='console-key';
                button.textContent='Compare verified CC1 changes';
                button.setAttribute('aria-haspopup','dialog');
                button.setAttribute('aria-controls','ts-view');
                button.onclick=()=>openReport('sei',()=>jump(...changes[0].target));
                panel.append(button);
            } else observation(panel,'CC1 change comparison unavailable');
        }
        observation(panel,cue?'A splice command does not confirm a switch.':'Picture numbers start at 0. Markers do not verify caption text.');
    }
}

export function mountTransport(pause) {
    const el=id=>document.getElementById('ts-'+id);
    const inputKeys=['a','b'];
    const sameInputs=files=>inputKeys.every((key,i)=>el(key).files[0]===files[i]);
    const view=el('view'), file=el('file'), knobs=el('selector'), slider=el('position');
    const mode=el('mode'), state=el('status'), verify=el('verify');
    const sei=document.createElement('details');
    sei.id='ts-sei';
    const captions=document.createElement('details');
    captions.id='ts-captions';
    let showSei=null, showCaptions=null, showAudio=null;
    const cues=document.createElement('details');
    cues.id='ts-cues';
    el('counters').before(cues,sei,captions);
    function openReport(kind,follow) {
        const panel=kind==='scte35'?cues:sei;
        const summary=!knobs.hidden && !panel.hidden && panel.querySelector('summary:not([hidden])');
        if (follow && (!summary || !follow())) return;
        el('open').click();
        if (!view.open || !summary) return;
        panel.open=true;
        summary.focus();
        panel.scrollIntoView({block:'center'});
    }
    for (const kind of ['scte35','sei']) el('open-'+kind).onclick=()=>openReport(kind);
    let data=null, ticket=0, range=null, verified=false, sample=false, counters=[];
    const note=text=>state.textContent=text;
    function draw() {
        const index=slider.valueAsNumber;
        const [side,start]=range || [];
        const pair=range ? [null,null] : data.pairs[index];
        if (range) pair[side]=start+index;
        showSei?.(pair);
        showCaptions?.(pair);
        showAudio?.(pair);
        el('label').textContent=(range?'Picture '+ 'AB'[side]+' '+pair[side]:'Pair '+(index+1)+' of '+data.pairs.length);
        el('prev').disabled=index===0;
        el('next').disabled=index>=Number(slider.max);
        for (const [s,i] of pair.entries()) {
            const card=el('deck-'+s), deck=data.decks[s];
            const values=card.querySelectorAll('dd');
            const frame=i===null?null:deck.frames[i];
            card.querySelector('h3').textContent='AB'[s]+' · '+(frame?'Picture '+i:'Unpaired');
            const [pts,packet,offset,pes,dts,anchor]=frame || [];
            counters[s]?.(packet);
            const info=[deck.program,deck.pid,pts,packet,offset,pes,dts,frame?why.get(anchor):'No pair'];
            values.forEach((v,j)=>v.textContent=String(info[j]??'—'));
        }
    }
    function select(index=0) {
        const choice=mode.value;
        range=choice==='pairs'?null:choice.split('/').map(Number);
        slider.max=String(range?range[2]-range[1]:data.pairs.length-1);
        slider.min='0';
        slider.value=String(index);
        slider.disabled=slider.max==='0';
        draw();
    }
    function show(files=null,service,index=mode.value?slider.valueAsNumber:0,evidence,verifiedSide) {
        const id=ticket, choice=mode.value;
        // The target indices belong to this render and its verified originals.
        function jump(choice,index) {
            if (id!==ticket || knobs.hidden || (files && !sample && !sameInputs(files))) return;
            mode.value=choice;
            select(index);
            return true;
        }
        showCaptions?.dispose();
        mode.replaceChildren();
        if (data.pairs.length) mode.add(new Option('Matched pictures','pairs'));
        for (const [s,runs] of data.gaps.entries()) {
            for (const [a,b] of runs) {
                mode.add(new Option('Unpaired '+ 'AB'[s]+' · '+a+(a===b?'':'–'+b),[s,a,b].join('/')));
            }
        }
        if (choice) mode.value=choice;
        mode.disabled=mode.length===1;
        const n=data.pairs.length;
        el('counts').textContent=n+(n===1?' pair':' pairs')+' · Unpaired A '+(data.decks[0].frames.length-n)+
            ' / B '+(data.decks[1].frames.length-n);
        for (const [side,deck] of data.decks.entries()) {
            if (deck.tail_bytes) el('counts').textContent+=' · '+'AB'[side]+' · '+tailNote(deck);
        }
        const available=!!data.decks[0].transport;
        el('counters').hidden=!available;
        el('carriage-note').hidden=!data.decks.some(d=>d.transport?.carriage?.length);
        mountCues(cues,data,jump,evidence);
        const changes=verified && seiCaptionComparison(data,evidence);
        showSei=mountSei(sei,data,jump,changes,verifiedSide===undefined?null:evidence);
        const verification=verified?'Files verified':
            verifiedSide===undefined?'Files unverified':'Only recording '+'AB'[verifiedSide]+' verified';
        reportObservations(el,data,verification,evidence,openReport,jump,changes);
        showCaptions=mountCaptions(captions,data,jump,verified?files:null,service);
        counters=available?data.decks.map((deck,s)=>mountCounters(el('stats-'+s),data,s,jump,evidence?.[s])):[];
        showAudio=mountAudio(data,el('audio'),el('audio-note'));
        knobs.hidden=false;
        el('help').open=false;
        select(index);
    }
    function clear() {
        ++ticket;
        data=null;
        if (sample) el('counters').before(captions);
        sample=false;
        showAudio=null;
        el('audio').replaceChildren();
        el('audio-note').textContent='';
        counters=[];
        el('counters').open=false;
        showCaptions?.dispose();
        showCaptions=null;
        captions.open=false;
        captions.hidden=true;
        captions.replaceChildren();
        showSei=null;
        sei.open=false;
        sei.hidden=true;
        sei.replaceChildren();
        cues.open=false;
        cues.hidden=true;
        cues.replaceChildren();
        for (const s of [0,1]) el('stats-'+s).replaceChildren();
        verified=false;
        verify.hidden=knobs.hidden=true;
        reportObservations(el,null);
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
            const files=inputKeys.map(key=>el(key).files[0]);
            const current=()=>id===ticket && sameInputs(files);
            const result=await verifyTransportEvidence(data,files,current);
            if (!result || !current()) return;
            const {evidence,errors}=result;
            if (!errors.length) {
                verified=true;
                note('Both recordings match the report digests.');
                show(files,undefined,undefined,evidence);
                return;
            }
            // Keep only locations established by the files selected for this check.
            const side=evidence.findIndex(item=>item?.cuePictures?.size || item?.seiPictures?.size ||
                item?.incompletePES?.size || item?.serviceEvents?.size || item?.pcrPictures);
            const message=errors.filter(Boolean).map(error=>error.message).join(' ');
            note(message+(side<0?'':' Recording '+'AB'[side]+' matches the report digest.'));
            if (side>=0) show(files,undefined,undefined,evidence,side);
            else show();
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
    // Verify before the shelf replaces either deck. Start on the first
    // delayed cue or missing digital screen, using the native picture map.
    async function prepareCaptionSample(report,files,damaged) {
        const id=ticket;
        if (!await verifyTransport(report,files,()=>id===ticket)) return;
        const b=report.decks[1];
        const change=damaged ? b.digital.errors.find(row=>row[1]==='sequence') :
            b.captions.changes.find(row=>row[1]===1 && row[2].length);
        const index=report.pairs.findIndex(pair=>pair[1]===change?.[0]);
        check(index>=0,'Missing caption example.');
        return ()=>{
            clear();
            data=report;
            verified=sample=true;
            note('Both recordings match the report digests.');
            // Keep the title, Close and verification visible above the cues.
            knobs.prepend(captions);
            show(files,damaged?'d1':'1',index);
            captions.open=true;
            el('open').click();
            el('cc-service').focus({preventScroll:true});
            if (!damaged) el('cc-overlay').click();
        };
    }
    el('open').onclick=()=>{ pause();view.showModal();view.scrollTop=0; };
    el('close').onclick=()=>view.close();
    el('clear').onclick=clear;
    el('choose').onclick=()=>file.click();
    file.onchange=()=>{const input=file.files[0];if (input) read(input);};
    for (const key of inputKeys) el(key).onchange=()=>{
        if (!data) return;
        showCaptions?.dispose();
        showCaptions=null;
        captions.replaceChildren();
        ++ticket;
        verified=false;
        knobs.hidden=true;
        reportObservations(el,null);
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
        if (view.open) return;
        showCaptions?.stop();
        if (!data) clear();
    });
    mode.onchange=()=>select();
    slider.oninput=draw;
    el('prev').onclick=()=>{slider.stepDown();draw();};
    el('next').onclick=()=>{slider.stepUp();draw();};
    clear();
    return {clear,prepareCaptionSample,summary:()=>data && !knobs.hidden ? {
        verified, sample, count:data.pairs.length, decks:data.decks.map(d=>({
            program:d.program,pid:d.pid,pictures:d.frames.length,cues:d.transport?.cues?.length,
            tail_bytes:d.tail_bytes
        }))
    }:null};
}

// Only the Mac bridge supplies verified packet offsets for a selected service.
// A browser playback time or an inferred frame rate cannot establish a match.
export function transportClock(chunk,{rebaseAbsolutePTS=false}={}) {
    const {program,pid,audioPID,picturePackets:rows,size,leadingBytes:head=0}=chunk;
    if(!int(program,1,65535) || !int(pid,1,8190) || !int(size,188,256*mib) || !int(head,0,187) ||
       (audioPID!=null && (!int(audioPID,1,8190) || audioPID===pid)) ||
       !Array.isArray(rows) || !int(rows.length,1,4096)) return null;
    const pts=new Map(), locations=new Set();
    let shift;
    for(const row of rows) {
        if(!Array.isArray(row) || row.length!==3) return null;
        const [movie,source,byte]=row;
        if(!int(movie,-1e12,1e12) || !int(source,-1e12,1e12) || !int(byte,head,size-188) ||
           byte%188!==head || locations.has(byte) || pts.has(movie)) return null;
        shift??=source-movie;
        if(source-movie!==shift)return null;
        locations.add(byte);
        pts.set(movie,{pts:source,byte,packet:(byte-head)/188});
    }
    return {program,pid,audioPID,head,shift,locate(sample,metadata) {
        if(!sample || !metadata?.decoded || metadata.seek) return null;
        // Both fields of an interlaced picture belong to one original PES.
        if(sample.origin) return metadata.scan?.timeBase==='1/90000'
            ? pts.get(sample.origin.sourcePts)??null : null;
        if(metadata.scan || !int(sample.timeUs,0,7*86400e6)) return null;
        const tick=Math.round(sample.timeUs*9/100);
        // A verified browser TS rounds absolute packet timestamps to microseconds
        // before subtracting its origin. These operations do not commute at 24 fps.
        const expected=rebaseAbsolutePTS ?
            Math.round((tick+shift)*100/9)-Math.round(shift*100/9) : Math.round(tick*100/9);
        return expected===sample.timeUs ? pts.get(tick)??null : null;
    }};
}

// File positions, not a reconstructed wall clock. Empty PCR windows stay blank.
// Scanning the local recording is independent of any saved comparison report.
// A capture is an independent measurement, never a time axis for an arbitrary TS file.
const arrivalEdges=[0,100000,250000,500000,1000000,2000000,5000000,10000000,20000000,50000000,100000000];
const arrivalMs=n=>n===null?'—':n>0&&n<1000?'<0.001 ms':(n/1e6).toFixed(3)+' ms';

export function readArrivalReport(text) {
    // Each progress line is a cumulative snapshot. Read only the last complete report.
    const all=text.trimEnd();
    let r;
    try { r=JSON.parse(all); }
    catch { r=JSON.parse(all.slice(all.lastIndexOf('\n')+1)); }
    const count=n=>int(n,0,100000);
    const valid=condition=>check(condition,'Invalid UDP/RTP arrival report.');
    valid(r?.schema==='transport-iat/1' && ['udp','rtp'].includes(r.mode) &&
        ['deadline','progress','input-limit','sample-limit'].includes(r.stop) &&
        r.iat?.clock==='socket-receive-monotonic' && r.timeline?.window_ms===250);
    const {iat, timeline:{bins,pid,window_ms}}=r;
    valid(count(r.accepted) && Array.isArray(bins) && bins.length<=120);
    // Timed reports start at zero. Only --pid adds a selection and per-bin
    // rates. A complete bin counts whole TS packets and whole payload bytes.
    const byteBps=8*1000/window_ms, packetBps=188*byteBps;
    if (pid!==undefined) valid(int(pid,0,8191) && int(r.elapsed_ms,0,Number.MAX_SAFE_INTEGER) &&
        r.timeline.start_ms===undefined);
    function timing(row,limit) {
        valid(count(row.intervals) && row.intervals<=limit);
        const values=[row.min_ns,row.mean_ns,row.max_ns];
        valid(row.intervals ? values.every(v=>Number.isFinite(v)&&v>=0&&v<=30e9) &&
            row.min_ns<=row.mean_ns && row.mean_ns<=row.max_ns : values.every(v=>v===null));
    }
    timing(iat,Math.max(0,r.accepted-1));
    for (const [i,b] of bins.entries()) {
        valid(count(b.datagrams) && int(b.ts_packets,0,1000000) && b.ts_packets>=b.datagrams);
        timing(b,b.datagrams);
        if (pid===undefined) {
            valid(b.rates===undefined);
            continue;
        }
        valid(b.ts_packets<=b.datagrams*348);
        if ((i+1)*window_ms>r.elapsed_ms) {
            valid(i===bins.length-1 && i*window_ms<=r.elapsed_ms && b.rates===null);
            continue;
        }
        const rates=b.rates;
        valid(rates?.mux_bps===b.ts_packets*packetBps &&
            int(rates.pid_bps,0,rates.mux_bps) && rates.pid_bps%packetBps===0 &&
            int(rates.payload_bps,0,rates.pid_bps/packetBps*184*byteBps) && rates.payload_bps%byteBps===0);
    }
    const sum=key=>bins.reduce((n,b)=>n+b[key],0);
    valid(sum('datagrams')===r.accepted && sum('ts_packets')===r.ts_packets && sum('intervals')===iat.intervals);
    if (r.sample_sha256!==undefined) {
        valid(typeof r.sample_sha256==='string' && /^[0-9a-f]{64}$/.test(r.sample_sha256) &&
            r.stop!=='progress' && int(r.sample_bytes,188,32*mib) && r.sample_bytes===188*r.ts_packets &&
            iat.intervals===r.accepted-1);
        let prior=false;
        for(const b of bins) {
            valid((b.ts_packets===0)===(b.datagrams===0) && b.ts_packets<=b.datagrams*348);
            valid(b.intervals===b.datagrams-Number(!prior && b.datagrams>0));
            if(b.datagrams)prior=true;
        }
    }
    const hist=iat.histogram;
    if (hist!==undefined) {
        valid(Array.isArray(hist.upper_ns) && hist.upper_ns.length===arrivalEdges.length &&
            arrivalEdges.every((n,i)=>hist.upper_ns[i]===n) && Array.isArray(hist.counts) &&
            hist.counts.length===arrivalEdges.length+1 && hist.counts.every(count) &&
            hist.counts[0]===iat.equal_timestamps && hist.counts.reduce((a,b)=>a+b,0)===iat.intervals);
    }
    return r;
}

function arrivalRateLabel(pid,rates) {
    if (pid===undefined) return '';
    if (rates===null) return ' · PID '+pid+' · Rates unavailable (partial window)';
    const bps=n=>n.toLocaleString()+' b/s';
    return ' · Multiplex '+bps(rates.mux_bps)+' · PID '+pid+' packets '+bps(rates.pid_bps)+
        ' · TS payload '+bps(rates.payload_bps);
}

// Each clock bin owns the contiguous TS packets accepted in that 250 ms
// window. Do not interpolate timestamps, use the PCR clock or infer loss.
export function arrivalWindow(r,packet) {
    if(!r || !int(packet,0,r.ts_packets-1)) return null;
    let end=0;
    for(const [index,b] of r.timeline.bins.entries()) {
        end+=b.ts_packets;
        if(packet>=end) continue;
        const label=(index/4).toFixed(2)+'–'+((index+1)/4).toFixed(2)+' s';
        return {index,first:end-b.ts_packets,last:end-1,
            text:'Receiver '+label+' · '+(b.intervals?'peak IAT '+arrivalMs(b.max_ns):'no timed interval')+
                (int(b.rtp_gap_slots,1,Number.MAX_SAFE_INTEGER)?' · '+b.rtp_gap_slots+' RTP sequence gaps':'')+'.'};
    }
    return null;
}

function mountArrivals(el,jobs,changed) {
    const input=el('arrival-file'), report=el('arrival-report'), status=el('arrival-status');
    if (!input) return {sync(){},show(){}};
    let generation=0, pair=null, current=null;
    const binding=el('arrival-binding'), selector=el('arrival-side');
    const prompt=status.textContent;
    function sync() {
        const matched=[];
        for(const [side,job] of Object.entries(jobs)) {
            if(!job?.data) continue;
            // Two receivers can capture identical packets on different clocks.
            // Only independently opened reports may link to either recording.
            const r=pair ? pair[side] : current;
            job.arrival=r?.sample_sha256 && r.sample_sha256===job.hash &&
                r.ts_packets===job.data.packets && !job.head && !job.data.tail_bytes ? r : null;
            if(job.arrival)matched.push(side);
        }
        el('arrival-choice').hidden=!pair || matched.length<2;
        el('arrival-clear').hidden=!current && !pair;
        if (pair) {
            if (!matched.includes(selector.value)) selector.value=matched[0]??'a';
            const selected=jobs[selector.value]?.arrival??null;
            if (current!==selected) draw(selected);
            if (!current) status.textContent='Waiting for a matching TS recording on its original deck.';
        }
        binding.hidden=!current;
        binding.textContent=!current?'':matched.length?'Recording verified · Deck '+matched.map(s=>s.toUpperCase()).join(' and ')+
            '. Select a packet section or follow a finding to locate its arrival window.':
            !current.sample_sha256?'Independent timing only. This report has no recording fingerprint.':
            'Independent timing. Scan the original matching TS file to link it.';
    }
    selector.onchange=()=>{
        if (!pair || !jobs[selector.value]?.arrival) return;
        sync();
        changed(selector.value);
    };
    function show(job,packet) {
        const window=arrivalWindow(job?.arrival,packet);
        if(window && pair && current!==job.arrival) {
            selector.value=job===jobs.a?'a':'b';
            draw(job.arrival);
        }
        const slider=el('arrival-slider');
        if(window && !report.hidden && slider.oninput) {
            slider.value=String(window.index);
            slider.oninput();
        }
        return window;
    }
    function install(r=null,paired=null) {
        ++generation;
        draw(null);
        current=r;
        pair=paired;
        input.value='';
        status.textContent=prompt;
        sync();
        changed();
        // A standalone report opens at its peak, even after a TS scan.
        if (r) draw(r);
    }
    const clear=()=>install();
    function draw(r) {
        current=r;
        report.hidden=true;
        el('arrival-buckets').replaceChildren();
        el('arrival-window').textContent=el('arrival-metrics').textContent='';
        el('arrival-slider').oninput=null;
        el('arrival-slider').removeAttribute('aria-valuetext');
        if (!r) return;
        const {iat,timeline:{bins,pid}}=r;
        status.textContent=(pair?'Deck '+selector.value.toUpperCase()+' · ':'')+
            r.mode.toUpperCase()+' · '+r.accepted.toLocaleString()+' datagrams · '+
            r.ts_packets.toLocaleString()+' TS packets'+(r.stop==='progress'?' · Partial capture':'');
        if (pid!==undefined) status.textContent+=' · Monotonic receiver clock · 188-byte TS packets. Each 250 ms window includes its start and excludes its end.';
        if (!bins.length || !iat.intervals) {
            status.textContent+=' · Need at least two timed arrivals to measure an interval.';
            // One datagram (or a silent window) still has a measured rate.
            if (!bins.length || pid===undefined) return;
        }
        report.hidden=false;
        el('arrival-metrics').textContent='Min '+arrivalMs(iat.min_ns)+' · Mean '+arrivalMs(iat.mean_ns)+' · Peak '+arrivalMs(iat.max_ns);
        const canvas=el('arrival-plot'), ctx=canvas.getContext('2d');
        const slider=el('arrival-slider'), w=canvas.width/bins.length, h=canvas.height;
        slider.max=bins.length-1;
        slider.value=bins.findIndex(b=>b.max_ns===iat.max_ns);
        slider.disabled=bins.length<2;
        slider.oninput=()=>{
            const index=Number(slider.value), bin=bins[index];
            ctx.clearRect(0,0,canvas.width,h);
            ctx.fillStyle='#ffffff20';
            ctx.fillRect(index*w,0,w,h);
            bins.forEach((b,i)=>{
                if (!b.intervals) return;
                for (const [v,color] of [[b.max_ns,'#ffb78c'],[b.mean_ns,'#8beccc']]) {
                    const y=h-3-(h-6)*v/Math.max(1,iat.max_ns);
                    ctx.fillStyle=color;
                    ctx.fillRect(i*w,y,Math.max(1,w-2),h-y);
                }
            });
            ctx.fillStyle='#fff';
            ctx.fillRect((index+.5)*w-1,0,2,h);
            const t=index*.25;
            const msg=t.toFixed(2)+'–'+(t+.25).toFixed(2)+' s · '+bin.datagrams+(bin.datagrams===1?' datagram · ':' datagrams · ')+
                (bin.intervals?'Mean '+arrivalMs(bin.mean_ns)+' · Peak '+arrivalMs(bin.max_ns):'No timed pair')+
                (pid===undefined?'':' · '+bin.ts_packets.toLocaleString()+(bin.ts_packets===1?' TS packet':' TS packets'))+
                arrivalRateLabel(pid,bin.rates);
            el('arrival-window').textContent=msg;
            slider.setAttribute('aria-valuetext',msg);
        };
        slider.oninput();
        const buckets=el('arrival-buckets');
        buckets.replaceChildren();
        if (!iat.histogram) {
            buckets.textContent='This receiver saved a timeline only.';
            return;
        }
        const {counts}=iat.histogram, max=Math.max(1,...counts);
        counts.forEach((n,i)=>{
            const line=document.createElement('div'), meter=document.createElement('meter');
            const name=i===0?'0':i===arrivalEdges.length?'>100':'≤'+(arrivalEdges[i]/1e6);
            meter.max=max;
            meter.value=n;
            meter.setAttribute('aria-label',name+' ms, '+n+' intervals');
            line.append(name,meter,n.toLocaleString());
            buckets.append(line);
        });
    }
    window.addEventListener('studio-arrival-pair',({detail})=>{
        const reports={};
        for (const side of ['a','b']) {
            const text=detail?.[side];
            if (typeof text!=='string' || !text || text.length>65536) continue;
            try {
                const r=readArrivalReport(text);
                if (r.sample_sha256) reports[side]=r;
            } catch { /* A bad report on one receiver cannot invalidate the other. */ }
        }
        if (!reports.a && !reports.b) {
            clear();
            if (detail?.a || detail?.b) status.textContent='Could not verify the receiver timing. The TS can still be inspected.';
            return;
        }
        install(null,reports);
        el('arrivals').open=true;
    });
    window.addEventListener('studio-arrival',({detail})=>{
        if(typeof detail!=='string' || detail.length>65536) return clear();
        try {
            install(readArrivalReport(detail));
            el('arrivals').open=true;
        } catch {
            clear();
            status.textContent='Could not read the receiver timing. The TS can still be inspected.';
        }
    });
    el('arrival-open').onclick=()=>input.click();
    el('arrival-clear').onclick=clear;
    document.getElementById('clear')?.addEventListener('click',clear);
    input.onchange=async()=>{
        const file=input.files[0];
        if (!file) return;
        clear();
        const attempt=generation;
        status.textContent='Reading the local timing report…';
        try {
            if (!file.size || file.size>4194304) throw Error();
            const text=await file.text();
            if (attempt===generation) install(readArrivalReport(text));
        } catch {
            if (attempt!==generation) return;
            report.hidden=true;
            status.textContent='Cannot read this report. Choose transport-iat/1 JSON or JSON Lines up to 4 MiB.';
        }
    };
    return {sync,show};
}

// Both live and archived graphs use the meter's packet sections. A missing
// interval is a gap, whereas an observed zero has a visible baseline.
function drawPacketChart(canvas,side,values,ceiling,errors,description,bin) {
    const ctx=canvas.getContext('2d');
    const {width:w,height:h}=canvas, dx=w/values.length;
    const accent=side==='a'?'#81ead2':'#ffb781';
    ctx.fillStyle='#061416';ctx.fillRect(0,0,w,h);
    ctx.fillStyle='#1d393c';
    for(let i=0;i<9;i++)ctx.fillRect(Math.round(i*w/8),0,2,h);
    for(let i=0;i<5;i++)ctx.fillRect(0,Math.round(i*(h-10)/4),w,2);
    values.forEach((n,i)=>{
        if(n!==null) {
            const y=Math.max(2,Math.round((h-13)*n/ceiling));
            ctx.fillStyle=accent;
            ctx.fillRect(i*dx,h-y-9,dx-1,y);
        }
        if(errors[i]) {
            ctx.fillStyle='#ff717c';ctx.fillRect(i*dx,h-8,dx,8);
        }
    });
    if(values.every(n=>n===null)) {
        ctx.fillStyle='#becfd0';ctx.textAlign='center';ctx.font='500 27px monospace';
        ctx.fillText('No measured intervals',w/2,h/2+9);
    }
    if(Number.isInteger(bin)) {
        ctx.strokeStyle='#fff';ctx.lineWidth=2;
        ctx.strokeRect(bin*dx+1,1,Math.max(1,dx-2),h-2);
    }
    canvas.setAttribute('aria-label',description+' by packet position, start to end. Red marks a multiplex error.'+
        (Number.isInteger(bin)?' Selected section '+(bin+1)+' of '+values.length+'.':''));
}

// The shelf has only a selected playback copy for a multiplex. Show the
// original packet measurement separately, without seeking either live deck.
export function showPacketSnapshot(host,side,value) {
    if (!['a','b'].includes(side) || !validPacketSnapshot(value,value)) return;
    const panel=document.createElement('section');
    panel.className='saved-packets';
    panel.dataset.side=side;
    Object.assign(panel.style,{display:'grid',gridTemplateColumns:'minmax(0,1fr)',gap:'4px',marginBlock:'8px'});
    const add=(tag,text='')=>{
        const node=document.createElement(tag);
        node.textContent=text;
        panel.append(node);
        return node;
    };
    const {program,pid,programs,packets,bins,video,audioPID,audio,errors,pcrPid,pcrMs}=value;
    const percentages=counts=>bins.map((n,i)=>n?100*counts[i]/n:null);
    const letter=side.toUpperCase(), share=percentages(video), audioShare=audio && percentages(audio);
    const peak=Math.max(1,...pcrMs);
    add('strong',letter+' · Saved original TS · Program '+program+' · Video PID '+pid+
        (audio?' · Audio PID '+audioPID:''));
    add('small',packets.toLocaleString()+' packets · '+programs+(programs===1?' program':' programs')+
        ' · Red marks transport errors. Blank sections have no measurement.');
    const chart=label=>{
        add('small',label);
        const canvas=add('canvas');
        canvas.width=960;
        canvas.height=112;
        canvas.style.width='100%';
        canvas.style.display='block';
        return canvas;
    };
    const traffic=chart('Video share · 0–100% of multiplex');
    const audioPeak=audio && Math.max(1,Math.ceil(Math.max(...audioShare)));
    const sound=audio && chart('Audio share · 0–'+audioPeak+'% of mux · PID '+audioPID);
    const clock=chart(pcrPid===null?'No PCR PID signalled':'Peak PCR spacing · PID '+pcrPid+
        (pcrMs.some(n=>n!==null)?' · '+Math.max(...pcrMs).toFixed(2)+' ms max':''));
    const cursor=add('input'), detail=add('small');
    cursor.type='range';
    cursor.min='1';
    cursor.max='96';
    cursor.value='1';
    cursor.style.width='100%';
    cursor.setAttribute('aria-label',letter+' saved packet section');
    cursor.oninput=()=>{
        const i=cursor.valueAsNumber-1;
        drawPacketChart(traffic,side,share,100,errors,letter+' saved video share',i);
        if (sound) drawPacketChart(sound,side,audioShare,audioPeak,errors,letter+' saved audio share',i);
        drawPacketChart(clock,side,pcrMs,peak,errors,letter+' saved PCR spacing',i);
        detail.textContent='Section '+(i+1)+' of 96 · '+
            (bins[i]?video[i]+'/'+bins[i]+' video packets ('+share[i].toFixed(1)+'%)':'No packets')+
            (sound && bins[i]?' · '+audio[i]+'/'+bins[i]+' audio packets ('+audioShare[i].toFixed(1)+'%)':'')+
            ' · '+(pcrMs[i]===null?'No PCR interval':pcrMs[i].toFixed(2)+' ms peak PCR spacing')+
            ' · '+errors[i]+' mux errors';
        cursor.setAttribute('aria-valuetext',detail.textContent);
    };
    for (const canvas of [traffic,sound,clock].filter(Boolean)) canvas.onclick=event=>{
        cursor.value=String(1+Math.floor(event.offsetX/canvas.clientWidth*96));
        cursor.oninput();
    };
    cursor.oninput();
    host.append(panel);
}

// One PCR window per multiplex. The clock selector changes the interval, never
// the set of PIDs. Shared PIDs are counted once, even across multiple programs.
const muxLayers={video:'Video',audio:'Audio',data:'Data / other',overhead:'Overhead',null:'Null'};
function muxReading(job) {
    if (!job?.data) return null;
    if (job.mix && job.mix.program===job.program) return job.mix;
    const {programs,pids}=job.data, service=programs.find(p=>p.program===job.program);
    const rate=job.rates(job.program);
    const roles=new Map(), clocks=new Map();
    function role(pid,layer,label) {
        const old=roles.get(pid);
        if (old) {
            if (old.layer!==layer) old.layer='data';
            old.labels.add(label);
        } else roles.set(pid,{layer,labels:new Set([label])});
    }
    for (const p of programs) {
        role(p.pmt,'overhead','PMT · P'+p.program);
        if (p.pcr!=null) {
            if (!clocks.has(p.pcr)) clocks.set(p.pcr,[]);
            clocks.get(p.pcr).push(p.program);
        }
        for (const t of p.streams) {
            const layer=['video','audio'].includes(t.kind)?t.kind:'data';
            role(t.pid,layer,t.codec+' · P'+p.program);
        }
    }
    const totals={video:0,audio:0,data:0,overhead:0,null:0};
    const rows=pids.map(({pid,packets})=>{
        const clock=clocks.get(pid);
        if (pid===8191) role(pid,'null','Null');
        else if (!roles.has(pid)) {
            if (pid<32) role(pid,'overhead',['PAT','CAT','TSDT'][pid] ?? 'System / SI');
            else if (clock) role(pid,'overhead','Clock');
            else role(pid,'data','Unmapped');
        }
        const {layer,labels}=roles.get(pid);
        const name=[...labels].join(' / ')+(clock?' · PCR P'+clock.join(', P'):'');
        const bps=rate?.bps(pid);
        if (rate) totals[layer]+=bps;
        return {pid,packets,layer,name,bps};
    });
    // Use the meter's (first, last] counts, never full-file shares or playback duration.
    const bps=rate ? (rate.last-rate.first)*188*8*27000000/rate.ticks : null;
    return job.mix={program:job.program,service,rate,rows,totals,bps,copy:job.selectedCopy};
}

function mountMuxRates(panel,jobs) {
    let previous=[];
    function add(parent,tag,text,style) {
        const node=document.createElement(tag);
        if (text!=null) node.textContent=text;
        if (style) node.className=style;
        parent.append(node);
        return node;
    }
    function speed(bps) {
        if (bps==null) return '—';
        if (bps>=1e6) return (bps/1e6).toFixed(3)+' Mb/s';
        if (bps>=1000) return (bps/1000).toFixed(1)+' kb/s';
        return Math.round(bps)+' bit/s';
    }
    function value(node,bps) {
        node.textContent=speed(bps);
        if (bps!=null) {
            node.dataset.bps=String(Math.round(bps));
            node.title=Math.round(bps).toLocaleString()+' bit/s';
        }
    }
    function card(grid,side,reading,peak,open) {
        const {rows,rate,service,bps,totals,copy}=reading;
        const box=add(grid,'section',null,'ts-rate-card'), letter=side.toUpperCase();
        box.dataset.side=side;
        const head=add(box,'header',null,'rate-head');
        add(head,'b','Deck '+letter+(copy?' · Selected copy':''));
        value(add(head,'strong'),bps);
        const clock=service?'Program '+service.program+' · PCR PID '+(service.pcr??'unavailable'):'No program map';
        if (rate) {
            const bar=add(box,'div',null,'ts-rate-bar rate-mix');
            bar.setAttribute('aria-hidden','true');
            const list=add(box,'dl',null,'ts-rate-list');
            for (const [key,label] of Object.entries(muxLayers)) {
                const segment=add(bar,'i',null,'rate-layer'), row=add(list,'div');
                segment.dataset.layer=row.dataset.layer=key;
                segment.style.width=(100*totals[key]/peak)+'%';
                segment.title=label+' · '+speed(totals[key]);
                add(row,'dt',label,'rate-key');
                value(add(row,'dd'),totals[key]);
            }
            add(box,'small',clock+' · '+rate.samples+' samples · '+(rate.ticks/27000000).toFixed(3)+' s'+
                ' · Packets '+(rate.first+1)+'–'+rate.last);
        } else {
            add(box,'small',clock+' · Rate unavailable. Need three consecutive PCR samples up to 100 ms apart.');
        }
        const detail=add(box,'details');
        add(detail,'summary',(rows.length===1?'1 PID':'All '+rows.length+' PIDs')+' · Deck '+letter);
        // A multiplex can contain thousands of PIDs. Build the table only on request.
        detail.ontoggle=()=>{
            if (!detail.open || detail.querySelector('table')) return;
            const table=add(add(detail,'div',null,'ts-rate-scroll'),'table',null,'rate-table');
            table.setAttribute('aria-label','Deck '+letter+' transport PIDs');
            const names=add(add(table,'thead'),'tr');
            for (const name of ['PID','Role / program',rate?'Bitrate':'Packets']) add(names,'th',name).scope='col';
            const body=add(table,'tbody');
            for (const row of rows) {
                const tr=add(body,'tr');
                tr.dataset.pid=String(row.pid);
                tr.dataset.layer=row.layer;
                add(tr,'th',row.pid).scope='row';
                add(tr,'td',row.name);
                if (rate) value(add(tr,'td'),row.bps);
                else add(tr,'td',row.packets.toLocaleString());
            }
        };
        detail.open=open;
    }
    return ()=>{
        const a=muxReading(jobs.a), b=muxReading(jobs.b);
        if (previous[0]===a && previous[1]===b) return;
        const expanded=side=>!!panel.querySelector('[data-side="'+side+'"] details[open]');
        const openA=expanded('a'), openB=expanded('b');
        previous=[a,b];
        panel.replaceChildren();
        panel.hidden=!a && !b;
        if (panel.hidden) return;
        const header=add(panel,'header',null,'rate-head');
        add(header,'h3','Multiplex bitrate');
        if (a?.rate && b?.rate) {
            const delta=Math.round(b.bps-a.bps);
            add(header,'span','B − A  '+(delta>0?'+':delta<0?'−':'')+speed(Math.abs(delta)),'ts-rate-delta');
        }
        const grid=add(panel,'div',null,'ts-rate-grid'), peak=Math.max(a?.bps||0,b?.bps||0);
        if (a) card(grid,'a',a,peak,openA);
        if (b) card(grid,'b',b,peak,openB);
        if (peak) add(panel,'p','Full TS packets on one scale · Each deck uses its own PCR interval. '+
            'Overhead covers system tables and separate clock PIDs.','ts-foot');
    };
}

// File positions and PID totals are observations over the scanned mux.
// The last PMT only identifies carriers. It does not establish their contents.
function scanObservations(el,side,job,service,addMetadataLink,addFaultLink) {
    const d=job?.data, deck='Deck '+side.toUpperCase();
    for (const kind of ['tr290','scte35','sei']) {
        const panel=el('scan-'+kind);
        panel.replaceChildren();
        panel.hidden=!job;
        if (!job) continue;
        if (!d) { observation(panel,deck+' · '+job.note); continue; }
        if (kind==='tr290') {
            observation(panel,deck+' · '+(job.selectedCopy?'Selected copy':'Whole scan'),'h3');
            observation(panel,d.packets+' packets · 0–'+(d.packets-1)+' · 188 bytes each'+
                (job.head?' · '+job.head+' leading bytes excluded':'')+
                (d.tail_bytes?' · '+d.tail_bytes+' trailing bytes excluded':''));
            for (const [name,count] of [['P1 · Continuity errors',d.cc],['P2 · TEI flags',d.tei],
                ['P2 · PAT/PMT CRC errors',d.crc],['Other · Malformed data',d.invalid]])
                observation(panel,name+' · '+count,'p',count>0);
            const events=[...d.firstFaults.entries()].filter(([,event])=>event);
            if (events.length) {
                observation(panel,'First detection in each affected packet bin · Up to five shown');
                for (const [bin,event] of events.slice(0,5)) {
                    const what=event.kind==='cc'?'CC expected '+event.expected+', saw '+event.observed:
                        event.kind==='tei'?'TEI':event.kind==='crc'?'Table CRC':'Malformed';
                    addFaultLink(panel,'Packet '+event.packet+' · PID '+event.pid+' · '+what,bin);
                }
            }
            continue;
        }
        const cue=kind==='scte35';
        observation(panel,deck+' · '+(service?'Program '+service.program:'No program map'),'h3');
        const carriers=service?.streams.filter(t=>cue?t.kind==='cue':['H.264','HEVC'].includes(t.codec))||[];
        if (!carriers.length) observation(panel,service?'No '+(cue?'registered SCTE-35':'AVC or HEVC')+
            ' PID in the latest map.':'Carrier unknown.');
        for (const track of carriers) {
            const row=job.byPID.get(track.pid);
            observation(panel,track.codec+' · PID '+track.pid+' · '+(row?row.packets+' packets across the scan':'No packets observed'));
        }
        if (cue && job.details?.cues) {
            const rows=job.details.cues;
            observation(panel,'SCTE-35 sections · '+rows.length+' · CRC mismatches · '+rows.filter(r=>r.error==='CRC mismatch').length);
            for (const row of rows.slice(0,5)) {
                const info=row.error || 'splice_insert · '+row.kind+' · Event '+row.id+
                    ' · Adjusted PTS '+row.pts+' (90 kHz) · CRC valid';
                observation(panel,'Packet '+row.packet+' · '+info,'p',!!row.error);
                if (!row.error || row.error==='CRC mismatch')
                    addMetadataLink(panel,{kind:'cue',row,unique:!row.error && rows.filter(c=>c.id===row.id).length===1});
            }
            if (rows.length>5) observation(panel,'First five sections shown.');
            observation(panel,'Packet numbers start at 0 and mark section completion. Failed CRCs have no trusted event ID. A cue alone cannot confirm a switch.');
        } else if (!cue && job.details?.sei) {
            const {messages,pictures,marked,first,packet,pts}=job.details.sei;
            observation(panel,messages+' SEI messages · '+marked+' pictures with caption markers · '+pictures+' AVC pictures inspected');
            if (first>=0) {
                observation(panel,'First marked picture '+first+' · PES packet '+packet+' · PTS '+pts+' (90 kHz)');
                const avc=carriers.filter(track=>track.codec==='H.264');
                const pid=avc.length===1 ? avc[0].pid : null;
                const shared=d.programs.some(p=>p!==service && p.streams.some(t=>t.pid===pid));
                addMetadataLink(panel,{kind:'sei',row:job.details.sei,pid:shared?null:pid});
            }
            observation(panel,'Pictures start at 0 in presentation order. Packets start at 0 in file order. Markers do not verify caption text.');
        } else {
            observation(panel,(cue?'Cue events and section CRC':'Picture metadata')+' unavailable for this scan. '+
                'Direct details require a complete recording up to 8 MiB and a stable program with '+
                (cue?'one registered cue PID and supported sections.':'one supported H.264 picture per PES.')+
                ' Open a separate report for more coverage.');
        }
    }
}

export function mountPacketMonitor(native, {
    getResult=()=>null, seek=()=>{}, onReading=()=>{}, onTiming=()=>{}, isCueSource=()=>true
}={}) {
    const el=id=>document.getElementById('ts-'+id);
    const root=el('meter'), sides=['a','b'], jobs={a:null,b:null};
    const compareRates=mountMuxRates(el('rates'),jobs);
    const arrivals=mountArrivals(el,jobs,side=>{
        unmark();
        if(side)active=side;
        if(jobs[active]?.data)display();
        update(position);
        onTiming();
    });
    const program=el('program'), stream=el('stream');
    const detail=el('finding');
    let marked=null, markedResult=null;
    function unmark() {
        marked=markedResult=null;
        detail.hidden=true;
        detail.textContent='';
    }
    const pidMap=document.createElement('section');
    pidMap.id='ts-pid-map';
    pidMap.setAttribute('aria-label','Program PID map');
    el('map-slot').append(pidMap);
    let active='a', position=0, link=null, metadataLinks=[];
    function markMetadata(event,job,result) {
        marked=event;
        markedResult=result;
        draw(job);
        showFinding(job);
    }
    function syncMetadataLinks() {
        const job=jobs[active], deck=job?.details?.cueDeck;
        const side=sides.indexOf(active), clock=link?.clocks[side], result=link?.result;
        for (const control of metadataLinks) {
            const {button,row,unique,kind}=control;
            const cue=kind==='cue', pid=cue?deck?.pid:control.pid;
            const current=()=>clock && clock.program===job.program && clock.pid===pid &&
                (!cue || job.program===deck?.program) && isCueSource(sides[side],job.file,job.selection);
            const picture=cue ? deck && unique && !row.error && !row.clockDiscontinuity ?
                pictureAtCueTime(deck,row.pts) : null : row.first;
            const frame=cue ? deck?.frames[picture] : null;
            const packet=cue ? frame?.[1] : row.packet;
            const byte=(job.head??0)+(cue?frame?.[2]:packet*188);
            let index=-1;
            if (picture!==null && current()) {
                const points=link.rows[side].points;
                const exact=point=>point?.packet===packet && point.byte===byte &&
                    ((point.pts%cycle)+cycle)%cycle===row.pts;
                const sample=points.findIndex(exact);
                if (sample>=0 && !result.sequences[side][sample].interrupted &&
                    !points.some((point,i)=>i!==sample && exact(point))) {
                    const matches=pair=>(side?pair.candidate:pair.reference)===sample;
                    index=result.pairs.findIndex(matches);
                    if (result.pairs.some((pair,i)=>i!==index && matches(pair))) index=-1;
                }
            }
            const event=cue ? cuePacketFinding(active,job,row,job.program,picture,packet,index<0?null:index) :
                index<0 ? null : seiPacketFinding(active,job,row,pid,index);
            const packetOnly=cue && event && event.pair===null;
            button.disabled=!event;
            button.textContent=button.disabled?(cue?'Exact cue picture unavailable':'Exact caption marker picture unavailable'):
                packetOnly?'Inspect cue packet '+row.packet+' · '+(row.error || (row.clockDiscontinuity?
                    'Transport clock discontinuity':'Exact cue picture unavailable')):
                'Go to picture '+picture+' · Program '+job.program+' · Exact PTS '+row.pts;
            button.onclick=button.disabled?null:()=>{
                if (!metadataLinks.includes(control) || active!==sides[side] || jobs[active]!==job) return;
                if (packetOnly) {
                    markMetadata(event,job,getResult());
                    return;
                }
                if (!current() || getResult()!==result || packetPictureClock(active,job,result)!==clock) return;
                markMetadata(event,job,result);
                seek(event.pair);
            };
        }
    }
    const map=document.createElement('div');
    map.id='ts-picture-map';
    map.hidden=true;
    el('meter-note').after(map);
    function label(tag,text) {
        const node=document.createElement(tag);
        node.className='ts-foot';
        node.textContent=text;
        map.append(node);
        return node;
    }
    function rebuild(result,clocks) {
        map.replaceChildren();
        map.hidden=true;
        el('traffic').title='';
        link=null;
        const programs=sides.map(side=>jobs[side]?.program);
        const audio=sides.map(side=>audioDiscontinuityFinding(side,jobs[side],result));
        const rows=sides.map((side,i)=>{
            const job=jobs[side], clock=clocks[i];
            if(!result || (!clock && !(native && job?.original && job.data)))return null;
            const samples=result.sequences[i];
            const points=samples.map(sample=>clock?.locate(sample,result.metadata?.[i])??null);
            const found=points.filter(Boolean).length;
            const title=side.toUpperCase()+' · Program '+(clock?.program??job.service)+' · Video PID '+(clock?.pid??job.videoPID)+
                (job.audioPID?' · Audio PID '+job.audioPID:'');
            return {points,found,title};
        });
        const located=rows.some(Boolean);
        if(!located && !audio.some(Boolean))return;
        map.hidden=false;
        const pairs=result?.pairs??[];
        const count=pairs.filter(p=>rows[0]?.points[p.reference] && rows[1]?.points[p.candidate]).length;
        let scrub;
        const heading=located?label('strong','Selected TS pictures'):null;
        if(located && pairs.length) {
            heading.textContent+=rows.every(Boolean)?' · '+count+'/'+pairs.length+' pairs located':'';
            scrub=document.createElement('input');
            map.append(scrub);
            scrub.type='range';
            scrub.className='pv-scrub';
            scrub.min='1';scrub.max=String(pairs.length);
            scrub.disabled=pairs.length===1;
            scrub.setAttribute('aria-label','Seek matched TS pictures');
            scrub.oninput=()=>{
                const index=scrub.valueAsNumber-1;
                update(position);
                if(link?.scrub===scrub)seek(index);
            };
        }
        for(const row of rows)if(row) {
            label('p',row.title+' · '+row.found+'/'+row.points.length+' samples located');
            row.line=label('p','');
        }
        if(located) label('p','Original PTS in 90 kHz ticks. Packet 0 starts at the first complete packet. '+
            (pairs.length?'Click the selected video’s packet share plot to seek a located pair. ':'No matched pairs. ')+
            (rows.some(r=>r && !r.found)?'Use a continuous recording with unique timestamps and up to 4,096 video packets per service.':''));
        for(const [i,reading] of audio.entries()) {
            if(!reading)continue;
            const side=sides[i], job=jobs[side];
            const line=label('p',side.toUpperCase()+' · '+reading.text);
            if(reading.pair==null)continue;
            const button=document.createElement('button');
            button.type='button';
            button.textContent='Go to pair '+(reading.pair+1);
            button.onclick=()=>{
                const current=getResult();
                if (button.isConnected && jobs[side]===job && current===result &&
                    audioDiscontinuityFinding(side,job,current)?.pair===reading.pair) seek(reading.pair);
                else update(position);
            };
            line.append(' ',button);
        }
        link={result,clocks,rows,scrub,programs};
    }
    function update(pos) {
        position=pos;
        if(!link && !sides.some(side=>jobs[side]?.data))return;
        const result=getResult();
        if(marked && result!==markedResult) {
            unmark();
            if(jobs[active]?.data)draw(jobs[active]);
        }
        const clocks=sides.map(side=>packetPictureClock(side,jobs[side],result));
        const available=clocks.some(Boolean) || sides.some(side=>jobs[side]?.data?.discontinuities ||
            (result && native && jobs[side]?.original && jobs[side]?.data));
        if(link ? link.result!==result || clocks.some((clock,i)=>clock!==link.clocks[i] ||
            jobs[sides[i]]?.program!==link.programs[i]) : available) {
            rebuild(result,clocks);
            syncMetadataLinks();
        }
        if(!link)return;
        const {rows,scrub}=link, pair=result?.pairs[pos];
        if(scrub) {
            scrub.value=String(pos+1);
            scrub.setAttribute('aria-valuetext','Pair '+(pos+1)+' of '+result.pairs.length);
        }
        for(const [i,row] of rows.entries())if(row) {
            const index=pair ? (i?pair.candidate:pair.reference) : result.positions?.[i];
            const found=row.points[index];
            const field=result.sequences[i][index]?.origin?.field;
            row.line.textContent=(index==null?'':('Sample '+(index+1)+(field?' · '+field:'')+' · '))+
                (found?'PTS '+found.pts+' · Packet '+found.packet+' · Byte '+found.byte:'Packet unavailable')+
                (found?' '+(arrivalWindow(jobs[sides[i]]?.arrival,found.packet)?.text??''):'');
        }
    }
    function refresh() {
        link=null;
        map.hidden=true;
        map.replaceChildren();
        el('traffic').title='';
        update(position);
    }
    // Verification becomes available after the comparison task clears.
    document.addEventListener('benchmeasured',()=>{
        update(position);
        syncMetadataLinks();
    });
    // Packet order differs from picture order with B frames. Locate the
    // closest verified packet inside the chosen bin without guessing new pairs.
    function binPair(fraction) {
        const job=jobs[active], side=sides.indexOf(active), clock=link?.clocks[side];
        if(!clock || !link.result.pairs.length || job?.program!==clock.program || job.pid!==clock.pid ||
            !Number.isFinite(fraction) || link.result!==getResult() ||
            packetPictureClock(active,job,link.result)!==clock)return null;
        const count=job.data.packets, n=job.data.bins.length;
        const bin=Math.min(n-1,Math.floor(fraction*n));
        const points=link.rows[side].points, at=fraction*count;
        // A bin can extend beyond the first or last verified picture packet.
        if(!withinPacketPictureRange(points,Math.min(count-1,Math.floor(at)),count))return null;
        const nearest=nearestPacketPicture(points,at,bin,count,n);
        if(!nearest || nearest.tied)return null;
        const index=link.result.pairs.findIndex(pair=>(side?pair.candidate:pair.reference)===nearest.i);
        return index<0?null:index;
    }
    function chart(id,values,ceiling,description,unit) {
        const side=active, job=jobs[side], canvas=el(id), errors=job.data.errors;
        drawPacketChart(canvas,side,values,ceiling,errors,description,marked?.bin);
        const interactive=id==='traffic';
        if (interactive) canvas.onclick=function click(event) {
            if (active!==side || jobs[side]!==job || canvas.onclick!==click) return;
            const index=binPair(event.offsetX/canvas.clientWidth);
            if(index!==null)seek(index);
        };
        canvas.onpointermove=function hover(event) {
            if (active!==side || jobs[side]!==job || canvas.onpointermove!==hover) return;
            const index=interactive?binPair(event.offsetX/canvas.clientWidth):null;
            const i=Math.max(0,Math.min(values.length-1,Math.floor(event.offsetX*values.length/canvas.clientWidth)));
            canvas.title='Window '+(i+1)+' of '+values.length+' · '+(values[i]===null?'Unavailable':values[i].toFixed(2)+unit)+
                ' · '+errors[i]+' mux errors'+(index===null?'':' · Seek pair '+(index+1));
        };
    }
    // Share plots use the meter's original packet sections. Never substitute
    // wall-clock time or interpolate an unobserved section between packets.
    const colors=['#77edcf','#ffb16e','#80bfff','#ef93d6','#dadd76','#ba9dff','#66d6f1','#ff938f',
        '#b9ee9d','#ffcf91','#97aae6','#e1b6f1','#68c4ad','#f59b69','#bcd6ea','#ffe681'];
    const views=['stack','overlay','single'];
    const mixer=el('mix'), section=el('section');
    function plot(canvas,traces,data,stack,selected) {
        const ctx=canvas.getContext('2d'), w=canvas.width,h=canvas.height;
        const dx=w/data.bins.length, mini=canvas!==mixer;
        const peak=mini?Math.max(...traces[0].values):100;
        const base=h-(mini?5:9);
        ctx.fillStyle='#061416';ctx.fillRect(0,0,w,h);
        ctx.fillStyle='#254145';
        for(let x=0;x<w;x+=w/8)ctx.fillRect(x,0,1,h);
        if(!mini)for(let i=1;i<=4;i++)ctx.fillRect(0,Math.floor(base*i/4),w,1);
        data.bins.forEach((count,i)=>{
            if(!count)return;
            const x=i*dx;
            let top=base;
            for(const {values,color} of traces) {
                const v=values[i];
                if(!v)continue;
                const height=v/peak*(base-4);
                ctx.fillStyle=color;
                if(stack) {
                    top-=height;
                    ctx.fillRect(x,top,dx-1,height);
                } else {
                    // Separate measured sections, with no slope implied.
                    const y=base-height;
                    ctx.fillRect(x,y,dx,3);
                    if(i && values[i-1]) {
                        const prev=base-values[i-1]/peak*(base-4);
                        ctx.fillRect(x-1,Math.min(y,prev),2,Math.abs(y-prev));
                    }
                }
            }
            if(data.errors[i]) {
                ctx.fillStyle='#ff717c';ctx.fillRect(x,base,dx,h-base);
            }
        });
        ctx.strokeStyle='#fff';ctx.lineWidth=mini?1:2;
        ctx.strokeRect(selected*dx+.5,1,dx-1,h-2);
    }
    function drawMix(job) {
        const side=active;
        const mode=job.view??'stack';
        for(const name of views)el(name).setAttribute('aria-pressed',String(name===mode));
        el('ensemble').hidden=mode==='single';
        if(mode==='single')return;
        const d=job.data, rows=job.ranked, size=colors.length;
        const start=job.page??0, end=Math.min(start+size,rows.length);
        el('page').hidden=rows.length<=size;
        el('page-prev').disabled=start===0;
        el('page-next').disabled=end===rows.length;
        el('range').textContent=(start+1)+'–'+end+' of '+rows.length;
        el('traces').textContent=mode==='stack'?'Multiplex composition':'PID overlay';
        const traces=[], remainder=d.bins.slice(), strips=el('strips');
        strips.replaceChildren();
        const share=(n,total)=>total?(n && n*1000<total?'<0.1%':(100*n/total).toFixed(1)+'%'):'—';
        function add(row,color) {
            const values=row.bins.map((n,i)=>d.bins[i]?100*n/d.bins[i]:null);
            const key=document.createElement('strong'), legend=document.createElement('span');
            const chart=document.createElement('canvas'), amount=document.createElement('span');
            const button=document.createElement(row.pid==null?'div':'button');
            key.textContent=row.pid==null?'Other '+(rows.length-end+start):'PID '+row.pid;
            key.style.color=color;
            legend.textContent=row.pid==null?'Combined':job.roles.get(row.pid)??'Other';
            const name=key.textContent+' · '+legend.textContent;
            chart.width=384;chart.height=54;
            chart.setAttribute('aria-hidden','true');
            button.className='ts-strip';
            const total=document.createElement('small');
            total.textContent=share(row.packets,d.packets);
            button.append(key,legend,chart,amount,total);
            if(row.pid!=null) {
                button.type='button';
                button.dataset.pid=String(row.pid);
                button.setAttribute('aria-current',String(job.pid===row.pid));
                button.onclick=()=>{
                    if (active!==side || jobs[side]!==job) return;
                    job.view='single';
                    stream.value=String(row.pid);
                    stream.onchange();
                    stream.focus({preventScroll:true});
                    stream.scrollIntoView({block:'center'});
                };
            } else button.setAttribute('role','img');
            strips.append(button);
            traces.push({values,color,row,chart,name,amount,button});
        }
        for(const [i,row] of rows.slice(start,end).entries()) {
            row.bins.forEach((n,j)=>{remainder[j]-=n;});
            add(row,colors[i]);
        }
        // At most sixteen individual traces plus the exact unlisted sum.
        if(rows.length>size)add({bins:remainder,packets:remainder.reduce((a,b)=>a+b,0)},'#a2b2ba');
        function showBin(index) {
            if (active!==side || jobs[side]!==job) return;
            job.bin=index;
            section.value=String(index);
            const n=d.bins[index], first=Math.ceil(index*d.packets/d.bins.length);
            const label='Section '+(index+1)+'/'+d.bins.length+' · '+
                (n?'Packets '+first+'–'+(first+n-1)+(d.errors[index]?' · '+d.errors[index]+' mux errors':''):'No packets');
            const start=n && arrivalWindow(job.arrival,first), end=n && arrivalWindow(job.arrival,first+n-1);
            const timing=start?(start.index===end.index?start.text:
                'Receiver '+(start.index/4).toFixed(2)+'–'+((end.index+1)/4).toFixed(2)+' s (multiple windows).'):'';
            el('bin').textContent=label+(timing?' · '+timing:'');
            if(start)arrivals.show(job,marked?.bin===index?marked.packet:first);
            section.setAttribute('aria-valuetext',label);
            mixer.setAttribute('aria-label',el('traces').textContent+' · '+rows.length+
                ' PIDs by packet position. '+label);
            plot(mixer,traces,d,mode==='stack',index);
            for(const trace of traces) {
                const {chart,row,button,name,amount}=trace;
                plot(chart,[trace],d,true,index);
                amount.textContent=share(row.bins[index],n);
                button.title=name+' · '+row.packets.toLocaleString()+' packets total · '+
                    share(row.packets,d.packets)+' overall · '+row.bins[index]+' in this section';
                button.setAttribute('aria-label',button.title+' · '+amount.textContent);
            }
        }
        section.oninput=()=>showBin(section.valueAsNumber);
        mixer.onclick=e=>{
            const rect=mixer.getBoundingClientRect();
            showBin(Math.min(d.bins.length-1,Math.max(0,Math.floor((e.clientX-rect.left)*d.bins.length/rect.width))));
        };
        showBin(marked?.bin??job.bin??0);
    }
    for(const name of views)el(name).onclick=()=>{
        const job=jobs[active];
        job.view=name;
        drawMix(job);
    };
    for(const [name,delta] of [['page-prev',-1],['page-next',1]])el(name).onclick=()=>{
        const job=jobs[active];
        job.page=(job.page??0)+delta*colors.length;
        drawMix(job);
    };
    // A PMT describes the last observed program. Packet, CC and TEI totals
    // belong to PIDs across the whole recording, even after a program change.
    function drawPIDs(job,p) {
        const title=document.createElement('strong'), rows=document.createElement('div');
        const note=document.createElement('p'), rate=job.rate;
        title.textContent=p?'PID map · Program '+p.program+' → PMT '+p.pmt+' → PCR '+(p.pcr??'unavailable'):
            'PID map · No complete PAT';
        rows.className='ts-pid-rows';
        const roles=new Map();
        if (job.byPID.has(0)) roles.set(0,'PAT · Program list');
        if (p) {
            roles.set(p.pmt,'PMT · Stream list');
            if (p.pcr!=null) roles.set(p.pcr,'Clock · PCR');
            for (const t of p.streams) {
                const role=t.kind[0].toUpperCase()+t.kind.slice(1);
                roles.set(t.pid,role+' · '+t.codec+(t.pid===p.pcr?' + PCR':''));
            }
        }
        if (!roles.has(job.pid)) roles.set(job.pid,job.pid===8191?'Null packets':'Other mux PID');
        const retain=pidMap.contains(document.activeElement);
        for (const [pid,role] of roles) {
            const stats=job.byPID.get(pid);
            const button=document.createElement('button'), key=document.createElement('b');
            const type=document.createElement('span'), counts=document.createElement('small');
            button.type='button';
            button.className='ts-pid-row';
            button.dataset.pid=String(pid);
            button.setAttribute('aria-pressed',String(pid===job.pid));
            button.disabled=!stats;
            key.textContent='PID '+pid;
            type.textContent=role;
            const bps=rate?.bps(pid);
            const speed=!bps?'—':bps<1000?Math.round(bps)+' bit/s':(bps/1000).toFixed(1)+' kb/s';
            counts.textContent=stats?stats.packets.toLocaleString()+' packets · '+stats.cc+' CC · '+
                stats.tei+' TEI · '+speed:'No packets observed';
            if (stats) button.onclick=()=>{
                stream.value=String(pid);
                stream.onchange();
            };
            button.append(key,type,counts);
            rows.append(button);
        }
        note.className='ts-foot';
        note.textContent='Latest program map. Packet counts, CC errors and TEI flags cover the recording. '+
            (rate?'TS rates use PCR packets '+rate.first+'–'+rate.last+' ('+rate.samples+' samples). ':
                'Rates need three consecutive PCR samples up to 100 ms apart. ')+
            'PCR spacing measures the encoded clock. '+(job.arrival?
                'Receiver timing comes from the report linked to this exact recording.':
                'Plain TS has no network arrival times (IAT).');
        pidMap.replaceChildren(title,rows,note);
        if (retain) rows.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    }
    function draw(job) {
        const d=job.data, byPID=job.byPID, p=d.programs.find(p=>p.program===job.program);
        const row=byPID.get(job.pid);
        const intervals=byPID.get(p?.pcr)?.pcr || d.bins.map(()=>null);
        const max=Math.max(...intervals);
        const spacing=intervals.some(x=>x!==null)?max.toFixed(1)+' ms max':'Unavailable';
        const percent=n=>(100*n/d.packets).toFixed(1)+'%';
        const label='PID '+row.pid+' · '+percent(row.packets);
        drawMix(job);
        el('share').textContent=label;
        el('spacing').textContent=spacing;
        chart('traffic',row.bins.map((n,i)=>d.bins[i]?100*n/d.bins[i]:null),100,label+' of mux','%');
        chart('clock-chart',intervals,Math.max(max,1),'Peak PCR spacing · '+spacing,' ms');
        el('errors').textContent='Start → end by packet · Red marks transport errors. '+d.cc+' continuity, '+d.tei+' transport, '+
            d.crc+' table CRC, '+d.invalid+' malformed. '+(d.tail_bytes?'Incomplete last packet · '+d.tail_bytes+' bytes excluded.':'');
        drawPIDs(job,p);
        const bars=el('breakdown');
        bars.replaceChildren();
        for(const r of job.top) {
            const line=document.createElement('div'), name=document.createElement('span');
            const gauge=document.createElement('meter'), value=document.createElement('b');
            name.textContent=r.pid===8191?'Null packets':'PID '+r.pid;
            gauge.max=100;gauge.value=100*r.packets/d.packets;
            gauge.setAttribute('aria-label',name.textContent+' share of mux');
            value.textContent=percent(r.packets);
            line.append(name,gauge,value);bars.append(line);
        }
        el('detail').textContent='Largest PIDs across the mux · '+d.duplicates+' duplicates · '+d.discontinuities+
            ' signalled discontinuities. '+((job.original || !native)?'Graph controls affect this monitor only. Choose playback video on the deck.':'');
    }
    function chooseStream(job) {
        const side=active;
        const p=job.data.programs.find(p=>p.program===job.program);
        const metadata=job.metadata;
        if (metadata && p && !metadata.byProgram.has(p.program)) {
            let details;
            try {
                if (job.data.discontinuities) {
                    const video=p.streams.find(track=>track.codec==='H.264');
                    // The report scanner can still verify cue sections when this program's
                    // video or PCR clock is flagged. It leaves picture anchors unavailable.
                    if (video) {
                        details=scanMetadata(metadata.bytes,job.data,{program:p.program,pid:video.pid});
                        if (details?.cues) details.cues=details.cues.map(row=>row.error?row:
                            {...row,clockDiscontinuity:true});
                    }
                } else details=scanMetadata(metadata.bytes,job.data,null,p.program);
            } catch { /* Unsupported tables. */ }
            metadata.byProgram.set(p.program,details);
        }
        job.details=metadata?.byProgram.get(p?.program);
        job.rate=muxReading(job).rate;
        metadataLinks=[];
        scanObservations(el,side,job,p,(panel,record)=>{
            const button=document.createElement('button');
            button.type='button';
            panel.append(button);
            metadataLinks.push({button,...record});
        },(panel,text,bin)=>{
            const row=document.createElement('p'), button=document.createElement('button');
            button.type='button';
            button.className='console-key';
            button.textContent=text;
            row.append(button);
            panel.append(row);
            button.onclick=()=>{
                if(active!==side || jobs[side]!==job || !panel.contains(row))return;
                const target=inspect(side,'mux',bin);
                el('tab-pids').click();
                target?.focus({preventScroll:true});
                target?.scrollIntoView({block:'nearest'});
            };
        });
        compareRates();
        const listed=new Map((p?.streams||[]).map(t=>[t.pid,t]));
        const order=[...new Set([...listed.keys(),p?.pcr,...job.data.pids.map(r=>r.pid)])].filter(i=>job.byPID.has(i));
        const firstVideo=p?.streams.find(t=>t.kind==='video' && job.byPID.has(t.pid));
        if(!job.byPID.has(job.pid))job.pid=firstVideo?.pid??order[0];
        stream.replaceChildren(...order.map(id=>{
            const t=listed.get(id);
            const label=t ? t.codec : id===8191?'Null':id===0?'PAT':id===p?.pmt?'PMT':id===p?.pcr?'PCR':'Multiplex';
            return new Option(label+' · PID '+id,id);
        }));
        stream.value=String(job.pid);
        draw(job);
        update(position);
        syncMetadataLinks();
    }
    function display() {
        const j=jobs[active];
        root.dataset.side=active;
        root.querySelector('.ts-deck-switch').hidden=!jobs.a || !jobs.b;
        for(const side of sides)el('side-'+side).setAttribute('aria-pressed',String(side===active));
        el('top-pids').querySelector('summary').textContent='Deck '+active.toUpperCase()+' · Largest PIDs by packet share';
        el('readings').hidden=!j?.data;
        el('deck-guide').hidden=!!j?.data;
        el('meter-note').textContent=j?active.toUpperCase()+' · '+j.note:'';
        if(!j?.data) {
            metadataLinks=[];
            for (const id of ['traffic','clock-chart']) {
                const canvas=el(id);
                canvas.title='';
                canvas.onclick=canvas.onpointermove=null;
            }
            compareRates();
            scanObservations(el,active,j);
            section.oninput=mixer.onclick=null;
            section.setAttribute('aria-valuetext','');
            el('bin').textContent='';
            el('strips').replaceChildren();
            pidMap.replaceChildren();
            return;
        }
        const d=j.data;
        el('packets').textContent=d.packets.toLocaleString();
        el('count').textContent=d.pids.length;
        el('faults').textContent=d.errors.reduce((a,b)=>a+b,0);
        program.replaceChildren(...d.programs.map(p=>new Option('Program '+p.program+' · '+p.streams.length+' streams',p.program)));
        program.disabled=!d.programs.length;
        if(program.disabled)program.add(new Option('No valid program table',''));
        else program.value=String(j.program);
        chooseStream(j);
    }
    for(const side of sides)el('side-'+side).onclick=()=>{unmark();active=side;display();};
    program.onchange=()=>{
        unmark();
        const job=jobs[active];job.program=Number(program.value);job.pid=null;chooseStream(job);
    };
    stream.onchange=()=>{unmark();const job=jobs[active];job.pid=Number(stream.value);draw(job);};

    function finding(side,kind,section) {
        const job=jobs[side];
        if(kind==='audio-discontinuity') {
            if(!job?.data?.discontinuities) return null;
            // Analysis follows the deck's program even when the monitor is inspecting another.
            const selection=job.playback;
            const event=audioDiscontinuityFinding(side,selection?
                {...job,program:selection.program,videoPID:selection.pid}:job,getResult());
            return event?.pair!=null?{...event,side}:null;
        }
        const event=packetFinding(side,job,getResult(),kind,section);
        if(!event || event.bin==null) return event;
        const owners=job.data.programs.filter(p=>p.pcr===event.pid || p.pmt===event.pid ||
            p.streams.some(t=>t.pid===event.pid));
        if(owners.length && !event.text.includes('Program '))event.text+=' '+
            (owners.length>1?'Shared by programs ':'Program ')+owners.map(p=>p.program).join(', ')+'.';
        const match=arrivalWindow(job.arrival,event.packet);
        if(match)event.text+=' '+match.text;
        return event;
    }
    function showFinding(job,suffix='') {
        detail.hidden=false;
        detail.textContent='Deck '+marked.side.toUpperCase()+' · '+
            (marked.bin==null?'':'Section '+(marked.bin+1)+' of '+job.data.errors.length+' · ')+marked.text+suffix;
    }
    function inspect(side,kind,section) {
        const job=jobs[side];
        if(!job?.data)return;
        unmark();
        active=side;
        marked=finding(side,kind,section);
        if(marked)markedResult=getResult();
        // An audio discontinuity follows the playback program. A picture
        // jump follows the program verified by the packet clock, even for a shared PID.
        const program=marked?.picture?.program ??
            (kind==='audio-discontinuity' && marked?.pair!=null ? job.playback?.program : null);
        // Keep the operator's program for an unpaired fault. Within the
        // selected program its own PID can still be inspected without a seek.
        if(program!=null && (marked.pair!=null || program===job.program) && job.byPID.has(marked.pid)) {
            job.program=program;
            job.pid=marked.pid;
        }
        display();
        if(!marked)return el('meter-note');
        if(marked.pair!=null)seek(marked.pair);
        const receiverWindow=arrivals.show(job,marked.packet);
        if(receiverWindow)el('arrivals').open=true;
        showFinding(job,kind==='mux' && !receiverWindow?
            ' Packet arrival timing requires a receiver report linked to this recording.':'');
        return detail;
    }

    function selectionEvidence(result,indices) {
        if (!result || getResult()!==result) return {};
        const evidence={};
        for (const [i,side] of sides.entries()) {
            const job=jobs[side], pick=job?.playback;
            if (!pick || !job.data || job.selectedCopy || !isCueSource(side,job.file,job.selection)) continue;
            const {program,pid}=pick;
            const sample=result.sequences[i][indices[i]];
            const clock=packetPictureClock(side,job,result);
            const point=sample && !sample.interrupted && clock?.locate(sample,result.metadata[i]);
            const picture=point && point.packet<job.data.packets ? {packet:point.packet,pts:point.pts} : null;
            const event=markedResult===result && marked?.side===side && marked.bin!=null &&
                !['cue','sei'].includes(marked.kind) ? marked : null;
            const found=finding(side,'mux',event?.bin);
            const findingEvidence=found && {pid:found.pid,packet:found.packet,
                resolved:found.pair!=null && (!event || event.pair!=null)};
            evidence[side]={program,pid,picture,...(findingEvidence?{finding:findingEvidence}:{})};
        }
        return evidence;
    }

    // The graph selector can be inspecting an unrelated service. Derive the
    // archived curves from the deck's playback choice and its own scan only.
    function snapshot(side,pick) {
        const job=jobs[side], d=job?.data;
        if (!d || !pick || job.file!==pick.file || job.selectedCopy) return null;
        // On Mac the granted file is a remux. Only the original TS grant
        // identifies its program, PID and packet boundaries.
        const {program,pid}=job.original?{program:job.service,pid:job.videoPID}:pick;
        if (job.playback && (job.playback.program!==program || job.playback.pid!==pid)) return null;
        const service=d.programs.find(p=>p.program===program);
        if (!service?.streams.some(t=>t.kind==='video' && t.pid===pid)) return null;
        const row=job.byPID.get(pid);
        if (!row) return null;
        const value={scope:'original',program,pid,pcrPid:service.pcr,programs:d.programs.length,
            sourceBytes:job.sourceBytes,leadingBytes:job.head??0,packets:d.packets,bins:d.bins.slice(),video:row.bins.slice(),
            errors:d.errors.slice(),pcrMs:job.byPID.get(service.pcr)?.pcr.slice()??Array(96).fill(null)};
        // The native remux grant identifies the actual audio track. Neither
        // the current graph selector nor the first PMT track is a substitute.
        if (job.original && job.audioPID!=null) {
            const track=job.byPID.get(job.audioPID);
            if (!track || !service.streams.some(t=>t.kind==='audio' && t.pid===job.audioPID)) return null;
            value.audioPID=job.audioPID;
            value.audio=track.bins.slice();
        }
        return validPacketSnapshot(value,value)?value:null;
    }
    // A generated copy must pass the entire local scan before the caller
    // replaces a deck. Its File and all meter state stay private until install.
    async function prepareDelivery(side,file,withSound,signal,options={}) {
        const maxMiB=options.checkedFullFile===true && side==='b' && withSound ? 256 : 96;
        signal?.throwIfAborted();
        check(!native && sides.includes(side) && file instanceof File && /[.]ts$/i.test(file.name) &&
            int(file.size,188,maxMiB*mib) && !(file.size%188) && typeof withSound==='boolean',
            'Expected a complete local MPEG-TS copy up to '+maxMiB+' MiB.');
        const job=await scan(side,file,null,false,{signal});
        signal?.throwIfAborted();
        const d=job.data, [p]=d.programs, audio=job.audioByProgram.get(101);
        const present=pid=>job.byPID.get(pid)?.packets>0;
        check(d.packets*188===file.size && !d.tail_bytes && !d.cc && !d.tei && !d.invalid &&
            !d.crc && !d.duplicates && !d.discontinuities && !d.errors.some(Boolean) &&
            d.programs.length===1 && p.program===101 && p.pmt===4096 && p.pcr===256 &&
            present(0) && present(4096) && present(256) &&
            p.streams.length===(withSound?2:1) &&
            p.streams.some(t=>t.kind==='video' && t.pid===256 && t.codec==='H.264') &&
            audio?.length===(withSound?1:0) && (withSound ?
                present(257) && audio[0].pid===257 && audio[0].codec==='AAC' &&
                p.streams.some(t=>t.kind==='audio' && t.pid===257 && t.codec==='AAC') :
                !present(257)), 'The generated TS failed its packet or program check.');
        let installed=false;
        return function install() {
            if(installed)return;
            signal?.throwIfAborted();
            installed=true;
            unmark();
            jobs[side]=job;
            active=side;
            publishScan(side,job);
        };
    }
    async function scan(side,file,selection,selectedCopy=false,delivery=null) {
        const job={file,selection,selectedCopy,textMaps:new Map(),note:'Reading transport packets…'};
        if(!delivery) {
            unmark();
            jobs[side]=job;
            arrivals.sync();
            active=side;display();
            refresh();
            onReading(side,{pending:true});
        }
        function current() {
            if(!delivery)return jobs[side]===job;
            delivery.signal?.throwIfAborted();
            return true;
        }
        try {
            const original=!!selection;
            let size=file.size, offset=0, grant, meter, captured;
            if(original && !await selection)throw Error('Choose the recording again from the source deck.');
            do {
                if(!current())return;
                let bytes;
                if(original) {
                    const chunk=await native.postMessage({op:'transportChunk',side,offset,...(grant?{grant}:{})});
                    if(!chunk || (offset && (chunk.grant!==grant || chunk.size!==size)))throw Error('Choose the original TS recording again.');
                    if(!offset) {
                        ({size,grant}=chunk);
                        job.original=true;job.program=job.service=chunk.program;job.pid=job.videoPID=chunk.pid;
                        job.audioPID=chunk.audioPID;
                        job.head=chunk.leadingBytes??0;
                        if(!int(job.head,0,187) || !int(size,188+job.head,256*mib))throw Error('Invalid TS packet boundary.');
                        job.pendingClock=transportClock(chunk);
                    }
                    const text=atob(chunk.data);
                    bytes=new Uint8Array(text.length);
                    for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);
                } else {
                    bytes=new Uint8Array(await file.slice(offset,offset+524288).arrayBuffer());
                }
                if(!current())return;
                const head=job.head??0;
                job.sourceBytes=size;
                meter??=createPacketMeter(size-head,job.textMaps);
                if(!bytes.length)throw Error('Recording changed. Choose it again.');
                // Receiver reports cover aligned recordings. Metadata can
                // also use the complete packets after a verified leading trim.
                const receiver=!head && size<=32*mib && globalThis.crypto?.subtle;
                const metadata=!delivery && !selectedCopy && size-head<=metadataMaxBytes;
                if(!offset && (size-head)%188===0 && (receiver || metadata))
                    captured=new Uint8Array(size);
                captured?.set(bytes,offset);
                // Retain original byte coordinates even when a recording
                // starts inside a packet. Never realign later corruption.
                meter.push(bytes.subarray(Math.max(0,head-offset)));offset+=bytes.length;
                job.note='Reading packets · '+Math.floor(100*offset/size)+'%';
                if(!delivery && active===side)el('meter-note').textContent=side.toUpperCase()+' · '+job.note;
            } while(offset<size);
            const data=meter.finish();
            if(captured && offset===size && !job.head && globalThis.crypto?.subtle) {
                const digest=await crypto.subtle.digest('SHA-256',captured).catch(()=>null);
                if(!current())return;
                if(digest)job.hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
            }
            // Keep the bounded original scan for program-specific cue details.
            if (!delivery && !selectedCopy && offset===size && captured && size-(job.head??0)<=metadataMaxBytes)
                job.metadata={bytes:captured.subarray(job.head??0),byProgram:new Map()};
            // Keep the live language descriptors out of saved packet reports.
            job.audioByProgram=new Map(data.programs.map(p=>[p.program,meter.audioTracks(p.program)]));
            job.rates=meter.rates;
            job.byPID=new Map(data.pids.map(row=>[row.pid,row]));
            job.ranked=[...data.pids].sort((a,b)=>b.packets-a.packets||a.pid-b.pid);
            job.top=job.ranked.slice(0,5);
            job.roles=new Map([[0,'PAT'],[8191,'Null']]);
            for(const p of data.programs) {
                job.roles.set(p.pmt,'PMT · '+p.program);
                if(p.pcr!=null && !job.roles.has(p.pcr))job.roles.set(p.pcr,'PCR · '+p.program);
                for(const t of p.streams) {
                    const prev=job.roles.get(t.pid);
                    job.roles.set(t.pid,prev && !prev.startsWith('PCR')?'Shared PID':t.kind+' · '+p.program);
                }
            }
            if(!data.programs.some(p=>p.program===job.program))job.program=data.programs[0]?.program;
            job.note=(data.programs.length>1?'MPTS · '+data.programs.length+' programs':
                data.programs.length?'Single program':'No complete PAT')+
                (selectedCopy?' · Selected video copy':original || !native?' · Original TS':' · Scan only');
            if(original && data.programs.some(p=>p.program===job.service &&
                p.streams.some(t=>t.kind==='video' && t.pid===job.videoPID))) job.clock=job.pendingClock;
            if(job.head)job.note+=' · '+job.head+' leading bytes excluded';
            job.data=data;
        } catch(e) {
            if(delivery)throw e;
            job.note=e instanceof Error?e.message:'Cannot read the recording. Choose the original TS again.';
        }
        if(delivery)return job;
        if(jobs[side]!==job)return;
        publishScan(side,job);
    }
    function publishScan(side,job) {
        const {data:d,selectedCopy}=job;
        arrivals.sync();
        onReading(side,d ? {packets:d.packets,scanBytes:job.sourceBytes-(job.head??0),programs:d.programs.length,pids:d.pids.length,cc:d.cc,
            // A single PID may belong to multiple programs. Only count it once
            // per service. These are elementary stream totals, not the whole TS.
            services:d.programs.map(p=>({program:p.program,streams:[...new Map(p.streams.map(t=>{
                const stat=job.byPID.get(t.pid);
                return [t.pid,{pid:t.pid,kind:t.kind,packets:stat?.packets,cc:stat?.cc,tei:stat?.tei}];
            })).values()]})),
            videos:d.programs.flatMap(p=>p.streams.filter(t=>t.kind==='video').map(t=>({
                program:p.program,pid:t.pid,codec:t.codec
            }))),
            tei:d.tei,crc:d.crc,invalid:d.invalid,tail:d.tail_bytes,original:!!job.original,...(selectedCopy?{selectedCopy:true}:{}),errors:d.errors.slice()} : {failed:true});
        refresh();
        if(active===side)display();
        else compareRates();
    }
    return {scan,prepareDelivery,snapshot,update,finding,inspect,selectionEvidence,timing:side=>jobs[side]?.arrival,
    audioTracks(side,file,program) {
        const job=jobs[side];
        return job?.file===file ? job.audioByProgram?.get(program) : undefined;
    },
    textSource(side) {
        const job=jobs[side];
        if (!job?.data) return null;
        const {file,original,head=0,sourceBytes:size,service:program,videoPID:pid,clock}=job;
        const choices=[];
        for (const p of job.data.programs) {
            const meta=job.textMaps.get(p.program);
            if (!meta || p!==meta.service) continue;
            const {videos,teletext}=meta.carriers;
            for (const v of videos.length?videos:[{pid:null,type:null}]) {
                if (original && (p.program!==program || v.pid!==pid)) continue;
                choices.push({program:p.program,...v,teletext,changed:!!meta.changed});
            }
        }
        return {file:original?null:file,head,size,choices,shift:clock?.shift,original:!!original};
    },
    format(side,selection) {
        const job=jobs[side];
        if (!job?.data) return null;
        // The graph can follow a different program. Read the deck's own
        // video PID against the PCR clock of its selected service.
        const p=job.data.programs.find(p=>p.program===selection?.program);
        if (!p) return null;
        if (job.format?.selection===selection) return job.format.reading;
        const rate=job.rates(p.program);
        const audio=p.streams.filter(t=>t.kind==='audio').map(t=>t.codec+' · PID '+t.pid).join(', ');
        const reading={audio,videoBps:rate?.bps(selection.pid),
            muxBps:rate?(rate.last-rate.first)*188*8*27000000/rate.ticks:null};
        job.format={selection,reading};
        return reading;
    },follow(side,track) {
        const job=jobs[side];
        if (!job || job.selection || (track.file && track.file!==job.file)) return;
        job.playback={program:track.program,pid:track.pid};
        job.program=track.program;
        job.pid=track.pid;
        if (!job.data) return;
        if(active===side)unmark();
        if (active===side) display();
        else {
            compareRates();
            update(position);
        }
    },reset(side) {
        unmark();
        jobs[side]=null;
        arrivals.sync();
        onReading(side,null);
        refresh();
        if(!jobs[active])active=jobs.a?'a':'b';
        display();
    }};
}
