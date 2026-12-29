// SPDX-License-Identifier: LGPL-2.1-or-later
// Decoder only. Supply a short, generated AV1 Main recording saved by the
// browser writer and a tagged H.264 MP4 control. Never use personal footage.
// Use a 480 × 288 three-second 24 fps output with no audio, as the
// mutation offsets assume a single video track and the browser MP4 layout.
// Optional third and fourth clips are the dependency and screen controls in CONTRIBUTING.md.
const assert=require('node:assert/strict');
const {readFileSync,lstatSync}=require('node:fs');
const {join}=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
const root=join(__dirname,'../../lab/videobench');
const source=name=>readFileSync(join(root,name),'utf8');
const hash=data=>createHash('sha256').update(data).digest('hex');

// Serve only the reader and WebCodecs frame iterator in an isolated module
// worker. The test never enters the normal analysis job or any scoring code.
function decoderModule(){
    const text=source('engine/quality-worker.js');
    function part(first,last){
        const a=text.indexOf(first),b=text.indexOf(last,a);
        assert(a>=0 && b>a,first);
        return text.slice(a,b);
    }
    return [
        ...text.split('\n').filter(line=>/^import \{(?:readTrack|checkScoringFile)|^const (?:limit|budget|check)=/.test(line)),
        part('function checkFrame(', 'async function read('),
        part('async function* pictures(', 'async function score('),
        `self.onmessage=async({data:{bytes,deny,reference}})=>{
            const checkSupport=VideoDecoder.isConfigSupported;
            try {
                if(deny) VideoDecoder.isConfigSupported=async()=>({supported:false});
                const file=new File([bytes],'generated.mp4',{type:'video/mp4'});
                const input=await webInput(file,true,reference);
                const frames=[];
                for await(const frame of pictures(input,input.times.map((_,i)=>i))) {
                    frames.push([...new Uint8Array(await crypto.subtle.digest('SHA-256',frame))]
                        .map(x=>x.toString(16).padStart(2,'0')).join(''));
                }
                postMessage({codec:input.codec??'h264',times:input.times,assumed:input.assumed,frames});
            } catch(error) { postMessage({error:error.message}); }
            finally { if(deny) VideoDecoder.isConfigSupported=checkSupport; }
        };`
    ].join('\n');
}

function fixture(path,codec){
    const stat=lstatSync(path);
    assert(stat.isFile() && !(stat.flags&0x40000000) && stat.size<=64*1024*1024);
    const media=readFileSync(path);
    const info=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file',
        '-select_streams','v:0','-show_entries','stream=width,height,codec_name,pix_fmt:frame=pts_time','-of','json',path]));
    const [v]=info.streams;
    assert.equal(v.codec_name,codec);assert.equal(v.pix_fmt,'yuv420p');
    const size=v.width*v.height*3/2, times=info.frames.map(f=>Math.round(Number(f.pts_time)*1e6));
    assert(times.length && size*times.length<=96*1024*1024);
    const raw=execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-protocol_whitelist','file','-threads','1',
        '-i',path,'-map','0:v:0','-an','-fps_mode','passthrough','-f','rawvideo','pipe:1'],{maxBuffer:96*1024*1024});
    assert.equal(raw.length,size*times.length);
    const frames=times.map((_,i)=>hash(raw.subarray(i*size,(i+1)*size)));
    return {media,expected:{times,frames,codec,assumed:false}};
}

async function main(){
    assert([4,5,6].includes(process.argv.length),'Usage: node tests/ui/check-av1-decoder.cjs generated-av1.mp4 generated-avc.mp4 [generated-temporal.mp4 [screen.mp4]]');
    const av1=fixture(process.argv[2],'av1'),avc=fixture(process.argv[3],'h264');
    const modules=new Map([['/engine/test.js',decoderModule()],['/quick-encode.js',source('quick-encode.js')],
        ['/engine/avc-clock.js',source('engine/avc-clock.js')]]);
    const origin='http://127.0.0.1:29765',blocked=[];
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,
        args:['--disable-gpu','--disable-accelerated-video-decode','--disable-background-networking',
            '--disable-extensions','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        const context=await browser.newContext({serviceWorkers:'block'});
        await context.route('**/*',route=>{
            const url=new URL(route.request().url());
            if(url.origin===origin && route.request().method()==='GET'){
                if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Decoder</title>'});
                if(modules.has(url.pathname))return route.fulfill({contentType:'text/javascript',body:modules.get(url.pathname)});
            }
            blocked.push(url.pathname);return route.abort();
        });
        const page=await context.newPage();
        await page.goto(origin);
        const run=(media,deny=false,reference)=>page.evaluate(({bytes,deny,reference})=>new Promise((resolve,reject)=>{
            const worker=new Worker('/engine/test.js',{type:'module'});
            const timer=setTimeout(()=>{worker.terminate();reject(Error('Decoder timeout'));},15000);
            worker.onerror=event=>{clearTimeout(timer);worker.terminate();reject(Error(event.message));};
            worker.onmessage=({data})=>{clearTimeout(timer);worker.terminate();resolve(data);};
            worker.postMessage({bytes:Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)),deny,reference});
        }),{bytes:media.toString('base64'),deny,reference});
        console.log('Chrome',browser.version());
        for(const {media,expected} of [av1,avc]){
            const actual=await run(media);
            assert(!actual.error,actual.error);
            assert.deepEqual(actual,expected);
            console.log('PASS',actual.codec,hash(media),actual.frames.length,'planar frame hashes and presentation times',actual.times[0],actual.times.at(-1));
        }
        if (process.argv[4]) {
            // Six-picture temporal-unit control. Confirm the supplied layout
            // before using offsets to change the generated fixture.
            const {media,expected}=fixture(process.argv[4],'av1');
            const packets=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file',
                '-select_streams','v:0','-show_entries','packet=pos,size','-of','json',process.argv[4]])).packets;
            assert.equal(packets.length,6);
            const header=Number(packets[0].pos), second=Number(packets[1].pos), show=Number(packets[2].pos);
            assert.equal(media[header],0x0a);
            assert(media[header+2]&2,'expected initial display delay flag');
            assert.equal(media[second],0x32);
            assert((media[second+1]&128) && !(media[second+2]&128),'Expected two length bytes on the first hidden frame');
            const hidden=second+3;
            assert.equal(media[hidden]>>3,5,'expected hidden inter picture');
            assert.equal(Number(packets[2].size),3);
            assert.deepEqual([...media.subarray(show,show+2)],[0x1a,1]);
            assert.equal(media[show+2]&0x8f,0x88);
            assert.deepEqual(await run(media),expected);
            // Exercise the input limits independently of decoder behavior.
            const {readTrack}=await import('../../lab/videobench/engine/avc-clock.js');
            const {av1InputValidator}=await import('../../lab/videobench/quick-encode.js');
            const file=new File([media],'temporal.mp4',{type:'video/mp4'});
            const track=await readTrack(file,undefined,'av01');
            const sample=(bytes,type='delta')=>({type,byteLength:bytes.length,copyTo:out=>out.set(bytes)});
            const key=sample(media.subarray(header,second),'key'),inter=sample(media.subarray(second,show));
            const hiddenOnly=media.subarray(second,hidden+(media[second+1]&127)+(media[second+2]<<7));
            const factory=await av1InputValidator(file,track);
            for(const invalid of [hiddenOnly,Buffer.concat(Array(8).fill(hiddenOnly).concat(media.subarray(second,show)))]) {
                const verify=factory();
                verify(key);
                assert.throws(()=>verify(sample(invalid)),/Unsupported AV1 picture/);
            }
            // A generated full sample table leaves room for just one hidden
            // picture. The two hidden frames in the second sample exceed it.
            const rows=Array.from({length:3599},(_,i)=>({us:i*33333,key:i===0}));
            const limited=(await av1InputValidator(file,{...track,rows}))();
            limited(key);
            assert.throws(()=>limited(inter),/including hidden frames/);
            console.log('PASS hidden-only, per-sample and per-file dependency limits');
            console.log('PASS temporal units',hash(media),expected.frames.length,'original planes and presentation times');
            for (const [label,at,mask,reason] of [
                ['second displayed frame',hidden,16,/Unsupported AV1 picture/],
                ['hidden size override',hidden+1,128,/Unsupported AV1 picture/],
                ['missing display',show+2,128,/Unsupported AV1 picture/],
                ['extra frame header bits',show+2,1,/Unsupported AV1 picture/],
                ['conflicting configuration',media.indexOf('av1C')+11,1,/sequence differs/]
            ]) {
                const copy=Buffer.from(media);
                copy[at]^=mask;
                assert.match((await run(copy)).error,reason,label);
                console.log('PASS held',label);
            }
        }
        if (process.argv[5]) {
            // SVT-AV1 control with both per-frame selectors enabled. Confirm
            // the layout before changing the generated first key picture.
            const {media,expected}=fixture(process.argv[5],'av1');
            const {readTrack}=await import('../../lab/videobench/engine/avc-clock.js');
            const {av1InputValidator}=await import('../../lab/videobench/quick-encode.js');
            const file=new File([media],'screen.mp4',{type:'video/mp4'});
            const track=await readTrack(file,undefined,'av01');
            const {offset,size}=track.rows[0];
            assert.deepEqual([...media.subarray(offset,offset+2)],[10,14]);
            assert.equal(media[offset+16],0x32);
            assert.equal(media[offset+17]&128,128);
            assert.equal(media[offset+18]&128,0);
            const payload=offset+19;
            assert.equal(media[payload],0x14);
            const sample=bytes=>({type:'key',byteLength:size,copyTo:out=>out.set(bytes.subarray(offset,offset+size))});
            // Mac review output uses the strict default on these same bytes.
            const strict=await av1InputValidator(file,track);
            assert.throws(()=>strict()(sample(media)),/Unsupported AV1 picture/);
            const actual=await run(media);
            assert(!actual.error,actual.error);
            assert.deepEqual(actual,expected);
            const input=await av1InputValidator(file,track,{screenKeys:true});
            for(const integer of [0,2]){
                const copy=Buffer.from(media);
                copy[payload]|=integer;
                input()(sample(copy));
                copy[payload]|=1;
                assert.throws(()=>input()(sample(copy)),/Unsupported AV1 picture/);
            }
            // The same profile still excludes screen tools on inter
            // pictures and rejects size changes on either byte boundary.
            for (const [index,prefix,at,mask] of [[1,0x28,3,1],[1,0x28,4,128],[3,0x30,3,2],[3,0x30,3,1]]) {
                const row=track.rows[index];
                const bytes=Buffer.from(media.subarray(row.offset,row.offset+row.size));
                assert.equal(bytes[0],0x32);
                assert(bytes[1]&128);
                assert.equal(bytes[2]&128,0);
                assert.equal(bytes[3],prefix);
                const inter={type:'delta',byteLength:bytes.length,copyTo:out=>out.set(bytes)};
                const verify=input();
                verify(sample(media));
                verify(inter);
                bytes[at]|=mask;
                assert.throws(()=>verify(inter),/Unsupported AV1 picture/);
            }
            const inconsistent=Buffer.from(media);
            const config=media.indexOf('av1C');
            assert(config>0 && config<payload);
            inconsistent[config+11]^=1;
            assert.match((await run(inconsistent)).error,/sequence differs/);
            console.log('PASS AV1 screen keys',hash(media),actual.frames.length,'planes and times, held size override, inconsistent configuration and strict output');
        }
        // Geometry alone exercises the reader's per-file limit. No second file is read.
        assert.equal(av1.expected.frames.length,72,'Use the 72-picture generated AV1 recording.');
        assert.deepEqual(await run(av1.media,false,{width:1280,height:720}),av1.expected);
        console.log('PASS 1280x720 reference geometry, 72 AV1 frame hashes and presentation times');
        assert.deepEqual(await run(av1.media,false,{width:1920,height:1080}),av1.expected);
        console.log('PASS 1920x1080 reference geometry, 72 AV1 frame hashes and presentation times');
        const denied=await run(av1.media,true);
        assert.match(denied.error,/AV1 input decoding is unavailable/);
        console.log('PASS unsupported decoder',denied.error);
        const reject=async(label,edit,pattern)=>{
            const changed=Buffer.from(av1.media);
            const box=name=>{const at=changed.indexOf(name,changed.indexOf('moov'));assert(at>0);return at;};
            const replacement=edit(changed,box);
            const result=await run(Buffer.isBuffer(replacement)?replacement:changed);
            assert.match(result.error,pattern,label);
            console.log('PASS held',label,result.error);
        };
        await reject('missing tag',(b,box)=>b.write('free',box('colr')),/explicit limited-range/);
        await reject('full range',(b,box)=>b[box('colr')+14]=128,/explicit limited-range/);
        await reject('HDR transfer',(b,box)=>b.writeUInt16BE(16,box('colr')+10),/explicit limited-range/);
        await reject('changed track width',(b,box)=>b[box('tkhd')+81]^=1,/square-pixel/);
        await reject('changed av1C',(b,box)=>b[box('av1C')+11]^=1,/sequence differs/);
        await reject('unsupported profile',(b,box)=>b[box('av1C')+5]|=32,/Main 8-bit/);
        await reject('10-bit declaration',(b,box)=>b[box('av1C')+6]|=64,/Main 8-bit/);
        await reject('rotation',(b,box)=>{
            const at=box('tkhd')+44;
            [0,65536,0,-65536,0,0,0,0,0x40000000].forEach((v,i)=>b.writeInt32BE(v,at+4*i));
        },/unrotated/);
        await reject('invalid presentation clock',(b,box)=>b.writeUInt32BE(1,box('stts')+16),/60 fps|AV1 MP4/);
        await reject('unsupported frame header',(b,box)=>{
            // The browser writer stores a contiguous video payload before moov.
            const at=b.indexOf('mdat')+4+b.readUInt32BE(box('stsz')+16);
            assert.equal(b[at],0x32);
            b[at]=0x1a;
        },/Unsupported AV1 picture/);
        const extra=(type,bytes)=>(b,box)=>{
            const at=box('av1C')-4, add=Buffer.alloc(8+bytes.length);
            assert(b.indexOf('mdat')<box('moov'));
            add.writeUInt32BE(add.length);add.write(type,4);add.set(bytes,8);
            for(const name of ['moov','trak','mdia','minf','stbl','stsd','av01']){
                const start=box(name)-4;
                b.writeUInt32BE(b.readUInt32BE(start)+add.length,start);
            }
            return Buffer.concat([b.subarray(0,at),add,b.subarray(at)]);
        };
        const square=Buffer.from(av1.media),box=name=>square.indexOf(name,square.indexOf('moov'));
        assert.deepEqual(await run(extra('pasp',[0,0,0,1,0,0,0,1])(square,box)),av1.expected);
        console.log('PASS square-pixel extension');
        await reject('field pair',extra('fiel',[2,1]),/progressive/);
        await reject('non-square pixels',extra('pasp',[0,0,0,2,0,0,0,1]),/square-pixel/);
        await reject('unexpected HDR extension',extra('clli',[0,80,0,40]),/progressive/);
        assert.deepEqual(blocked,[]);
    } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1});
