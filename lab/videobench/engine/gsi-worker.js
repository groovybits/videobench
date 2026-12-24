// SPDX-License-Identifier: LGPL-2.1-or-later
// Fixed public assets only. The model sees a short question and category
// descriptions. It has no access to the decks, scores, or source names.
import { createRanker } from './gsi-inference.js?v=gsi030';
import { createAccelerator } from './gsi-gpu.js?v=gsi030';

const files=[
    ['gsi-v1.bin', 5964368, 'a50831fa80dfd9f9fcd6504b4f72d90bc9fec8e6e862adce7a35df3bb9283e36'],
    ['gsi.wasm', 7710, 'd29e1308c67884bbf12b6a41181bb9b1be3e80a602e82e4934c236b73859761d']
];
const total=files[0][1]+files[1][1];
const cacheName='ensomnia-gsi-tinybert-v1';

const passages={
    noPairs:'Video frame alignment failed. No matching pictures were found between the two videos.',
    gap:'The video has unpaired pictures. Check missing or skipped video frames, a jump, a gap, a freeze or an edit in playback.',
    aligned:'Video frames matched. Inspect the aligned pictures in the filmstrip for motion or visual changes.',
    audio:'Audio sync and timing. Check for a delay, late sound, voices out of sync with lips, or audio drift.',
    muxError:'MPEG transport stream packet errors. Inspect continuity, corrupted TS packets and affected PIDs.',
    muxClear:'Transport stream analysis found no errors. Check packet timing and PCR clock spacing in the MPEG TS recording.',
    tail:'The recording ends with an incomplete transport packet. Check for a truncated file or extra bytes at the end.',
    qualityGap:'VMAF video quality score excludes unmatched picture pairs. Check missing frames and how much video was scored.',
    quality:'VMAF measures picture quality. Check the worst compressed frame for blurry details and visible image artifacts.'
};
const issues=new Set(['noPairs','muxError','tail','gap','qualityGap']);
let cpu,gpu,accelerator;
const phase=text=>postMessage({phase:text});
function deadline(promise,ms) {
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Timeout')),ms);})])
        .finally(()=>clearTimeout(timer));
}
async function verify(buffer,[,length,expected]) {
    if (buffer.byteLength!==length) throw Error('size');
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
    if (Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('')!==expected) throw Error('hash');
}
async function read(response,length,offset) {
    if (!response?.ok || !response.body) throw Error('missing');
    const bytes=new Uint8Array(length), reader=response.body.getReader();
    let pos=0, percent=-1;
    try {
        for (;;) {
            const {done,value}=await reader.read();
            if (done) break;
            if (pos+value.byteLength>length) throw Error('size');
            bytes.set(value,pos);
            pos+=value.byteLength;
            const progress=Math.floor(100*(offset+pos)/total);
            if (progress>percent) postMessage({percent:percent=progress});
        }
    } finally { await reader.cancel().catch(()=>{}); }
    if (pos!==length) throw Error('size');
    return bytes.buffer;
}
async function download() {
    const result=[];
    let offset=0;
    for(const [name,length] of files) {
        const response=await fetch(new URL(name,import.meta.url),{mode:'same-origin',credentials:'omit',
            cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
        result.push(await read(response,length,offset));
        offset+=length;
    }
    return result;
}
// Keep the engine and weights in one transaction. Some WebKit sessions
// lose Cache Storage entries on reload even when cache.put() succeeded.
async function modelStore(buffers) {
    const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open(cacheName,1);
        request.onupgradeneeded=()=>request.result.createObjectStore('files');
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
    });
    try {
        return await new Promise((resolve,reject)=>{
            const tx=db.transaction('files',buffers?'readwrite':'readonly');
            const store=tx.objectStore('files');
            const request=buffers?store.put(buffers,'tinybert'):store.get('tinybert');
            tx.oncomplete=()=>resolve(request.result);
            tx.onabort=()=>reject(tx.error);
        });
    } finally { db.close(); }
}
function releaseGPU() {
    gpu=null;
    accelerator?.destroy();
    accelerator=null;
}
async function initialize(install) {
    const buffers=install?await download():await modelStore();
    if (!Array.isArray(buffers) || buffers.length!==2 || !buffers.every(b=>b instanceof ArrayBuffer)) throw Error('size');
    phase('Checking the download…');
    await Promise.all(files.map((file,i)=>verify(buffers[i],file)));
    const [model,wasm]=buffers;
    phase('Testing the model on this device…');
    cpu=await createRanker(model,wasm);
    const probe=['Why is the sound late?', [passages.audio, passages.muxClear]];
    const scores=await cpu(...probe);
    if (!scores.every(Number.isFinite) || scores.length!==2 || scores[0]<=scores[1]) throw Error('probe');
    if (self.navigator.gpu) {
        try {
            const pending=createAccelerator();
            try { accelerator=await deadline(pending,4500); }
            catch(e) {pending.then(g=>g.destroy()).catch(()=>{}); throw e;}
            gpu=await createRanker(model,wasm,accelerator);
            const check=await deadline(gpu(...probe),5000);
            if (check.length!==scores.length || !check.every((s,i)=>Math.abs(s-scores[i])<0.05)) releaseGPU();
        } catch {releaseGPU();}
    }
    let stored=!install;
    if (install) {
        phase('Saving for next time…');
        try {
            await modelStore(buffers);
            stored=true;
        } catch { /* A private window can still use this worker. */ }
    }
    postMessage({ready:true,stored,backend:gpu?'WebGPU':'WebAssembly'});
}
async function rank({keys,question}) {
    if (!cpu || !Array.isArray(keys) || keys.length<2 || keys.length>7 ||
        !keys.every(k=>typeof k==='string' && Object.hasOwn(passages,k)) ||
        typeof question!=='string' || question.length>160) throw Error('input');
    const query=question.trim() || 'Which video, audio or transport stream problem needs investigation?';
    const texts=keys.map(k=>passages[k]);
    let logits;
    if (gpu) {
        try {
            logits=await deadline(gpu(query,texts),7000);
            if (logits.length!==keys.length || !logits.every(Number.isFinite)) throw Error('gpu');
        } catch {
            releaseGPU();
            phase('Trying WebAssembly…');
            logits=null;
        }
    }
    if (!logits) logits=await cpu(query,texts);
    if (logits.length!==keys.length || !logits.every(Number.isFinite)) throw Error('score');
    // With no focus, keep an observed anomaly ahead of routine results.
    // An explicit question can instead bring a normal check to the top.
    const faultsOnly=!question.trim() && keys.some(k=>issues.has(k));
    let index=-1;
    for(let i=0;i<keys.length;i++) {
        if (faultsOnly && !issues.has(keys[i])) continue;
        if (index<0 || logits[i]>logits[index]) index=i;
    }
    postMessage({index,backend:gpu?'WebGPU':'WebAssembly'});
}
let working=false;
self.onmessage=async ({data})=>{
    if (working) return;
    working=true;
    try {
        if (data.action==='rank') await rank(data);
        else if (!cpu && ['install','restore'].includes(data.action)) await initialize(data.action==='install');
        else throw Error('action');
    } catch(err) {
        postMessage({error:['hash','size'].includes(err.message)?'verification':'unavailable'});
    } finally { working=false; }
};
