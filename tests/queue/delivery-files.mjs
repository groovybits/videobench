// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/queue/delivery-files.mjs · synthetic local files, no FFmpeg needed
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {verifyDeliveryFiles} from '../../lab/videobench/result-store.js';

const bytes=n=>new Uint8Array(188*n).fill(n);
const entry=data=>({bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});
const ids=['VB02','VB01'];
const r={schema:'videobench.delivery.v1',master:'master.m3u8',target_duration:2,segments:1,
    duration_us:2000000,offset_90khz:180000,files:{'master.m3u8':entry('master')},variants:[]};
const streams=ids.map((id,i)=>{
    const transport=id+'.ts', playlist=id+'/index.m3u8', data=bytes(i+2);
    r.files[transport]=entry(data);
    r.files[playlist]=entry('playlist');
    r.files[id+'/seg-00000.ts']=entry(bytes(1));
    r.variants.push({id,transport,playlist,bytes:188,bandwidth:752,average_bandwidth:752,
        width:320,height:180,fps:'30/1',audio:true,codecs:'avc1.64000D,mp4a.40.2',pictures:60,audio_packets:95});
    return new File([data],transport);
});
const receipt=(value=r)=>new File([JSON.stringify(value)],'receipt.json');
const [second,first]=streams;
const progress=[];
assert.deepEqual(await verifyDeliveryFiles([second,receipt()],{progress:(...args)=>progress.push(args)}),
    [{id:'VB02',file:second,width:320,height:180,fps:'30/1',audio:true,pictures:60,bandwidth:752,average_bandwidth:752}]);
assert.deepEqual(progress,[[1,1]]);

const silent=structuredClone(r);
for (const row of silent.variants) Object.assign(row,{audio:false,audio_packets:0,codecs:'avc1.64000D'});
assert.equal((await verifyDeliveryFiles([receipt(silent),first]))[0].audio,false);
const bigReceipt=Object.defineProperty(receipt(),'size',{value:4*1024**2+1});
await assert.rejects(verifyDeliveryFiles([bigReceipt,first]),/4 MiB/);
await assert.rejects(verifyDeliveryFiles([new File(['{'],'receipt.json'),first]),/Unreadable/);
await assert.rejects(verifyDeliveryFiles([receipt(),new File([first],'VB06.ts')]),/missing/);

const folder=(file,path=file.name)=>Object.assign(file,{webkitRelativePath:'delivery/'+path});
let reads=0;
const ignored=path=>folder(Object.assign(new File([],path.split('/').at(-1)),{
    arrayBuffer(){ reads++; throw Error('unexpected read'); }
}),path);
const files=[folder(receipt()),...streams.map(file=>folder(new File([file],file.name))),
    ...Object.keys(r.files).filter(path=>!/^VB0\d\.ts$/.test(path)).map(ignored),ignored('.DS_Store')];
const rows=await verifyDeliveryFiles(files,{progress:(...args)=>progress.push(args)});
assert.deepEqual(rows.map(item=>item.id),['VB01','VB02']);
assert.deepEqual(progress.slice(1),[[1,2],[2,2]]);
assert.equal(reads,0);

const altered=new File([new Uint8Array(first.size)],first.name);
await assert.rejects(verifyDeliveryFiles([receipt(),second,altered]),/VB01 SHA-256/);
await assert.rejects(verifyDeliveryFiles([receipt(),new File([bytes(1)],first.name)]),/size/);
for (const name of ['VB07.ts','vb01.ts','../VB01.ts','https://example.invalid/VB01.ts','VB01.ts.bak'])
    await assert.rejects(verifyDeliveryFiles([receipt(),second,new File([first],name)]),/Choose receipt/);
for (const bad of [[receipt()],[first],[receipt(),first,first],[receipt(),receipt(),first],
    [receipt(),ignored('VB01/seg-00000.ts')],[folder(receipt()),folder(new File([first],first.name),'other/VB01.ts')]])
    await assert.rejects(verifyDeliveryFiles(bad),/Choose receipt/);

for (const change of [
    v=>v.schema='other', v=>v.offset_90khz=0, v=>v.segments=2, v=>v.variants[0].id='VB01',
    v=>v.variants[0].playlist='https://example.invalid/', v=>v.variants[0].transport='../VB02.ts',
    v=>v.variants[0].bytes++, v=>v.variants[0].audio=false, v=>v.variants[0].fps='1/0',
    v=>v.files['VB02.ts'].sha256='bad', v=>v.files['../extra']=entry('bad'), v=>delete v.files['VB01/index.m3u8']
]) {
    const copy=structuredClone(r);
    change(copy);
    await assert.rejects(verifyDeliveryFiles([receipt(copy),first]),/Invalid delivery receipt/);
}
const blocked=Object.assign(new File([second],second.name),{
    arrayBuffer(){ reads++; throw Error('/private/path'); }
});
let stale=false;
await assert.rejects(verifyDeliveryFiles([receipt(),first,blocked],{
    progress:()=>{ stale=true; },cancelled:()=>stale
}),{name:'AbortError'});
assert.equal(reads,0);
Object.defineProperty(blocked,'size',{value:256*1024**2+1,configurable:true});
await assert.rejects(verifyDeliveryFiles([receipt(),blocked]),/256 MiB/);
assert.equal(reads,0);
delete blocked.size;
await assert.rejects(verifyDeliveryFiles([receipt(),blocked]),e=>/unavailable/.test(e.message)&&!e.message.includes('/private'));
assert.equal(reads,1);
console.log('Delivery receipt, TS selection, folder, tampering, limits and cancellation passed.');
