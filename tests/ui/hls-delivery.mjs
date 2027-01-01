// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/hls-delivery.mjs /path/to/pinned/transport.wasm
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFileSync,unlinkSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

// The Apple resource test passes a staged player directory instead of source files.
const player=process.argv[3]?pathToFileURL(resolve(process.argv[3])+'/'):new URL('../../lab/videobench/',import.meta.url);
const {localHlsDelivery}=await import(new URL('hls-local.js',player));

// Exercise the real writer (including its SHA-256 and program checks) in-process.
const wasm=readFileSync(process.argv[2]);
globalThis.fetch=url=>{
    assert.equal(url.pathname.split('/').pop(),'transport.wasm');
    return new Response(wasm);
};
let reply;
globalThis.self={postMessage:message=>{reply=message;}};
await import(new URL('engine/transport-output.js',player));
for (const withSound of [false,true]) {
    const path=fileURLToPath(new URL(randomUUID()+'.mp4',import.meta.url));
    execFileSync('ffmpeg',['-n','-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=2',
        ...(withSound?['-f','lavfi','-i','sine=sample_rate=48000:duration=2','-c:a','aac']:[]),
        '-c:v','libx264','-g','24','-bf','0','-sc_threshold','0','-movflags','+faststart',path]);
    const movie=readFileSync(path);
    unlinkSync(path);
    const file=new File([movie],'generated.mp4',{type:'video/mp4'});
    await self.onmessage({data:{file,videoCodec:'H.264',withSound}});
    assert.equal(reply.error,undefined);
    const data=new Uint8Array(reply.bytes), track={frames:48,videoSeconds:2,copiedAudio:withSound,audioHz:48000,audioPackets:95};
    const result=localHlsDelivery(data,track,'generated.ts');
    assert.equal(result.count,2);
    const playback=Buffer.from(await result.file.arrayBuffer());
    assert.deepEqual(playback,Buffer.from(data));
    const joined=execFileSync('python3',['-c',`
import io,sys,zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    playlist=archive.read('index.m3u8').decode().splitlines()
    parts=[line for line in playlist if line and not line.startswith('#')]
    assert parts==['part-00000.ts','part-00001.ts'] and playlist[-1]=='#EXT-X-ENDLIST'
    for name in parts: sys.stdout.buffer.write(archive.read(name))
`],{input:Buffer.from(await result.zip.arrayBuffer())});
    assert.deepEqual(joined,playback);
    const frames=execFileSync('ffmpeg',['-v','error','-xerror','-i','pipe:0','-map','0:v','-f','framecrc','pipe:1'],
        {input:playback,encoding:'utf8'}).split('\n').filter(line=>line.startsWith('0,'));
    assert.equal(frames.length,48);
    for (const invalid of [data.slice(1),data.slice(3*188),new Uint8Array(data.length)])
        assert.throws(()=>localHlsDelivery(invalid,track,'invalid.ts'));
    assert.throws(()=>localHlsDelivery(data,{...track,videoSeconds:121},'long.ts'));
    console.log(withSound?'AAC':'Silent','PASS pinned TS writer → two ordered ZIP segments = playback file · 48 decoded frames · invalid/long rejected');
}
