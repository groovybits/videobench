// SPDX-License-Identifier: LGPL-2.1-or-later
// Private generated MP4s only. No registration, UI flag or automatic deck changes.
import {readTrack} from './avc-clock.js';
import {readTransportAAC} from '../transport-picture.js?v=studio1815';

function check(ok) {
    if (!ok) throw Error('HEVC transport identity check failed.');
}
const same=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
function kind(nal) {
    check(nal.length>=3 && !(nal[0]&129) && !(nal[1]&248) && (nal[1]&7));
    return nal[0]>>1;
}

// The local writer uses one video PES per sample and PID 256.
function* pictures(ts) {
    const buf=new Uint8Array(ts.length);
    let n=0, started=false;
    for(let i=0;i<ts.length;i+=188) {
        const p=ts.subarray(i,i+188);
        check(p[0]===71 && !(p[1]&128));
        if ((p[1]&31)!==1 || p[2]!==0 || !(p[3]&16)) continue;
        let j=p[3]&32?5+p[4]:4;
        check(j<188);
        if (p[1]&64) {
            if(started) yield buf.subarray(0,n);
            started=true;
            n=0;
            check(!p[j] && !p[j+1] && p[j+2]===1 && (p[j+3]&240)===224);
            j+=9+p[j+8];
            check(j<188);
        }
        check(started);
        buf.set(p.subarray(j),n);
        n+=188-j;
    }
    if(started) yield buf.subarray(0,n);
}

function* annexB(bytes) {
    let start=-1;
    for(let i=2;i<bytes.length;i++) {
        if(bytes[i]!==1 || bytes[i-1] || bytes[i-2]) continue;
        const end=i>=3 && !bytes[i-3]?i-3:i-2;
        if(start<0) check(end===0);
        else yield bytes.subarray(start,end);
        start=i+1;
        i+=2;
    }
    check(start>=0);
    yield bytes.subarray(start);
}

function verifyVideo(ts,mp4,{config,rows}) {
    const d=config.description;
    const sets=new Map();
    let pos=23;
    for(let i=0;i<d[22];i++) {
        const type=d[pos++]&63;
        const count=d[pos]*256+d[pos+1];
        pos+=2;
        for(let k=0;k<count;k++) {
            const size=d[pos]*256+d[pos+1];
            pos+=2;
            const nal=d.subarray(pos,pos+size);
            check(kind(nal)===type);
            if(type>=32 && type<=34) {
                check(!sets.has(type));
                sets.set(type,nal);
            }
            pos+=size;
        }
    }
    check(pos===d.length && sets.size===3);
    const seen=new Set();
    let frame=0;
    for(const pes of pictures(ts)) {
        check(frame<rows.length);
        const {offset,size}=rows[frame++];
        const view=new DataView(mp4,offset,size);
        let at=0, slices=0;
        for(const nal of annexB(pes)) {
            const type=kind(nal);
            if(sets.has(type)) {
                check(same(nal,sets.get(type)));
                seen.add(type);
                continue;
            }
            if(type===35) continue; // writer-inserted access unit delimiter
            const length=view.getUint32(at);
            at+=4;
            check(at+length<=size && same(nal,new Uint8Array(mp4,offset+at,length)));
            at+=length;
            if(type<32) {
                check(seen.size===3 && !!(nal[2]&128)===(slices===0));
                if(frame===1) check(type>=16 && type<=21);
                slices++;
            }
        }
        check(slices && at===size);
    }
    check(frame && frame===rows.length);
}

async function mux(file,withSound,signal) {
    signal.throwIfAborted();
    const worker=new Worker(new URL('./transport-output.js?v=e178b0de-studio1815',import.meta.url),{type:'module'});
    let abort,timer;
    try {
        return await new Promise((resolve,reject)=>{
            abort=()=>reject(signal.reason);
            signal.addEventListener('abort',abort,{once:true});
            const fail=()=>reject(Error('Private HEVC transport failed.'));
            timer=setTimeout(fail,30000);
            worker.onerror=worker.onmessageerror=fail;
            worker.onmessage=({data})=>{
                const b=data?.bytes;
                if(!(b instanceof ArrayBuffer) || !b.byteLength || b.byteLength%188 ||
                    b.byteLength>96*1048576) return fail();
                resolve(new Uint8Array(b));
            };
            worker.postMessage({file,withSound,videoCodec:'HEVC'});
        });
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
        worker.terminate();
    }
}

// Caller supplies the verified encoder result and its original AAC receipt.
// Recheck current B by object identity on every save, including after replacement.
export async function preparePrivateHevcB({enabled,movie,track,audio,signal}) {
    signal.throwIfAborted();
    check(enabled===true && movie instanceof File && movie.type==='video/mp4' &&
        movie.size===track.bytes && movie.size<=64*1048576 && track.container==='mp4' && track.codec.startsWith('hvc1.') &&
        track.copiedAudio===Boolean(audio));
    const parsed=await readTrack(movie,signal,true);
    check(parsed.config.codec===track.codec && parsed.rows.length===track.frames);
    const bytes=await mux(movie,track.copiedAudio,signal);
    const mp4=await movie.arrayBuffer();
    signal.throwIfAborted();
    verifyVideo(bytes,mp4,parsed);
    const file=new File([bytes],movie.name.replace(/\.mp4$/i,'')+'.ts',{type:'video/mp2t'});
    if(audio) {
        const a=await readTransportAAC(file,101,256,signal,{pid:257});
        check(a.channels===audio.channels && a.hz===audio.hz &&
            (a.language??null)===(audio.language??null) &&
            same(a.sizes,audio.sizes) && same(a.bytes,audio.bytes));
    }
    signal.throwIfAborted();
    return Object.freeze({
        reviewB:movie,
        saveTS(currentB,saveCopy) {
            check(currentB===movie);
            return saveCopy(file);
        }
    });
}
