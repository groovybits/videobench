// Drive the exact browser worker code through an in-process message channel.
// Every URL resolves against a Map of local, generated fixtures. The mock
// fails on any request outside that set and never delegates to the network.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const local = name => readFileSync(join(dir, name));
const origin = 'https://media.example.com';
const url = path => origin + '/samples/' + path;
const mp4 = local('sample.mp4'), webm = local('sample.webm');
const init = local('init.mp4'), first = local('list0.m4s');
const manifest = String(local('list.m3u8'));
const list = url('list.m3u8');
let calls = [], routes = new Map(), workerCount=0;
globalThis.fetch = async (address, options) => {
    calls.push(address);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.mode,'cors');
    assert.equal(options.cache,'no-store');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.body, undefined);
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(routes.has(address), 'Unexpected request');
    return routes.get(address)();
};
globalThis.Worker = class {
    constructor(moduleURL, options) {
        assert.equal(moduleURL.href,new URL('../../lab/videobench/feed.js',import.meta.url).href);
        assert.equal(options.type,'module');
        assert.equal(options.credentials,'omit');
        this.id = ++workerCount;
        this.live = true;
    }
    terminate() { this.live = false; }
    async postMessage(raw) {
        if (!this.live) return;
        const worker = this;
        globalThis.DedicatedWorkerGlobalScope = class {};
        globalThis.self = Object.assign(new DedicatedWorkerGlobalScope(), {
            postMessage(data) { if (worker.live) worker.onmessage({data}); },
            close() {}
        });
        await import('../../lab/videobench/feed.js?worker=' + this.id);
        if (this.live) await self.onmessage({data:raw});
    }
};
const {validateFeedURL,loadFeed} = await import('../../lab/videobench/feed.js');
const mock = (address, body, mime, headers={})=>routes.set(address,()=>new Response(body,{headers:{'Content-Type':mime,...headers}}));
const fixture = (text=manifest) => {
    routes.clear();
    calls=[];
    mock(list,text,'application/vnd.apple.mpegurl; charset=UTF-8');
    mock(url('init.mp4'),init,'video/mp4');
    mock(url('list0.m4s'),first,'video/iso.segment');
};
let cases=0;
for (const bad of [
    '',null,123,'http://media.example.com/sample.mp4','file:///tmp/movie.mp4',
    'data:video/mp4;base64,AA==','blob:https://media.example.com/sample.mp4',
    '//media.example.com/sample.mp4','https://test@example.com/sample.mp4',
    'https://@media.example.com/sample.mp4','https://a:b@media.example.com/sample.mp4',
    'https://media.example.com:8443/sample.mp4','https://media.example.com/sample.mp4#t=0,1',
    'https://media.example.com/a b.mp4','https://media.example.com/\u0000sample.mp4',
    'https://media.example.com/path.mpd','https://media.example.com/not.mp4/extra',
    'https://media.example.com/clip.mp4?'+'a'.repeat(4096),
    ...['localhost','127.0.0.1','0x7f000001','2130706433','127.1','10.0.0.1','[::1]','192.168.1.1',
        'device.local','device.internal','example.localhost','server','x.home.arpa','ip.sslip.io',
        'alias.lvh.me','server.local.','0x7f.1','192.168.0.1.nip.io','%31%32%37.0.0.1']
        .map(h=>'https://'+h+'/sample.mp4')
]) {
    assert.throws(()=>validateFeedURL(bad));
    await assert.rejects(loadFeed(bad)); cases++;
}
assert.equal(calls.length,0);assert.equal(workerCount,0);
for (const [name, file, mime] of [['sample.mp4',mp4,'video/mp4'],['sample.webm',webm,'video/webm']]) {
    const address=url(name+'?v=sample');
    calls=[]; mock(address,file,mime);
    const result=await loadFeed(address);
    assert.equal(result.kind,'direct');
    assert.equal(result.file.name,'HTTPS-clip.'+name.split('.').at(-1));
    assert.equal(result.file.type,mime);
    assert.deepEqual(Buffer.from(await result.file.arrayBuffer()),file);
    assert.deepEqual(calls,[address]);cases++;
}
fixture();
const joined=await loadFeed(list);
assert.equal(joined.file.name,'HLS-segment.mp4');
assert.equal(joined.kind,'hls');
assert.equal(joined.duration,2);
assert.deepEqual(calls,[list,url('init.mp4'),url('list0.m4s')]);
assert.deepEqual(Buffer.from(await joined.file.arrayBuffer()),Buffer.concat([init,first]));
writeFileSync(join(dir,'joined.mp4'),Buffer.from(await joined.file.arrayBuffer()));cases++;
fixture(manifest.replace('#EXT-X-ENDLIST','').replace(/\n/g,'\r\n'));
assert.equal((await loadFeed(list)).duration,2);
assert.equal(calls.length,3);cases++;
for (const body of [
    'not HLS', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000\nother.m3u8',
    manifest.replace('init.mp4','https://other.example.com/init.mp4'),
    manifest.replace('list0.m4s','https://other.example.com/item.m4s'),
    manifest.replace('list1.m4s','//other.example.com/seg.m4s'),
    manifest.replace('list0.m4s','localhost.m3u8'),
    manifest.replace('list0.m4s','http://media.example.com/list0.m4s'),
    manifest.replace('list0.m4s','data:video/mp4;base64,AA=='),
    manifest.replace('list0.m4s','/samples/list.ts'),
    manifest.replace('list0.m4s','https://a:b@media.example.com/list0.m4s'),
    manifest.replace('#EXTINF:', '#EXT-X-KEY:METHOD=AES-128,URI="k.bin"\n#EXTINF:'),
    manifest.replace('#EXTINF:', '#EXT-X-BYTERANGE:16@0\n#EXTINF:'),
    manifest.replace('#EXTINF:', '#EXT-X-PART:URI="more.m4s"\n#EXTINF:'),
    manifest.replace('#EXTINF:', '#EXT-X-MAP:URI="new.mp4"\n#EXTINF:'),
    manifest.replace(/#EXTINF:[^,]+,/g,'#EXTINF:6.000,'),
    manifest.replace(/#EXTINF:[^,]+,/g,'#EXTINF:0.5,'),
    manifest.replace('#EXT-X-ENDLIST','#EXTINF:3.0,'),
    '#EXTM3U\n'+'\n'.repeat(4100), 'x'.repeat(128*1024+1)
]) {
    fixture(body);await assert.rejects(loadFeed(list));assert.deepEqual(calls,[list]);cases++;
}
fixture();mock(url('init.mp4'),'<html>','video/mp4');await assert.rejects(loadFeed(list));
assert.equal(calls.length,2);cases++;
fixture();mock(url('list0.m4s'),mp4,'video/mp4');await assert.rejects(loadFeed(list));
assert.equal(calls.length,3);cases++;
fixture();mock(url('list0.m4s'),first,'video/mp4',{'content-length':String(20*1024*1024)});
await assert.rejects(loadFeed(list), /20 MiB/);cases++;
for (const [data,mime,headers] of [
    [mp4,'text/html'], [webm,'video/mp4'], [Buffer.from('oops'),'video/mp4'],
    [mp4.subarray(0,1024),'video/mp4'],[mp4,'video/mp4',{'content-length':'30000000'}],
    [Buffer.alloc(20*1024*1024+1),'video/mp4'],[Buffer.alloc(0),'video/mp4']
]) {
    fixture();mock(url('sample.mp4'),data,mime,headers);await assert.rejects(loadFeed(url('sample.mp4')));cases++;
}
fixture();routes.set(list,()=>new Response(null,{status:302,headers:{location:'https://other.example.com/nested.m3u8'}}));
await assert.rejects(loadFeed(list));assert.equal(calls.length,1);cases++;
fixture();routes.set(list,()=>{throw new Error('private detail')});
await assert.rejects(loadFeed(list),err=>/CORS/.test(err.message) && !err.message.includes('private detail'));cases++;
fixture();
const ctrl=new AbortController();
const loading=loadFeed(list,{signal:ctrl.signal}); ctrl.abort();
await assert.rejects(loading,{name:'AbortError'});await assert.rejects(loadFeed(list,{signal:ctrl.signal}),{name:'AbortError'});
assert.equal(calls.length,0);cases+=2;
// Simulate a stalled worker before it can issue any request. Confirm the
// outer deadline and cancellation terminate it without waiting on a host.
const makeTimer=globalThis.setTimeout;
let deadline;
globalThis.setTimeout=(fn,ms,...args)=>{
    deadline=ms;
    queueMicrotask(()=>fn(...args));
    return 0;
};
try { await assert.rejects(loadFeed(list), /too long/); }
finally { globalThis.setTimeout=makeTimer; }
assert.equal(deadline,15000);assert.equal(calls.length,0);cases++;
fixture();mock(url('init.mp4'),init,'video/mp4',{'content-length':'1048577'});
await assert.rejects(loadFeed(list),/1 MiB/);
assert.deepEqual(calls,[list,url('init.mp4')]);cases++;
fixture();
const chunked = new ReadableStream({start(c) {
    c.enqueue(mp4.subarray(0,49));
    c.enqueue(mp4.subarray(49)); c.close();
}});
mock(url('chunks.mp4'),chunked,'video/mp4');
assert.deepEqual(Buffer.from(await (await loadFeed(url('chunks.mp4'))).file.arrayBuffer()),mp4);cases++;
console.log(cases,'offline URL, format, policy, size and cancellation tests passed. All responses supplied by local fixtures.');
