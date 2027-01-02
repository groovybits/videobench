// SPDX-License-Identifier: LGPL-2.1-or-later
// Generated tones only. Inspect the exact source of each playing speaker element.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync}=require('node:fs');
const ff=(...args)=>execFileSync('ffmpeg',['-nostdin','-v','error','-n',...args],{timeout:30000});
const picture=['-f','lavfi','-i','testsrc2=s=320x180:r=25:d=6'];
const tone=hz=>['-f','lavfi','-i','sine=f='+hz+':r=48000:d=6'];
const video=['-c:v','mpeg2video','-bf','0','-g','12','-threads','1',
    '-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709'];
const gate='volume=volume=if(lt(t\\,0.25)\\,0\\,1):eval=frame';
// FL, FR, FC, LFE, SL, SR. Keep headroom for the summed output.
const surroundTones=[440,660,880,80,1100,1320];
const surroundLabel='AC-3 5.1 → stereo (LFE omitted)';

function fixtures(file) {
    for (const [name,tones,codecs] of [['mixed.ts',[440,880],['mp2','ac3']],['aac.ts',[660,1100],['aac','aac']]]) {
        ff(...picture,...tones.flatMap(tone),'-map','0:v','-map','1:a','-map','2:a',...video,
            '-filter:a:0',gate,'-filter:a:1',gate,'-c:a:0',codecs[0],'-c:a:1',codecs[1],
            '-metadata:s:a:0','language=eng','-metadata:s:a:1','language=spa',
            '-mpegts_service_id','101',file(name));
    }
    ff(...picture,...tone(880),'-map','0:v','-map','1:a',...video,'-af',gate,'-c:a','mp2',file('replacement.ts'));
    for (const [name,layout,channels] of [['surround.ts','5.1(side)',6],['unsupported.ts','3.0',3]]) {
        const signal=surroundTones.slice(0,channels).map(hz=>'0.126*sin(2*PI*'+hz+'*t)').join('|');
        ff(...picture,'-f','lavfi','-i','aevalsrc='+signal+':s=48000:d=6:c='+layout,
            '-map','0:v','-map','1:a',...video,'-c:a','ac3','-b:a','448k','-mpegts_service_id','101',file(name));
    }
    const damaged=readFileSync(file('surround.ts'));
    let marked=false;
    for (let at=0;at<damaged.length;at+=188) {
        assert.equal(damaged[at],0x47);
        const pid=((damaged[at+1]&0x1f)<<8)|damaged[at+2];
        if (pid!==257) continue;
        damaged[at+1]|=0x80; // Transport error on one audio packet only.
        marked=true;
        break;
    }
    assert(marked,'No audio packet to mark');
    writeFileSync(file('damaged-audio.ts'),damaged);
}

function amplitude(pcm,frequency,channels=1,channel=0) {
    let real=0, imaginary=0;
    for(let i=24000;i<72000;i++){
        const sample=pcm.readInt16LE((i*channels+channel)*2), phase=i*2*Math.PI*frequency/48000;
        real+=sample*Math.cos(phase);
        imaginary+=sample*Math.sin(phase);
    }
    return Math.hypot(real,imaginary)/24000;
}

function verifyTone(path,hz) {
    const pcm=ff('-i',path,'-ar','48000','-ac','1','-f','s16le','pipe:1');
    assert(pcm.length>=2*48000*2,'Audio preview is too short');
    let early=0;
    for(let i=2400;i<7200;i++) early=Math.max(early,Math.abs(pcm.readInt16LE(i*2)));
    assert(early<300,'Initial silence is missing, peak '+early);
    const level=amplitude(pcm,hz);
    assert(level>500,'Selected '+hz+' Hz tone is missing, amplitude '+level);
    for(const other of [440,660,880,1100].filter(f=>f!==hz)) {
        const leakage=amplitude(pcm,other);
        assert(leakage<level*.03,other+' Hz leaked into '+hz+' Hz output, amplitude '+leakage);
    }
}

function verifyDownmix(wav) {
    assert.equal(wav.readUInt16LE(22),2,'Monitor output must be stereo');
    assert.equal(wav.readUInt32LE(24),48000);
    assert.equal(wav.readUInt16LE(34),16);
    assert.equal(wav.readUInt32LE(40),wav.length-44);
    const pcm=wav.subarray(44);
    assert(pcm.length>=72000*4,'Stereo preview is too short');
    const [left,right,center,lfe,leftSide,rightSide]=surroundTones;
    for (const [channel,expected,absent] of [
        [0,[left,center,leftSide],[right,rightSide,lfe]],
        [1,[right,center,rightSide],[left,leftSide,lfe]]
    ]) {
        const levels=expected.map(hz=>amplitude(pcm,hz,2,channel));
        expected.forEach((hz,i)=>assert(levels[i]>500,'Missing '+hz+' Hz on channel '+channel));
        for (const hz of absent)
            assert(amplitude(pcm,hz,2,channel)<Math.min(...levels)*.03,hz+' Hz leaked into channel '+channel);
    }
}

require('./local-player.cjs')(async(page,file)=>{
    const q=id=>page.locator('#'+id);
    const issues=[];
    page.on('pageerror',error=>issues.push(error.message));
    page.on('console',msg=>{if(msg.type()==='error') issues.push(msg.text())});
    fixtures(file);
    await q('options-open').click();
    for(const id of ['auto-vmaf','auto-preview','auto-audio','auto-ai','auto-mux']) await q(id).uncheck();
    await q('mix-speakers').uncheck();
    await q('options-close').click();
    await page.evaluate(()=>{
        const create=URL.createObjectURL, revoke=URL.revokeObjectURL;
        window.monitor={blobs:new Map(),played:[],revoked:new Set()};
        URL.createObjectURL=blob=>{
            const url=create(blob);
            if (['audio/wav','audio/mp4'].includes(blob.type)) monitor.blobs.set(url,blob);
            return url;
        };
        URL.revokeObjectURL=url=>{monitor.revoked.add(url);revoke(url)};
        window.Audio=class extends Audio {
            play(){
                monitor.played.push({element:this,url:this.src,cue:this.currentTime});
                return super.play();
            }
        };
    });

    let stage='';
    const count=()=>page.evaluate(()=>monitor.played.length);
    const pressed=id=>q(id).getAttribute('aria-pressed');
    const select=(side,pid)=>q('ts-listen-'+side).selectOption(String(pid));
    const clock=text=>{const [minutes,seconds]=text.split(':');return Number(minutes)*60+Number(seconds)};
    async function open(side,name) {
        stage='Load '+name+' on '+side;
        await q('ts-scan-'+side).setInputFiles(file(name));
        await page.waitForFunction(({side,name})=>{
            const deck=document.getElementById('name-'+side);
            return deck.textContent.includes(name) && deck.title.startsWith('Program ') &&
                !document.getElementById('play-'+side).disabled;
        },{side,name},{timeout:15000});
    }
    async function play(key) {
        stage='Play '+key;
        const start=Number(await q('timeline').inputValue());
        await q(key).click();
        await page.waitForFunction(({key,start})=>document.getElementById(key).getAttribute('aria-pressed')==='true' &&
            +document.querySelector('#timeline').value>start,{key,start},{timeout:20000});
    }
    async function stopped(index,revoke=false) {
        await page.waitForFunction(({index,revoke})=>{
            const {element,url}=monitor.played[index];
            return element.paused && !element.hasAttribute('src') && (!revoke || monitor.revoked.has(url));
        },{index,revoke});
    }
    async function silenceExcept(...indices) {
        const active=await page.evaluate(()=>[...new Set(monitor.played.map(entry=>entry.element))]
            .filter(a=>!a.paused && !a.ended).map(a=>monitor.played.findIndex(entry=>entry.element===a)));
        assert.deepEqual(active,indices.sort((a,b)=>a-b),'Unexpected active speaker');
    }
    async function hear(index,side,pid,codec,hz,volume) {
        stage='Listen '+side+' · '+codec+' PID '+pid;
        await page.waitForFunction(i=>{
            const entry=monitor.played[i], a=entry?.element;
            return a && !a.paused && !a.seeking && a.readyState>=2 && a.currentTime>Math.max(.15,entry.cue+.08);
        },index,{timeout:14000});
        const observed=await page.evaluate(({index,side})=>{
            const {element,url,cue}=monitor.played[index];
            return {url,cue,src:element.currentSrc,time:element.currentTime,volume:element.volume,muted:element.muted,
                picture:document.getElementById('counter-'+side).textContent};
        },{index,side});
        assert.equal(observed.src,observed.url);
        assert.equal(observed.muted,false);
        assert.equal(observed.volume,volume);
        assert(Math.abs(observed.time-clock(observed.picture))<.25,JSON.stringify(observed));
        const note=await q('speaker-note').textContent();
        assert(note.includes('Source '+side.toUpperCase()) && note.includes(codec+' ·') && note.includes('PID '+pid),note);
        if (codec===surroundLabel) assert(note.includes('Program 101 ·'),note);
        const {type,data}=await page.evaluate(url=>new Promise((resolve,reject)=>{
            const blob=monitor.blobs.get(url), reader=new FileReader();
            reader.onload=()=>resolve({type:blob.type,data:reader.result.split(',')[1]});
            reader.onerror=()=>reject(reader.error);
            reader.readAsDataURL(blob);
        }),observed.url);
        assert.equal(type,codec==='AAC'?'audio/mp4':'audio/wav');
        const bytes=Buffer.from(data,'base64');
        if (codec===surroundLabel) verifyDownmix(bytes);
        else {
            const path=file('speaker-'+index);
            writeFileSync(path,bytes);
            verifyTone(path,hz);
        }
        return observed;
    }
    async function enable(side,pid,codec,hz,volume=.4) {
        const index=await count();
        await q('sound-'+side).click();
        await hear(index,side,pid,codec,hz,volume);
        return index;
    }
    async function switchPID(side,old,pid,codec,hz,volume=.4) {
        stage='Switch '+side+' to '+codec+' PID '+pid;
        const index=await count();
        await select(side,pid);
        await stopped(old,true);
        await hear(index,side,pid,codec,hz,volume);
        assert.equal(await pressed('sound-'+side),'true');
        assert.equal(await count(),index+1,'Changing one PID started another speaker');
        return index;
    }

    try {
        await open('a','mixed.ts');
        await select('a',257);
        await play('play-a');
        await q('loop').click();
        await q('speaker-level').fill('40');
        await silenceExcept();
        let a=await enable('a',257,'MPEG-1 audio',440);
        a=await switchPID('a',a,258,'AC-3',880);
        await silenceExcept(a);

        stage='Seek and resume deck A';
        const resumed=await count();
        await q('timeline').evaluate(input=>{
            input.value=String(Math.floor(+input.max*.55));
            input.dispatchEvent(new Event('input',{bubbles:true}));
        });
        await stopped(a);
        assert.equal(await pressed('play-a'),'false');
        assert.equal(await pressed('sound-a'),'true');
        const parked=clock(await q('counter-a').textContent());
        await play('play-a');
        const seek=await hear(resumed,'a',258,'AC-3',880,.4);
        assert(Math.abs(seek.cue-parked)<.25,JSON.stringify({seek,parked}));

        await open('a','replacement.ts');
        await stopped(resumed,true);
        assert.equal(await pressed('sound-a'),'false');
        await play('play-a');
        a=await enable('a',257,'MPEG-1 audio',880);
        await open('b','surround.ts');
        await stopped(a,true);
        await play('play-b');
        let b=await enable('b',257,surroundLabel);
        await silenceExcept(b);
        stage='Mute and resume stereo monitoring';
        await q('sound-b').click();
        await stopped(b);
        await silenceExcept();
        assert(!(await q('speaker-note').textContent()).includes(surroundLabel));
        b=await enable('b',257,surroundLabel);
        assert(await page.evaluate(i=>monitor.played[i].url===monitor.played[i-1].url,b),'Cached preview was not reused');
        await q('play-b').click();
        await stopped(b);
        await silenceExcept();

        for (const name of ['unsupported.ts','damaged-audio.ts']) {
            await open('b',name);
            await play('play-b');
            stage='Reject '+name+' on deck B';
            const before=await count();
            await q('sound-b').click();
            await q('speaker-note').filter({hasText:/Picture only.*(Could not open|could not be decoded)/}).waitFor({timeout:14000});
            assert.equal(await count(),before,name+' started playback');
            await silenceExcept();
        }

        await open('a','mixed.ts');
        await open('b','aac.ts');
        await select('a',258);
        await select('b',257);
        await play('watch');
        await q('speed').selectOption('0.5');
        b=await enable('b',257,'AAC',660);
        stage='Enable mixing while deck B is playing';
        await q('options-open').click();
        await q('mix-speakers').check();
        await q('options-close').click();
        a=await enable('a',258,'AC-3',880,.2);
        await silenceExcept(a,b);
        a=await switchPID('a',a,257,'MPEG-1 audio',440,.2);
        await silenceExcept(a,b);
        b=await switchPID('b',b,258,'AAC',1100,.2);
        await silenceExcept(a,b);
        await q('sound-a').click();
        await stopped(a);
        await silenceExcept(b);
        assert.equal(await page.evaluate(i=>monitor.played[i].element.volume,b),.4);
        await q('options-open').click();
        await q('mix-speakers').uncheck();
        await q('options-close').click();
        await q('sound-b').click();
        await stopped(b);
        await silenceExcept();
        console.log('PASS MP2, AC-3 and AAC speakers, 5.1 downmix, audio refusals, PID switches, seek and mixing');
    } catch(error) {
        const state=await page.evaluate(()=>({
            labels:Object.fromEntries(['status','help','ts-ready-a','ts-ready-b','speaker-note',
                'counter-a','counter-b'].map(id=>[id,document.getElementById(id)?.textContent])),
            speakers:monitor.played.slice(-4).map(({element:a,cue})=>({
                cue,time:a.currentTime,paused:a.paused,ready:a.readyState,error:a.error?.message
            }))
        }));
        throw Error(stage+' · '+JSON.stringify({state,issues:issues.slice(-8)}),{cause:error});
    }
},'empty');
