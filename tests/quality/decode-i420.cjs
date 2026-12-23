// SPDX-License-Identifier: LGPL-2.1-or-later
// Use only the generated 16/15 replay control. Compare bytes, never scores.
'use strict';
const assert=require('node:assert/strict');
const {readFileSync,statSync}=require('node:fs');
const {resolve}=require('node:path');
const {chromium}=require('playwright');

async function decode({side,indices,count}) {
    const {readTrack,decodeWindow}=await import('/avc-clock.js');
    const blob=await (await fetch('/'+side+'.mp4')).blob();
    const file=new File([blob],side+'.mp4',{type:'video/mp4'});
    const track=await readTrack(file);
    if (track.turn || track.rows.length!==count || track.config.codedWidth!==1920 ||
        track.config.codedHeight!==1080) throw Error(side+' unexpected control geometry or count');
    track.config.hardwareAcceleration='prefer-software';
    const supported=await VideoDecoder.isConfigSupported(track.config);
    if (!supported.supported) throw Error(side+' unsupported '+track.config.codec);
    const scratch=new Uint8Array(1920*1080*3/2);
    const layout=[{offset:0,stride:1920},{offset:1920*1080,stride:960},{offset:1920*1080+960*540,stride:960}];
    const chosen=new Set(indices), hashes=[], pts=[];
    let serial=Promise.resolve(),failure,first,pending=0,peak=0;
    async function copy(frame) {
        // Preserve the actual visible rectangle and remove per-plane stride padding.
        const v=frame.visibleRect;
        const rect={x:v.x,y:v.y,width:v.width,height:v.height};
        const c=frame.colorSpace;
        if(!first)first={format:frame.format,rect,coded:[frame.codedWidth,frame.codedHeight],
            matrix:c.matrix,fullRange:c.fullRange,transfer:c.transfer,primaries:c.primaries};
        if(frame.format!=='I420' || v.width!==1920 || v.height!==1080 ||
            c.fullRange!==false || c.matrix!=='bt709' || c.transfer!=='bt709' || c.primaries!=='bt709')
            throw Error(side+' unexpected native format '+JSON.stringify(first));
        if(frame.allocationSize({rect,layout})!==scratch.length)throw Error('unexpected planar size');
        const copied=await frame.copyTo(scratch,{rect,layout});
        if(copied.length!==3 || copied.some((r,i)=>r.stride!==layout[i].stride || r.offset!==layout[i].offset))
            throw Error('unexpected planar layout');
        const digest=await crypto.subtle.digest('SHA-256',scratch);
        hashes.push(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join(''));
    }
    function project(frame) {
        const i=pts.length;
        pts.push(frame.timestamp);
        if(chosen.has(i)) {
            // decodeWindow closes its own frame synchronously. Retain only
            // the selected handles while serializing copies into one buffer.
            const held=frame.clone();
            peak=Math.max(peak,++pending);
            serial=serial.then(async()=>{
                try { if(!failure) await copy(held); }
                catch(e) { failure=e; }
                finally { held.close();pending--; }
            });
        }
        return i;
    }
    let scan;
    try {scan=await decodeWindow(file,track,0,1_000_000,project);}
    finally {await serial;}
    if(failure)throw failure;
    return {side,codec:track.config.codec,first,issued:scan.issued,closed:scan.closed,peak,
        scratchBytes:scratch.length,pts,indices,hashes};
}

async function main(){
    const [native,reference,encode]=process.argv.slice(2);
    if(!encode || process.argv.length!==5)throw Error('Usage: node decode-i420.cjs replay.json reference.mp4 encode.mp4');
    const expected=JSON.parse(readFileSync(native,'utf8'));
    assert.deepEqual(expected.pairs,Array.from({length:15},(_,i)=>[i+(i>=7?1:0),i]));
    const modulePath=process.env.PLAYER_AVC||resolve(__dirname,'../../lab/videobench/engine/avc-clock.js');
    const resources=new Map([['/avc-clock.js',modulePath],['/reference.mp4',reference],['/encode.mp4',encode]]);
    for(const path of [reference,encode]) {
        const s=statSync(path);
        assert(s.isFile() && s.size>0 && s.size<=8*1024*1024,'only small generated control inputs');
    }
    const executable=process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'};
    const browser=await chromium.launch({...executable,headless:true,
        args:['--disable-background-networking','--disable-extensions','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND']});
    try{
        const context=await browser.newContext({offline:true,serviceWorkers:'block'});
        const origin='https://fixture.invalid';
        await context.route('**/*',r=>{
            const u=new URL(r.request().url());
            if(u.origin!==origin)return r.abort();
            if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:'<!doctype html><title>AVC byte comparison</title>'});
            const path=resources.get(u.pathname);
            return path?r.fulfill({path,contentType:u.pathname.endsWith('.js')?'text/javascript':'video/mp4'}):r.abort();
        });
        const page=await context.newPage();
        await page.goto(origin+'/');
        assert.equal(await page.evaluate(()=>navigator.onLine),false);
        const all=[];
        for(const [i,side] of ['reference','encode'].entries()){
            const indices=expected.pairs.map(pair=>pair[i]),count=16-i;
            const report=await page.evaluate(decode,{side,indices,count});
            assert.equal(report.issued,count);
            assert.equal(report.closed,count);
            assert.deepEqual(report.pts,Array.from({length:count},(_,j)=>Math.round(j*1e6/24)));
            const hashes=expected.selected_i420_sha256[i];
            assert.equal(report.hashes.length,15);
            assert.equal(hashes.length,15);
            report.matches=report.hashes.filter((h,j)=>h===hashes[j]).length;
            console.error(side,report.matches+'/15 hashes, '+report.closed+' decoded, '+report.first.format);
            all.push(report);
        }
        console.log(JSON.stringify({chrome:browser.version(),reports:all},null,2));
        assert(all.every(r=>r.matches===15),'I420 mismatch');
    }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
