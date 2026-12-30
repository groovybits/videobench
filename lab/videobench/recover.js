// Inspection never replaces a deck. The operator separately reviews and adopts a sealed recording.
import {readSeal,sealState,checkpointRows,checkpointDigest,journalName,slotSize} from './capture-parts.js';
const incomplete='Incomplete recording. ';
const partialLabel=found=>incomplete+(found.incompleteSeal?
    'Final receipt incomplete. Only the checked checkpoint is available. Stop reason unknown. ':'')+
    (found.lost?'Ending missing. Recovered '+found.copy.size.toLocaleString()+' bytes through the previous checkpoint. '+
        found.lost.toLocaleString()+' bytes omitted from the last checkpoint, including '+
        found.missing.toLocaleString()+' missing and '+found.ignored.toLocaleString()+' unconfirmed. ':'');
const unchanged=' Both decks are unchanged.';
async function interruptedChoices(signal){
    const root=await navigator.storage.getDirectory(),items=[];
    let unreadable=0;
    for await(const [id,dir] of root.entries()){
        if(signal.aborted)break;
        if(dir.kind!=='directory'||!/^videobench-recording-[a-f0-9-]{36}$/.test(id))continue;
        try{
            const state=await sealState(dir);
            if(state.complete)continue;
            const journal=await (await dir.getFileHandle(journalName)).getFile();
            if(journal.size<slotSize||journal.size>2*slotSize)throw Error('Unexpected checkpoint size.');
            const bytes=new Uint8Array(await journal.arrayBuffer());
            const {filename,end}= (await checkpointRows(bytes,id)).at(-1);
            items.push({id,filename,end,seal:state.text,stamp:await checkpointDigest(bytes)});
        }catch{unreadable++}
    }
    items.sort((a,b)=>b.filename.slice(7).localeCompare(a.filename.slice(7))||a.id.localeCompare(b.id));
    return {items,unreadable};
}
async function prefixFile(id,signal,note,receipt,selection,choice){
    const w=new Worker(new URL('./capture-store-worker.js',import.meta.url),{type:'module'});
    let timer,abort;
    try{
        return await new Promise((ok,no)=>{
            const watchdog=()=>{
                clearTimeout(timer);
                timer=setTimeout(()=>no(Error('Storage is still busy.')),35000);
            };
            abort=()=>no(Error('Inspection cancelled.'));
            if(signal.aborted)return abort();
            signal.addEventListener('abort',abort,{once:true});
            watchdog();
            w.onerror=e=>{e.preventDefault();no(Error('Storage could not be verified.'))};
            w.onmessage=({data})=>{
                if(signal.aborted)return;
                if(data.kind==='checking'){
                    watchdog();
                    note.textContent='Checking saved bytes locally. '+Math.floor(100*data.through/data.total)+'% read.';
                }else if(data.kind==='inspected')ok(data);
                else no(Error(data.note||'The recording could not be verified.'));
            };
            w.postMessage({op:selection?'folder':receipt?'reopen':'inspect',id,progress:true,receipt,selection,choice})
        })
    }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);w.terminate()}
}
// Narrow recorder dialect only. Evidence is derived from the recorded bytes,
// independently of delivery times of the browser's re-rendered monitor.
function inspectFragment(bytes,ordinal,history,at=0,info=null,rows=[],ranges=null,remember=null){
    const bad=()=>{throw Error('The recording has an unverified sample map or clock.');};
    if(bytes.byteLength>128*1024)return bad();
    const data=new DataView(bytes);
    const u=i=>data.getUint32(i);
    const list=(start,end)=>{
        const rows=[];
        while(start<end){
            if(end-start<8)return bad();
            const n=u(start);
            if(n<8||start+n>end||rows.length>=8)return bad();
            rows.push({type:String.fromCharCode(...new Uint8Array(bytes,start+4,4)),pos:start+8,end:start+n});
            start+=n;
        }
        return rows;
    };
    const top=list(8,bytes.byteLength);
    if(top.length!==3||top[0].type!=='mfhd'||top[0].end-top[0].pos!==8||
        u(top[0].pos)!==0||u(top[0].pos+4)!==ordinal)return bad();
    let offset=bytes.byteLength+8;
    const seen=new Set();
    // Observed WebKit 48 kHz stereo AAC / 600 Hz H.264. Header checks and
    // audio verification share these extents, including inherited sample sizes.
    if(info?.interleaved){
        if(!ranges)return bad();
        const spans=[];
        for(const traf of top.slice(1)){
            if(traf.type!=='traf')return bad();
            const [h,t,...runs]=list(traf.pos,traf.end);
            if(h?.type!=='tfhd'||t?.type!=='tfdt'||!runs.length||h.end-h.pos<16||
               t.end-t.pos!==12||u(t.pos)!==0x1000000)return bad();
            const flags=u(h.pos),id=u(h.pos+4),audio=id===info.audio;
            if(seen.has(id)||(!audio&&id!==info.video))return bad();
            seen.add(id);
            if(audio){
                if(flags!==0x2001a||h.end-h.pos!==20||u(h.pos+8)!==1)return bad();
            }else if(![0x20018,0x20038].includes(flags)||h.end-h.pos!==(flags&32?20:16))return bad();
            const field=h.pos+(audio?12:8),duration=u(field),size=u(field+4);
            if(!duration||!size||(audio&&duration!==1024))return bad();
            let stamp=data.getBigUint64(t.pos+4);
            const prev=ranges.get(id);
            if(prev?prev.end!==stamp:ordinal!==1)return bad();
            const range=prev||{first:stamp};
            for(const run of runs){
                if(run.type!=='trun'||run.end-run.pos<12)return bad();
                const layout=u(run.pos),n=u(run.pos+4),start=u(run.pos+8);
                // A one-sample AAC run may carry only its explicit data offset.
                // The checked tfhd above supplies both the 1024 ticks and byte length.
                // Keep the same clock, exact run length and contiguous payload checks.
                const singleAAC=audio&&layout===1&&n===1&&run.end-run.pos===12&&
                    flags===0x2001a&&duration===1024&&size>0;
                if(audio?layout!==0x201&&!singleAAC:![1,0x301,0x305,0x701].includes(layout))return bad();
                const stride=(layout&0x100?4:0)+(layout&0x200?4:0)+(layout&0x400?4:0);
                let pos=run.pos+12+(layout&4?4:0),end=start;
                if(!n||n>8192||pos+n*stride!==run.end||start<offset)return bad();
                for(let i=0;i<n;i++,pos+=stride){
                    const ticks=layout&0x100?u(pos):duration;
                    const bytes=layout&0x200?u(pos+(layout&0x100?4:0)):size;
                    if(!ticks||!bytes||end+bytes>0xffffffff)return bad();
                    if(audio&&remember)remember(at+end,bytes,stamp);
                    if(audio&&rows){
                        if(rows.length>=256)return bad();
                        rows.push({at:at+end,size:bytes,stamp});
                    }
                    stamp+=BigInt(ticks);end+=bytes;
                }
                spans.push({start,end});
            }
            range.end=stamp;ranges.set(id,range);
        }
        spans.sort((a,b)=>a.start-b.start);
        for(const span of spans){
            if(span.start!==offset)return bad();
            offset=span.end;
        }
        return offset-bytes.byteLength;
    }
    for(const track of top.slice(1)){
        if(track.type!=='traf')return bad();
        const fields=list(track.pos,track.end);
        if(fields.length!==3||fields.map(x=>x.type).join('/')!=='tfhd/tfdt/trun')return bad();
        const [h,t,r]=fields;
        if(h.end-h.pos!==12||u(h.pos)!==0x20020||t.end-t.pos!==12||u(t.pos)!==0x1000000)return bad();
        const id=u(h.pos+4),flags=u(r.pos),count=u(r.pos+4);
        if(!id||seen.has(id)||(!history.has(id)&&ordinal>1)||
           ![0x1000301,0x1000305].includes(flags)||!count||count>8192||u(r.pos+8)!==offset)return bad();
        if(info&&id!==info.video&&id!==info.audio)return bad();
        seen.add(id);
        let position=r.pos+12+(flags&4?4:0);
        let stamp=data.getBigUint64(t.pos+4);
        if(position+count*8!==r.end)return bad();
        if(ranges&&!ranges.has(id))ranges.set(id,{first:stamp});
        for(let i=0;i<count;i++){
            const duration=u(position),size=u(position+4);
            if(!duration||!size||(history.has(id)&&stamp<=history.get(id)))return bad();
            if(remember&&info&&id===info.audio)remember(at+offset,size,stamp);
            if(rows&&info&&id===info.audio)rows.push({at:at+offset,size,stamp});
            history.set(id,stamp);stamp+=BigInt(duration);position+=8;offset+=size;
        }
        if(ranges)ranges.get(id).end=stamp;
    }
    return offset-bytes.byteLength;
}
// The first tested MP4 route is H.264 with stereo LC AAC at 48 kHz from Chromium's recorder.
// For other layouts, keep the interrupted file private until its own reader verifies it.
function audioInfo(bytes,allowInterleaved=false){
    const v=new DataView(bytes),u=p=>v.getUint32(p);
    const bad=()=>{throw Error('Unsupported interrupted MP4 tracks.');};
    function find(container,type,skip=0){
        const list=[];
        for(let i=container.at+skip; i<container.end;){
            if(container.end-i<8)return bad();
            const size=u(i),tag=String.fromCharCode(...new Uint8Array(bytes,i+4,4));
            if(size<8||i+size>container.end)return bad();
            if(tag===type)list.push({at:i+8,end:i+size});
            i+=size;
        }
        return list
    }
    function one(container,type,skip=0){
        const kids=find(container,type,skip);
        if(kids.length!==1)return bad();
        return kids[0];
    }
    const tracks=find({at:8,end:bytes.byteLength},'trak');
    if(tracks.length!==2)return bad();
    const types=new Map();
    let videoClock,version;
    for(const track of tracks){
        const tkhd=one(track,'tkhd'),mdia=one(track,'mdia'),hdlr=one(mdia,'hdlr'),mdhd=one(mdia,'mdhd');
        if(tkhd.end-tkhd.at<24||mdhd.end-mdhd.at<24||hdlr.end-hdlr.at<12)return bad();
        version??=v.getUint8(tkhd.at);
        if(v.getUint8(tkhd.at)!==version||v.getUint8(mdhd.at)!==version)return bad();
        if(version!==1 && !(allowInterleaved&&version===0&&tkhd.end-tkhd.at===84&&mdhd.end-mdhd.at===24))return bad();
        const slot=version===1?20:12;
        const id=u(tkhd.at+slot),code=u(hdlr.at+8);
        if(!id||types.has(code))return bad();
        types.set(code,id);
        const stsd=one(one(one(mdia,'minf'),'stbl'),'stsd');
        if(stsd.end-stsd.at<8||u(stsd.at+4)!==1)return bad();
        if(code===0x76696465){const video=one(stsd,'avc1',8);
            if(!version){
                const record=one(video,'avcC',78);
                if(record.end-record.at<7||v.getUint8(record.at)!==1)return bad();
            }
            videoClock=u(mdhd.at+slot);continue}
        if(code!==0x736f756e||u(mdhd.at+slot)!==48000)return bad();
        const mp4a=one(stsd,'mp4a',8);
        if(mp4a.end-mp4a.at<28||v.getUint16(mp4a.at+16)!==2||u(mp4a.at+24)!==48000*65536)return bad();
        const desc=one(mp4a,'esds',28);
        const config=new Uint8Array(bytes,desc.at,desc.end-desc.at);
        const actual=Array.from(config,b=>b.toString(16).padStart(2,'0')).join('');
        if(!version){
            if(actual!=='00000000038080802200000004808080144014001800000000000002ee0005808080021190068080800102')return bad();
        }else if(actual!=='00000000038080801c00000004808080144015000000000000000000000005808080021190')return bad();
    }
    if(types.size!==2||types.get(0x736f756e)===types.get(0x76696465))return bad();
    if(!version){
        if(videoClock!==600||types.get(0x736f756e)!==1||types.get(0x76696465)!==2)return bad();
        const records=find(one({at:8,end:bytes.byteLength},'mvex'),'trex');
        if(records.length!==2||records.some(({at,end},i)=>end-at!==24||u(at)!==0||u(at+4)!==i+1||
            u(at+8)!==1||u(at+12)||u(at+16)||u(at+20)))return bad();
    }
    return {audio:types.get(0x736f756e),video:types.get(0x76696465),videoClock,interleaved:version===0};
}
async function verifyAac(interleaved=false,signal){
    const config={codec:'mp4a.40.2',numberOfChannels:2,sampleRate:48000,description:new Uint8Array([0x11,0x90])};
    const unavailable=note=>interleaved?new AudioPreviewUnavailable(note):Error(note);
    if(!globalThis.AudioDecoder||!globalThis.EncodedAudioChunk||
        !(await AudioDecoder.isConfigSupported(config).catch(()=>null))?.supported)
        throw unavailable('AAC checks are unavailable in this browser.');
    const expected=[];
    let samples=0,packets=0,failed=false,mediaFirst=null,mediaLast=null;
    const decoder=new AudioDecoder({
        output(value){
            try{
                if(value.numberOfChannels!==2||value.sampleRate!==48000||value.numberOfFrames<1)failed=true;
                if(interleaved&&(value.numberOfFrames!==1024||expected.shift()!==value.timestamp))failed=true;
                samples+=value.numberOfFrames;
            }finally{value.close()}
        },
        error(){failed=true}
    });
    try{decoder.configure(config)}
    catch{
        if(decoder.state!=='closed')decoder.close();
        throw unavailable('The AAC decoder could not start.');
    }
    return {
        async read(file,rows){
            if(!rows.length||rows.length>256)throw Error('Unexpected audio layout.');
            // Interleaved runs can have large video packets between them. Read
            // contiguous audio only, under the existing per-fragment byte bound.
            let previous=-1,total=0;
            for(const {at,size,stamp} of rows){
                if(!Number.isSafeInteger(at+size)||at<previous||size<=0||at+size>file.size||
                   (total+=size)>1048576)throw Error('Incomplete audio range.');
                if(stamp>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Audio timestamp cannot be verified.');
                previous=at+size;
            }
            for(let i=0;i<rows.length;){
                signal?.throwIfAborted();
                const start=rows[i].at;
                let j=i,end=start;
                while(j<rows.length&&rows[j].at===end)end+=rows[j++].size;
                const block=await file.slice(start,end).arrayBuffer();
                if(block.byteLength!==end-start)throw Error('Missing audio data.');
                signal?.throwIfAborted();
                for(;i<j;i++){
                    // Preserve AAC overlap across fragments. Flush only at the end of
                    // the verified stream and bound the number of outstanding packets.
                    if(packets*1024-samples>=128*1024){
                        const startWait=performance.now();
                        while(packets*1024-samples>=64*1024){
                            signal?.throwIfAborted();
                            if(failed||performance.now()-startWait>3500)throw unavailable('Audio preview stalled.');
                            await new Promise(resolve=>setTimeout(resolve,8));
                        }
                    }
                    if(failed)throw unavailable('AAC preview decoding failed.');
                    const {at,size,stamp}=rows[i];
                    const timestamp=Math.round(Number(stamp)*1e6/48000);
                    if(mediaFirst===null)mediaFirst=timestamp;
                    mediaLast=timestamp;
                    if(interleaved)expected.push(timestamp);
                    try{decoder.decode(new EncodedAudioChunk({type:'key',timestamp,data:new Uint8Array(block,at-start,size)}))}
                    catch{throw unavailable('AAC preview decoding failed.')}
                    packets++;
                }
            }
        },
        async finish(){
            signal?.throwIfAborted();
            try{await decoder.flush()}
            catch{throw unavailable('AAC preview decoding failed.')}
            if(failed||expected.length||samples!==packets*1024)
                throw unavailable('The audio decoder did not return every sample block in order.');
        },
        close(){if(decoder.state!=='closed')decoder.close()},
        result(){return {samples,packets,mediaFirst,mediaLast}}
    }
}

async function boxes(file,signal,aac,summary=null,remember=null){
    const strict=!!aac||!!summary;
    const ranges=summary?new Map():null;
    let info;
    let mediaSize;
    const history=new Map();
    let off=0,n=0;
    while(off<file.size){
        signal.throwIfAborted();
        const bytes=await file.slice(off,off+8).arrayBuffer();
        if(bytes.byteLength!==8)throw Error('An MP4 box is unfinished.');
        const size=new DataView(bytes).getUint32(0);
        const kind=String.fromCharCode(...new Uint8Array(bytes,4,4));
        const wanted=n<2?['ftyp','moov'][n]:n%2?'mdat':'moof';
        if(size<=8||off+size>file.size||kind!==wanted||(!summary&&n>=2048))
            throw Error('The last checked byte is not a verified fragment boundary.');
        if(strict&&kind==='moov'){
            if(size>131072)throw Error('Unsupported recording metadata.');
            info=audioInfo(await file.slice(off,off+size).arrayBuffer(),!!summary);
        }
        if(strict&&kind==='moof'){
            if(size>131072)throw Error('Recording headers exceed the local check.');
            const rows=aac?[]:null;
            mediaSize=inspectFragment(await file.slice(off,off+size).arrayBuffer(),n/2,history,off,info,rows,ranges,remember);
            if(aac)await aac.read(file,rows);
        }
        if(strict&&kind==='mdat'&&mediaSize!==size)throw Error('The media size differs from the recorded sample sizes.');
        off+=size;n++;
    }
    if(n<4||n%2!==0)throw Error('No complete picture and sound fragment.');
    if(summary){
        const times=(id,scale)=>{
            const range=ranges.get(id);
            if(!range||!scale||range.end>BigInt(Number.MAX_SAFE_INTEGER)||range.end<=range.first)
                throw Error('Track timing is unavailable.');
            return Number(range.end-range.first)/scale;
        };
        if(info.interleaved)summary.interleaved=true;
        summary.video=times(info.video,info.videoClock);
        summary.audio=times(info.audio,48000);
    }
    return (n-2)/2;
}
class AudioPreviewUnavailable extends Error {}
function playbackCheck(){
    const v=document.createElement('video');
    const tap=typeof v.captureStream==='function'&&typeof MediaStreamTrackProcessor==='function';
    return {v,tap,seconds:tap?90:12};
}
async function verify(file,dialog,signal,retain=false,check=playbackCheck()){
    const {v,tap,seconds}=check;
    // Check the complete stored prefix before deciding whether playback fits.
    // This never converts a decoder error into a successful header check.
    const summary={};
    // Keep only 2.048 s of audio packet locations while checking headers.
    // No payload reaches a decoder before the complete prefix is verified.
    const last=[],limit=96;
    let cursor=0;
    const remember=(at,size,stamp)=>{
        last[cursor]={at,size,stamp};
        cursor=(cursor+1)%limit;
    };
    const fragments=await boxes(file,signal,null,summary,retain?null:remember);
    if(retain)return {fragments,headers:summary};
    if(summary.video>seconds||summary.audio>seconds||fragments>1023||(!tap&&file.size>16*1048576)){
        signal.throwIfAborted();
        const rows=last.slice(cursor).concat(last.slice(0,cursor));
        let decoder;
        try{
            decoder=await verifyAac(!!summary.interleaved,signal);
            await decoder.read(file,rows);
            await decoder.finish();
            signal.throwIfAborted();
            return {fragments,headers:summary,tail:decoder.result()};
        }catch(error){
            signal.throwIfAborted();
            throw new AudioPreviewUnavailable('The end of the audio could not be decoded.');
        }finally{decoder?.close()}
    }
    // Whole-file Web Audio rejects some playable fragmented MP4s. Decode the
    // original AAC packets only for the exact supported track description.
    const interleaved=summary.interleaved===true;
    const aac=tap||interleaved||globalThis.AudioDecoder?await verifyAac(interleaved,signal):null;
    if(aac){
        try{await boxes(file,signal,aac,interleaved?{}:null);await aac.finish()}finally{aac.close()}
    }
    const decoded=aac?.result();
    if(!aac){
        const bytes=await file.arrayBuffer();
        signal.throwIfAborted();
        let audio;
        try{audio=await new OfflineAudioContext(2,1024,48000).decodeAudioData(bytes)}
        catch{throw new AudioPreviewUnavailable('This browser could not decode the audio for preview.')}
        if(!audio.numberOfChannels||!audio.length||!Number.isFinite(audio.duration)||audio.duration>seconds)
            throw new AudioPreviewUnavailable('Audio could not be verified within the short recovery limit.');
    }
    signal.throwIfAborted();
    const url=URL.createObjectURL(file);
    let frames=0,timer,abort;
    try{
        v.playsInline=v.muted=true;v.width=4;v.height=4;
        v.setAttribute('aria-hidden','true');dialog.append(v);
        await new Promise((ok,no)=>{
            const fail=()=>no(Error('The interrupted recording cannot play through here.'));
            abort=fail;signal.addEventListener('abort',fail,{once:true});
            timer=setTimeout(fail,tap?102000:15000);
            v.onerror=fail;
            v.onloadedmetadata=()=>{
                if(!Number.isFinite(v.duration)||v.duration<=0||v.duration>seconds||!v.videoWidth||!v.videoHeight)return fail();
                const frame=()=>{frames++;if(!v.ended&&!signal.aborted)v.requestVideoFrameCallback(frame)};
                v.requestVideoFrameCallback(frame);
                v.play().catch(fail)
            };
            v.onended=()=>{
                if(frames<2||v.currentTime<=0)return fail();
                ok();
            };
            v.src=url;
        });
        return {fragments,frames,seconds:v.duration,decoded};
    }finally{
        clearTimeout(timer);signal.removeEventListener('abort',abort);
        v.onended=v.onloadedmetadata=v.onerror=null;
        v.pause();v.removeAttribute('src');v.load();URL.revokeObjectURL(url);v.remove();
    }
}
function stopDescription(reason){
    switch(reason){
        case 'reserve':return 'Low browser quota stopped this recording early. Check the ending.';
        case 'quota-unknown':return 'Browser quota became unavailable. Recording stopped early. Check the ending.';
        case 'input':return 'Input interrupted. Check the ending.';
        case 'manual':return 'Stopped manually.';
        default:return 'Stop reason unavailable. Check the ending.';
    }
}
async function savedChoices(dialog,signal,open,controls){
    const region=dialog.querySelector('#camera-saved'),status=dialog.querySelector('#camera-saved-status'),
          list=dialog.querySelector('#camera-recordings'),button=dialog.querySelector('#camera-reopen');
    const live=()=>!signal.aborted&&dialog.open;
    region.hidden=true;
    list.replaceChildren(new Option('Choose a recording',''));
    list.disabled=button.disabled=true;
    signal.addEventListener('abort',()=>{
        region.hidden=true;status.textContent='';
        button.onclick=list.onchange=null;
        list.replaceChildren();
    },{once:true});
    let skipped=0;
    const items=[];
    try{
        const root=await navigator.storage.getDirectory();
        for await(const [id,dir] of root.entries()){
            if(!live())return;
            if(dir.kind!=='directory'||!/^videobench-recording-[a-f0-9-]{36}$/.test(id))continue;
            try{items.push(await readSeal(dir,id))}
            catch(e){if(e.name!=='NotFoundError')skipped++}
        }
    }catch{
        if(live()){region.hidden=false;status.textContent='Saved recordings are unavailable in this browser.'}
        return;
    }
    if(!live()||!items.length&&!skipped)return;
    region.hidden=false;
    const message=skipped?' Some recordings have unreadable or older receipts.':'';
    const summary=(items.length?'Stored in this browser. Review before replacing a deck.':'No verified recording available.')+message;
    status.textContent=summary;
    if(!items.length)return;
    items.sort((a,b)=>b.name.slice(7).localeCompare(a.name.slice(7)));
    items.forEach(({name,size,root,stopReason},i)=>{
        const label=stopReason==='reserve'?'Low browser quota · ':stopReason==='quota-unknown'?'Quota unknown · ':
            stopReason==='input'?'Interrupted · ':'';
        list.add(new Option(label+name+' · '+size.toLocaleString()+' bytes · '+root.slice(0,8),String(i)));
    });
    list.disabled=false;
    list.onchange=()=>{
        button.disabled=!list.value;
        status.textContent=list.value?stopDescription(items[Number(list.value)].stopReason):summary;
    };
    button.onclick=async event=>{
        if(!event.isTrusted||!live()||button.disabled||!list.value||controls.busy())return;
        const choice=items[Number(list.value)];
        list.disabled=button.disabled=true;
        controls.setBusy(true);
        status.textContent='Checking saved bytes in this browser…';
        try{
            const result=await prefixFile(choice.id,signal,status,choice);
            if(!live())return;
            if(result.copy.name!==choice.name||result.copy.size!==choice.size||result.copy.type!==choice.type)
                throw Error('Recording changed.');
            open(result.copy,result.parts,stopDescription(choice.stopReason));
        }catch{
            if(!live())return;
            status.textContent='Cannot verify this recording. Check the stored files or choose a different take. Both decks are unchanged.';
            list.value='';list.disabled=false;
            controls.setBusy(false);
        }
    };
}
function offerFolder(dialog,signal,open,controls){
    const get=id=>dialog.querySelector('#camera-folder-'+id);
    const panel=get('review'),files=get('files'),select=get('browse'),note=get('status'),save=get('save');
    const canPick='webkitdirectory' in files;
    const canDrop=typeof DataTransferItem!=='undefined'&&typeof DataTransferItem.prototype.getAsFileSystemHandle==='function';
    panel.hidden=!canPick&&!canDrop;
    select.hidden=!canPick;
    let url;
    const live=()=>!signal.aborted&&dialog.open;
    const reset=()=>{
        if(url)URL.revokeObjectURL(url);
        url=null;save.hidden=true;save.removeAttribute('href');save.removeAttribute('download');
        files.value='';
        note.textContent='Select one videobench-recording folder'+(canDrop?' or drop it here':'')+'. Reads locally. Original files stay in place.';
    };
    reset();
    signal.addEventListener('abort',()=>{
        reset();panel.hidden=true;panel.ondrop=panel.ondragover=select.onclick=files.onchange=null;
    },{once:true});
    async function inspect(selection){
        controls.setBusy(true);
        note.textContent='Checking the selected folder locally…';
        try{
            const found=await prefixFile(null,signal,note,null,await selection);
            if(!live())return;
            if(found.receipt){
                open(found.copy,found.parts,stopDescription(found.receipt.stopReason));return;
            }
            note.textContent='Checking the recovered picture and sound. Short recordings play muted.';
            const proof=await verify(found.copy,dialog,signal);
            if(!live())return;
            url=URL.createObjectURL(found.copy);
            save.href=url;save.download=found.copy.name;save.hidden=false;
            save.textContent=proof.headers?'Save unplayed partial MP4':'Save partial MP4';
            const playback=proof.headers?
                'Headers checked. Last '+proof.tail.packets+' AAC packets decoded separately. Earlier sound and playback unverified. ':
                proof.seconds.toFixed(2)+' s played locally. Preview muted. '+
                (proof.decoded?proof.decoded.samples.toLocaleString()+' stereo sample frames decoded separately. ':'');
            note.textContent=partialLabel(found)+
                found.parts+' storage parts joined as one take. '+playback+
                (found.lost?'':found.ignored.toLocaleString()+' extra bytes excluded. ')+'Check sync before use.'+unchanged;
        }catch(e){
            if(!live())return;
            note.textContent='No copy offered. '+(e.name==='Error'?e.message:'Check folder access and select the recording again.')+unchanged;
        }finally{if(live())controls.setBusy(false)}
    }
    select.onclick=e=>{
        if(!live()||controls.busy()||!e.isTrusted)return;
        reset();files.click();
    };
    files.onchange=e=>{
        if(!live()||controls.busy()||!e.isTrusted||!files.files?.length)return;
        const picked=Array.from(files.files);
        // WebKit can strip the selected relative path when a File crosses to the worker.
        // Capture it from this same trusted selection and bind to the original File list.
        reset();void inspect({files:picked,paths:picked.map(file=>file.webkitRelativePath)});
    };
    panel.ondragover=e=>e.preventDefault();
    panel.ondrop=e=>{
        e.preventDefault();
        if(!live()||controls.busy()||!e.isTrusted)return;
        reset();
        const items=e.dataTransfer?.items;
        if(!canDrop||items?.length!==1||items[0].kind!=='file'){
            note.textContent='Select one complete recording folder.'+unchanged;return;
        }
        void inspect(items[0].getAsFileSystemHandle().then(handle=>({handle})));
    };
}

export function offerRecovery(dialog,preview,open,blocked=()=>false){
    const region=dialog.querySelector('#camera-recovery'),note=dialog.querySelector('#camera-partial'),
      inspect=dialog.querySelector('#camera-inspect'),save=dialog.querySelector('#camera-copy');
    const retain=dialog.querySelector('#camera-retain'),list=dialog.querySelector('#camera-partials');
    const hide=()=>{inspect.hidden=save.hidden=true;if(retain)retain.hidden=true};
    const enable=value=>{
        list.disabled=!value||list.options.length<2;
        inspect.disabled=!value||!list.value;
        if(retain)retain.disabled=inspect.disabled;
    };
    const controller=new AbortController(),{signal}=controller;
    let url,retry;
    const clearCopy=()=>{
        if(url)URL.revokeObjectURL(url);
        url=null;retry=null;save.hidden=true;save.textContent='Save partial MP4';
        save.removeAttribute('href');save.removeAttribute('download');
    };
    const reset=()=>{
        list.onchange=null;list.replaceChildren();clearCopy();
        region.hidden=true;enable(false);hide();note.textContent='';
    };
    reset();
    let busy=false;
    function setBusy(value){
        busy=value;preview.disabled=value||blocked();enable(!value);
        for(const id of ['camera-folder-browse','camera-destination'])dialog.querySelector('#'+id).disabled=value;
    }
    if(open){
        const controls={busy:()=>busy,setBusy};
        offerFolder(dialog,signal,open,controls);
        void savedChoices(dialog,signal,open,controls);
    }
    interruptedChoices(signal).then(({items,unreadable})=>{
        if(signal.aborted||!dialog.open||(!items.length&&!unreadable))return;
        region.hidden=false;
        const warning=unreadable?' Some checkpoints are unavailable. Close any active recording and reopen Tuner to retry.':'';
        if(!items.length){note.textContent='No readable checkpoint.'+warning;return}
        list.add(new Option('Choose an interrupted recording',''));
        items.forEach(({filename,end,stamp},i)=>{
            list.add(new Option((i+1)+' · '+filename+' · '+end.toLocaleString()+' bytes · '+stamp.slice(0,8),String(i)));
        });
        const selected=()=>list.value?items[Number(list.value)]:null;
        const refresh=()=>{
            clearCopy();
            const choice=selected();
            inspect.hidden=!choice;
            if(retain)retain.hidden=!choice;
            enable(!busy);
            note.textContent=(choice?choice.filename+' · '+choice.end.toLocaleString()+
                ' bytes in checkpoint. Recover without playback checks bytes and headers only. Sound stays unverified.':
                'Choose one take before checking its saved bytes.')+warning;
        };
        list.onchange=refresh;
        if(items.length===1&&!unreadable)list.selectedIndex=1;
        refresh();
        const check=async e=>{
            const choice=selected();
            if(!choice||!e.isTrusted||signal.aborted||!dialog.open||inspect.disabled||busy)return;
            const raw=e.currentTarget===retain,playback=playbackCheck();
            if(retry&&!raw)return;
            let found;
            setBusy(true);
            note.textContent=raw?'Checking saved bytes and headers only.':'Checking saved fragments. Short recordings play muted for up to '+playback.seconds+' seconds. Longer recordings check up to 96 AAC packets at the end.';
            try{
                found=await prefixFile(choice.id,signal,note,null,null,choice);
                // A separate, deliberate header-only retry must cover exactly the same take.
                if(retry&&(retry.root!==found.root||retry.size!==found.copy.size||
                    retry.count!==found.count||retry.name!==found.copy.name))
                    throw Error('This interrupted recording changed. Reopen Tuner.');
                if(signal.aborted)return;
                const proof=await verify(found.copy,dialog,signal,raw,playback);
                if(signal.aborted||!dialog.open||choice!==selected())return;
                url=URL.createObjectURL(found.copy);
                save.href=url;save.download=found.copy.name;save.hidden=false;
                const header=proof.headers;
                const detail=header?
                    (proof.tail?'This take exceeds the short playback check. Last '+proof.tail.packets+
                        ' AAC packets decoded separately ('+proof.tail.samples.toLocaleString()+' stereo sample frames). Earlier sound and playback unverified. ':
                        'Bytes and headers checked only. Playback and sound unverified. ')+
                    'Video '+header.video.toFixed(2)+' s, audio '+header.audio.toFixed(2)+' s by header. ':
                    proof.seconds.toFixed(2)+' s played locally. Preview muted. '+
                    (proof.decoded?proof.decoded.samples.toLocaleString()+' stereo sample frames decoded separately. ':'');
                if(header)save.textContent='Save unplayed partial MP4';
                note.textContent=partialLabel(found)+(found.parts>1?found.parts+' storage parts joined as one take. ':'')+detail+proof.fragments+' complete fragments. '+
                    (found.lost?'':found.ignored.toLocaleString()+' unconfirmed bytes excluded. ')+'Check sync before use.'+unchanged;
            }catch(err){
                if(signal.aborted||choice!==selected())return;
                if(!raw&&retain&&found?.root&&err instanceof AudioPreviewUnavailable){
                    retry={root:found.root,size:found.copy.size,count:found.count,name:found.copy.name};
                    note.textContent=incomplete+err.message+' No copy offered. Choose Recover without playback to recheck bytes and headers only.'+unchanged;
                }else{
                    note.textContent=incomplete+(err.name==='Error'?err.message:'Playback could not be verified.')+' No copy offered.'+unchanged;
                }
            }finally{
                if(!signal.aborted){
                    if(choice===selected()){inspect.hidden=true;if(retain)retain.hidden=raw||!retry}
                    setBusy(false);
                }
            }
        };
        inspect.onclick=check;
        if(retain)retain.onclick=check;
    }).catch(()=>{
        if(!signal.aborted){region.hidden=false;note.textContent='Recording storage could not be inspected.'+unchanged}
    });
    return ()=>{if(!signal.aborted){controller.abort();setBusy(false);reset();inspect.onclick=null;if(retain)retain.onclick=null}};
}
