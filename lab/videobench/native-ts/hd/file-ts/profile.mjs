// SPDX-License-Identifier: LGPL-2.1-or-later
// Same bounded profile as ../sink.mjs, with an ES export here.
import {feedTable, readPMT, sectionCRC, word} from './psi.mjs';

const stride=188;
// Strict output profile, not a generic TS importer. Adapt the release worker's
// final program gate for every PAT and PMT. Keep bounded per-PID state only.
export function writerProfile(withAudio,channels=2,audioRate=48000) {
    const states=new Map([0,17,4096,256,...(withAudio?[257]:[])].map(pid=>
        [pid,{pid,n:0,cc:null,starts:0,table:null}]));
    let number=0,pcr=0;
    function expect(ok,reason) { if(!ok) throw Error('TS packet '+number+' · '+reason); }
    function section(pid,data) {
        const state=states.get(pid), end=data.length-4;
        expect(sectionCRC(data)===0,'PSI CRC');
        expect(!data[6] && !data[7] && (data[5]&193)===193,'multiple or inactive PSI sections');
        if(pid===0) {
            expect(data[0]===0 && (data[1]&240)===176 && end===12 &&
                word(data,8)===101 && (word(data,10)&8191)===4096,'unexpected PAT');
        } else if(pid===4096) {
            const info=readPMT(data,end);
            expect(data[0]===2 && (data[1]&240)===176 && word(data,3)===101 &&
                info?.pcr===256 && info.streams.length===(withAudio?2:1) &&
                info.streams.some(s=>s.pid===256 && s.kind==='video' && s.codec==='H.264') &&
                (!withAudio || info.streams.some(s=>s.pid===257 && s.kind==='audio' &&
                    s.codec==='AAC')),'unexpected PMT');
        } else {
            expect(data[0]===0x42,'unexpected service table');
        }
        // Never accept a changed intermediate map followed by a good repeat.
        if(state.table) expect(state.table.length===data.length &&
            data.every((v,i)=>v===state.table[i]),'changing service table');
        else state.table=data.slice();
    }
    function inspect(bytes) {
        for(let i=0;i<bytes.length;i+=stride) {
            number++;
            const a=bytes.subarray(i,i+stride);
            expect(a.length===stride && a[0]===0x47,'sync');
            expect(!(a[1]&128) && !(a[3]&192),'damaged or scrambled');
            const pid=word(a,1)&8191, ctr=a[3]&15, payload=!!(a[3]&16);
            const pusi=!!(a[1]&64), offset=(a[3]&32)?5+a[4]:4;
            expect((payload?offset<stride:offset===stride) && (!pusi || payload),'adaptation size');
            if(pid===8191) continue;
            const state=states.get(pid);
            expect(state,'unknown PID '+pid);
            const flags=(a[3]&32) && a[4] ? a[5] : 0;
            expect(!(flags&128) && (state.cc===null ||
                ctr===((state.cc+Number(payload))&15)),'continuity');
            state.cc=ctr;
            if(flags&16) {
                expect(pid===256 && a[4]>=7 && (a[10]&126)===126 &&
                    (word(a,10)&511)<300,'bad PCR');
                pcr++;
            }
            if(!payload) continue;
            if(pid===0 || pid===4096 || pid===17) {
                expect(pusi || state.n,'orphan section continuation');
                feedTable(state,a,offset,pusi,section,()=>expect(false,'incomplete PSI'));
            } else {
                expect(states.get(0).table && states.get(4096).table,'payload before tables');
                if(pusi) {
                    expect(offset+9<=stride && a[offset]===0 && a[offset+1]===0 &&
                        a[offset+2]===1 && a[offset+3]===(pid===256?224:192),'PES start');
                    if(pid===257){
                        const pos=offset+14;
                        expect((channels===1 || channels===2) && pos+7<=stride &&
                            a[offset+8]===5 && word(a,pos)===0xfff1 &&
                            a[pos+2]===(audioRate===48000?0x4c:audioRate===44100?0x50:-1) && (a[pos+3]&252)===channels*64,
                            'unexpected AAC format or channel count');
                    }
                    state.starts++;
                }
                expect(state.starts,'orphan PES continuation');
            }
        }
    }
    function finish() {
        expect(number && pcr && states.get(0).table && states.get(4096).table &&
            states.get(256).starts && (!withAudio || states.get(257).starts),'missing program data');
        for(const s of states.values()) expect(!s.n,'unfinished PSI');
        return {packets:number,pcr,videoPES:states.get(256).starts,audioPES:states.get(257)?.starts??0};
    }
    return {inspect,finish};
}
