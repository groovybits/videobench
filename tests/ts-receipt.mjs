// Run with node --test tests/ts-receipt.mjs. Synthetic counts test labels and math only.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

// Exercise the actual result text without a browser, media worker or exported test hooks.
function renderer(route) {
    const file=new URL('../lab/videobench/'+route+'/panel.mjs',import.meta.url);
    const code=readFileSync(file,'utf8');
    const helper=code.match(/function outputAverages\b[\s\S]*?\n}/)?.[0];
    const line=code.match(/details\.textContent\s*=\s*receipt\.videoPES\b[^;]+;/)?.[0];
    assert.ok(helper && line,'Missing TS receipt formatter in '+route);
    return runInNewContext(helper+`
        ({file,receipt,decision})=>{
            const s={decision},details={},size=n=>n+' bytes';
            ${line}
            return details.textContent;
        }`,{}, {filename:file.pathname});
}

function fixture() {
    const report={encoded:48,pictureTicks:3753.75,codedBytes:1001000,
        key:2,audioPackets:95,encoder:{bitrateMode:'variable'}};
    return {
        file:{size:1128000},
        receipt:{bytes:1128000,packets:6000,videoPES:48,report},
        decision:{frames:48,pictureTicks:3753.75,output:{bitrate:6000000}}
    };
}

for(const route of ['native-ts','file-ts']) {
    const render=renderer(route);
    test(route+' distinguishes requested video, encoded video and the whole file',()=>{
        const sample=fixture();
        // 48 pictures at 24000/1001 fps cover 2.002 s.
        const averages='Encoded H.264 avg 4.00 Mb/s · TS file avg 4.51 Mb/s over 2.002 s of video';
        assert.ok(render(sample).includes('Video target 6 Mb/s'));
        assert.ok(render(sample).endsWith(averages));
        sample.decision.output.bitrate=12000000;
        assert.ok(render(sample).includes('Video target 12 Mb/s'));
        assert.ok(render(sample).endsWith(averages));
        if(route==='native-ts') {
            sample.receipt.report.encoder.bitrateMode='constant';
            assert.ok(render(sample).includes('Constant requested · '+averages));
        }
    });
    test(route+' never substitutes the target for missing coded bytes',()=>{
        for(const bytes of [undefined,0,NaN,1128001]) {
            const sample=fixture();
            sample.receipt.report.codedBytes=bytes;
            assert.ok(render(sample).includes('Encoded H.264 avg unavailable · TS file avg 4.51 Mb/s'));
        }
    });
    test(route+' withholds averages for inconsistent lengths, counts or clocks',()=>{
        for(const invalidate of [
            s=>s.file.size--,s=>s.receipt.packets--,s=>s.receipt.videoPES--,
            s=>s.decision.frames++,s=>s.decision.pictureTicks=3003,
            s=>s.receipt.report.pictureTicks=s.decision.pictureTicks=0
        ]) {
            const sample=fixture();
            invalidate(sample);
            const text=render(sample);
            assert.ok(text.endsWith('Averages unavailable'));
            assert.doesNotMatch(text,/H\.264 avg|TS file avg|NaN|Infinity/);
        }
    });
}

test('custom video targets retain kb/s precision without changing either measured average',()=>{
    const render=renderer('native-ts');
    const sample=fixture();
    sample.decision.output.bitrate=7525000;
    const result=render(sample);
    assert.match(result,/Video target 7\.525 Mb\/s/);
    assert.match(result,/Encoded H\.264 avg 4\.00 Mb\/s · TS file avg 4\.51 Mb\/s/);
});

for(const writer of ['hd','rate']) {
    test(writer+' validates whole kb/s before reading the recording',async()=>{
        const {inspectInWorker}=await import('../lab/videobench/native-ts/'+writer+'/file-ts/source.mjs');
        const review=bitrate=>inspectInWorker(null,null,{software:true,bitrate,keySeconds:1});
        for(const bad of [null,'3000000',-1,2999000,2999999,12000001,12001000,7450123,7036000.5,NaN,Infinity])
            await assert.rejects(review(bad),/Review the video rate/);
        // A valid request still needs an actual local file and decoder.
        for(const valid of [3000000,3001000,5275000,6000000,7525000,9000000,11999000,12000000])
            await assert.rejects(review(valid),/Check the local file/);
    });
}
