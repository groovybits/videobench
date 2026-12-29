// SPDX-License-Identifier: LGPL-2.1-or-later
// Run the advanced delivery form on a blank offline page. No media or encoder jobs.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const read=name=>fs.readFileSync(path.resolve(__dirname,'../../lab/videobench',name),'utf8');
const bench=read('bench.js');
function slice(start,end,from=0) {
    const a=bench.indexOf(start,from),b=bench.indexOf(end,a);
    assert(a>=0 && b>a,start);
    return bench.slice(a,b);
}
const editor=slice('function validSize(', 'function samePixels(') +
    slice('function mountBroadcastEncoder(', '// Settings export is separate');
const helpers=slice("const node=(tag,cls='',text='')=>","const source=button('');",bench.indexOf('function mountEncoderEditor('));
const args=slice('function deliveryArgs(', '// END DELIVERY ARGS');
const quick=slice('function deliveryQuickCopy(', '// The Mac saves the delivery');
const review=slice('function deliveryToBReason(', 'function unpack(');

async function check(browser,mac,width) {
    const page=await browser.newPage({offline:true,viewport:{width,height:820}});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.setContent('<main id="encoder-view"><section id="delivery-panel"></section><div id="out"></div></main>');
    await page.addStyleTag({content:read('console.css')});
    await page.addScriptTag({content:`
        ${args}
        ${quick}
        ${review}
        ${editor}
        ${helpers}
        const files={},savedB=null,localFiles={a:{}},fromURL={},recordings={},isTransportPreview=()=>false,deviceTakes=new WeakSet();
        const deckFormat={video:()=>null},desktop=${mac}?{postMessage:async()=>({
            encoders:['libx264','libx265','prores_ks','aac','pcm_s16le','libvpx-vp9','libopus'],
            muxers:['mov','mp4','mpegts','hls','mxf','webm'],
            pixelFormats:{'libvpx-vp9':['yuv420p'],libx264:['yuv420p'],libx265:['yuv420p','yuv420p10le'],prores_ks:['yuv422p10le','yuv444p10le']}
        })}:null;
        const q=id=>document.getElementById(id);
        const form=mountBroadcastEncoder({node,button,field,select,number,container:q('delivery-panel'),output:q('out'),
            getSource:()=>true,done:node('p'),guideTarget:node('p'),showPlan:()=>{},checkPlan:()=>null,
            run:()=>{throw Error('Unexpected job')},refresh:()=>form.sync()});
        window.readPlan=({preset,edit={}})=>{
            if (preset!==undefined) {
                const menu=q('delivery-preset');
                menu.selectedIndex=preset;
                menu.dispatchEvent(new Event('change'));
            }
            for(const [key,value] of Object.entries(edit)) {
                const input=q(key==='command'?'delivery-command':'out-'+key);
                input.value=value;
                input.dispatchEvent(new Event('input',{bubbles:true}));
            }
            const route=document.querySelector('.delivery-route');
            // The ordinary browser MP4 route omits the second delivery hint.
            if (!desktop && preset===0) {
                if (!route.hidden || route.getClientRects().length) throw Error('Stale delivery hint after reset');
            } else if (!route.getClientRects().length || route.scrollWidth>route.clientWidth+1) throw Error('Route hidden or clipped');
            return {hint:route.innerText,command:q('delivery-command').value,help:q('delivery-b-help').textContent,
                blocked:q('delivery-to-b').disabled,folder:!q('delivery-render').hidden && !q('delivery-render').disabled,
                webmPicker:!q('delivery-import').hidden && q('delivery-output-file').accept.split(',').includes('.webm'),
                accessible:route.id && q('delivery-preset').getAttribute('aria-describedby').split(' ').includes(route.id)};
        };
    `});
    if (mac) await page.evaluate(()=>form.checkMac());
    const readState=state=>page.evaluate(state=>readPlan(state),state);
    const avc=await readState({preset:1});
    console.log(mac?'Mac controls':'Web controls',width,'AVC',avc.hint);
    assert.match(avc.command,/-hls_segment_type mpegts/);
    assert.match(avc.hint,/\.ts.*Load a URL.*fMP4.*MPEG-TS.*Scan B/);
    assert(avc.accessible);
    assert.equal(avc.blocked,!mac);
    if (mac) assert.match(avc.help,/MP4 review copy.*TS segments/);
    const hevc=await readState({preset:2});
    console.log('HEVC',hevc.hint);
    assert.match(hevc.command,/-hls_time 6.*-hls_segment_type fmp4/);
    assert.match(hevc.hint,/Load a URL.*one 1–4 s fMP4.*HTTPS.*CORS/);
    assert.match(hevc.hint,/init file.*HEVC support.*1080p.*20 MiB.*6 s/);
    if (mac) assert.match(hevc.help,/MP4 review copy.*fMP4 segments/);
    assert.match(hevc.hint,/3840×2160.*1920×1080/);
    const shorter=await readState({edit:{segment:2}});
    assert.match(shorter.hint,/3840×2160.*1920×1080/);
    assert.doesNotMatch(shorter.hint,/Try 2 s/);
    assert.doesNotMatch((await readState({edit:{size:'1920x1080'}})).hint,/exceeds/);
    assert.match((await readState({edit:{size:'custom',width:2160,height:3840}})).hint,/2160×3840.*1080×1920/);
    assert.doesNotMatch((await readState({edit:{size:'1080x1920'}})).hint,/exceeds/);
    assert.doesNotMatch((await readState({edit:{size:'source'}})).hint,/exceeds/);
    const short=await readState({edit:{segment:2,size:'1280x720'}});
    assert.match(short.command,/-hls_time 2/);
    assert.match(short.hint,/one 1–4 s fMP4/);
    assert.doesNotMatch(short.hint,/6 s/);
    assert.doesNotMatch((await readState({edit:{segment:4}})).hint,/Try 2 s/);
    assert.match((await readState({edit:{segment:5}})).hint,/5 s target.*Try 2 s/);
    const manual=await readState({edit:{pixel:'yuv420p',codec:'h264'}});
    assert.equal(manual.hint,avc.hint);
    const edited=await readState({edit:{command:'edited command'}});
    assert.match(edited.hint,/Restore command/);
    assert.doesNotMatch(edited.hint,/fMP4/);
    const invalid=await readState({edit:{segment:0}});
    assert(!invalid.command && invalid.blocked);
    assert.doesNotMatch(invalid.hint,/fMP4|Scan B/);
    const webm=await readState({preset:5});
    console.log('WebM',webm.hint,webm.help);
    assert.match(webm.command,/libvpx-vp9.*libopus.*output\.webm/);
    assert(webm.blocked && webm.accessible);
    assert.equal(webm.folder,mac);
    assert.equal(webm.webmPicker,!mac);
    if (mac) {
        assert.match(webm.help,/Encode to folder/);
        assert.doesNotMatch(webm.hint,/Encode to B/);
        assert.match(webm.hint,/Save to file & load B.*WebM statistics/);
        assert.match(webm.help,/Temporary playback copy unavailable/);
    } else assert.match(webm.hint,/FFmpeg.*output\.webm.*Load finished file into B.*playback/);
    const mxf=await readState({preset:8});
    console.log('MXF',mxf.hint);
    assert(mxf.blocked);
    if (mac) assert.match(mxf.hint,/Save to file & load B.*MXF statistics/);
    else assert.match(mxf.hint,/MXF.*H\.264 MP4.*B/);
    for (const preset of [6,7]) {
        const pro=await readState({preset});
        assert.match(pro.hint,/MOV.*[Ss]tream info.*ProRes/);
        console.log('ProRes',preset,pro.hint);
        assert.equal(pro.blocked,!mac);
    }
    const ts=await readState({preset:15});
    assert.match(ts.hint,/output\.ts.*Scan B.*PID/);
    console.log('MPEG-TS',ts.hint);
    const initial=await readState({preset:0});
    assert.doesNotMatch(initial.hint,/\.ts|fMP4|ProRes|MXF|WebM|\.webm/);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS preset, manual codec, segment, invalid setting, edited command and default reset');
}
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,
        args:['--disable-background-networking','--disable-component-update','--no-first-run']});
    try {
        console.log('Chrome',browser.version());
        await check(browser,true,1200);
        await check(browser,false,390);
    } finally {await browser.close();}
})().catch(error=>{console.error(error); process.exitCode=1;});
