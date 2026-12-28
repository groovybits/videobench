// SPDX-License-Identifier: LGPL-2.1-or-later
// Isolate the delivery form. Generated draft objects only, no media or server.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const bench = fs.readFileSync(path.resolve(__dirname,'../../lab/videobench/bench.js'),'utf8');
function section(start,end,from=0) {
    const a=bench.indexOf(start,from), b=bench.indexOf(end,a);
    assert(a>=0 && b>a, start);
    return bench.slice(a,b);
}
const editor = section('function validSize(', 'function samePixels(') +
    section('function mountBroadcastEncoder(', '// Settings export is separate');
const helpers = section("const node=(tag,cls='',text='')=>","const source=button('');",bench.indexOf('function mountEncoderEditor('));
const args = section('function deliveryArgs(', '// END DELIVERY ARGS');
const review = section('function deliveryToBReason(', '// Separate terminal step');

async function test() {
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--disable-component-update','--no-first-run']});
    try {
        const page=await browser.newPage({offline:true});
        const errors=[], resets=[];
        page.on('pageerror',err=>errors.push(err.message));
        await page.addScriptTag({content:`
            ${args}
            ${review}
            ${editor}
            ${helpers}
            const files={},savedB=null, localFiles={a:{}}, recordings={}, fromURL={}, isTransportPreview=()=>false;
            const deckFormat={video:()=>null}, desktop={postMessage:async()=>({
                encoders:['libx264','libx265','aac','prores_ks','pcm_s16le'],muxers:['hls','mpegts','mp4','mov','mxf'],
                pixelFormats:{libx264:['yuv420p'],libx265:['yuv420p10le'],prores_ks:['yuv422p10le','yuv444p10le']}
            })};
            const container=node('div'), output=node('div'), done=node('div'), guideTarget=node('p');
            document.body.append(container,output,done,guideTarget);
            window.calls=[];
            window.form=mountBroadcastEncoder({node,button,field,select,number,container,output,done,guideTarget,
                getSource:()=>true,run:async settings=>calls.push(settings),showPlan:()=>{},checkPlan:()=>null,
                refresh:()=>form.sync()});
            const byID=id=>document.getElementById(id);
            window.change=(id,value)=>{
                const input=byID(id);
                input.value=value;
                input.dispatchEvent(new Event('input',{bubbles:true}));
            };
        `});
        await page.evaluate(()=>form.checkMac());
        // Check the generated presets before a job starts. A playable review
        // copy alone gives no assurance about data or caption services.
        for (const preset of [1,2,15,0]) {
            const coverage=await page.evaluate(index=>{
                const select=byID('delivery-preset');
                select.selectedIndex=index;
                select.dispatchEvent(new Event('change'));
                const note=byID('delivery-service-scope');
                return {message:note?.innerText||'',visible:!!note?.getClientRects().length,
                    described:['delivery-to-b','delivery-file-b','delivery-render','delivery-copy-command','delivery-save-command']
                        .every(id=>byID(id).getAttribute('aria-describedby')?.split(' ').includes('delivery-service-scope')),
                    invokes:calls.length};
            },preset);
            assert.equal(coverage.invokes,0);
            assert.equal(coverage.visible,preset!==0,'Delivery scope on preset '+preset);
            if (preset) {
                assert.match(coverage.message,/SCTE-35/);
                assert.match(coverage.message,/teletext/);
                assert.match(coverage.message,/embedded captions/);
                assert(coverage.described);
            } else assert.equal(coverage.described,false);
        }
        console.log('PASS delivery coverage for TS, HLS with TS or fMP4, and reset to MP4');
        for (const [format,preset,hz,limit] of [['hls',2,44100,264],['ts',15,48000,288]]) {
            const valid=await page.evaluate(({format,preset,hz})=>{
                const select=byID('delivery-preset');
                select.selectedIndex=preset;
                select.dispatchEvent(new Event('change'));
                const fields={size:'custom',width:1024,height:576,bitrate:7250,gop:48,trimStart:'1.125',
                    trimLength:'6.25',scaler:'bicubic',color:'bt709',channels:1,audioHz:hz,audioRate:192,
                    ...(format==='hls'?{segment:4}:{service:41,videoPid:510,audioPid:511,transportId:7,
                      networkId:101,tableVersion:12,pmtPid:520,pcrPeriod:20,patPeriod:70,sdtPeriod:250,muxrate:10000})};
                for (const [key,value] of Object.entries(fields)) change('out-'+key,value);
                return form.snapshot();
            },{format,preset,hz});
            assert.equal(valid.values.container,format);
            const saved=structuredClone(valid);
            saved.values.audioRate='320';
            const state=await page.evaluate(draft=>{
                form.reset();
                const note=form.restore(draft);
                form.open({container:'mp4'});
                const fields=Object.fromEntries(Object.keys(draft.values).map(key=>[key,key==='size'?
                    byID('out-width').value+'x'+byID('out-height').value:byID('out-'+key).value]));
                const ids=['delivery-render','delivery-to-b','delivery-copy-command','delivery-save-command','delivery-command'];
                const blocked=ids.every(id=>byID(id).disabled);
                byID('delivery-render').click();
                byID('delivery-to-b').click();
                return {note,fields,blocked,command:byID('delivery-command').value,invoked:calls.length,
                    editable:byID('delivery-sound').open,remembered:!!form.snapshot(),
                    flagged:byID('out-audioRate').getAttribute('aria-invalid'),
                    preset:byID('delivery-preset').selectedIndex,error:byID('delivery-check').textContent};
            },saved);
            console.log(format,state.note,'restored',state.fields.container,state.fields.audioRate,'kb/s');
            if (state.fields.container!==format) {
                resets.push({format,actual:state.fields.container,rate:state.fields.audioRate});
                continue;
            }
            assert.deepEqual(state.fields,saved.values);
            assert.equal(state.preset,preset);
            assert(state.blocked && state.editable && !state.remembered);
            assert.equal(state.flagged,'true');
            assert.equal(state.invoked,0);
            assert.equal(state.command,'');
            assert(state.error.includes(limit+' kb/s') && state.note.includes(limit+' kb/s'));
            const corrected=await page.evaluate(limit=>{
                change('out-audioRate',limit+1);
                if (!byID('delivery-render').disabled || byID('delivery-command').value) throw Error('Still above limit');
                change('out-audioRate',limit);
                return {draft:form.snapshot(),command:byID('delivery-command').value,
                    ready:!byID('delivery-render').disabled && !byID('delivery-to-b').disabled &&
                        !byID('out-audioRate').hasAttribute('aria-invalid')};
            },limit);
            const expected=structuredClone(saved);
            expected.values.audioRate=String(limit);
            assert.deepEqual(corrected.draft,expected);
            assert(corrected.ready && corrected.command.includes('-b:a '+limit+'k'));
            const restored=await page.evaluate(draft=>{form.reset(); form.restore(draft); return form.snapshot();},expected);
            assert.deepEqual(restored,expected);
            // 7550 kb/s fits the corrected 7250 + 288 but cannot carry 7250 + 320.
            const invalid=[{audioRate:'513'},{audioRate:'320x'},{extra:'1'},{gop:'1'},{width:'1024'},
                ...(format==='ts'?[{videoPid:'511'},{muxrate:'7550'}]:[{segment:'31'},{service:'41'}])];
            for (const patch of invalid) {
                const draft=structuredClone(saved);
                Object.assign(draft.values,patch);
                const result=await page.evaluate(draft=>form.restore(draft),draft);
                assert.match(result,/could not be restored/,JSON.stringify(patch));
            }
            const missing=structuredClone(saved);
            delete missing.values.gop;
            assert.match(await page.evaluate(draft=>form.restore(draft),missing),/could not be restored/);
            console.log('PASS',format,Object.keys(saved.values).length,'fields, blocked, corrected, reopened, 8 invalid rejected');
        }
        for (const preset of [6,7]) {
            const original=await page.evaluate(preset=>{
                const menu=byID('delivery-preset');
                menu.selectedIndex=preset;
                menu.dispatchEvent(new Event('change'));
                change('out-trimStart','0.25');
                return form.snapshot();
            },preset);
            const draft=structuredClone(original);
            draft.values.range='full';
            const report=await page.evaluate(draft=>{
                form.reset();
                const note=form.restore(draft);
                form.open({container:'mp4'});
                const range=byID('out-range');
                const full=[...range.options].find(option=>option.value==='full');
                const blocked=range.value==='full' && full.disabled && range.getAttribute('aria-invalid')==='true' &&
                    byID('delivery-picture').open && !form.snapshot() && !byID('delivery-command').value &&
                    byID('delivery-render').disabled && byID('delivery-to-b').disabled;
                change('out-range','limited');
                const fixed=form.snapshot();
                const ready=!byID('delivery-render').disabled && !range.hasAttribute('aria-invalid') &&
                    byID('delivery-command').value.includes('-color_range tv');
                change('out-container','mxf');
                return {note,blocked,fixed,ready,enabled:!full.disabled};
            },draft);
            assert.match(report.note,/ProRes.*MOV.*[Ll]imited/);
            assert(report.blocked && report.ready && report.enabled);
            original.values.range='limited';
            assert.deepEqual(report.fixed,original);
            console.log('PASS ProRes',original.values.profile,'MOV blocks full range, correction preserved fields, MXF re-enables Full');
        }
        assert.deepEqual(errors,[]);
        assert.deepEqual(resets,[],'Archived delivery settings reset');
        console.log('PASS isolated delivery editor in Chrome',browser.version());
    } finally { await browser.close(); }
}
test().catch(error=>{console.error(error); process.exitCode=1;});
