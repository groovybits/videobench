// SPDX-License-Identifier: LGPL-2.1-or-later
// node tests/ui/ts-camera-preflight.cjs generated-fragmented.mp4 generated-complete.mp4
// Replay only generated MediaRecorder and complete AVC/AAC clips through
// the camera UI. Use the real encoder for the quick MP4 alternative.
// The TS writer is never needed or loaded for these preflight checks.
'use strict';
const assert=require('node:assert/strict');
const {advanced,quick}=require('./encoder-panels.cjs');
const {readFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const {join,resolve,sep}=require('node:path');
const {chromium,webkit}=require('playwright');
const root=resolve(__dirname,'../../lab'), origin='https://fixture.invalid';
const apple=process.env.VIDEOBENCH_WEBKIT==='1';
const fragmented=readFileSync(process.argv[2]),complete=readFileSync(process.argv[3]);
assert(fragmented.includes(Buffer.from('moof')) && !complete.includes(Buffer.from('moof')));
const preset='MPEG-TS · H.264 · 1080p · AAC';
// MediaRecorder can declare audio before video. Derive each clock from
// its actual stream and use the stream index for the packet lookup.
function tracks(streams) {
    assert.equal(streams.length,2);
    const byType=type=>streams.find(s=>s.codec_type===type);
    const v=byType('video'),a=byType('audio');
    assert.equal(v?.codec_name,'h264');
    assert.equal(a?.codec_name,'aac');
    return [v,a];
}
function probe(file) {
    const report=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file',
        '-show_entries','stream=index,codec_type,codec_name,time_base,start_pts:packet=stream_index,pts,data_hash',
        '-show_data_hash','sha256','-of','json',file],{timeout:10000}));
    const [v,a]=tracks(report.streams);
    const pts=s=>report.packets.filter(p=>p.stream_index===s.index);
    const hz=s=>{const [n,d]=s.time_base.split('/');return n/d;};
    const origin=v.start_pts*hz(v);
    return {video:pts(v).map(p=>Math.round((p.pts*hz(v)-origin)*1e6)),
        audio:pts(a).map(p=>[Math.round((p.pts*hz(a)-origin)/hz(a)),p.data_hash])};
}
// The original track ends include the final sample hold. For packet
// spacing use only actual adjacent timestamps, never that last hold.
function sourceFacts(file) {
    const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file',
        '-show_entries','stream=index,codec_type,codec_name,time_base,start_pts,duration_ts,color_range,color_transfer,color_space,color_primaries:packet=stream_index,pts',
        '-of','json',file],{timeout:10000}));
    const [v,a]=tracks(streams);
    const end=s=>{
        const [n,d]=s.time_base.split('/');
        return (s.start_pts+s.duration_ts)*n/d;
    };
    const pts=packets.filter(p=>p.stream_index===a.index).map(p=>p.pts);
    return {audioEndMs:Math.round(1000*(end(a)-end(v))),
        variable:new Set(pts.slice(1).map((t,i)=>t-pts[i])).size>1,
        fullSrgb:v.color_range==='pc' && v.color_transfer==='iec61966-2-1' &&
            v.color_space==='bt709' && v.color_primaries==='bt709'};
}
async function run(){
    const browser=apple?await webkit.launch({executablePath:process.env.WEBKIT_PATH}):
        await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--mute-audio',
            '--disable-background-networking','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND']});
    try {
        // WebKit offline emulation rejects even the intercepted document.
        // Serve only the fixture origin from disk and deny every other request.
        const p=await browser.newPage({offline:!apple,serviceWorkers:'block',isMobile:true,hasTouch:true,
            viewport:{width:390,height:844}});
        const q=id=>p.locator('#'+id),failures=[],downloads=[];
        p.setDefaultTimeout(9000);
        p.on('pageerror',e=>failures.push(e.message));
        p.on('download',d=>downloads.push(d.suggestedFilename()));
        let localReads=0;
        await p.context().route('**/*',r=>{
            const u=new URL(r.request().url());
            if(u.origin===origin && u.protocol==='blob:')return r.continue();
            const path=resolve(root,'.'+u.pathname);
            if(r.request().method()!=='GET'||u.origin!==origin || !path.startsWith(root+sep)){
                failures.push(u.pathname);
                return r.abort();
            }
            localReads++;
            if(u.pathname==='/videobench/index.html'){
                const body=readFileSync(path,'utf8').replace('</head>',
                    '<meta name="videobench-transport" content="e178b0de"></head>');
                return r.fulfill({body,contentType:'text/html; charset=utf-8'});
            }
            return r.fulfill({path});
        });
        await p.addInitScript(()=>{
            window.workerAttempts=[];
            window.Worker=class {
                constructor(url){workerAttempts.push(String(url));throw Error('Unexpected worker');}
            };
            const devices=Object.assign(new EventTarget(),{async getUserMedia(){
                const c=document.createElement('canvas');
                c.width=320;c.height=180;
                const stream=c.captureStream(24);
                const draw=setInterval(()=>{
                    if(!stream.active)clearInterval(draw);
                    else c.getContext('2d').fillRect(0,0,320,180);
                },40);
                return stream;
            }});
            Object.defineProperty(navigator,'mediaDevices',{value:devices});
            window.MediaRecorder=class {
                static isTypeSupported(type){return type.startsWith('video/mp4');}
                mimeType='video/mp4';
                start(){this.state='recording';}
                stop(){
                    this.state='inactive';
                    const bytes=Uint8Array.from(atob(window.take),c=>c.charCodeAt(0));
                    this.ondataavailable({data:new Blob([bytes],{type:this.mimeType})});
                    this.onstop();
                }
            };
        });
        await p.goto(origin+'/videobench/index.html');
        await q('options-open').click();
        for(const id of ['auto-preview','auto-vmaf','auto-audio','auto-mux','auto-ai']){
            await q(id).uncheck();
            await q(id).dispatchEvent('change');
            assert(!await q(id).isChecked());
        }
        await q('options-close').click();
        await q('b').setInputFiles({name:'Prior control.mp4',mimeType:'video/mp4',buffer:complete});
        await p.locator('#play-b:enabled').waitFor();
        async function record(bytes) {
            await p.evaluate(s=>{window.take=s;},bytes.toString('base64'));
            for(const id of ['tuner-a','camera-preview','camera-record','camera-stop','camera-load'])await q(id).click();
            await p.locator('#play-a:enabled').waitFor();
            await q('encoder-open').click();
            await advanced(p);
            await q('delivery-preset').selectOption({label:preset});
        }
        const facts=sourceFacts(process.argv[2]);
        async function held(){
            await q('delivery-b-help').filter({hasText:'This recording is fragmented.'}).waitFor();
            assert(await q('delivery-to-b').isDisabled());
            const details=await q('delivery-reopen').textContent();
            assert.equal(details.includes('full-range video with sRGB transfer'),facts.fullSrgb);
            assert.equal(details.includes('AAC packet spacing varies'),facts.variable);
            if(facts.audioEndMs) assert(details.includes(Math.abs(facts.audioEndMs)+' ms '+
                (facts.audioEndMs<0?'before':'after')+' the picture'),details);
            if(details) {
                assert(await q('delivery-reopen').isVisible());
                assert((await q('delivery-to-b').getAttribute('aria-describedby')).includes('delivery-reopen'));
            }
            assert.match(await q('delivery-b-help').textContent(),/BT.709 SDR/);
            console.log('Source details',details);
            assert((await q('delivery-to-b').getAttribute('aria-describedby')).includes('delivery-b-help'));
            assert(await q('delivery-fit-b').isHidden() && await q('delivery-adjust').isHidden());
            assert(!/Save TS|Copy AAC to PID|Switch to video only/.test(await q('encoder-view').innerText()));
            assert.equal(await q('name-b').textContent(),'Prior control.mp4');
            assert(await q('play-b').isEnabled() && await q('play-a').isEnabled());
            assert.deepEqual(await p.evaluate(()=>workerAttempts),[]);
            assert.deepEqual(downloads,[]);
        }
        await record(fragmented);
        await held();
        const original=await q('name-a').textContent();
        assert.match(original,/^camera-\d+\.mp4$/);
        if(process.env.EVID)await q('encoder-view').screenshot({path:join(process.env.EVID,'blocked.png')});
        await q('out-audio').evaluate(el=>{
            el.value='none';
            el.dispatchEvent(new Event('change',{bubbles:true}));
        });
        assert.equal(await q('out-audio').inputValue(),'none');
        await held();
        await q('delivery-preset').selectOption({label:'QuickTime MOV · H.264 · Source'});
        await q('delivery-b-help').filter({hasText:'recorded AAC is compatible'}).waitFor();
        await p.locator('#delivery-to-b:enabled').waitFor();
        assert.equal(await q('name-a').textContent(),original);
        console.log('PASS',browser.version(),'fragmented take blocked before TS with or without audio, decks intact, MOV available');
        await quick(p);
        await q('encoder-run').click();
        await q('encoder-stop').waitFor({state:'hidden',timeout:30000});
        assert.match(await q('encoder-status').innerText(),/Copy ready in B/);
        const [copy]=await Promise.all([p.waitForEvent('download'),
            q('encoder-editor').getByRole('button',{name:'Save MP4',exact:true}).click()]);
        const source=probe(process.argv[2]), output=probe(await copy.path());
        assert.deepEqual(output,source);
        assert.equal(await q('name-a').textContent(),original);
        if(process.env.EVID)await copy.saveAs(join(process.env.EVID,'quick.mp4'));
        console.log('PASS quick MP4',source.video.length,'picture times,',source.audio.length,'AAC payloads and picture-relative sample times');
        await q('encoder-close').click();
        // Simulate a recorder that delivers a finished, non-fragmented MP4.
        await record(complete);
        await p.locator('#delivery-to-b:enabled').waitFor();
        assert.match(await q('delivery-b-help').innerText(),/Program 101.*Copy AAC to PID 257/);
        assert.doesNotMatch(await q('delivery-reopen').textContent(),/sRGB transfer|packet spacing|audio track ends/);
        // A 4:3 control still needs the framing explanation after the old
        // recording's audio warning clears. A 16:9 control needs neither.
        const {streams:[picture]}=JSON.parse(execFileSync('ffprobe',['-v','error','-protocol_whitelist','file',
            '-select_streams','v:0','-show_entries','stream=width,height','-of','json',process.argv[3]]));
        const ratio=picture.width*9/(picture.height*16);
        const bars=Math.abs(ratio-1)>.015;
        const hint=await q('delivery-reopen').textContent();
        if(bars) assert.match(hint,ratio<1?/black bars on the sides/:/black bars above and below/);
        else assert.doesNotMatch(hint,/black bars/);
        assert.equal((await q('delivery-to-b').getAttribute('aria-describedby')).includes('delivery-reopen'),bars);
        assert.equal(downloads.length,1);
        assert.deepEqual(await p.evaluate(()=>workerAttempts),[]);
        assert.deepEqual(failures,[]);
        console.log('PASS complete recording replaces the blocked source and passes TS preflight. No workers or TS writes.',localReads,'local reads.');
    } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
