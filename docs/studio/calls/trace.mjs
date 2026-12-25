// Synthetic, local-only worked example for FC-15.
import {Worker} from 'node:worker_threads';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

if (!process.argv[2]) throw Error('Pass the root of a tagged VideoBench checkout');
const root = pathToFileURL(resolve(process.argv[2]) + '/');
const {thumbnail} = await import(new URL('lab/videobench/engine/framealign.js', root));
const {nativeQuality} = await import(new URL('lab/videobench/quality.js', root));
const cwd = mkdtempSync(join(tmpdir(), 'studio-trace-'));
const ff = (...args) => execFileSync('ffmpeg', ['-loglevel','error',...args], {cwd});
const encode = ['-pix_fmt','yuv420p','-colorspace','bt709','-color_primaries','bt709',
    '-color_trc','bt709','-color_range','tv','-c:v','libx264','-threads','3','-preset','ultrafast','-crf','16'];
let worker;
try {
    const pattern = 'nullsrc=size=1920x1080:rate=24,geq=lum=16+mod(floor(X/60)*23+floor(Y/34)*17+N*31+floor(X/60)*floor(Y/34)*(N+1)\\,215):cb=128:cr=128';
    ff('-f','lavfi','-i',pattern,'-frames:v','12',...encode,'a.mp4');
    ff('-i','a.mp4','-vf',"select='not(eq(n,5))',setpts=N/(24*TB)",...encode,'b.mp4');
    const files = ['a709.mp4','b709.mp4'];
    for (const file of files) {
        ff('-i',file[0]+'.mp4','-c','copy','-bsf:v',
            'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
            '-color_trc','bt709','-color_primaries','bt709','-colorspace','bt709',file);
    }
    const report = nativeQuality(execFileSync('framealign',['--vmaf',...files],{cwd,encoding:'utf8'}));
    const pixels = new Uint8Array(23*3072), clocks = new Uint32Array(23);
    let pos = 0;
    for (const file of files) {
        const data = ff('-i',file,'-vf','scale=32:32:flags=area','-pix_fmt','rgba','-f','rawvideo','-');
        for (let i=0; i<data.length/4096; i++) {
            pixels.set(thumbnail(data.subarray(i*4096,(i+1)*4096)),3072*pos);
            clocks[pos++] = Math.round(i*1e6/24);
        }
    }
    assert.equal(pos,23);
    worker = new Worker(new URL('matcher/worker-test.mjs',root),{
        workerData:new URL('lab/videobench/engine/worker.js',root).href
    });
    const rows = await new Promise((ok,fail)=>{
        const timer = setTimeout(()=>fail(Error('Worker timeout')),15000);
        worker.once('error',e=>{clearTimeout(timer);fail(e)});
        worker.once('message',result=>{clearTimeout(timer);ok(result)});
        worker.postMessage({pixels,clocks,na:12,nb:11},[pixels.buffer,clocks.buffer]);
    });
    const expected = Array.from({length:11},(_,j)=>[j+(j>=5?1:0),j]);
    assert.deepEqual(report.map.pairs.map(p=>p.slice(0,2)),expected);
    assert.deepEqual(rows.map(p=>[p.reference,p.candidate]),expected);
    console.log('Native',report.map.pairs,'Wasm',rows.map(p=>[p.reference,p.candidate,p.distance]));
} finally {
    if (worker) await worker.terminate();
    rmSync(cwd,{recursive:true,force:true});
}
