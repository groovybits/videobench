// SPDX-License-Identifier: LGPL-2.1-or-later
// One fixed test recording. Program 202 duplicates program 101's A/V,
// including CC1 and 708 service 1, but carries no DVB teletext.
import * as sample from './demo-teletext.js?v=studio076';

const size=188;
const ascii=text=>Array.from(text,c=>c.charCodeAt(0));

// The fixture's PAT, PMTs and SDT each fit in one packet. Reuse the
// original repetition schedule and continuity counters on each table PID.
function table(pid,type,id,body) {
    const packet=new Uint8Array(size).fill(255);
    const section=[type,type===0x42?0xf0:0xb0,body.length+9,0,id,0xc1,0,0,...body];
    let crc=-1;
    for (const byte of section) {
        crc^=byte<<24;
        for (let i=0;i<8;i++) crc=(crc<<1)^(crc<0?0x04c11db7:0);
    }
    packet.set([0x47,0x40|(pid>>8),pid&255,0x10,0,...section,crc>>>24,crc>>>16,crc>>>8,crc]);
    return packet;
}

function service(id,name) {
    const provider=ascii('VideoBench');
    const value=[1,provider.length,...provider,name.length,...ascii(name)];
    return [0,id,0xfc,0x80,value.length+2,0x48,value.length,...value];
}

const pat=table(0,0,1,[0,101,0xf0,0,0,202,0xf0,1]);
const sdt=table(17,0x42,1,[0xff,1,0xff,...service(101,'CC + Teletext'),...service(202,'CC only')]);
const av=high=>[high,0,0xf0,0,0x1b,high,0,0xf0,0,0x0f,high,1,0xf0,0];
const first=table(4096,2,101,[...av(0xe1),6,0xe1,2,0xf0,12,0x56,10,
    ...ascii('eng'),0x10,0x88,...ascii('eng'),0x28,0x89]);
const second=table(4097,2,202,av(0xe2));

export async function captionMultiplex() {
    // The two recordings are interleaved in 8 KiB blocks. Extract only A
    // and verify its complete original packets before generating the mux.
    const zipped=Uint8Array.from(atob(sample.default),c=>c.charCodeAt(0));
    const stream=new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'));
    const raw=new Uint8Array(await new Response(stream).arrayBuffer());
    const source=new Uint8Array(sample.sizes[0]);
    for (let i=0;i<source.length;i+=8192)
        source.set(raw.subarray(2*i,2*i+Math.min(8192,source.length-i)),i);
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',source));
    if (Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==sample.sha256[0] ||
        source.length%size) throw Error('Invalid teletext reel.');

    const out=new Uint8Array(2*source.length);
    let next=0;
    for (let offset=0;offset<source.length;offset+=size) {
        const packet=source.subarray(offset,offset+size);
        const pid=(packet[1]&31)*256+packet[2];
        if (pid===0 || pid===17 || pid===4096) {
            out.set(pid===0?pat:pid===17?sdt:first,next);
            out[next+3]=packet[3];
            next+=size;
            if (pid===4096) {
                out.set(second,next);
                out[next+3]=packet[3];
                next+=size;
            }
        } else if (pid===256 || pid===257 || pid===258) {
            out.set(packet,next);
            next+=size;
            if (pid!==258) {
                // Keep PCR, PES, captions, timestamps and continuity intact.
                out.set(packet,next);
                out[next+1]=(packet[1]&0xe0)|2;
                next+=size;
            }
        } else throw Error('Unexpected PID in the teletext reel.');
    }
    return out.subarray(0,next);
}
