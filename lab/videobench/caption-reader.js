// SPDX-License-Identifier: LGPL-2.1-or-later
// Worker only. No recording data leaves the device. Load the same pure Rust
// caption decoders as transport/, with separate memory for each video PID.
const captionHash='31939d51410b67be174f3d322a1231a22753c817259e9b7c44a0f628ac7830fa';
const maxNal=65536, maxWords=1048576, maxTimes=131072, maxReport=4*1024*1024;
let modulePromise;
async function loadCore() {
    const url=new URL('./caption-core.wasm?v='+captionHash.slice(0,12),import.meta.url);
    const response=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
    if (!response.ok) throw Error('The local caption decoder is unavailable.');
    const bytes=await response.arrayBuffer();
    if (bytes.byteLength>256*1024) throw Error('Unexpected caption decoder size.');
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    if (Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==captionHash)
        throw Error('Caption decoder version mismatch. Refresh the player.');
    return WebAssembly.compile(bytes);
}

// De-escape only SEI NALs. Validate the whole list of messages, including
// extended type/length fields, before accepting any T.35 payload.
function sei(data,hevc,accept) {
    if (hevc && !(data[0]&7)) return;
    let n=0, zeros=0;
    for (let i=hevc?1:0;i<data.length;i++) {
        const b=data[i];
        if (zeros===2 && b<=3) {
            if (b!==3 || i+1>=data.length || data[i+1]>3) return;
            zeros=0;
            continue;
        }
        data[n++]=b;
        zeros=b===0?zeros+1:0;
    }
    if (data[--n]!==0x80) return;
    let at=0, count=0;
    function number() {
        let value=0;
        while (at<n) {
            const b=data[at++];
            value+=b;
            if (b!==255) return value;
        }
        return NaN;
    }
    const found=[];
    while (at<n) {
        const type=number(), size=number();
        if (++count>256 || !(at+size<=n)) return;
        if (type===4 && size>=8 && data[at]===0xb5 && data[at+1]===0 && data[at+2]===0x31)
            found.push(data.subarray(at+3,at+size));
        at+=size;
    }
    for (const bytes of found) accept(bytes);
}

// A start code or its caption data can cross PES boundaries. Keep the PES
// time at the unit header and at most one bounded, non-picture payload.
function elementaryStream(codec,accept,issues) {
    const data=new Uint8Array(maxNal);
    let zeros=0, header=false, active=false, origin, used=0;
    function end() {
        if (active) {
            const bytes=data.subarray(0,used);
            if (codec===2) accept(origin,bytes); // MPEG-2 picture user_data
            else sei(bytes,codec===0x24,payload=>accept(origin,payload));
        }
        used=zeros=0;
        header=active=false;
    }
    function push(pts,bytes) {
        for (let i=0;i<bytes.length;i++) {
            const b=bytes[i];
            if (header) {
                header=false;
                active=codec===2?b===0xb2:codec===0x1b?b===6:b>=78 && b<=81;
                origin=pts;
            } else if (b===0) {
                zeros++;
            } else if (b===1 && zeros>=2) {
                end();
                header=true;
            } else {
                if (active) {
                    if (used+zeros>=maxNal) {
                        issues.add('Skipped a caption carrier larger than 64 KiB.');
                        active=false;
                    } else {
                        if (zeros) data.fill(0,used,used+zeros);
                        used+=zeros;
                        data[used++]=b;
                    }
                }
                zeros=0;
            }
        }
    }
    return {push,end};
}

// Preserve run boundaries for styling, but never put a space between
// adjacent pieces of a word. Coordinates use rows 1–15 and columns from 0.
function addRuns(cue,fields,start,x=0,y=0) {
    const lines=[];
    for (let i=start;i<fields.length;i+=4) {
        const row=Number(fields[i]), col=Number(fields[i+1]), text=fields[i+3];
        lines[row]=(lines[row]||'').padEnd(col)+text;
        cue.rows.push({row:1+y+row,col:x+col,style:Number(fields[i+2]),text});
    }
    const text=lines.filter(Boolean).map(line=>line.trim()).join('\n');
    if (text) cue.text+=(cue.text?'\n':'')+text;
}

function addWindow(cue,fields) {
    // Same approximate 42 × 15 safe area as the transport report overlay.
    const [relative,v,h,anchor,height,width]=fields.slice(3,9).map(Number);
    const fit=(start,max)=>Math.max(0,Math.min(Math.round(start),max));
    const x=fit(42*h/(relative?99:209)-(anchor%3)*width/2,42-width);
    const y=fit(15*v/(relative?99:74)-Math.floor(anchor/3)*height/2,15-height);
    addRuns(cue,fields,9,x,y);
}

const errors={
    unsupported:'Unsupported CEA-708 service command.',
    sequence:'CEA-708 packet sequence gap.',
    truncated:'Incomplete CEA-708 packet.',
    block:'Invalid CEA-708 service block.',
    orphan:'CEA-708 continuation without a packet start.'
};

// push() receives the selected video PES contents after the header. Keep the
// original, unwrapped 90 kHz clock. Decode in presentation order *before*
// applying swap commands or joining fragments of a digital caption packet.
export async function createCaptionReader(codec) {
    if (![2,0x1b,0x24].includes(codec)) throw Error('Unsupported caption carrier.');
    modulePromise??=loadCore().catch(e=>{ modulePromise=null; throw e; });
    let core=(await WebAssembly.instantiate(await modulePromise)).exports;
    const decoder=new TextDecoder('utf-8',{fatal:true});
    const screens=new Map(), pending=new Map(), issues=new Set();
    const digitalIssues=new Set(), parity=new Set();
    let words=0, reportBytes=0, cues=0, runs=0, lastDigital=-Infinity;
    function bounded(ok) {
        if (!ok) throw RangeError('Caption data exceeds the local reader limit. Use a shorter selection.');
    }
    function accept(pts,data) {
        if (data.length<6 || data[0]!==71 || data[1]!==65 || data[2]!==57 ||
            data[3]!==52 || data[4]!==3 || !(data[5]&64)) return; // GA94
        const end=7+3*(data[5]&31);
        let valid=data[end]===255;
        for (let i=7;valid && i<end;i+=3) valid=data[i]>=0xf8;
        if (!valid || !Number.isSafeInteger(pts)) {
            issues.add(valid?'Caption data without a presentation time.':'Invalid GA94 caption data.');
            return;
        }
        for (let i=7;i<end;i+=3) {
            if (!(data[i]&4)) continue;
            let group=pending.get(pts);
            if (!group) {
                bounded(pending.size<maxTimes);
                pending.set(pts,group=[]);
            }
            bounded(++words<=maxWords && group.length<256);
            if (data[i]&2) lastDigital=Math.max(lastDigital,pts);
            group.push((data[i]&3)<<16 | data[i+1]<<8 | data[i+2]);
        }
    }
    const stream=elementaryStream(codec,accept,issues);
    function service(kind,n) {
        const id=(kind==='608'?'CC':'S')+n;
        if (!screens.has(id)) screens.set(id,{id,kind,label:'CEA-'+kind+' '+id,cues:[],issues:[]});
        return screens.get(id);
    }
    function change(track,pts,issue) {
        bounded(++cues<=32768);
        const cue={pts,text:'',rows:[]};
        if (issue) cue.issue=issue;
        track.cues.push(cue);
        return cue;
    }
    // The native decoder emits a full replacement screen, a known empty
    // screen, or a negative window count for unavailable state after loss.
    function read(pts,output) {
        let current, loss;
        const reasons=new Map();
        for (const line of output.split('\n')) {
            const fields=line.split('\t'), n=Number(fields[2]);
            switch (fields[0]) {
                case 'parity':
                    parity.add(Number(fields[1]));
                    break;
                case 'screen':
                    current=change(service('608',n),pts);
                    addRuns(current,fields,3);
                    break;
                case 'dtv_error': {
                    const id=Number(fields[3]), reason=errors[fields[2]];
                    if (id) {
                        const track=service('708',id);
                        if (!track.issues.includes(reason)) track.issues.push(reason);
                        reasons.set(id,reason);
                    } else {
                        loss=reason;
                        digitalIssues.add(reason);
                    }
                    break;
                }
                case 'dtv_change':
                    current=change(service('708',n),pts,Number(fields[3])<0?
                        reasons.get(n)||loss||'CEA-708 screen unavailable.':null);
                    break;
                case 'dtv_window':
                    addWindow(current,fields);
                    break;
            }
            if (fields[0]==='screen' || fields[0]==='dtv_window') {
                runs+=(fields.length-(fields[0]==='screen'?3:9))/4;
                bounded(runs<=131072);
            }
        }
    }
    function flush() {
        stream.end();
        const times=[...pending.keys()].sort((a,b)=>a-b);
        for (const pts of times) {
            for (const w of pending.get(pts)) core.word(w>>16,w>>8&255,w&255);
            // Mark incomplete digital packets at the last digital word, even
            // when the analog service continues beyond this point.
            const size=core.picture(pts===lastDigital);
            if (size) {
                reportBytes+=size;
                bounded(reportBytes<=maxReport);
                read(pts,decoder.decode(new Uint8Array(core.memory.buffer,core.output(),size)));
                core.consumed();
            }
        }
        lastDigital=-Infinity;
        pending.clear();
    }
    function close() {
        core?.reset();
        core=null;
        pending.clear();
        screens.clear();
    }
    function reset(pts) {
        flush();
        for (const track of screens.values()) {
            const last=track.cues.at(-1);
            if (last?.text) change(track,Math.max(last.pts,pts),'Video discontinuity.');
        }
        core.reset();
    }
    function finish() {
        try {
            flush();
            const result=[];
            for (const prefix of ['CC','S']) for (let n=1;n<=(prefix==='CC'?4:63);n++) {
                const track=screens.get(prefix+n);
                if (!track) continue;
                track.issues.push(...issues);
                if (prefix==='S') track.issues.push(...digitalIssues);
                else if (parity.has((n-1)>>1)) track.issues.push('CEA-608 parity error on field '+Math.ceil(n/2)+'.');
                result.push(track);
            }
            return result;
        } finally { close(); }
    }
    return {push:stream.push,reset,finish,close};
}
