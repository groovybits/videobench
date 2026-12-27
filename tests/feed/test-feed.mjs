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
let calls = [], routes = new Map(), workerCount=0, terminations=0;
const requests = [];
globalThis.fetch = async (address, options) => {
    calls.push(address);
    // Save the policy for assertions outside the loader's error handler.
    // A rejected request must not turn a policy test into a false pass.
    requests.push({expected:routes.has(address), options});
    return routes.get(address)(options);
};
const MockWorker = globalThis.Worker = class {
    constructor(moduleURL, options) {
        assert.equal(String(moduleURL),new URL('../../lab/videobench/feed.js',import.meta.url).href);
        assert.equal(options.type,'module');
        assert.equal(options.credentials,'omit');
        this.id = ++workerCount;
        this.live = true;
    }
    terminate() {
        assert.ok(this.live, 'Worker terminated more than once');
        this.live = false;
        terminations++;
    }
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
// Explain the two common delivery settings that cannot preview here.
// Rejected playlists must not request media or echo path/query details.
const tsList = '#EXTM3U\n#EXTINF:2,\nprivate-segment.TS?unlisted=1\n#EXT-X-ENDLIST\n';
for (const [body, reason] of [
    [tsList, /MPEG-TS.*Scan A.*Scan B/],
    [tsList.replace('private-segment.TS','segment.m4s'), /init file/],
    [tsList.replace('private-segment.TS','https://other.example.com/segment.ts'), /same-origin/],
    [tsList.replace('#EXTINF:', '#EXT-X-KEY:METHOD=NONE\n#EXTINF:'), /Keys/],
    [manifest.replace(/#EXTINF:[^,]+,/g,'#EXTINF:6,'), /1–4 second.*2-second/],
    [manifest.replace(/#EXTINF:[^,]+,/g,'#EXTINF:0.75,'), /1–4 second.*2-second/],
    [manifest.replace('#EXT-X-ENDLIST','#EXTINF:3,'), /init file/]
]) {
    fixture(body);
    await assert.rejects(loadFeed(list), err=>reason.test(err.message) && !/private-segment|unlisted/.test(err.message));
    assert.deepEqual(calls,[list]);cases++;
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

const direct=url('sample.mp4'), header=url('init.mp4'), part=url('list0.m4s');
// Validate the entire playlist before any child request. The first qualifying
// segment wins. Never fetch the remainder or carry the playlist query over.
for (const duration of [1,4]) {
    fixture(manifest.replace(/#EXTINF:[^,]+,/, '#EXTINF:'+duration+','));
    const result = await loadFeed(list);
    assert.equal(result.duration,duration);
    assert.deepEqual(calls,[list,header,part]);cases++;
}
fixture(manifest.replace(/#EXTINF:[^,]+,/, '#EXTINF:0.9,'));
mock(url('list1.m4s'),local('list1.m4s'),'video/mp4');
assert.equal((await loadFeed(list)).duration,2);
assert.deepEqual(calls,[list,header,url('list1.m4s')]);cases++;
fixture();
const queried=list+'?sample=1';
mock(queried,manifest,'application/x-mpegurl');
assert.equal((await loadFeed(queried)).kind,'hls');
assert.deepEqual(calls,[queried,header,part]);cases++;
for (const text of [
    Buffer.from([0xff, 0xfe]), manifest.replace('list1.m4s','nested.m3u8'),
    manifest.replace('list1.m4s','init.mp4'), manifest.replace('list1.m4s','list1.m4s#part'),
    manifest.replace('list1.m4s','#EXT-X-DISCONTINUITY\nlist1.m4s'),
    manifest.replace('list1.m4s','#EXT-X-GAP\nlist1.m4s'),
    manifest.replace('list1.m4s','x'.repeat(4097)+'.m4s'),
    manifest.replace('list1.m4s','#EXT-X-KEY:METHOD=NONE\nlist1.m4s'),
    manifest.replace('list1.m4s','#EXT-X-MAP:URI="init.mp4"\nlist1.m4s'),
    manifest.replace('list1.m4s','#EXT-X-ENDLIST\nlist1.m4s'),
    manifest.replace('list1.m4s','#EXTINF:2,\nlist1.m4s'),
    manifest.replace('list1.m4s','https://media.example.com:8080/list1.m4s'),
    manifest.replace('init.mp4','init.m3u8'), manifest+'#EXTINF:1,\nnext.m4s'
]) {
    fixture(text);
    await assert.rejects(loadFeed(list));
    assert.deepEqual(calls,[list]);cases++;
}

// A rejected response should relinquish its body, including when no length is
// provided or the actual stream crosses its limit in the middle of a chunk.
const mpeg='application/vnd.apple.mpegurl';
// Discover numeric choices without exposing the worker's child URLs, any
// signed query strings or playlist prose. Recheck the exact ordered mapping
// before a second request can follow either selected variant.
const root=url('master.m3u8?opaque=first');
const variantA='#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=160x90,CODECS="avc1.42c00a,mp4a.40.2"\nlist.m3u8';
const variantB='#EXT-X-STREAM-INF:RESOLUTION=128x72,BANDWIDTH=400000,FRAME-RATE=25.000\nlower/list.m3u8?token=private';
const top = '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n';
const masterList=top+variantA+'\n'+variantB+'\n';
const lower=url('lower/list.m3u8?token=private'), lowerHeader=url('lower/init.mp4'), lowerPart=url('lower/list0.m4s');
const lowerManifest=String(local('lower/list.m3u8')), lowerInit=local('lower/init.mp4'), lowerFirst=local('lower/list0.m4s');
const discover={discover:true}, choose={variants:[0,1]};
function pairFixture(text=masterList) {
    fixture();
    mock(root,text,mpeg);
    mock(lower,lowerManifest,mpeg);
    mock(lowerHeader,lowerInit,'video/mp4');
    mock(lowerPart,lowerFirst,'video/iso.segment');
}
pairFixture();
await assert.rejects(loadFeed(root,choose),/Discover/);
assert.deepEqual(calls,[]);cases++;
const choices=await loadFeed(root,discover);
assert.deepEqual(choices,{kind:'master',variants:[
    {id:0,bandwidth:800000,label:'Variant 1 · 160×90 · 800 kb/s'},
    {id:1,bandwidth:400000,label:'Variant 2 · 128×72 · 400 kb/s'}
]});
assert.deepEqual(calls,[root]);cases++;
for (const variants of [[0,0],[-1,1],[0,2],[0],[1,0,2],[0,'1'],[0,.5],[,1],null,'0,1']) {
    await assert.rejects(loadFeed(root,{variants}),/Discover/);
    assert.deepEqual(calls,[root]);cases++;
}
calls=[];
const pair=await loadFeed(root,choose);
assert.equal(pair.kind,'pair');
assert.deepEqual(calls,[root,list,lower,header,part,lowerHeader,lowerPart]);
for (const [entry,bytes] of [[pair.a,Buffer.concat([init,first])],[pair.b,Buffer.concat([lowerInit,lowerFirst])]]) {
    assert.equal(entry.kind,'hls');
    assert.equal(entry.file.name,'HLS-segment.mp4');
    assert.equal(entry.duration,2);
    assert.deepEqual(Buffer.from(await entry.file.arrayBuffer()),bytes);
}
assert.doesNotMatch(JSON.stringify(pair),/https|private|opaque|\.m3u8/);
writeFileSync(join(dir,'paired.mp4'),Buffer.from(await pair.b.file.arrayBuffer()));cases++;
calls=[];
const reverse=await loadFeed(root,{variants:[1,0]});
assert.deepEqual(calls,[root,lower,list,lowerHeader,lowerPart,header,part]);
assert.deepEqual(Buffer.from(await reverse.a.file.arrayBuffer()),Buffer.concat([lowerInit,lowerFirst]));cases++;
for (const changed of [top+variantB+'\n'+variantA, masterList.replace('private','refreshed'),
    masterList.replace('800000','800001'), top+variantA, manifest]) {
    pairFixture();
    await loadFeed(root,discover);
    mock(root,changed,mpeg);
    await assert.rejects(loadFeed(root,choose),/changed/);
    await assert.rejects(loadFeed(root,choose),/Discover/);
    assert.deepEqual(calls,[root,root]);cases++;
}
for (const bad of [
    masterList.replace('lower/list.m3u8','https://cdn.example.com/list.m3u8'),
    masterList.replace('lower/list.m3u8','//cdn.example.com/list.m3u8'),
    masterList.replace('lower/list.m3u8','lower/list.ts'),
    masterList.replace('lower/list.m3u8?token=private','list.m3u8'),
    masterList.replace('BANDWIDTH=800000','BANDWIDTH=800000,BANDWIDTH=600000'),
    masterList.replace('BANDWIDTH=800000','BANDWIDTH=800000,AUDIO="other"'),
    masterList.replace('BANDWIDTH=800000','BANDWIDTH=0'),
    masterList.replace('BANDWIDTH=800000','BANDWIDTH=800000,NAME="private"'),
    masterList+'#EXT-X-SESSION-KEY:METHOD=AES-128,URI="key"\n',
    masterList+'#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"\n',
    masterList+'#EXT-X-STREAM-INF:BANDWIDTH=99999\n',
    masterList+'#EXT-X-MEDIA:TYPE=AUDIO,URI="audio.m3u8"\n',
    top+Array.from({length:33},(_,i)=>'#EXT-X-STREAM-INF:BANDWIDTH=99999\n'+i+'.m3u8').join('\n')
]) {
    pairFixture(bad);
    await assert.rejects(loadFeed(root,discover),err=>!err.message.includes('private'));
    assert.deepEqual(calls,[root]);cases++;
}
pairFixture(top+variantA);
assert.equal((await loadFeed(root,discover)).kind,'hls');
assert.deepEqual(calls,[root,list,header,part]);cases++;
pairFixture();
assert.equal((await loadFeed(list,discover)).kind,'hls');
mock(direct,mp4,'video/mp4');
assert.equal((await loadFeed(direct,discover)).kind,'direct');cases++;
await loadFeed(root,discover);
for (const bad of [masterList, lowerManifest.replace('list1.m4s','https://cdn.example.com/segment.m4s'),
    lowerManifest.replace('init.mp4','https://cdn.example.com/init.mp4'),
    lowerManifest.replace('#EXTINF:','#EXT-X-KEY:METHOD=AES-128,URI="private"\n#EXTINF:'),
    lowerManifest.replace('#EXTINF:','#EXT-X-BYTERANGE:500@0\n#EXTINF:'),
    lowerManifest.replace('#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-MEDIA-SEQUENCE:8')]) {
    pairFixture();
    mock(lower,bad,mpeg);
    await assert.rejects(loadFeed(root,choose),err=>!err.message.includes('private'));
    assert.deepEqual(calls,[root,list,lower]);cases++;
}
// A shared sequence number is insufficient if wall time or real fragment
// timestamps are disjoint. Conversely, overlapping sliding windows can start
// at different ordinals and use different time bases.
const dated=(m,time)=>m.replace('#EXTINF:','#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:'+time+'Z\n#EXTINF:');
pairFixture();
mock(list,dated(manifest,'00'),mpeg);
mock(lower,dated(lowerManifest,'04'),mpeg);
await assert.rejects(loadFeed(root,choose),/overlapping/);
assert.deepEqual(calls,[root,list,lower]);cases++;
pairFixture();
mock(lowerPart,local('lower/list1.m4s'),'video/mp4');
await assert.rejects(loadFeed(root,choose),/overlapping/);cases++;
pairFixture();
mock(lower,lowerManifest.replace('#EXT-X-MEDIA-SEQUENCE:0','#EXT-X-MEDIA-SEQUENCE:1'),mpeg);
mock(lowerPart,local('lower/list1.m4s'),'video/mp4');
mock(url('list1.m4s'),local('list1.m4s'),'video/mp4');
assert.equal((await loadFeed(root,choose)).kind,'pair');
assert.deepEqual(calls,[root,list,lower,header,url('list1.m4s'),lowerHeader,lowerPart]);cases++;
pairFixture();
mock(lowerPart,lowerFirst,'video/mp4',{'content-length':String(20*1024*1024)});
await assert.rejects(loadFeed(root,choose),/20 MiB/);cases++;
pairFixture();
const protectedInit=Buffer.from(lowerInit);
assert.ok(protectedInit.indexOf('avc1')>0);
protectedInit.write('encv',protectedInit.indexOf('avc1'));
mock(lowerHeader,protectedInit,'video/mp4');
await assert.rejects(loadFeed(root,choose),/clear/);cases++;
await assert.rejects(loadFeed(lower),/clear/);cases++;
pairFixture();
const noTime=Buffer.from(first);
noTime.write('free',noTime.indexOf('tfdt'));
mock(part,noTime,'video/iso.segment');
await assert.rejects(loadFeed(root,choose),/overlapping/);cases++;
for (const [address, payload, mime, length, expected] of [
    [list, [Buffer.alloc(128*1024), Buffer.alloc(1)], mpeg, '1', /128 KiB/],
    [list, [], mpeg, '131073', /128 KiB/],
    [header, [Buffer.alloc(1024*1024-1),Buffer.alloc(2)], 'video/mp4', null, /1 MiB/],
    [part, [], 'video/mp4', String(20*1024*1024-init.length+1), /20 MiB/],
    [direct, [], 'video/mp4', '20971521', /20 MiB/],
    [direct, [], 'video/mp4', '12.5', /20 MiB/],
    [direct, [], 'video/mp4', '', /20 MiB/],
    [direct, [], 'text/plain', null, /self-contained/],
]) {
    fixture();
    let cancelled = 0;
    const stream = new ReadableStream({
        start(c) { for (const bytes of payload) c.enqueue(bytes); },
        cancel() { cancelled++; }
    });
    mock(address,stream,mime,length===null ? {} : {'content-length':length});
    await assert.rejects(loadFeed(address===direct ? direct : list),expected);
    assert.equal(cancelled,1);assert.equal(stream.locked,false);
    assert.equal(calls.at(-1),address);cases++;
}
for (const status of [204,206,404,429,503]) {
    fixture();
    routes.set(direct,()=>new Response(status===204 ? null : mp4,
        {status,headers:{'content-type':'video/mp4'}}));
    await assert.rejects(loadFeed(direct),/CORS/);
    assert.deepEqual(calls,[direct]);cases++;
}
for (const [attribute,value] of [['redirected',true], ['url', url('other.mp4')]]) {
    fixture();
    routes.set(direct,()=>Object.defineProperty(new Response(mp4,
        {headers:{'content-type':'video/mp4'}}),attribute,{value}));
    await assert.rejects(loadFeed(direct),/CORS/);cases++;
}
for (const address of [list,header,part,direct]) {
    fixture();
    const stream=new ReadableStream({
        start(c) { c.enqueue(Buffer.alloc(16)); },
        pull(c) { c.error(new Error('fixture detail')); }
    });
    mock(address,stream,address===list ? mpeg : 'video/mp4');
    await assert.rejects(loadFeed(address===direct ? direct : list),
        err=>/CORS/.test(err.message) && !err.message.includes('fixture detail'));
    assert.equal(stream.locked,false);assert.equal(calls.at(-1),address);cases++;
}

// Exercise all three limits together. Reuse the same 64 KiB padding block to
// produce a declared ISO BMFF free box without a second large input buffer.
function box(name, length=8) {
    const bytes=Buffer.alloc(8);
    bytes.writeUInt32BE(length);
    bytes.write(name,4);
    return bytes;
}
function padded(file, length) {
    const padding=Buffer.alloc(64*1024);
    const extra=length-file.byteLength;
    return new ReadableStream({start(c) {
        c.enqueue(file); c.enqueue(box('free',extra));
        for (let n=extra-8; n>0; n-=padding.length) c.enqueue(padding.subarray(0,n));
        c.close();
    }});
}
const initLimit=1024*1024, mediaLimit=20*initLimit;
const fillerSize=128*1024-Buffer.byteLength(manifest);
const filler=('#'+'a'.repeat(2046)+'\n').repeat(Math.floor(fillerSize/2048))
    +'#'+'a'.repeat(fillerSize%2048-2)+'\n';
const fullList=manifest.replace('#EXTM3U\n','#EXTM3U\n'+filler);
assert.equal(Buffer.byteLength(fullList),128*1024);
fixture(fullList);
mock(header,padded(init,initLimit),'video/mp4');
mock(part,padded(first,mediaLimit-initLimit),'video/iso.segment');
assert.equal((await loadFeed(list)).file.size,mediaLimit);
assert.deepEqual(calls,[list,header,part]);cases++;
for (const [address, bytes] of [
    [direct,Buffer.concat([mp4,box('ftyp')])], [direct,Buffer.concat([mp4,box('moov')])],
    [header,Buffer.concat([init,box('moof')])],
    [part,Buffer.concat([box('styp'),box('mdat'),first])]
]) {
    fixture(); mock(address,bytes,'video/mp4');
    await assert.rejects(loadFeed(address===direct ? direct : list));
    assert.equal(calls.at(-1),address);cases++;
}

// Force the inner deadline during a pending read at each stage. A real fetch
// rejects the body on abort. Reproduce that behavior entirely in memory.
for (const address of [list,header,part,direct]) {
    fixture();
    const deadlines=[];
    globalThis.setTimeout=(fn,ms,...args)=>{
        if (ms===15000) deadlines.push(fn);
        return makeTimer(fn,ms,...args);
    };
    let aborted=false;
    routes.set(address,({signal})=>new Response(new ReadableStream({
        start(c) {
            signal.addEventListener('abort',()=>{
                aborted=true; c.error(new Error('fixture timed out'));
            }, {once:true});
            c.enqueue(Buffer.alloc(16));
        },
        pull() { deadlines[1](); }
    }), {headers:{'content-type':address===list ? mpeg : 'video/mp4'}}));
    try {
        await assert.rejects(loadFeed(address===direct ? direct : list),/too long/);
        assert.equal(deadlines.length,2);assert.equal(aborted,true);
        assert.equal(calls.at(-1),address);cases++;
    } finally { globalThis.setTimeout=makeTimer; }
}

// Simulate setup, dispatch, and delivery failures at the worker boundary.
// Keep browser diagnostic text out of page errors and release the worker.
fixture();
const quietError = err => /CORS/.test(err.message) && !err.message.includes('fixture detail');
try {
    globalThis.Worker=class { constructor(){throw new Error('fixture detail');} };
    await assert.rejects(loadFeed(direct),quietError);cases++;
    for (const dispatch of [
        () => { throw new Error('fixture detail'); },
        worker => worker.onerror({message:'fixture detail'}),
        worker => worker.onmessageerror({}),
        worker => worker.onmessage({data:{error:'fixture detail'}}),
        worker => worker.onmessage({data:{kind:'direct',file:new Blob([mp4])}}),
        worker => worker.onmessage({data:{kind:'direct',file:new File([mp4],'unexpected.mp4',{type:'video/mp4'})}}),
        worker => worker.onmessage({data:{kind:'hls',file:new File([mp4],'HTTPS-clip.mp4',{type:'video/mp4'})}}),
        worker => worker.onmessage({data:{kind:'direct',file:new File([mp4],'HTTPS-clip.mp4',{type:'text/plain'})}}),
    ]) {
        globalThis.Worker=class extends MockWorker { postMessage(){dispatch(this);} };
        await assert.rejects(loadFeed(direct),quietError);cases++;
    }
    let late;
    globalThis.Worker=class extends MockWorker { postMessage(){late=this.onmessage;} };
    const stop = new AbortController();
    const pending=loadFeed(direct,{signal:stop.signal});
    stop.abort();
    late({data:{error:'fixture detail'}});
    await assert.rejects(pending,{name:'AbortError'});cases++;
    assert.deepEqual(calls,[]);
} finally { globalThis.Worker=MockWorker; }
assert.equal(terminations,workerCount);
for (const {expected, options} of requests) {
    assert.ok(expected, 'Unexpected request');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.mode,'cors');
    assert.equal(options.cache,'no-store');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.body, undefined);
    assert.equal(options.headers, undefined);
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(options.signal.aborted, 'Worker did not close its fetch controller');
}
console.log(cases,'offline URL, format, policy, size and cancellation tests passed. All responses supplied by local fixtures.');
console.log(requests.length,'mock GETs checked.',terminations,'workers terminated.');
