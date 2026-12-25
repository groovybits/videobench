// SPDX-License-Identifier: LGPL-2.1-or-later
// Receive only PIDs belonging to one CRC-checked program map. PES payloads
// are consumed synchronously. No whole recording, picture or transcript cache.
import {createCaptionReader} from './caption-reader.js?v=studio074';
import {createTeletextReader} from './teletext.js?v=studio074';

const wrap=2**33;
const nearest=(n,clock)=>n+wrap*Math.round((clock-n)/wrap);
function timestamp(b) {
    const type=b[7]>>6;
    if ((b[6]&0xf0)!==128 || type<2 || b[8]<(type===3?10:5) ||
        b[9]>>4!==type || !(b[9]&b[11]&b[13]&1)) return null;
    return (b[9]>>1&7)*2**30+b[10]*2**22+(b[11]>>1)*32768+b[12]*128+(b[13]>>1);
}

export async function createTextScan({pid,type,teletext,changed,skip=0,shift}) {
    if (changed) throw Error('The program map changed. Review one segment at a time.');
    const sources=new Map(), warnings=new Set();
    let clock, first, last, packets=0, clockBreak=false;
    const partial=new Uint8Array(188);
    let tail=0;
    function add(id,reader,video) {
        if (sources.has(id)) return;
        const previous=new Uint8Array(188);
        let pes=new Uint8Array(65536), n=0, cc, running=false, lost=false, prior;
        function corrupt(message) {
            warnings.add('PID '+id+' · '+message);
            n=0;
            running=false;
            lost=true;
            cc=undefined;
        }
        function submit() {
            if (!running) return;
            running=false;
            const length=pes[4]*256+pes[5], start=9+pes[8];
            if (n<14 || start>=n || pes[0] || pes[1] || pes[2]!==1 ||
                (video?pes[3]>>4!==14:pes[3]!==189) ||
                (length ? length+6!==n : !video)) return corrupt('Incomplete PES');
            const raw=timestamp(pes);
            if (raw===null) return corrupt('Missing or invalid presentation time');
            const pts=nearest(raw,clock??shift??raw);
            if (video || pid===null) {
                if (prior!=null && pts<prior-90000) {
                    clockBreak=true;
                    warnings.add('The picture clock restarted. Trim to a single clock interval.');
                }
                first=first==null?pts:Math.min(pts,first);
                last=Math.max(last??pts,pts);
            }
            if (clockBreak) return;
            if (lost) reader?.reset(pts);
            lost=false;
            prior=pts;
            clock=pts;
            reader?.push(pts,pes.subarray(start,n));
        }
        function packet(a) {
            if (video && skip>0) { skip--; return; }
            const next=a[3]&15, payload=a[3]&16, adapted=a[3]&32;
            const start=adapted?5+a[4]:4;
            if (a[1]&128 || a[3]&192 || (payload?start>=188:start!==188))
                return corrupt(a[3]&192?'Scrambled data':'Damaged packet');
            if (next===cc && payload && a.every((b,i)=>b===previous[i])) return;
            if ((adapted && a[4] && a[5]&128) || (cc!=null && next!==((cc+!!payload)&15))) {
                // A complete PES with declared length is safe up to this point.
                // Never join an open unit across the missing transport packet.
                corrupt('Transport interruption');
            }
            if (!payload) return;
            previous.set(a);
            cc=next;
            if (a[1]&64) {
                submit();
                cc=next;
                n=0;
                running=true;
            }
            if (!running) return;
            const end=n+188-start;
            if (end>pes.length) {
                if (pes.length>= (video?8*1024*1024:131072)) return corrupt('PES exceeds the reader limit');
                const grown=new Uint8Array(2*pes.length);
                grown.set(pes);
                pes=grown;
            }
            pes.set(a.subarray(start),n);
            n=end;
            if (n>=6 && (pes[4] || pes[5]) && n>=6+pes[4]*256+pes[5]) submit();
        }
        sources.set(id,{packet,corrupt,finish(){
            submit();
            if (lost) reader?.reset(Math.max(clock??0,prior??0));
            return reader?.finish()??[];
        }});
    }
    if (pid!==null) {
        let reader;
        if ([2,27,36].includes(type)) {
            try { reader=await createCaptionReader(type); }
            catch { warnings.add('Caption decoder unavailable. Reload over HTTPS or localhost.'); }
        } else warnings.add('Unsupported video carrier for closed captions.');
        add(pid,reader,true);
    }
    if (teletext.length>4) warnings.add('Reading the first four teletext PIDs.');
    for (const t of teletext.slice(0,4)) add(t.pid,createTeletextReader(t.pid,t.pages),false);
    function inspect(a) {
        if (a[0]!==71) throw Error('Lost transport sync. Choose the original TS recording.');
        sources.get(((a[1]&31)<<8)+a[2])?.packet(a);
        packets++;
    }
    return {
        push(bytes) {
            let i=0;
            if (tail) {
                i=Math.min(bytes.length,188-tail);
                partial.set(bytes.subarray(0,i),tail);
                tail+=i;
                if (tail!==188) return;
                inspect(partial);
                tail=0;
            }
            for (;i+188<=bytes.length;i+=188) inspect(bytes.subarray(i,i+188));
            tail=bytes.length-i;
            partial.set(bytes.subarray(i));
        },
        finish() {
            if (tail>=3) sources.get(((partial[1]&31)<<8)+partial[2])?.corrupt('Truncated last packet');
            const tracks=[];
            for (const source of sources.values()) tracks.push(...source.finish());
            if (clockBreak) throw Error('The picture clock restarted. Review each interval separately.');
            if (!packets || first==null || skip) throw Error('No usable presentation clock for this program.');
            const origin=shift==null?first:nearest(shift,first);
            for (const t of tracks) {
                for (const cue of t.cues) cue.pts-=origin;
                t.cues.sort((a,b)=>a.pts-b.pts);
            }
            return {tracks,warnings:[...warnings],end:last-origin,origin};
        }
    };
}
