// Isolated long-file preview. No media leaves this page's local workers.
// The caller may offer an explicit load on B. No automatic downloads.
import {MAX_SOURCE_BYTES,SOURCE_LIMIT_TEXT} from './file-input.mjs';
import {writerProfile} from './profile.mjs';
import {inspectSource,assertDecision} from './preflight.mjs';
import {startEncode} from './supervisor.mjs';
import {groupSize,MAX_STANDALONE_BYTES} from './long-hls.mjs';
import {freeStorage,hlsProfile,hlsReserve,startHLS} from './hls.mjs';

function displayRate(ticks){
    switch(ticks){
    case 3753.75:return '23.976 (24000/1001)';
    case 3003:return '29.97 (30000/1001)';
    case 1501.5:return '59.94 (60000/1001)';
    default:return String(90000/ticks);
    }
}

const MiB=1048576;
const size=n=>(n/MiB).toFixed(1)+' MiB';
// Use the completed video span for both averages. H.264 bytes are counted
// before packaging. The whole file includes audio, tables and packet overhead.
function outputAverages(file,receipt,decision){
    const {bytes,packets,videoPES,report}=receipt;
    const {encoded,pictureTicks,codedBytes}=report;
    if(!Number.isSafeInteger(encoded) || encoded<=0 || encoded!==videoPES || encoded!==decision.frames ||
       !Number.isSafeInteger(pictureTicks*4) || pictureTicks<=0 || pictureTicks!==decision.pictureTicks ||
       !Number.isSafeInteger(bytes) || bytes<=0 || bytes!==file.size || !Number.isSafeInteger(packets) || bytes!==packets*188)
        return 'Averages unavailable';
    const seconds=encoded*pictureTicks/90000;
    const rate=n=>(n*8/seconds/1e6).toFixed(2)+' Mb/s';
    const video=Number.isSafeInteger(codedBytes) && codedBytes>0 && codedBytes<bytes?rate(codedBytes):'unavailable';
    return 'Encoded H.264 avg '+video+' · TS file avg '+rate(bytes)+' over '+Number(seconds.toFixed(3))+' s of video';
}

const requireValue=(ok,why)=>{if(!ok)throw Error(why)};
async function loadModule(signal){
    const url=new URL('./pump.wasm',import.meta.url);
    requireValue(url.origin===location.origin && (location.hostname==='127.0.0.1' ||
        (location.origin==='https://ensomnia.net' && document.querySelector('meta[name="videobench-file-ts"][content="hosted"]'))),
        'Open VideoBench on the supported host to use full-file encoding.');
    const bytes=await new Promise((resolve,reject)=>{
        signal.throwIfAborted();
        const worker=new Worker(new URL('./load-module.js',import.meta.url));
        const abort=()=>finish(null);
        const timer=setTimeout(abort,30000);
        function finish(body){
            clearTimeout(timer);
            signal.removeEventListener('abort',abort);
            worker.terminate();
            if(body instanceof ArrayBuffer && body.byteLength===762428)resolve(body);
            else reject(Error('The local encoder module is unavailable. Reload this page and try again.'));
        }
        worker.onmessage=({data})=>finish(data);
        worker.onmessageerror=abort;
        worker.onerror=event=>{event.preventDefault();abort()};
        signal.addEventListener('abort',abort,{once:true});
    });
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    requireValue([...digest].map(n=>n.toString(16).padStart(2,'0')).join('')===
        '539ad0db92272606bd88efbaff22041fe132a6fa5e7f0bc6513404145be5b973','Local encoder verification failed.');
    signal.throwIfAborted();
    return WebAssembly.compile(bytes);
}

const videoTargets=[3e6,6e6,9e6,12e6];
async function capacity(decision,options){
    // Use one estimate for the selected target and every enabled lower option.
    // A suggestion never changes the selection or authorizes an encode.
    const {seconds,output:{bitrate}}=decision, budget=MAX_STANDALONE_BYTES;
    const estimate=rate=>Math.ceil(8*MiB + seconds*(rate*1.25+500000)/8);
    const reserve=estimate(bitrate);
    requireValue(Number.isFinite(seconds) && seconds>0 && videoTargets.includes(bitrate) &&
        Number.isSafeInteger(reserve) && reserve>0,'Check the duration and video target again.');
    const over=reserve>budget;
    const lower=Array.from(options).filter(option=>!option.disabled)
        .map(option=>Number(option.value))
        .filter(rate=>videoTargets.includes(rate) && rate<bitrate && estimate(rate)<=budget)
        .sort((a,b)=>b-a);
    const limit='The estimate exceeds the 8 GiB TS file budget. ';
    if(over && !lower.length)throw Error(limit+'Choose a shorter source.');
    const free=await freeStorage();
    requireValue(free!==null,(over?limit:'')+'Available browser storage is unknown. Check the file again.');
    // The ZIP is optional. Its estimate must never force a lower TS target.
    if(!over && reserve<=free){
        const combined=reserve+hlsReserve(reserve);
        return {reserve,combined,limited:free<combined};
    }
    const rate=lower.find(value=>estimate(value)<=free);
    const reason=over?limit+(rate===lower[0]?'':'Browser storage also limits the available rates. '):
        'Browser storage is too low for the estimated '+size(reserve)+'. ';
    if(rate)throw Error(reason+'Select '+rate/1e6+' Mb/s under Video target to recheck the full file. Picture quality may decrease.');
    throw Error(reason+'Free up browser storage or choose a shorter source.');
}
const storageSize=n=>n>=1024*MiB?(Math.ceil(n*100/(1024*MiB))/100).toFixed(2)+' GiB':
    (Math.ceil(n*10/MiB)/10).toFixed(1)+' MiB';
function storageNote({reserve,combined,limited}){
    const large=hlsReserve(reserve)>=0xffffffff?'Large HLS downloads may require a ZIP64 extractor. ':'';
    return 'Estimated browser space · TS alone '+storageSize(reserve)+
        ' · TS and HLS ZIP '+storageSize(combined)+' total. '+
        (limited?'The TS should fit. We recheck ZIP space using the actual TS size when you save HLS. ':'')+
        large+'Downloads need separate space.';
}
function checkPlatform(movie){
    requireValue(movie instanceof File && movie.size>=16 && movie.size<=MAX_SOURCE_BYTES,
        'Choose a local MP4 or MOV up to '+SOURCE_LIMIT_TEXT+'.');
    requireValue(window.isSecureContext && typeof Worker==='function' && typeof VideoEncoder==='function' &&
        typeof VideoDecoder==='function' && typeof WebAssembly==='object' && typeof crypto.randomUUID==='function' &&
        navigator.locks?.request && navigator.storage?.getDirectory && navigator.storage?.estimate,
        'Browser file encoding is unavailable here. Use a browser with local video codecs and temporary file storage.');
}

export function openFileDelivery({dialog,movie,side,current,exit,managed=null}){
    const panel=document.createElement('section');
    panel.id='file-ts-panel';
    panel.setAttribute('aria-labelledby','file-ts-heading');
    const add=(tag,id,text='',parent=panel)=>{
        const element=document.createElement(tag);
        element.id='file-ts-'+id;
        element.textContent=text;
        parent.append(element);
        return element;
    };
    const heading=add('h3','heading','Export MPEG-TS or HLS ZIP');
    heading.tabIndex=-1;
    const summary=add('dl','summary');
    function row(label,id,value) {
        add('dt',id+'-label',label,summary);
        return add('dd',id,value,summary);
    }
    row('Source','name',side.toUpperCase()+' · '+movie.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'')+' · '+size(movie.size));
    const formatRow=row('Picture','video','H.264 High · 1080p · 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps');
    const generalSound='Copy mono or stereo AAC · 44.1 or 48 kHz';
    const audioRow=row('Sound','audio',generalSound);
    const saveOnly='Save TS, HLS ZIP or both. Neither deck changes.';
    const scope=row('Destination','scope',saveOnly);
    add('p','preset','This preset uses the whole movie. Deck trims and other settings do not apply. Keep the original.');
    add('p','picture-limits','Use H.264 in MP4 or MOV at 1920 × 1080, or upright MOV at 1080 × 1920. Portrait pictures fit between black side bars. MOV needs limited-range BT.709 and an upright or supported quarter-turn picture.');
    add('p','audio-limits','Use one mono or stereo AAC-LC track at 44.1 or 48 kHz. With two supported stereo tracks at 48 kHz, choose one by ID. Only that track is saved. In MOV this requires a fast-start landscape file with one track on and the other off in the same alternate group.');
    add('p','size-limits','One video and one audio track can use up to '+SOURCE_LIMIT_TEXT+'. With a second audio track or a recognized timecode track, use 3.5 GiB or less and 48 kHz stereo. You must confirm what to leave out. Each track can have up to 250,000 entries.');
    add('p','scan-limits','Save TS or package it as HLS up to 8 GiB of transport data. Scan B loads up to 256 MiB. For larger files up to 8 GiB it offers a packet summary only.');
    const settings=add('div','settings');
    function select(id,label,options,initial){
        const field=add('label',id+'-field',label,settings);
        const menu=add('select',id,'',field);
        for(const [n,text] of options)menu.add(new Option(text,n));
        menu.value=String(initial);
        menu.addEventListener('change',async()=>{
            if(closed || !['idle','review'].includes(phase))return;
            if(phase==='review')await reset('Settings changed.');
            await inspect();
        });
        return menu;
    }
    const rate=select('rate','Video target (VBR)',videoTargets.map(n=>[n,n/1e6+' Mb/s']),6e6);
    const gop=select('gop','Keyframes every',[[1,'About 1 second'],[2,'About 2 seconds']],2);
    const audioField=add('label','sound-field','Export one AAC track',settings);
    const audioMenu=add('select','sound-menu','',audioField);
    const hideAudio=hide=>{audioField.hidden=hide;audioField.style.display=hide?'none':''};
    hideAudio(true);
    audioMenu.autocomplete='off';
    audioMenu.onchange=async()=>{
        if(closed || !['idle','review'].includes(phase))return;
        if(phase==='review')await reset('Track changed. Check the current selection.',false,true);
        await inspect();
    };
    const selection=()=>({bitrate:Number(rate.value),keySeconds:Number(gop.value),
        audioId:audioMenu.value?Number(audioMenu.value):null});
    const details=add('p','details');
    const warning=add('p','notice');
    const choice=add('label','tracks');
    const consent=add('input','omit-timecode','',choice);
    consent.type='checkbox';
    consent.autocomplete='off';
    const trackNote=add('span','track-note','',choice);
    choice.hidden=true;
    const target=add('label','load-choice');
    target.hidden=true;
    const loadB=add('input','load-b','',target);
    loadB.type='checkbox';
    loadB.autocomplete='off';
    loadB.checked=false;
    loadB.setAttribute('aria-describedby',scope.id);
    add('span','load-label','Add the TS to this tape and select it on B · up to 96 MiB',target);
    loadB.onchange=()=>{
        scope.textContent=loadB.checked ?
            'Select the verified TS on B. Larger outputs are save only. TS and HLS ZIP downloads are optional.' : saveOnly;
    };
    const space=add('p','space');
    const status=add('p','status');
    status.setAttribute('role','status');
    status.setAttribute('aria-atomic','true');
    const hlsInfo=add('p','hls-info');
    const actions=add('div','actions');
    const button=(id,text,action)=>{
        const control=add('button',id,text,actions);
        control.className='console-key';
        control.type='button';
        control.onclick=action;
        return control;
    };
    const submit=button('confirm','Encode full file',encode);
    submit.setAttribute('aria-describedby','file-ts-scope file-ts-details file-ts-notice file-ts-space');
    const stop=button('stop','Stop',()=>void reset('Stopped. No download requested.'));
    const retry=button('retry','Check file again',inspect);
    const save=button('save','Save TS',saveFile);
    save.setAttribute('aria-describedby','file-ts-notice');
    const archive=button('hls','Save HLS ZIP',saveHLS);
    archive.setAttribute('aria-describedby','file-ts-hls-info file-ts-notice');
    const stopHLS=button('hls-stop','Stop HLS',()=>void cancelHLS());
    const pick=add('input','saved-file','',actions);
    pick.type='file';
    pick.accept='.ts,video/mp2t';
    pick.hidden=true;
    const compare=button('compare','Verify saved file…',()=>{
        if(!requested || phase!=='ready' || !session?.ready)return;
        pick.value='';
        pick.click();
    });
    const cancelCheck=button('cancel-check','Stop verification',()=>{
        if(phase!=='verifying')return;
        verification++;
        set('ready','Verification stopped. You can still save or verify the file.');
    });
    pick.onchange=()=>{
        const file=pick.files[0];
        pick.value='';
        if(file)void readDownload(file);
    };
    let verification=0;
    const back=button('back','Back to deck settings',()=>dismiss());
    dialog.append(panel);
    let session=null,closed=false,url=null,requested=false,phase='idle';
    function set(state,text){
        if(closed)return;
        phase=state;
        panel.dataset.phase=state;
        submit.hidden=state!=='review';
        space.hidden=submit.hidden;
        if(space.hidden)space.textContent='';
        const review=session;
        target.hidden=!managed || state!=='review';
        loadB.disabled=target.hidden;
        if(state==='review' || state==='idle'){
            loadB.checked=false;
            scope.textContent=saveOnly;
        }
        audioMenu.disabled=!['idle','review'].includes(state);
        const omit=state==='review' && review?.decision?.omit;
        choice.hidden=!omit;
        consent.checked=false;
        submit.disabled=!!omit;
        consent.onchange=null;
        trackNote.textContent='';
        if(omit){
            const language=review.decision.language;
            trackNote.textContent=(omit.alternateId?'Track '+omit.alternateId+' is off in the original. ':'')+'Use H.264 track '+omit.videoId+' and stereo AAC track '+omit.audioId+
                ' ('+(language==='unknown'?'language unknown':language)+'). '+
                (omit.otherId?'Omit audio track '+omit.otherId+' ('+omit.otherLanguage+').':'Omit timecode track '+omit.timecodeId+
                    (omit.timecode?' (starting timecode '+omit.timecode.label+')':'')+' from TS and HLS. Keep the original.');
            consent.onchange=()=>{
                if(phase==='review' && isLive(review))submit.disabled=!consent.checked;
            };
        }
        stop.hidden=!['checking','running'].includes(state);
        retry.hidden=state!=='idle';
        save.hidden=state!=='ready';
        archive.hidden=state!=='ready';
        archive.disabled=archive.hidden || !session?.profile || !!session?.hlsDisabled;
        stopHLS.hidden=state!=='packaging';
        hlsInfo.hidden=!session?.ready;
        if(hlsInfo.hidden)hlsInfo.textContent='';
        compare.hidden=state!=='ready'||!requested;
        cancelCheck.hidden=state!=='verifying';
        back.disabled=state==='cleaning';
        rate.disabled=gop.disabled=!['idle','review'].includes(state);
        status.textContent=text;
        status.setAttribute('aria-live',['checking','running','verifying','packaging'].includes(state)?'off':'polite');
    }
    function isLive(s){
        return s===session && !closed && !s.controller.signal.aborted && current();
    }
    function verify(s){
        requireValue(isLive(s),'The source or deck changed. Check the current file again.');
        if(s.decision){
            assertDecision(movie,s.module,s.decision);
            const chosen=selection(),saved=s.decision.output;
            requireValue(chosen.bitrate===saved.bitrate && chosen.keySeconds===saved.keySeconds && chosen.audioId===saved.audioId,
                'The export settings changed. Check the source again.');
        }
    }
    function releaseZipLink(s){
        if(!s?.zipLink)return;
        URL.revokeObjectURL(s.zipLink.url);
        s.zipLink=null;
    }
    async function reset(message,leave=false,keepMenu=false){
        audioRow.textContent=generalSound;
        if(!keepMenu){audioMenu.replaceChildren();hideAudio(true)}
        const s=session;
        session=null;
        s?.controller.abort();
        if(url)URL.revokeObjectURL(url);
        url=null;
        requested=false;
        if(!leave){
            set('cleaning','Releasing temporary storage…');
            details.textContent='';
            warning.textContent='';
        }
        try{
            releaseZipLink(s);
            const released=await Promise.allSettled([s?.archive?.close(),s?.job?.close()]);
            requireValue(released.every(result=>result.status==='fulfilled'),'Storage release failed.');
        }catch{
            if(!leave)set('error','Temporary storage could not be released. Close the player and check the available space.');
            return;
        }
        if(!leave)set('idle',message);
    }
    function dismiss(forced=false){
        if(closed)return true;
        if(!forced && phase==='cleaning')return false;
        if(!forced && session?.retained && (requested || session.zipRequested) &&
           !confirm('Wait for any download to finish before leaving. Keep the TS in this working tape and close?'))return false;
        if(!forced && session?.ready && !session.retained && !confirm((requested || session.zipRequested)?
           'Wait for the browser download to finish before discarding this temporary copy. Discard it now?':
           'The TS is ready but has not been downloaded. Discard it?'))return false;
        closed=true;
        void reset('',true);
        panel.remove();
        exit();
        return true;
    }
    function recover(s,error){
        if(session!==s || closed)return;
        const unconfirmed=/^Encoded AVC (primaries|transfer|matrix|range) mismatch|^Missing encoded color evidence/.test(error?.message);
        const quota=error?.name==='QuotaExceededError' || error?.message==='TS storage exhausted';
        const smaller=s.decision?.output?.bitrate>videoTargets[0]?' Choose a lower video target or a shorter file.':' Choose a shorter file.';
        const reason=quota?'The browser ran out of temporary space. Free up space and check again.'+smaller:
            unconfirmed?'This browser did not confirm limited-range BT.709 on the encoded picture. Try a different browser for this file.':
            error?.name==='NotReadableError'?'The browser could not read this movie. Make sure the file is stored locally, then select it again.':error?.message;
        void reset((requested?'Further download unavailable. ':'No file saved. ')+(reason||'Try another supported file.'));
    }
    async function inspect(){
        if(closed || phase!=='idle' || session)return;
        const s=session={controller:new AbortController()};
        const {signal}=s.controller;
        set('checking','Checking picture timing, color, sound and space…');
        try{
            verify(s);
            checkPlatform(movie);
            s.module=await loadModule(signal);
            verify(s);
            s.decision=await inspectSource(movie,s.module,{signal,output:selection(),onCheck:(percent,timing)=>{
                if(isLive(s) && phase==='checking')
                    status.textContent=(timing?'Checking packet times · ':'Checking source · ')+percent+'%';
            }});
            verify(s);
            const plan=await capacity(s.decision,rate.options);
            verify(s);
            const {frames,seconds,warning:note,language}=s.decision;
            const fps=displayRate(s.decision.pictureTicks);
            audioRow.textContent='Copy '+(s.decision.channels===1?'mono':'stereo')+' AAC · '+(s.decision.audioRate/1000)+' kHz';
            formatRow.textContent='H.264 High · 1080p · '+fps+' fps';
            for(const option of gop.options){
                const pictures=Number(option.value)*groupSize(s.decision.pictureTicks);
                option.textContent=pictures+' frames · '+(pictures*s.decision.pictureTicks/90000)+' s';
            }
            requireValue(typeof note==='string' && note.trim().length,'Missing export review.');
            details.textContent=frames.toLocaleString('en-US')+' pictures · '+s.decision.clockHz+' Hz video clock · '+seconds.toFixed(3)+' s';
            space.textContent=storageNote(plan);
            warning.textContent=note+' The transport file may omit labels'+(language && language!=='unknown'?' ('+language+')':'')+
                ', captions and other metadata. Scan B loads up to 256 MiB, then offers a packet summary only up to 8 GiB. Verify the download here before leaving.';
            set('review','Review these changes before encoding. Keep this window open.');
        }catch(error){
            if(isLive(s) && error.choices){
                await reset(error.message);
                if(closed || phase!=='idle' || !current())return;
                audioMenu.add(new Option('Choose track…',''));
                for(const entry of error.choices)
                    audioMenu.add(new Option('Track '+entry.id+' · '+entry.language+' · Stereo'+(entry.state?' · '+entry.state+' in source':''),String(entry.id)));
                audioMenu.value='';
                hideAudio(false);
                audioMenu.focus();
            }else recover(s,error);
        }
    }
    async function encode(){
        const s=session;
        if(phase!=='review' || !s || (s.decision.omit && (submit.disabled || !consent.checked)))return;
        const retain=managed && loadB.checked;
        if(retain && !managed.confirm())return;
        set('running','Checking the source again before encoding…');
        try{
            verify(s);
            await capacity(s.decision,rate.options);
            verify(s);
            s.job=startEncode({movie,module:s.module,decision:s.decision,current:()=>isLive(s),withAudio:true,
                onCheck:(percent,timing)=>{
                    if(isLive(s) && phase==='running')
                        status.textContent=(timing?'Rechecking packet times · ':'Rechecking source · ')+percent+'%';
                },
                onProgress:({bytes})=>{
                    if(isLive(s) && phase==='running')status.textContent='Encoding · '+size(bytes)+' written to temporary storage.';
                }});
            s.ready=await s.job.ready;
            verify(s);
            const {file,receipt}=s.ready;
            details.textContent=receipt.videoPES.toLocaleString('en-US')+' pictures · '+receipt.report.key+' keyframes · '+receipt.report.audioPackets.toLocaleString('en-US')+
                ' AAC packets · '+size(file.size)+' · Video target '+(s.decision.output.bitrate/1e6)+' Mb/s'+
                ' · '+outputAverages(file,receipt,s.decision);
            s.profile=hlsProfile(s.ready,s.decision);
            if(s.profile){
                const {keys,frames,gop,reserve}=s.profile, last=frames%gop || gop;
                const times=keys===1?'1 segment · '+last+' pictures':
                    last===gop?keys+' segments · '+gop*s.decision.pictureTicks/90000+' s each':
                    keys+' segments · '+gop*s.decision.pictureTicks/90000+' s each except the last ('+last+' of '+gop+' pictures)';
                hlsInfo.textContent='HLS ZIP uses this TS without another encode. '+times+
                    '. Allow '+storageSize(reserve)+' more in the browser plus space for the download. Keep this window open until it finishes.';
                if(file.size>256*MiB)hlsInfo.textContent+=' Scan B offers a packet summary only for this TS. Verify the download here.';
                if(reserve>=0xffffffff)hlsInfo.textContent+=' Large archives may need a ZIP64 extractor.';
            }else hlsInfo.textContent='HLS needs regular keyframes and verified 44.1 or 48 kHz AAC. Use Save TS for this file.';
            scope.textContent='Program 101 · H.264 PID 256 · AAC PID 257';
            if(retain && file.size<=96*MiB){
                status.textContent='Checking transport packets before loading B…';
                const profile=writerProfile(true,s.decision.channels,s.decision.audioRate);
                // Own exactly the checked bytes. Each Blob snapshots one typed
                // array, never a slice backed by the temporary storage handle.
                const parts=[],chunk=188*4096;
                for(let offset=0;offset<file.size;offset+=chunk){
                    const data=new Uint8Array(await file.slice(offset,offset+chunk).arrayBuffer());
                    verify(s);
                    profile.inspect(data);
                    parts.push(new Blob([data]));
                }
                const measured=profile.finish();
                requireValue(['packets','videoPES','audioPES','pcr'].every(k=>measured[k]===receipt[k]),
                    'The retained packets do not match this job.');
                const copy=new File(parts,file.name,{type:'video/mp2t',lastModified:file.lastModified});
                requireValue(copy.size===file.size && copy.name===s.job.name,'The complete TS could not be retained.');
                // Release only this job before committing B. Navigation can
                // interrupt asynchronous pagehide cleanup of a live OPFS file.
                await s.job.close();
                verify(s);
                s.ready=s.detached=Object.freeze({...s.ready,file:copy});
                const install=await managed.prepare(copy,s.controller.signal);
                verify(s);
                if(install===null){
                    set('ready','This browser cannot open the TS on B. B is unchanged. Use Save TS before leaving this screen.');
                    return;
                }
                install();
                s.retained=true;
                set('ready','B selected · Kept in this working tape until removed or cleared. Save is optional.');
            }else set('ready',(retain?'Over 96 MiB. B is unchanged. ':'')+
                'Ready to save. The temporary file is available until you leave this screen.');
        }catch(error){recover(s,error);}
    }
    async function cancelHLS(){
        const s=session;
        if(phase!=='packaging' || !s?.archive)return;
        set('stopping-hls','Stopping HLS and releasing its temporary file…');
        const old=s.archive;
        releaseZipLink(s);
        s.archive=null;
        try{await old.close()}catch{s.hlsDisabled=true}
        if(isLive(s))set('ready',s.hlsDisabled?
            'HLS stopped. Check browser storage after saving the TS.':
            'HLS stopped. No ZIP requested. The TS is still ready.');
    }
    async function saveHLS(){
        const s=session;
        if(phase!=='ready' || !s?.ready || !s.profile || s.hlsDisabled)return;
        const sealed=s.ready;
        const validate=()=>{
            verify(s);
            const expectedState=s.detached===sealed?'closed':'ready';
            requireValue(s.ready===sealed && s.job.state===expectedState && s.job.id===sealed.id &&
                sealed.file.name===s.job.name,'The transport export changed.');
        };
        let active=s.archive;
        set('packaging','Checking available space for the HLS ZIP…');
        try{
            validate();
            if(!active){
                active=s.archive=startHLS({stage:sealed,decision:s.decision,validate,
                    progress:({step,pc})=>{
                        if(phase==='packaging' && s.archive===active){
                            const label={scan:'Checking segments',write:'Writing ZIP',verify:'Verifying ZIP'};
                            status.textContent=label[step]+' · '+pc+'%';
                        }
                    }});
            }
            const file=await active.ready;
            if(phase!=='packaging' || s.archive!==active)return;
            validate();
            const end=new Uint8Array(await file.slice(-22).arrayBuffer());
            if(phase!=='packaging' || s.archive!==active)return;
            validate();
            requireValue(end.length===22 && end[0]===80 && end[1]===75 && end[2]===5 && end[3]===6,
                'The temporary ZIP is unavailable.');
            if(s.zipLink?.file!==file){
                releaseZipLink(s);
                s.zipLink={file,url:URL.createObjectURL(file.slice(0,file.size,'application/zip'))};
            }
            const a=document.createElement('a');
            a.href=s.zipLink.url;
            a.download='VideoBench-'+side.toUpperCase()+'-H264-1080p'+(s.decision.pictureTicks===1501.5?'59.94':s.decision.pictureTicks===3753.75?'23.976':s.decision.pictureTicks===3003?'29.97':String(90000/s.decision.pictureTicks))+'-HLS.zip';
            panel.append(a);
            try{a.click()}finally{a.remove()}
            s.zipRequested=true;
            set('ready','HLS ZIP requested · '+size(file.size)+'. Wait for the download to finish. Extract the folder and open index.m3u8. Save TS remains available.');
        }catch(error){
            if(!isLive(s) || s.archive!==active || phase!=='packaging')return;
            releaseZipLink(s);
            s.archive=null;
            set('stopping-hls','Releasing the incomplete ZIP…');
            try{await active?.close()}catch{s.hlsDisabled=true}
            if(!isLive(s))return;
            const unknown=error?.message==='Available browser storage is unknown.';
            const storageError=error?.name==='QuotaExceededError' || /storage|quota/i.test(error?.message);
            set('ready',s.hlsDisabled?'ZIP cleanup failed. Save the TS and check browser storage.':
                unknown?'Browser storage is unknown. Retry the ZIP or use Save TS.':
                storageError?'No ZIP requested. Free up browser storage or use Save TS.':
                'HLS could not verify this package. No ZIP requested. You can still save the TS.');
        }
    }
    async function saveFile(){
        const s=session;
        if(phase!=='ready' || !s?.ready)return;
        set('saving','Checking the saved packets…');
        try{
            verify(s);
            const {file}=s.ready;
            const packet=new Uint8Array(await file.slice(-188).arrayBuffer());
            verify(s);
            requireValue(packet.length===188 && packet[0]===71,'Temporary output is incomplete. Check the source again.');
            if(!url)url=URL.createObjectURL(file.slice(0,file.size,'video/mp2t'));
            const a=document.createElement('a');
            a.href=url;
            a.download='VideoBench-'+side.toUpperCase()+'-H264-1080p'+(s.decision.pictureTicks===1501.5?'59.94':s.decision.pictureTicks===3753.75?'23.976':s.decision.pictureTicks===3003?'29.97':String(90000/s.decision.pictureTicks))+'.ts';
            panel.append(a);
            a.click();
            a.remove();
            requested=true;
            set('ready','Download requested. Wait for it to finish, then select Verify saved file.'+
                (file.size<=256*MiB?' You can also use MPEG-TS → Scan B.':' Scan B offers a packet summary only above 256 MiB, up to 8 GiB.'));
        }catch(error){recover(s,error);}
    }
    // No URL or deck mutation. Compare a freshly selected File to the current
    // sealed stage, then validate this writer's tables and continuity in chunks.
    async function readDownload(file){
        const s=session;
        if(phase!=='ready' || !requested || !s?.ready)return;
        const turn=++verification;
        const active=()=>turn===verification && isLive(s);
        const {file:stage,receipt}=s.ready;
        set('verifying','Reading the selected download…');
        try{
            verify(s);
            requireValue(file.size===stage.size,'Different file size. Wait for the download to finish and select the saved TS.');
            const profile=writerProfile(true,s.decision.channels,s.decision.audioRate);
            const chunk=188*4096;
            for(let at=0;at<file.size;at+=chunk){
                const end=Math.min(file.size,at+chunk);
                const [actual,wanted]=await Promise.all([file,stage].map(async source=>
                    new Uint8Array(await source.slice(at,end).arrayBuffer())));
                if(!active())return;
                requireValue(actual.length===end-at && wanted.length===actual.length,'Incomplete read. Check the selected file.');
                for(let i=0;i<actual.length;i++)if(actual[i]!==wanted[i])
                    throw Error('The saved bytes differ. Check which TS file you selected.');
                profile.inspect(actual);
                if(at%(chunk*16)===0)status.textContent='Checking file · '+Math.floor(end*100/file.size)+'%';
            }
            const measured=profile.finish();
            verify(s);
            requireValue(['packets','videoPES','audioPES','pcr'].every(k=>measured[k]===receipt[k]),
                'The packet counts differ from this export.');
            set('ready','Verified · All bytes are identical. Program 101 · '+measured.packets.toLocaleString('en-US')+
                ' packets · H.264 PID 256 · AAC PID 257. Playback was not tested.');
        }catch(e){
            if(active())set('ready','Not verified. '+(e?.message||'Select this export again.'));
        }
    }
    return {current,dismiss,start(){heading.focus();void inspect();}};
}
