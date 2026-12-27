// SPDX-License-Identifier: LGPL-2.1-or-later
// Minimal in-memory index fixtures. No decoder or external resources.
import assert from 'node:assert/strict';
import {movieAudioLanguages} from '../lab/videobench/quick-encode.js';

function box(name,...children) {
    const data=Buffer.concat(children), header=Buffer.alloc(8);
    header.writeUInt32BE(data.length+8);
    header.write(name,4,'ascii');
    return Buffer.concat([header,data]);
}
function track(type,language,version=0,...extra) {
    const mdhd=Buffer.alloc(version?36:24), hdlr=Buffer.alloc(12);
    hdlr.write(type,8,'ascii');
    mdhd[0]=version;
    const code=typeof language==='number'?language:
        [...language].reduce((n,c)=>32*n+c.charCodeAt(0)-96,0);
    mdhd.writeUInt16BE(code,version?32:20);
    return box('trak',box('mdia',box('hdlr',hdlr),box('mdhd',mdhd),...extra));
}
const file=(...tracks)=>new Blob([box('moov',...tracks),box('mdat',Buffer.of(1))]);
const clip=file(track('vide','fra'),track('soun','und'),track('soun','spa',1),track('text','deu'),
    track('soun','eng'),track('soun','eng',0,box('elng',Buffer.from('fr-CA'))));
assert.deepEqual(await movieAudioLanguages(clip),[null,'spa','eng',null]);
for(const code of [0,1,42,0xffff,0x8000|0x15c7,'mis','mul','zxx','un{'])
    assert.deepEqual(await movieAudioLanguages(file(track('soun',code))),[null]);
assert.deepEqual(await movieAudioLanguages(file(track('vide','eng'))),[]);
await assert.rejects(movieAudioLanguages(file(track('soun','eng',0,box('mdhd')))));
await assert.rejects(movieAudioLanguages(file(track('soun','eng'),box('mvex'))));
await assert.rejects(movieAudioLanguages(new Blob([clip,clip])));
await assert.rejects(movieAudioLanguages(file(...Array(17).fill(track('soun','eng')))));
await assert.rejects(movieAudioLanguages(clip,AbortSignal.abort()),{name:'AbortError'});
console.log('PASS audio ordinals, narrow and wide headers, reserved, ambiguous and unsupported tags, cancellation');
