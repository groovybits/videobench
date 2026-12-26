// SPDX-License-Identifier: LGPL-2.1-or-later
// Optional local WebKit check. Inject a synthetic stream into the real
// recorder. No camera, microphone, site, or personal files are involved.
const {webkit}=require('playwright');
const assert=require('node:assert/strict');
const {readFileSync,writeFileSync}=require('node:fs');
const {execFileSync}=require('node:child_process');
const {join}=require('node:path');

async function bars() {
    const browser=await webkit.launch({executablePath:process.env.WEBKIT_PATH});
    try {
        const page=await browser.newPage();
        const script=readFileSync(join(__dirname,'../../../../lab/videobench/scopes.js'),'utf8');
        return await page.evaluate(async code=>{
            const src=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
            const {createCapture}=await import(src);
            URL.revokeObjectURL(src);
            const canvas=document.createElement('canvas');
            canvas.width=640;
            canvas.height=480;
            document.body.appendChild(canvas);
            const ctx=canvas.getContext('2d',{alpha:false,colorSpace:'srgb'});
            const colors=['#000','#fff','#f00','#0f0','#00f','#808080','#c0c0c0','#404040'];
            for(const [i,c] of colors.entries()) {
                ctx.fillStyle=c;
                ctx.fillRect(i*80,0,80,480);
            }
            const stream=canvas.captureStream(30);
            const devices={getUserMedia:async()=>stream};
            let ready,fail;
            const file=new Promise((resolve,reject)=>{ready=resolve;fail=reject;});
            const recording=createCapture(event=>{
                if (event.state==='ready') ready(event.file);
                if (event.state==='error') fail(Error(event.note));
            },{devices});
            await recording.preview('camera');
            recording.record();
            for(let i=0;i<45;i++) {
                ctx.fillStyle=i%2?'#000':'#fff';
                ctx.fillRect(0,0,32,32);
                await new Promise(resolve=>setTimeout(resolve,35));
            }
            recording.stop();
            const bytes=new Uint8Array(await (await file).arrayBuffer());
            let binary='';
            for(const b of bytes) binary+=String.fromCharCode(b);
            return btoa(binary);
        },script);
    } finally { await browser.close(); }
}

async function main() {
    const output=process.argv[2];
    writeFileSync(output,Buffer.from(await bars(),'base64'),{flag:'wx'});
    const pixels=execFileSync('ffmpeg',['-nostdin','-v','error','-i',output,'-map','0:v:0',
        '-frames:v','1','-f','rawvideo','-']);
    assert.equal(pixels.length,640*480*3/2);
    const clock=execFileSync('ffprobe',['-v','error','-select_streams','v','-show_entries',
        'stream=codec_name,color_range,color_transfer,color_space,color_primaries:frame=color_range',
        '-of','json',output]);
    const {streams:[s],frames}=JSON.parse(clock);
    assert(frames.length>10 && frames.every(f=>f.color_range==='tv'));
    assert.deepEqual([s.codec_name,s.color_range,s.color_transfer,s.color_space,s.color_primaries],
        ['h264','pc','iec61966-2-1','bt709','bt709']);
    const values=[16,235,63,173,32,126,181,71].map((y,i)=>{
        const code=pixels[640*240+40+i*80];
        assert(Math.abs(code-y)<=3);
        return code;
    });
    console.log('PASS generated WebKit patches, MP4 full and H.264 limited, Y',values.join('/'));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
