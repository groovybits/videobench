// SPDX-License-Identifier: LGPL-2.1-or-later
// Private prototype. Verbatim bounded PSI helpers from lab/videobench/transport-picture.js,
// revision 1baded69368b6f3035dbdcee4b1511cfe7cd438a. Supply module constant and exports here.
// Prefer factoring shared imports at integration. No packet index or UI code in the sink.
const packet=188;
const crcTable=Uint32Array.from({length:256},(_,byte)=>{
    let x=byte<<24;
    for (let i=0;i<8;i++) x=(x<<1) ^ (x<0 ? 0x04c11db7 : 0);
    return x;
});
function sectionCRC(data) {
    let x=-1;
    for (const b of data) x=(x<<8)^crcTable[(x>>>24)^b];
    return x;
}
const word=(a,i)=>a[i]*256+a[i+1];
const streamTypes=new Map([
    [1,['video','MPEG-1']], [2,['video','MPEG-2']], [0x10,['video','MPEG-4']],
    [0x1b,['video','H.264']], [0x24,['video','HEVC']], [0x33,['video','VVC']],
    [3,['audio','MPEG-1 audio']], [4,['audio','MPEG-2 audio']],
    [0x0f,['audio','AAC']], [0x11,['audio','AAC LATM']], [0x81,['audio','AC-3']],
    [0x87,['audio','E-AC-3']], [0x15,['data','Metadata']]
]);

function audioLanguage(value) {
    if (typeof value!=='string' || !/^[a-zA-Z]{3}$/.test(value)) return null;
    const code=value.toLowerCase();
    return ['und','mul','mis','zxx'].includes(code)?null:code;
}

function readPMT(a,end,carriers,audio) {
    // Both descriptor loops must be well formed before publishing any tracks.
    if (end<12 || a[6] || a[7]) return null;
    const streams=[], seen=new Set(), clock=word(a,8)&8191;
    let i=10, registered=false;
    function descriptors(type,pid) {
        if (i+2>end) return null;
        const stop=i+2+(word(a,i)&4095);
        if (stop>end) return null;
        i+=2;
        let description=streamTypes.get(type), cue=registered, language;
        while (i<stop) {
            if (i+2>stop || i+2+a[i+1]>stop) return null;
            // ISO 639 entries describe this elementary stream. Never infer a
            // single language from malformed or conflicting descriptors.
            if (audio && type!==null && a[i]===0x0a) {
                const length=a[i+1];
                if (!length || length%4) language=null;
                for (let j=i+2;j<i+2+length && language!==null;j+=4) {
                    const code=audioLanguage(String.fromCharCode(a[j],a[j+1],a[j+2]));
                    language=language===undefined || language===code ? code : null;
                }
            }
            // Type 0x86 alone is ambiguous. Require the CUEI registration
            // on this program or on this specific elementary stream.
            if (a[i]===5 && a[i+1]>=4 && word(a,i+2)===0x4355 && word(a,i+4)===0x4549) cue=true;
            if (type===6) {
                // The Opus registration applies to this elementary stream only.
                if (a[i]===5 && a[i+1]>=4 && word(a,i+2)===0x4f70 && word(a,i+4)===0x7573)
                    description=['audio','Opus'];
                if (a[i]===0x6a) description=['audio','AC-3'];
                if (a[i]===0x7a) description=['audio','E-AC-3'];
                if (a[i]===0x59) description=['data','DVB subtitles'];
                if (a[i]===0x56 || a[i]===0x46) {
                    description=['data','Teletext'];
                    if (carriers) {
                        const pages=[];
                        for (let j=i+2;j+5<=i+2+a[i+1];j+=5) {
                            const magazine=(a[j+3]&7)||8, tens=a[j+4]>>4, units=a[j+4]&15;
                            if (tens<10 && units<10) pages.push({page:100*magazine+10*tens+units,
                                language:String.fromCharCode(a[j],a[j+1],a[j+2]),type:a[j+3]>>3});
                        }
                        carriers.teletext.push({pid,pages});
                    }
                }
            }
            i+=2+a[i+1];
        }
        if (type===null) {
            registered=cue;
            return true;
        }
        if (type===0x86 && cue) return ['cue','SCTE-35'];
        if (audio && description?.[0]==='audio') audio.push({pid,codec:description[1],language:language??null});
        // Unidentified private PES and user-defined stream types can carry audio. Include it in the
        // omission warning without claiming it is sound or inferring a language.
        if (audio && !description && (type===6 || type>=0x80))
            audio.push({pid,codec:'Unknown private stream',language:null});
        return description || ['data','Type 0x'+type.toString(16).padStart(2,'0')];
    }
    if (!descriptors(null)) return null;
    while (i<end) {
        if (i+5>end) return null;
        const type=a[i], pid=word(a,i+1)&8191;
        if (pid<16 || pid===8191 || seen.has(pid)) return null;
        seen.add(pid);
        i+=3;
        const desc=descriptors(type,pid);
        if (!desc) return null;
        if (carriers && desc[0]==='video') carriers.videos.push({pid,type});
        streams.push({pid,kind:desc[0],codec:desc[1]});
    }
    return {pcr:clock===8191 ? null : clock,streams};
}

// A payload start can complete a previous section, then contain several new
// sections. Never guess a section boundary after a missing packet.
function feedTable(state,a,start,pusi,accept,invalid) {
    const data=state.section??=new Uint8Array(1024);
    function read(stop) {
        while (start<stop && state.n<3) data[state.n++]=a[start++];
        if (state.n<3) return;
        const length=3+(word(data,1)&4095);
        if (length<12 || length>1024) {
            state.n=0;
            start=stop;
            invalid();
            return;
        }
        const count=Math.min(length-state.n,stop-start);
        data.set(a.subarray(start,start+count),state.n);
        start+=count;
        state.n+=count;
        if (state.n===length) {
            accept(state.pid,data.subarray(0,length));
            state.n=0;
        }
    }
    if (!pusi) {
        if (state.n) read(packet);
        return;
    }
    const boundary=start+1+a[start];
    if (boundary>=packet) {
        state.n=0;
        invalid();
        return;
    }
    start++;
    if (state.n) read(boundary);
    if (state.n) invalid();
    state.n=0;
    start=boundary;
    while (start<packet && a[start]!==255) read(packet);
}

export {feedTable, readPMT, sectionCRC, word};
