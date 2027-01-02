// SPDX-License-Identifier: LGPL-2.1-or-later
// Run with node tests/ui/live-capture-review.cjs or VIDEOBENCH_WEBKIT=1 node tests/ui/live-capture-review.cjs.
// Set VIDEOBENCH_LIVE_STORAGE_PROOF=1 to run the full storage proof.
const assert=require('node:assert/strict');
const {generatedPage}=require('./local-player.cjs');
const engine=process.env.VIDEOBENCH_WEBKIT==='1'?'WebKit':'Chromium';
const reviewSnapshot=process.env.VIDEOBENCH_LIVE_STORAGE_PROOF!=='1';

generatedPage(['capture-store.js','capture-store-worker.js','capture-parts.js'],page=>page.evaluate(async reviewSnapshot=>{
    const {beginCaptureStore,reopenCapture}=await import('/capture-store.js');
    const type='video/mp4';
    if(!globalThis.MediaRecorder || !HTMLCanvasElement.prototype.captureStream || !navigator.storage?.getDirectory)
        return {blocked:'MediaRecorder, canvas capture or OPFS is unavailable'};
    // Match the video-only MP4 choices and explicit storage timeslice in scopes.js.
    const mimeType=['video/mp4;codecs=avc1.42E01E',type].find(t=>MediaRecorder.isTypeSupported(t));
    if(!mimeType)return {blocked:'MediaRecorder does not support the production MP4 formats'};
    const name='camera-'+Date.now()+'.mp4';
    const partBytes=1024*1024;
    const snapshotLimit=partBytes;
    const require=(ok,message)=>{if(!ok)throw Error(message);};
    const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

    const canvas=document.createElement('canvas');
    canvas.width=160;
    canvas.height=96;
    const ctx=canvas.getContext('2d');
    let drawn=0;
    function draw(){
        ctx.fillStyle=Math.floor(drawn/4)%2?'#e02020':'#2020e0';
        ctx.fillRect(0,0,160,96);
        ctx.fillStyle='white';
        ctx.fillRect(32+drawn%100,40,20,20);
        drawn++;
    }
    draw();
    const stream=canvas.captureStream(24);
    const track=stream.getVideoTracks()[0];
    const recorder=new MediaRecorder(stream,{mimeType,videoKeyFrameIntervalDuration:1000});
    let store,id,ack,seal,readyFile,error,workerFailure,bytes=0,chunks=0;
    const confirmedEnds=[];
    const replies=[];
    const Worker=globalThis.Worker;
    let writer;
    let clock;
    async function until(check,ms,label){
        const deadline=performance.now()+ms;
        while(!error && !check() && performance.now()<deadline)await delay(25);
        if(error)throw Error(`${label}: ${error}`);
        require(check(),label);
    }
    function requestSnapshot(controller=new AbortController()){
        const pending=store.snapshot({signal:controller.signal});
        void pending.catch(()=>{});
        return pending;
    }
    async function takeReply(){
        await until(()=>replies.length,3000,'Snapshot worker reply did not arrive');
        return replies.shift();
    }
    async function expectRejection(pending,expected){
        let rejection;
        try {await pending;}
        catch(e){rejection=e;}
        require(rejection?.name===expected || rejection?.message===expected,
            `Expected snapshot rejection ${expected}, got ${rejection ?? 'a result'}`);
    }
    async function decodedMotion(file){
        const video=document.createElement('video');
        const pixels=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
        const url=URL.createObjectURL(file);
        video.muted=true;
        video.playsInline=true;
        document.body.append(video);
        let first,callback,timer;
        try {
            return await new Promise((resolve,reject)=>{
                timer=setTimeout(()=>reject(Error('no changing decoded pictures in 3 s')),3000);
                video.onerror=()=>reject(Error('media error '+video.error.code+' '+video.error.message));
                video.onended=()=>reject(Error('clip ended before decoded motion'));
                function frame(_,metadata){
                    pixels.drawImage(video,0,0);
                    const [red,,blue]=pixels.getImageData(8,8,1,1).data;
                    const sample={seconds:metadata.mediaTime,color:red>blue?'red':'blue'};
                    first??=sample;
                    if(sample.seconds>first.seconds && sample.color!==first.color &&
                        video.videoWidth===160 && video.videoHeight===96)resolve({first,last:sample});
                    else callback=video.requestVideoFrameCallback(frame);
                }
                video.src=url;
                callback=video.requestVideoFrameCallback(frame);
                video.play().catch(reject);
            });
        } finally {
            clearTimeout(timer);
            if(callback!==undefined)video.cancelVideoFrameCallback(callback);
            video.pause();
            video.removeAttribute('src');
            video.load();
            video.remove();
            URL.revokeObjectURL(url);
        }
    }

    try {
        require(typeof HTMLVideoElement.prototype.requestVideoFrameCallback==='function',
            'Decoded frame callbacks are unavailable');
        if(reviewSnapshot)globalThis.Worker=class extends Worker {
            constructor(...args){
                super(...args);
                writer=this;
                // Hold only preview replies so the test can deliver them out of order.
                this.addEventListener('message',event=>{
                    if(event.data.kind==='snapshot'){
                        event.stopImmediatePropagation();
                        replies.push(event.data);
                    }
                });
            }
        };
        try {
            store=beginCaptureStore({name,type,partBytes,reviewSnapshot,onOpen(){},
                observe(event){
                    if(event.kind==='start')id=event.id;
                    if(event.kind==='ack'){
                        ack=event;
                        if(event.checkpointed && event.marks<=8)confirmedEnds[event.marks-1]=event.through;
                    }
                    if(event.kind==='sealed')seal=event;
                    if(event.kind==='failure')workerFailure={cause:event.cause,note:event.note};
                },
                onReserve(){error='Browser storage reserve reached';},
                onError(note){error=note;},
                onReady(file){readyFile=file;}
            });
        } finally {
            if(reviewSnapshot)globalThis.Worker=Worker;
        }
        await until(()=>id,5000,'OPFS writer did not open');
        recorder.onerror=event=>{
            error=event.error?`${event.error.name}: ${event.error.message}`:'MediaRecorder failed';
        };
        recorder.ondataavailable=({data})=>{
            if(!data.size)return;
            bytes+=data.size;
            chunks++;
            if(bytes>4*snapshotLimit || (recorder.mimeType||data.type||mimeType).split(';')[0].trim().toLowerCase()!==type){
                error='Recorder exceeded the test budget or changed format';
                return;
            }
            store.append(data);
        };
        recorder.onstop=()=>store.stop();
        clock=setInterval(draw,1000/24);
        recorder.start(250);
        const started=performance.now();
        await until(()=>performance.now()-started>=4000,5000,'Recording window did not elapse');
        const checkpoint=ack;
        const beforeStop={chunks,bytes,confirmed:checkpoint?.through??0,marks:checkpoint?.marks??0};
        let snapshot,review,blocked;
        if(!checkpoint)blocked='no durable MP4 prefix after 4 s with MediaRecorder.start(250)';
        else {
            require(checkpoint.checkpointed && checkpoint.through<=snapshotLimit,'Snapshot exceeds the test budget or lacks a checkpoint');
            if(reviewSnapshot){
                const unrelated=requestSnapshot();
                const reply=await takeReply();
                await writer.onmessage({data:{...reply,id:id+'-unrelated'}});
                await expectRejection(unrelated,'Invalid preview receipt.');

                const controller=new AbortController();
                const aborted=requestSnapshot(controller);
                controller.abort();
                await expectRejection(aborted,'AbortError');
                const stale=await takeReply();
                const current=requestSnapshot();
                const fresh=await takeReply();
                let settled=false;
                void current.then(()=>{settled=true;},()=>{settled=true;});
                await writer.onmessage({data:stale});
                require(!settled,'An aborted request settled the next snapshot');
                await writer.onmessage({data:fresh});
                snapshot=await current;
                require(snapshot instanceof Blob && snapshot.type===type && snapshot.size>0 &&
                    snapshot.size<=snapshotLimit && snapshot.size===confirmedEnds[fresh.marks-1],
                    'Snapshot does not match a confirmed recorder prefix');
            } else {
                try {
                    const {joinParts}=await import('/capture-parts.js');
                    const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle(id);
                    const {file}=await joinParts(folder,name,type,checkpoint.through,partBytes,true);
                    // Freeze only the confirmed range so playback is independent of later appends.
                    snapshot=new Blob([await file.arrayBuffer()],{type});
                } catch(e) {
                    blocked=`OPFS could not read the active checkpoint: ${e.name}: ${e.message}`;
                }
            }
            if(snapshot){
                const framesBefore=drawn;
                try {review=await decodedMotion(snapshot);}
                catch(e){blocked='confirmed MP4 prefix did not decode changing pictures: '+e.message;}
                if(review)await until(()=>drawn>=framesBefore+12,1000,'Generated input stalled during review');
            }
        }
        require(recorder.state==='recording' && track.readyState==='live' && !seal,
            'Capture stopped before live review finished');
        if(reviewSnapshot && snapshot){
            const stopped=requestSnapshot();
            const late=await takeReply();
            recorder.stop();
            await expectRejection(stopped,'AbortError');
            await writer.onmessage({data:late});
            await expectRejection(store.snapshot({signal:new AbortController().signal}),'Preview is unavailable.');
        } else recorder.stop();
        await until(()=>readyFile && seal,7000,'Final storage receipt did not arrive');
        const final=await reopenCapture(id);
        require(final.type===type && final.size===bytes && final.size===readyFile.size && seal.marks===chunks &&
            seal.stopReason==='manual','Final clip differs from recorder output');
        let finalMotion,finalError;
        try {finalMotion=await decodedMotion(final);}
        catch(e){finalError=e.message;}
        if(snapshot){
            require(final.size>snapshot.size,'Final clip did not grow beyond the reviewed prefix');
            const prefix=new Uint8Array(await snapshot.arrayBuffer());
            const saved=new Uint8Array(await final.slice(0,prefix.length).arrayBuffer());
            require(prefix.every((byte,i)=>byte===saved[i]),'Reviewed bytes differ from the sealed clip');
        }
        return {mimeType,beforeStop,review,reviewedBytes:snapshot?.size,blocked,
            final:{bytes,chunks,motion:finalMotion,error:finalError}};
    } catch(e) {
        const evidence={mimeType,recorderState:recorder.state,bytes,chunks,writerOpened:!!id,
            confirmed:ack?.through??0,workerFailure};
        throw Error(`${e.name}: ${e.message} ${JSON.stringify(evidence)}`);
    } finally {
        clearInterval(clock);
        if(recorder.state!=='inactive')recorder.stop();
        store?.cancel();
        track.stop();
    }
},reviewSnapshot)).then(result=>{
    const evidence=JSON.stringify(result);
    assert(!result.blocked,`BLOCKED ${engine}: ${evidence}`);
    assert(result.review && result.final.motion && result.final.bytes>result.beforeStop.confirmed,evidence);
    console.log('PASS',engine,reviewSnapshot?'snapshot API':'full storage proof',evidence);
}).catch(error=>{
    console.error(engine,error.message.split('\n')[0]);
    process.exitCode=1;
});
