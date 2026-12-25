// A generated review timeline, including an explicit gap slate and a short
// final hold. No source file, decoder or network is needed after module load.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {writeFileSync}=require('node:fs');

require('./local-player.cjs')(async(page,fixture)=>{
    const pts=[0,125000,166708,...Array.from({length:64},(_,i)=>1000999+i*33367)];
    const end=pts.at(-1)+17001;
    await page.evaluate(async()=>{await import('./quick-encode.js');});
    // WebKit uses local blob requests for File reads, even in the MP4 verifier.
    const requests=[];
    await page.route(/^https?:/,route=>{
        requests.push(route.request().url());
        return route.abort();
    });
    const result=await page.evaluate(async({pts,end})=>{
        const {encodeReviewCopy}=await import('./quick-encode.js');
        const canvas=document.createElement('canvas');
        canvas.width=320;canvas.height=180;
        const ctx=canvas.getContext('2d',{alpha:false});
        const start=98354321;
        const events=Object.freeze(pts.map(time=>Object.freeze({timeUs:start+time})));
        const drawn=[],progress=[];
        const options={canvas,events,endUs:start+end,draw(i){
            drawn.push(i);
            ctx.fillStyle=i===2?'black':'#777';
            ctx.fillRect(0,0,320,180);
            ctx.fillStyle='white';
            ctx.fillRect(i%2*160,0,160,40);
            ctx.fillText(i===2?'Gap':'Picture '+i,10,150);
        }};
        async function failure(changes) {
            try {await encodeReviewCopy({...options,...changes});}
            catch(error) {return [error.name,error.message];}
            throw Error('Unexpected review copy');
        }
        const bad=await failure({events:[events[0],events[0]]});
        const long=await failure({endUs:start+120000001});
        const many=await failure({events:Array(3601).fill(events[0])});
        const supported=VideoEncoder.isConfigSupported;
        let unavailable;
        try {
            VideoEncoder.isConfigSupported=async()=>({supported:false});
            unavailable=await failure({});
        } finally {VideoEncoder.isConfigSupported=supported;}
        const controller=new AbortController();
        const cancelled=await failure({signal:controller.signal,draw(i){if(i===1)controller.abort();}});
        const file=await encodeReviewCopy({...options,onProgress:(n,total)=>progress.push([n,total])});
        const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.onerror=()=>reject(reader.error);
            reader.readAsDataURL(file);
        });
        return {bad,long,many,unavailable,cancelled,drawn,progress,name:file.name,type:file.type,data};
    },{pts,end});
    assert.deepEqual(requests,[]);
    assert.match(result.bad[1],/increasing/);
    assert.match(result.long[1],/120 s/);
    assert.match(result.many[1],/3,600/);
    assert.match(result.unavailable[1],/No H.264 encoder/);
    assert.equal(result.cancelled[0],'AbortError');
    assert.equal(result.name,'VideoBench-review.mp4');
    assert.equal(result.type,'video/mp4');
    assert.deepEqual(result.drawn,pts.map((_,i)=>i));
    assert.deepEqual(result.progress,Array.from({length:pts.length+1},(_,i)=>[i,pts.length]));

    const file=fixture('review.mp4');
    writeFileSync(file,Buffer.from(result.data,'base64'),{flag:'wx'});
    const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries',
        'stream=codec_name,width,height,time_base,duration_ts:packet=pts,duration','-of','json',file]));
    assert.deepEqual(streams,[{codec_name:'h264',width:320,height:180,time_base:'1/1000000',duration_ts:end}]);
    assert.deepEqual(packets.map(p=>p.pts),pts);
    assert.deepEqual(packets.map(p=>p.duration),pts.map((t,i)=>(pts[i+1]??end)-t));
    const pixels=execFileSync('ffmpeg',['-nostdin','-v','error','-i',file,'-vf','scale=16:9:flags=area,format=gray',
        '-fps_mode','passthrough','-f','rawvideo','pipe:1']);
    assert.equal(pixels.length,16*9*pts.length);
    for (let i=0;i<pts.length;i++) {
        const base=i*16*9;
        assert(pixels[base+4+8*(i%2)]>220 && pixels[base+12-8*(i%2)]<180);
        assert.equal(pixels[base+64]<30,i===2);
    }
    console.log('PASS offline silent H.264 review, exact clock, gap, overlay, limits, cancellation and unsupported encoder');
},'empty');
