import {scan,frameFor} from './decode.mjs';
import {prove,declare} from './declare.mjs';
// Local generated profiles only. Each job lives in its own dedicated worker.
import {inspectInWorker,consistentPacket} from './source.mjs';
import {outputChecker,checkDecodedPicture} from './guard.mjs';
import {createFileInput} from './file-input.mjs';
import {MAX_STANDALONE_BYTES} from './long-hls.mjs';
import {createFileOutput} from './worker-output.mjs';

const check=(ok,s)=>{if(!ok)throw Error(s)};
const credits=16;
// Each 3x3 source tile covers four destination samples at a 3:2 ratio.
// Use exact area weights per plane and one final rounding step. No RGB conversion.
function reduceI420({planes,width,height},out){
    check(width===1920 && height===1080 && planes.length===3110400 &&
          out.length===1382400,'Unexpected picture size for 720p.');
    function plane(w,h,start,offset){
        const stride=w*2/3;
        for(let y=0;y<h;y+=3){
            let a=start+y*w, b=offset+(y/3)*2*stride;
            for(let x=0;x<w;x+=3,a+=3,b+=2){
                const mid=a+w,low=mid+w;
                const left=planes[mid]*2+planes[mid+1],right=planes[mid+1]+planes[mid+2]*2;
                out[b]=(4*planes[a]+2*planes[a+1]+left+4)/9;
                out[b+1]=(4*planes[a+2]+2*planes[a+1]+right+4)/9;
                out[b+stride]=(4*planes[low]+2*planes[low+1]+left+4)/9;
                out[b+stride+1]=(4*planes[low+2]+2*planes[low+1]+right+4)/9;
            }
        }
    }
    plane(1920,1080,0,0);
    plane(960,540,2073600,921600);
    plane(960,540,2592000,1152000);
}
// Bounded worker scratch. Preserve limited-range samples without sending
// picture data through an RGB canvas. Scale by averaging the covered area
// of each input sample. Each component keeps its own sampling grid.
function portrait(turn){
    // A zero turn here is a naturally upright 1080 × 1920 source.
    const tall=turn===0;
    const size=1920*1080;
    const raw=new Uint8Array(size*3/2),fit=new Uint8Array(raw.length);
    fit.fill(16,0,size);fit.fill(128,size);
    // A destination sample covers exactly two or three source samples
    // along either axis. The output image is always 608 × 1080.
    // Store integral overlap lengths once and round only the final value.
    function taps(input,output){
        check(input>output && input<2*output,'Unsupported portrait ratio');
        const pos=new Uint16Array(output),a=new Uint16Array(output),b=new Uint16Array(output),c=new Uint16Array(output);
        for(let i=0;i<output;i++){
            const begin=i*input,at=Math.floor(begin/output);
            pos[i]=at;
            a[i]=(at+1)*output-begin;
            b[i]=Math.min(output,input-a[i]);
            c[i]=input-a[i]-b[i];
        }
        return {pos,a,b,c};
    }
    function plane(scale,offset){
        const w=1920/scale,h=1080/scale,active=608/scale;
        const rowWidth=tall?active:h, rowCount=tall?h:active;
        const x=taps(tall?h:w,rowWidth),y=taps(tall?w:h,rowCount);
        // Three adjacent filtered rows suffice. Each row lives until its
        // last covered column. The largest unrounded value is w*h*255.
        const rows=Array.from({length:3},()=>new Uint32Array(rowWidth));
        const first=offset+(w-active)/2+(tall?0:turn===1?(h-1)*w:active-1);
        const delta=tall?1:turn===1?-w:w, advance=tall?w:turn;
        return (start,stride,step)=>{
            let loaded=-1;
            for(let col=0;col<rowCount;col++){
                const top=y.pos[col],bottom=top+(y.c[col]?2:1);
                while(loaded<bottom){
                    const src=start+(++loaded)*stride;
                    const row=rows[loaded%3];
                    for(let i=0;i<rowWidth;i++){
                        const p=src+x.pos[i]*step;
                        // At the right edge a third sample may not exist.
                        row[i]=raw[p]*x.a[i]+raw[p+step]*x.b[i]+
                            (x.c[i]?raw[p+2*step]*x.c[i]:0);
                    }
                }
                const r0=rows[top%3],r1=rows[(top+1)%3],r2=rows[bottom%3];
                const a=y.a[col],b=y.b[col],c=y.c[col];
                let to=first+advance*col;
                for(let i=0;i<rowWidth;i++,to+=delta)
                    fit[to]=Math.round((r0[i]*a+r1[i]*b+r2[i]*c)/(w*h));
            }
        };
    }
    const Y=plane(1,0),U=plane(2,size),V=plane(2,size+size/4);
    return async frame=>{
        const nv=frame.format==='NV12',v=frame.visibleRect;
        check((nv || frame.format==='I420') && !v.x && !v.y && v.width===(tall?1080:1920) && v.height===(tall?1920:1080) &&
            !frame.rotation && !frame.flip && frame.allocationSize()===raw.length,
            'This decoder cannot provide an upright export. Choose a compatible unrotated source.');
        const p=await frame.copyTo(raw);
        Y(p[0].offset,p[0].stride,1);
        U(p[1].offset,p[1].stride,nv?2:1);
        if(nv)V(p[1].offset+1,p[1].stride,2);
        else V(p[2].offset,p[2].stride,1);
        return new VideoFrame(fit,{format:'I420',codedWidth:1920,codedHeight:1080,
            colorSpace:{primaries:'bt709',transfer:'bt709',matrix:'bt709',fullRange:false},
            timestamp:frame.timestamp,duration:frame.duration});
    };
}


async function run({id,movie,binary,module,handle,withAudio,decision}){
    check(handle.name==='studio-stage-'+id+'.ts' && withAudio===true,'A dedicated output and explicit audio selection are required.');
    const mode='encode';let last=0;
    const sourceTicks=decision?.sourceTicks??decision?.pictureTicks;
    const sourceAt=i=>Math.floor(i*decision.pictureTicks/sourceTicks);
    // Reserve the exact number of output slots before submitting each input.
    // At 24 → 50 fps one input can produce three pictures.
    const inFlight=(submitted=report.submitted)=>Math.max(submitted-sourceAt(report.encoded),
        Math.min(decision.frames,Math.ceil(submitted*sourceTicks/decision.pictureTicks))-report.encoded);
    const t=performance.now();
    const report={input:movie.size,mode,span:decision.span,reads:0,seeks:0,readBytes:0,maxRead:0,
      credits,maxOutstanding:0,maxDecodeQ:0,maxEncodeQ:0,maxInPacket:0,maxOutPacket:0,
      submitted:0,decoded:0,encoded:0,key:0,minDeltaUs:Infinity,maxDeltaUs:0,codedBytes:0,
      framesClosed:0,firstWrite:null};
    let core,source,sink,decoder,encoder,fault,waiting,cancelled=false;
    let pending=Promise.resolve();
    const elapsed=()=>Math.round(performance.now()-t);
    const update=()=>{
        report.maxDecodeQ=Math.max(report.maxDecodeQ,decoder.decodeQueueSize);
        report.maxEncodeQ=Math.max(report.maxEncodeQ,encoder.encodeQueueSize);
        report.maxOutstanding=Math.max(report.maxOutstanding,inFlight());
    };
    const signal=()=>{if(waiting)waiting()};
    const fail=e=>{fault??=e;signal()};
    const checkState=()=>{
        if(fault) throw fault;
        if(cancelled)throw new DOMException('Cancelled','AbortError');
    };
    const checked=(n,phase)=>{
        if(n<0)throw sink.error??Error(phase+' returned '+n);
        return n;
    };
    const view=(ptr,len)=>new Uint8Array(core.memory.buffer,ptr,len);
    const progress=()=>({ms:elapsed(),pictures:report.encoded,decoded:report.decoded,
        read:report.readBytes,staged:sink.stats().bytes,linear:core.memory.buffer.byteLength});
    const wait=()=>new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Encoder did not retire a credit for 30 s')),30000);
        waiting=()=>{clearTimeout(timer);waiting=undefined;resolve()};
    });
    self.onmessage=e=>{if(e.data==='stop'){cancelled=true;signal()}};
    try {
        check(decision?.version===6&&decision.inputDecoder==='local-i420-v1','Missing color or timing decision. Review this source again.');
        const current=await inspectInWorker(movie,module,decision.output,percent=>{
            checkState();
            postMessage({kind:'checking',id,percent});
        },percent=>{
            checkState();
            postMessage({kind:'timing',id,percent});
        });
        // Other rate choices are hints for the menu. Their availability can
        // vary between workers without changing this particular encode.
        // inspectInWorker has just checked the selected rate and control mode.
        const intent=({canMain,canReduce,constantAvailable,availableTicks,availableLevels,...reviewed})=>reviewed;
        check(JSON.stringify(intent(current.decision))===JSON.stringify(intent(decision)),
            'The selected source or its review changed. Review it again.');
        checkState();
        const {checkDescription,dec,enc}=current;
        const {review}=current.decision;
        report.review=review;prove(review);report.tagWrites=0;report.squareWrites=0;
        const step=decision.step;
        report.pictureTicks=decision.pictureTicks;
        const us=ticks=>Math.round(ticks*1000000/decision.clockHz);
        const clock=i=>us(i*step);
        const outTime=i=>decision.sourceTicks?Math.round(i*decision.pictureTicks*1e6/90000):clock(i);
        report.sourceClockHz=decision.clockHz;
        report.videoEditTicks=decision.videoEditTicks;
        report.inversions=decision.inversions;
        const checkOutput=outputChecker(enc.height,decision.output.profileIdc,enc.codec,decision.pictureTicks);
        source=createFileInput(current.file,()=>core.memory);
        sink=await createFileOutput(()=>core.memory,{handle,withAudio,channels:decision.channels,audioRate:decision.audioRate,cancelled:()=>cancelled});
        const env={
            read(p,n){
                const count=source.read(p,n);
                report.reads++; report.readBytes+=Math.max(0,count);
                report.maxRead=Math.max(report.maxRead,n);
                return count;
            },
            seek(off,how){report.seeks++;return source.seek(off,how)},
            write(p,n){
                check(report.encodedDeclaration,'The encoded color declaration is missing.');
                const rc=sink.write(p,n);
                if(!report.firstWrite && rc>0)report.firstWrite=progress();
                if(rc===n && sink.stats().bytes-last>=1048576){
                    last=sink.stats().bytes;postMessage({kind:'progress',id,bytes:last});
                }
                return rc;
            }
        };
        core=new WebAssembly.Instance(module,{env}).exports;
        core._initialize();
        report.initialLinear=core.memory.buffer.byteLength;
        if(decision.sourceTicks)checked(core.set_rate(decision.pictureTicks*4),'Output rate');
        checked(core.begin(),'MP4 open');
        check(core.video_clock()===decision.clockHz && core.picture_ticks()===sourceTicks,'Source clock changed since review.');
        checked(core.set_edit(decision.videoEditTicks),'Video edit');
        report.expectedFrames=core.frames();
        report.afterOpenLinear=core.memory.buffer.byteLength;
        const description=view(core.config_data(),core.config_size()).slice();
        checkDescription(description);
        check(report.expectedFrames===(decision.sourceFrames??decision.frames),'The source picture count changed.');
        report.decoder=dec.codec; report.encoder=enc; report.keyInterval=decision.output.interval;
        checkState();
        encoder=new VideoEncoder({error:fail,output:(chunk,meta)=>{
            if(fault || cancelled)return;
            try {
                const i=report.encoded;
                check(i<decision.frames && sourceAt(i)<report.decoded && chunk.timestamp===outTime(i),'Unexpected coded time at '+i+' '+chunk.timestamp);
                check(!i || chunk.timestamp>report.lastUs,'Non-increasing encoded time');

                if(!i)report.firstEncoderDescriptor=meta?.decoderConfig?.codec;
                if(i%decision.output.interval===0)check(chunk.type==='key','Expected a keyframe at '+i);
                // Only stage key packets. A stray SPS on a delta still has to
                // pass the same strict readback before the writer accepts it.
                const key=chunk.type==='key';
                let packet;
                if(key){
                    // Match the packet budget of this pump, independent of the total take size.
                    check(chunk.byteLength>0 && chunk.byteLength<=4*1024*1024,'Key picture too large for the local writer.');
                    const original=new Uint8Array(chunk.byteLength);
                    chunk.copyTo(original);
                    const result=declare(original,review,enc.height,decision.output.profileIdc);
                    packet=result.packet;
                    report.tagWrites+=result.colors;
                    report.squareWrites+=result.squares;
                }
                const size=packet?.byteLength??chunk.byteLength;
                check(size<=4*1024*1024,'Encoded picture exceeds the local packet limit.');
                const p=core.reserve(size);
                check(p>0,'Output reserve failed');
                const written=view(p,size);
                if(packet)written.set(packet);
                else chunk.copyTo(written);
                const color=checkOutput(written,key);
                if(color){
                    report.encodedDeclaration=color;
                    report.spsChecked=(report.spsChecked||0)+1;
                    report.disclosure=review.absent.length?
                        'The encoder added BT.709 signaling. The source left '+review.absent.join(', ')+' unspecified. Output range is limited.':
                        review.missingContainer.length?
                        'The export signals limited BT.709. '+(review.movColor?'MOV':'MP4')+' left '+review.missingContainer.join(', ')+' unspecified. The input AVC header already declared them.':
                        'The encoded tags agree with the declared limited-range BT.709 source.';
                }
                checked(core.send_avc(BigInt(chunk.timestamp),Number(chunk.type==='key')),'TS write');
                if(i){
                    const delta=chunk.timestamp-report.lastUs;
                    report.minDeltaUs=Math.min(report.minDeltaUs,delta);
                    report.maxDeltaUs=Math.max(report.maxDeltaUs,delta);
                }else report.firstUs=chunk.timestamp;
                report.lastUs=chunk.timestamp;
                report.maxOutPacket=Math.max(report.maxOutPacket,size);
                report.codedBytes+=size;
                report.key+=Number(chunk.type==='key');
                report.encoded++;
                update();
                signal();
            }catch(e){fail(e)}
        }});

        // Reuse one I420 buffer. VideoFrame copies the planes synchronously.
        const reduced=enc.height===720 ? new Uint8Array(1280*720*3/2) : null;
        let scheduled=0;
        function forward(frame,input,row){
            while(scheduled<decision.frames && sourceAt(scheduled)===input){
                const i=scheduled++,options={keyFrame:i%decision.output.interval===0};
                if(!decision.sourceTicks)encoder.encode(frame,options);
                else{
                    const stamped=frameFor({...row,timestamp:outTime(i)});
                    check(stamped.timestamp===outTime(i),'Raw encoder input time drift');checkDecodedPicture(stamped);
                    try{encoder.encode(stamped,options)}
                    finally{stamped.close()}
                }
            }
        }
        const rotate=decision.turn || decision.tall ? portrait(decision.turn) : null;
        const accept=(frame,row)=>{
            try{
                if(fault || cancelled)return;
                const i=report.decoded;
                check(i<report.submitted && frame.timestamp===clock(i),'Unexpected decoded time '+i);
                check(frame.displayWidth===dec.codedWidth && frame.displayHeight===dec.codedHeight,'Unexpected display size');
                check(!i || frame.timestamp>report.lastDecodedUs,'Non-increasing decoded time');
                report.lastDecodedUs=frame.timestamp;
                checkDecodedPicture(frame);

                if(rotate){
                    const input=frame.clone();
                    pending=pending.then(async()=>{
                        let rotated;
                        try{
                            checkState();
                            rotated=await rotate(input);
                            checkState();
                            forward(rotated,i);
                        }finally{rotated?.close();input.close()}
                    }).catch(fail);
                }else if(reduced){
                    if(scheduled<decision.frames && sourceAt(scheduled)===i){
                        reduceI420(row,reduced);
                        const scaled={...row,planes:reduced,width:1280,height:720};
                        const picture=frameFor(scaled);
                        try{forward(picture,i,scaled)}finally{picture.close()}
                    }
                }else forward(frame,i,row);
                report.decoded++;
                update();
            }catch(e){fail(e)}
            finally{frame.close();report.framesClosed++}
        };
        decoder={decodeQueueSize:0,state:'closed'};
        encoder.configure(enc);
        check(!decision.tall&&!decision.turn,'Only the checked landscape geometry is supported.');
        const order=current.inputPts;
        check(order ? Array.isArray(order) && order.length===report.expectedFrames &&
            decision.videoEditTicks===2*step && decision.inversions>0 &&
            (!decision.output.localQuickTimeI420 || decision.output.software===true) :
            !decision.inversions && !decision.videoEditTicks,'The checked picture timing changed.');
        report.wasmSource=await scan(current.file,binary,decision,async row=>{
            checkState();
            while(inFlight(report.submitted+1)>credits){await wait();checkState()}
            const n=checked(core.next_avc(),'MP4 packet');
            const i=report.submitted,pts=Number(core.packet_pts()),dts=Number(core.packet_dts());
            // Packet i is in coded order. Independently, scan yields picture
            // i in presentation order. Only their counts advance together.
            check(n>0 && i<report.expectedFrames && pts===(order?order[i]:i*step) &&
                dts===i*step-decision.videoEditTicks,'Packet timing differs from the checked movie.');
            check(i===row.index && row.timestamp===clock(i),
                'Decoded presentation timing differs from the checked movie.');
            consistentPacket(view(core.packet_data(),n),!!core.packet_key());
            report.submitted++; report.maxInPacket=Math.max(report.maxInPacket,n);
            const frame=frameFor(row);
            const c=frame.colorSpace;
            if(c?.fullRange!==false||c.primaries!=='bt709'||c.transfer!=='bt709'||c.matrix!=='bt709'){frame.close();throw Error('Missing input frame evidence')}
            accept(frame,row);
            checkState();
        });
        await pending;
        checkState();
        await encoder.flush();
        checkState();
        check([report.submitted,report.decoded,report.framesClosed].every(n=>n===report.expectedFrames) &&
            scheduled===decision.frames && report.encoded===decision.frames,
            'Missing picture');

        // The final input can fill all credits. Drain the encoder before
        // asking the reader for trailing audio and EOF. The separate
        // count check also refuses any lost or extra picture.
        check(checked(core.next_avc(),'end')===0,'untouched packet');
        checkState();
        check(report.maxOutstanding<=credits,'Credit overrun');
        report.audioPackets=core.audio();
        check(report.audioPackets===decision.audioPackets && report.spsChecked>0,'Audio count or color evidence changed.');
        checked(core.finish(),'TS trailer');
        report.deniedOpens=core.denials();
        report.finalLinear=core.memory.buffer.byteLength;
        // Require the full 64-bit result only after a successful flush.
        // The legacy i32 result deliberately refuses sizes it cannot report.
        const bytes=core.result_bytes();
        check(typeof bytes==='bigint' && bytes>0n && bytes<=BigInt(MAX_STANDALONE_BYTES),
              'Invalid sealed transport length.');
        const completed=Number(bytes);
        check((core.result()>>>0)===(bytes>0xffffffffn?0:completed),
              'The transport byte counts disagree.');
        const {file,...stats}=await sink.finish(0,completed,core.denials());
        report.stats=stats;
        report.finalMs=elapsed();
        report.measuredVideoBps=report.codedBytes*8*90000/(report.encoded*decision.pictureTicks);
        checkState();
        check(report.firstWrite?.read<movie.size,'No observed early output');
        check(file.size===stats.bytes && report.encoded===stats.videoPES && report.audioPackets>0,'Incomplete output');
        return {...stats,rc:0,denials:report.deniedOpens,report};
    }finally{
        if(decoder && decoder.state!=='closed')decoder.close();
        cancelled=true;
        await pending;
        if(encoder && encoder.state!=='closed')encoder.close();
        source?.close();
        if(sink)await sink.close();
    }
}
self.onmessage=async({data})=>{
    self.onmessage=null;
    try{ postMessage({kind:'finished',id:data.id,receipt:await run(data)}); }
    catch(error){postMessage({kind:'failed',id:data.id,reason:error?.name==='QuotaExceededError'?'TS storage exhausted':error?.message});}
};
