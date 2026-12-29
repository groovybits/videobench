// Source playback only. Check the routed media elements, not hardware sound.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');

const tones={a:440,b:880,next:660};
function makeSource(path,hz) {
    execFileSync('ffmpeg',['-nostdin','-v','error','-n',
        '-f','lavfi','-i','testsrc2=size=160x96:rate=24:duration=12',
        '-f','lavfi','-i','sine=frequency='+hz+':sample_rate=48000:duration=12',
        '-c:v','libx264','-threads','1','-preset','ultrafast','-g','24','-c:a','aac',path]);
    // Independently decode a half second clear of the edit boundary.
    const pcm=execFileSync('ffmpeg',['-nostdin','-v','error','-i',path,
        '-map','0:a:0','-ss','0.25','-t','0.5','-ar','48000','-ac','1','-f','s16le','pipe:1']);
    assert.equal(pcm.length,48000);
    let crossings=0;
    for(let i=2;i<pcm.length;i+=2)if(pcm.readInt16LE(i-2)<=0 && pcm.readInt16LE(i)>0)crossings++;
    assert(Math.abs(crossings*2-hz)<=2,'unexpected source tone '+crossings*2);
    return readFileSync(path);
}

require('./local-player.cjs')(async(p,file)=>{
    const q=id=>p.locator('#'+id), click=id=>q(id).click();
    const videos=p.locator('#originals video');
    const files={};
    const auto=['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai'];
    const name=s=>file(s+'.mp4');
    for(const [side,hz] of Object.entries(tones))files[side]=makeSource(name(side),hz);
    await p.setViewportSize({width:390,height:844});
    await click('options-open');
    for(const id of auto)await q(id).uncheck();
    assert(!await q('mix-speakers').isChecked());
    await click('options-close');
    // Associate the actual video URLs with their local bytes without fetching
    // anything, changing the media, or altering the page's connection policy.
    await p.evaluate(()=>{
        const create=URL.createObjectURL.bind(URL), blobs=new Map();
        URL.createObjectURL=blob=>{
            const url=create(blob);
            blobs.set(url,blob);
            return url;
        };
        window.movieBytes=v=>new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onerror=()=>reject(reader.error);
            reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.readAsDataURL(blobs.get(v.currentSrc));
        });
    });
    const open=async second=>{
        await click('watch');
        await p.waitForFunction(()=>{
            const nodes=[...document.querySelectorAll('#originals video')];
            return nodes.length===2 && nodes.every(v=>v.readyState>=2&&!v.paused&&v.currentTime>0);
        });
        for(const [i,id] of ['a',second].entries()){
            const bytes=await videos.nth(i).evaluate(v=>window.movieBytes(v));
            assert(Buffer.from(bytes,'base64').equals(files[id]),'wrong source on '+i);
        }
    };
    let level=.65;
    const route=async (on,playing=true)=>{
        const state=await videos.evaluateAll(vs=>vs.map(v=>({muted:v.muted,volume:v.volume,paused:v.paused})));
        assert.equal(state.length,2);
        for(const [i,id] of ['a','b'].entries()){
            const selected=on.includes(id);
            assert.equal(state[i].muted,!selected,'route '+id+' for "'+on+'"');
            assert.equal(state[i].paused,!playing,'playback '+id+' for "'+on+'"');
            if(selected)assert(Math.abs(state[i].volume-level/on.length)<.001,JSON.stringify(state));
            assert.equal(await q('sound-'+id).getAttribute('aria-pressed'),String(selected));
        }
        assert.equal(await q('play').getAttribute('aria-pressed'),String(playing));
    };
    const mix=async enabled=>{
        await click('options-open');
        await q('mix-speakers').setChecked(enabled);
        await click('options-close');
        assert.equal(await p.locator('.soundkeys button').count(),2);
    };
    const scrub=async ms=>{
        await q('timeline').evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event('input'));},ms);
        await p.waitForFunction(t=>[...document.querySelectorAll('#originals video')].every(v=>
            !v.seeking && Math.abs(v.currentTime-t/1000)<.1),ms);
    };
    for(const side of ['a','b'])await q(side).setInputFiles(name(side));
    await open('b');
    assert.deepEqual(await p.locator('.soundkeys button').evaluateAll(keys=>keys.map(k=>k.id)),['sound-a','sound-b']);
    await route('');
    await click('sound-a');await route('a');
    await click('sound-b');await route('b');
    await click('sound-b');await route('');
    await mix(true);
    await click('sound-b');await route('b');
    await click('sound-a');await route('ab');
    await q('speaker-level').evaluate(el=>{el.value=42;el.dispatchEvent(new Event('input'));});
    level=.42;
    await route('ab');
    for(const view of ['a','b','wipe']){
        await click('mode-'+view);
        assert.equal(await q('mode-'+view).getAttribute('aria-pressed'),'true');
        await route('ab');
    }
    await click('sound-a');await route('b');
    await click('sound-a');await route('ab');
    await click('sound-b');await route('a');
    await click('sound-a');await route('');
    await click('sound-a');await click('sound-b');await route('ab');
    await click('sound-a');await route('b');
    await click('sound-b');await route('');
    await click('sound-a');await click('sound-b');
    await mix(false);await route('');
    await click('sound-a');await click('sound-b');await route('b');
    await click('sound-b');await route('');
    await mix(true);
    await click('sound-a');await click('sound-b');
    await click('play');await route('ab',false);
    await scrub(4000);await route('ab',false);
    await click('play');
    await p.waitForFunction(()=>[...document.querySelectorAll('#originals video')].every(v=>v.currentTime>4.15));
    await route('ab');
    await click('play');await scrub(11400);await click('play');
    await p.waitForFunction(()=>document.getElementById('play').getAttribute('aria-pressed')==='false');
    await route('ab',false);
    await click('play');
    await p.waitForFunction(()=>[...document.querySelectorAll('#originals video')].every(v=>v.currentTime>.1&&v.currentTime<3));
    await route('ab');
    const old=await videos.elementHandles();
    await q('b').setInputFiles(name('next'));
    assert.equal(await videos.count(),0);
    await open('next');
    await route('');
    await click('sound-b');await route('b');
    await p.waitForFunction(()=>document.querySelector('#originals video').currentTime>.65);
    for(const v of old)assert(await v.evaluate(n=>!n.isConnected&&n.paused&&!n.hasAttribute('src')));
    for(const id of auto)assert(!await q(id).isChecked());
    assert(await q('results').isHidden());
    // Reproduce a media backend with a read-only device volume, preserving
    // the real mute flags and Play controls.
    await videos.evaluateAll(vs=>vs.forEach(v=>{
        let level=1;
        Object.defineProperty(v,'volume',{get:()=>level,set:value=>{
            level=value;
            setTimeout(()=>{level=1},30);
        }});
    }));
    await click('sound-b');
    await q('speaker-level').waitFor({state:'hidden'});
    assert(!await p.locator('.speaker-percent').isVisible());
    assert(await p.locator('.device-volume').isVisible());
    assert((await videos.evaluateAll(vs=>vs.every(v=>v.muted))));
    await click('play');
    assert.match(await q('status').textContent(),/^Paused both decks/);
    await click('play');
    assert.match(await q('status').textContent(),/^Playing both decks/);
    console.log('PASS 440/880 Hz local A/B, exclusive, half-gain mix, level, views, pause, seek, end, replay, muted replacement with 660 Hz');
},'empty');
