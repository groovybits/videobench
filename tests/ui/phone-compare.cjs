// Generated pictures only. Also run with VIDEOBENCH_WEBKIT=1.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const run=require('./local-player.cjs');
run(async (p,fixture)=>{
    const ff=(...args)=>execFileSync('ffmpeg',['-v','error','-nostdin','-n','-filter_threads','1',...args]);
    const q=id=>p.locator('#'+id);
    const tags=['-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709'];
    const raw=fixture('source.mp4'), a=fixture('portrait.mov'), b=fixture('copy.mp4'), gap=fixture('missing.mp4');
    const frames=1185;
    ff('-f','lavfi','-i','testsrc2=size=320x180:rate=36','-frames:v',String(frames),
        '-vf','settb=1/600,setpts=16*N+floor(N/2)','-enc_time_base:v','filter','-fps_mode','passthrough',
        '-c:v','libx264','-threads','2','-crf','14',...tags,raw);
    ff('-display_rotation','-90','-i',raw,'-c:v','copy',a);
    for(const [out,opts] of [[b,[]],[gap,['-vf','select=not(eq(n\\,15))','-frames:v','47']]]) {
        ff('-i',a,...opts,'-c:v','libx264','-threads','2','-crf','20','-enc_time_base:v','demux',
            '-fps_mode','passthrough',...tags,out);
    }
    // Block presentation callbacks for the whole comparison. A fallback
    // must be explicit and must never silently invent missing pictures.
    await p.evaluate(()=>{HTMLVideoElement.prototype.requestVideoFrameCallback=undefined;});
    const compare=async(span='')=>{
        if(span) await q('span').evaluate((el,s)=>{el.value=s; el.dispatchEvent(new Event('input'));},span);
        await q('compare').click();
        await p.waitForFunction(()=>!document.getElementById('show-tapes').disabled,null,{timeout:75000});
        await q('tab-report').click();
        const msg=await q('sampling-note').textContent();
        console.log(await q('status').textContent(),msg);
        assert.match(msg,/Local file decode/);
        assert.doesNotMatch(msg,/missing from callbacks|seek preview|used browser playback/i);
        return Number(await q('count').textContent());
    };
    await q('a').setInputFiles(a);
    await q('b').setInputFiles(b);
    const good=await compare();
    for(const side of ['a','b']) assert.equal(await q('unpaired-'+side).textContent(),(frames-good)+' of '+frames+' unpaired');
    console.log('VFR portrait',good,'of',frames,'matched');
    assert.equal(good,frames);
    assert.doesNotMatch(await q('sampling-note').textContent(),/Unresolved|Untested/);
    assert(await q('gi-overview').isVisible());
    assert.match(await q('gi-facts').innerText(),/average file bitrate.*1185 pairs/);
    await q('tab-gsi').click();
    if(!await q('gi-review').evaluate(el=>el.open)) await p.locator('#gi-review summary').click();
    if (await q('apple-chat').isVisible()) await q('apple-chat').click();
    await q('gsi-question').fill('summarize the compression efficiency');
    await q('gsi-question').press('Enter');
    await q('gi-advice').filter({hasText:/kb.s and B .*kb.s/}).waitFor({timeout:5000});
    console.log(await q('gi-advice').textContent());
    assert.equal(await q('gsi-question').inputValue(),'');
    assert.match(await q('gi-read').textContent(),/Summarize/);
    await q('gi-read').click();
    assert.match(await q('gi-advice').textContent(),/File-decoded preview.*1185 pairs/);
    assert.match(await q('gi-status').textContent(),/No model/);
    await q('b').setInputFiles(gap);
    const kept=await compare('1.32');
    assert.equal(kept,47);
    assert.doesNotMatch(await q('gi-facts').innerText(),/1185|file bitrate/);
    assert.equal(await q('unpaired-a').textContent(),'1 of 48 unpaired');
    assert.equal(await q('unpaired-b').textContent(),'0 of 47 unpaired');
    assert.match(await q('gaps').textContent(),/A 16\b/);
    assert.match(await q('sampling-note').textContent(),/Unresolved in matching windows · A 1 · B 0/);
    assert.doesNotMatch(await q('sampling-note').textContent(),/Untested|dropped frame/);
    console.log('Real omission at A 16 preserved');
    // The short deck ends in the first 300-sample window. The remaining
    // reference pictures were decoded but never sent to the matcher.
    await q('span').evaluate(el=>{el.value=''; el.dispatchEvent(new Event('input'));});
    const early=await compare();
    assert(early>0 && early<=47);
    const coverage=await q('sampling-note').textContent();
    assert(coverage.includes('Unresolved in matching windows · A '+(300-early)+' · B '+(47-early)+'.'));
    assert.match(coverage,/Untested outside matching windows · A 885 · B 0/);
    await q('review-timeline').evaluate(el=>{el.value=el.max; el.dispatchEvent(new Event('input'));});
    assert.match(await q('details').textContent(),/Outside matching windows on A/);
    console.log('Untested tail distinguished from unresolved pictures');
    // A rotated HEVC HLG master with a single 8-bit HLG AVC rendition.
    const hdr=fixture('hdr.mov'), copy=fixture('upright.mp4');
    const hlg=['-color_range','tv','-colorspace','bt2020nc','-color_primaries','bt2020','-color_trc','arib-std-b67'];
    ff('-f','lavfi','-i','testsrc2=size=640x360:rate=30,format=yuv420p10le','-frames:v','42',
        '-vf','setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc',
        '-c:v','libx265','-tag:v','hvc1','-x265-params','pools=none:frame-threads=1:log-level=error',
        ...hlg,fixture('hlg.mp4'));
    ff('-display_rotation','-90','-i',fixture('hlg.mp4'),'-c:v','copy',hdr);
    ff('-i',hdr,'-vf','setparams=range=tv:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc','-pix_fmt','yuv420p','-c:v','libx264','-crf','15',...hlg,copy);
    await q('a').setInputFiles(hdr);
    await q('b').setInputFiles(copy);
    for(const side of ['a','b']) await q('start-'+side).evaluate(el=>{el.value='0.2'; el.dispatchEvent(new Event('input'));});
    assert.equal(await compare('1'),30);
    assert.match(await q('sampling-note').textContent(),/HLG signal preview.*A 0.200 s.*B 0.200 s/);
    console.log('HLG nonzero starts matched');
},'empty');
