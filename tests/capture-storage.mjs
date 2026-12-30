// node --test tests/capture-storage.mjs
// Use in-memory blobs to exercise recording boundaries without a camera or large files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {joinParts, pieceName, checkpointDigest, checkpointRows, slotSize,
        sealState, serializeSeal, readSeal} from '../lab/videobench/capture-parts.js';

const name='camera-1700000000000.mp4', type='video/mp4', part=32768;
const id='videobench-recording-00000000-0000-4000-8000-000000000000';
function directory(entries) {
    const files=new Map(entries.map(([key, data]) => [
        key,{kind:'file',getFile:async()=>new File([data],key)}
    ]));
    return {
        entries:()=>files.entries(),
        async getFileHandle(key) {
            if(!files.has(key))throw new DOMException('Missing piece','NotFoundError');
            return files.get(key);
        }
    };
}
const first=new Uint8Array(part).fill(37);
const base=[[pieceName(0),first],[pieceName(1),'abc']];

test('reopen across parts and ignore only the uncommitted suffix',async()=>{
    const done=await joinParts(directory(base),name,type,part+3,part);
    assert.equal(done.parts,2);
    assert.equal(done.file.name,name);
    assert.equal(done.file.type,type);
    assert.equal(await done.file.slice(part-1).text(),'%abc');
    await assert.rejects(joinParts(directory(base),name,type,part+2,part),/changed length/);
    const recovered=await joinParts(directory(base),name,type,part+2,part,true);
    assert.equal(recovered.ignored,1);
    assert.equal(await recovered.file.slice(part-1).text(),'%ab');
    await assert.rejects(joinParts(directory(base),name,type,part+4,part,true),/changed length/);
    await assert.rejects(joinParts(directory([...base,[pieceName(3),'?']]),name,type,part+3,part,true),/Unexpected/);
});

test('a final receipt records how recording stopped, a torn receipt is incomplete',async()=>{
    const seal=serializeSeal(id,name,part+3,2,type,part,'a'.repeat(64),'reserve');
    const dir=directory([...base,['sealed.json',seal]]);
    assert.equal((await readSeal(dir,id)).stopReason,'reserve');
    await assert.rejects(readSeal(dir,id+'x'));
    assert.equal((await sealState(directory([['sealed.json',seal.slice(0,-1)]]))).complete,false);
    assert.equal((await sealState(directory(base))).text,null);
});

async function slot(seq,start,end) {
    const bytes=new Uint8Array(slotSize).fill(32);
    const row={v:3,id,filename:name,seq,start,end,partBytes:part,root:'a'.repeat(64)};
    bytes.set(new TextEncoder().encode(JSON.stringify(row)),64);
    bytes.set(new TextEncoder().encode(await checkpointDigest(bytes.subarray(64))));
    return bytes;
}
test('use only the complete chain after a torn journal update',async()=>{
    const buf=new Uint8Array(2*slotSize);
    buf.set(await slot(401,4096,8192),slotSize);
    buf.set(await slot(402,8192,12288));
    assert.deepEqual((await checkpointRows(buf,id)).map(r=>r.end),[8192,12288]);
    await assert.rejects(checkpointRows(buf,id+'x'));
    buf[72]^=1;
    assert.deepEqual((await checkpointRows(buf,id)).map(r=>r.end),[8192]);
    buf.set(await slot(402,8193,12288));
    await assert.rejects(checkpointRows(buf,id),/Inconsistent/);
});
