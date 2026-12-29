// Generated clips only. Stop at decoder refusal, before scoring.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {readFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    function webm(codec,args) {
        const path=fixture(codec+'.webm');
        execFileSync('ffmpeg',['-nostdin','-v','error','-n','-f','lavfi',
            '-i','testsrc2=size=320x180:rate=25:duration=0.2','-an','-pix_fmt','yuv420p',
            '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
            '-c:v',codec,...args,'-metadata','title=V_AV1',path],{stdio:'pipe',timeout:30000});
        return readFileSync(path);
    }
    const av1=webm('libsvtav1',['-preset','10']), vp9=webm('libvpx-vp9',['-threads','1']);
    const unknown=Buffer.from(av1), pos=unknown.indexOf(Buffer.from([0x86,0x85,...Buffer.from('V_AV1')]));
    assert(pos>0);
    unknown.write('V_XYZ',pos+2);
    assert(unknown.includes('V_AV1')); // A title is not a codec declaration.
    const errors=await page.evaluate(async clips=>{
        const {scoreBrowser}=await import('./quick-score.js');
        const [av1,vp9,unknown]=clips.map(data=>new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'clip.bin'));
        const errors=[];
        for (const pair of [[av1,vp9],[vp9,av1],[unknown,av1]]) {
            try {
                await scoreBrowser(pair,new AbortController().signal,()=>{},{
                    assume709:true, // Only for these generated limited BT.709 inputs.
                    match(){throw Error('Expected a decoder refusal');}
                });
            } catch(e) { errors.push(e.message); }
        }
        return errors;
    },[av1,vp9,unknown].map(bytes=>bytes.toString('base64')));
    assert.match(errors[0],/^Deck A · .*AV1 in WebM.*H\.264 MP4/);
    assert.match(errors[1],/^Deck B · .*AV1 in WebM.*H\.264 MP4/);
    assert.equal(errors[2],'Deck A · The local decoder does not support this codec or pixel format.');
    const q=id=>page.locator('#'+id);
    await page.setViewportSize({width:320,height:750});
    await q('options-open').click();
    for (const id of ['auto-preview','auto-audio','auto-vmaf']) await q(id).uncheck();
    await q('options-close').click();
    await q('a').setInputFiles(fixture('libsvtav1.webm'));
    await q('b').setInputFiles(fixture('libvpx-vp9.webm'));
    await q('tab-vmaf').click();
    await q('vmaf-inspect').click();
    await q('vmaf-run').click();
    await page.locator('#vmaf-feedback[data-state=error]').waitFor();
    assert.equal(await q('vmaf-state').textContent(),'VMAF stopped. '+errors[0]);
    assert.equal(await q('vmaf-state').getAttribute('role'),'status');
    for (const id of ['vmaf-view','vmaf-feedback','vmaf-state'])
        assert(await q(id).evaluate(el=>el.clientWidth>0 && el.scrollWidth<=el.clientWidth+1),id);
    console.log(errors);
},'empty');
