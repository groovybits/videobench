import {ceilings,limit,minLevel,validLevel,avcCodec} from './levels.mjs';
// Isolated long-file preview. No media leaves this page's local workers.
// The caller may offer an explicit load on B. No automatic downloads.
import {MAX_SOURCE_BYTES,SOURCE_LIMIT_TEXT} from './rate/file-ts/file-input.mjs';
import {writerProfile} from './rate/file-ts/profile.mjs';
import {createResolver} from './resolver.mjs';
import * as hdWriter from './hd/file-ts/supervisor.mjs';
import * as hdHls from './hd/file-ts/hls.mjs';
import * as rateHls from './rate/file-ts/hls.mjs';
import * as rateWriter from './rate/file-ts/supervisor.mjs';
import {groupSize,deliverySpan,conversionTicks,rateValue,displayRate,MAX_STANDALONE_BYTES} from './rate/file-ts/long-hls.mjs';
import {freeStorage,hlsReserve} from './rate/file-ts/hls.mjs';

import {hasInterrupted,pending,transfer} from './handoff.mjs';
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
function modules(signal){
    const load=role=>async()=>{
        signal.throwIfAborted();
        const worker=new Worker(new URL('./module-worker.mjs',import.meta.url),{type:'module'});
        let timer,stop;
        try {
            const bytes=await new Promise((resolve,reject)=>{
                stop=()=>reject(signal.reason);
                timer=setTimeout(()=>resolve(null),30000);
                signal.addEventListener('abort',stop,{once:true});
                worker.onmessage=({data})=>resolve(data);
                worker.onmessageerror=()=>resolve(null);
                worker.onerror=event=>{event.preventDefault();resolve(null)};
                worker.postMessage(role);
            });
            signal.throwIfAborted();
            requireValue(bytes instanceof ArrayBuffer,
                'The local video module is unavailable. Reopen this player and try again.');
            return new File([bytes],'verified-video-module.wasm');
        } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort',stop);
            worker.terminate();
        }
    };
    return Object.freeze({hd:load('hd'),rate:load('rate'),decoder:load('decoder')});
}

const videoTargets=[3e6,6e6,9e6,12e6];
const validTarget=n=>Number.isSafeInteger(n) && n>=3e6 && n<=12e6 && n%1000===0;
async function capacity(decision,options,mayRecover=false){
    // Use one estimate for the selected target and every enabled lower option.
    // A suggestion never changes the selection or authorizes an encode.
    const {seconds,output:{bitrate}}=decision, budget=MAX_STANDALONE_BYTES;
    const estimate=rate=>Math.ceil(8*MiB + seconds*(rate*1.25+500000)/8);
    const reserve=estimate(bitrate);
    requireValue(Number.isFinite(seconds) && seconds>0 && validTarget(bitrate) &&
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
    // The stored blocks need no second writer reservation. Keep the base
    // allowance for local checks and never use this path for a fresh encode.
    if(!over && mayRecover && free>=8*MiB && await hasInterrupted())return {recoveryOnly:true};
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
        typeof VideoFrame==='function' && typeof WebAssembly==='object' && typeof crypto.randomUUID==='function' &&
        navigator.locks?.request && navigator.storage?.getDirectory && navigator.storage?.estimate,
        'Browser file encoding is unavailable here. Use a browser with local video codecs and temporary file storage.');
}

export function openFileDelivery({dialog,movie,side,current,exit,managed=null,requestedRate,localMOV=false}){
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
    const heading=add('h3','heading','H.264 · MPEG-TS and HLS ZIP');
    heading.tabIndex=-1;
    const summary=add('dl','summary');
    function row(label,id,value) {
        add('dt',id+'-label',label,summary);
        return add('dd',id,value,summary);
    }
    row('Source','name',side.toUpperCase()+' · '+movie.name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,'')+' · '+size(movie.size));
    const formatRow=row('Picture','video','H.264 High · 720p or 1080p · 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps');
    if(localMOV)formatRow.textContent='H.264 High · 1080p';
    const generalSound='Copy stereo AAC · 48 kHz';
    const audioRow=row('Sound','audio',generalSound);
    const saveOnly='Save TS, HLS ZIP or both. Neither deck changes.';
    const scope=row('Destination','scope',saveOnly);
    add('p','preset',localMOV?'MOV · Decode locally in software. Use color declared in the original AVC header. Conflicting tags stop the job. Deck trims do not apply.':'Whole movie · Local software decode · Deck trims do not apply.');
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
    const outputSize=select('size','Frame size',[['source','Source'],[720,'1280 × 720']],'source');
    const sizeNote=add('p','size-note');
    outputSize.setAttribute('aria-describedby',sizeNote.id);
    outputSize.options[1].disabled=true;
    const avc=select('avc-profile','H.264 profile',[[100,'High'],[77,'Main']],100);
    const avcNote=add('p','avc-note');
    avc.setAttribute('aria-describedby',avcNote.id);
    avc.options[1].disabled=true;
    const labelLevel=n=>(n/10).toFixed(1);
    const level=select('level','H.264 max level',[['auto','Auto'],...ceilings.map(n=>[n,labelLevel(n)])],'auto');
    const levelNote=add('p','level-note');
    level.setAttribute('aria-describedby',levelNote.id);
    for(const opt of level.options)opt.disabled=opt.value!=='auto';
    const rate=select('rate','Video target',videoTargets.map(n=>[n,n/1e6+' Mb/s']),6e6);
    const customOption=new Option('Custom · kb/s','custom');
    customOption.disabled=true;
    rate.add(customOption);
    const customField=add('label','custom-field','Video target · kb/s',settings);
    const custom=add('input','custom-rate','',customField);
    custom.type='text';
    custom.inputMode='numeric';
    custom.enterKeyHint='done';
    custom.autocomplete='off';
    custom.placeholder='3000–12000';
    custom.size=8;
    custom.style.cssText='width:100%;min-width:0;min-height:44px;font-size:1rem;padding:0 .5rem;cursor:text';
    const hint=add('span','custom-hint','',customField);
    custom.setAttribute('aria-label','Video target in kilobits per second');
    custom.setAttribute('aria-describedby',hint.id);
    const targetBps=()=>rate.value!=='custom'?Number(rate.value):
        !customOption.disabled && /^[1-9][0-9]{3,4}$/.test(custom.value)?Number(custom.value)*1000:NaN;
    const prompt='Use 3000–12000 kb/s in whole numbers.';
    function rateHint(){
        const active=rate.value==='custom',n=targetBps(),valid=validTarget(n);
        customField.hidden=!active;
        customField.style.display=active?'':'none';
        custom.setAttribute('aria-invalid',String(active && !valid));
        hint.textContent=valid?n/1e6+' Mb/s':prompt;
        return valid;
    }
    rateHint();
    rate.addEventListener('change',rateHint,true);
    custom.oninput=()=>{
        if(closed || rate.value!=='custom')return;
        const valid=rateHint();
        if(phase==='review')void reset('Check the new video target.',false,true);
        if(phase==='idle')status.textContent=valid?'Check the new video target.':prompt;
    };
    const reviewCustomRate=()=>{
        if(rate.value==='custom' && phase==='idle' && rateHint())void inspect();
    };
    // Starting a review disables the menus. Let a click or Tab reach the
    // next control first. A menu change checks both edits in one pass.
    let enteringMenu=false;
    settings.addEventListener('pointerdown',event=>{
        enteringMenu=Boolean(event.target.closest('select:enabled'));
    },true);
    for(const event of ['pointerup','pointercancel','keydown','focusin'])
        settings.addEventListener(event,()=>{enteringMenu=false},true);
    settings.addEventListener('focusout',event=>{
        if(enteringMenu || settings.contains(event.relatedTarget))return;
        reviewCustomRate();
    });
    custom.onkeydown=e=>{
        if(e.key==='Enter' && !e.isComposing){
            e.preventDefault();
            if(!rateHint())return;
            custom.blur();
            // Blur can be a no-op. The idle guard keeps a synchronous blur from checking twice.
            reviewCustomRate();
        }
    };
    const mode=select('mode','Rate control',[['variable','Variable'],['constant','Constant request']],'variable');
    mode.options[1].disabled=true;
    const modeNote=add('p','mode-limits');
    mode.setAttribute('aria-describedby',modeNote.id);
    modeNote.hidden=true;
    const fps=select('fps','Frame rate',[['source','Source'],...conversionTicks.map(t=>[rateValue(t),displayRate(t)+' fps'])],'source');
    const rateHelp=add('p','fps-limits');
    fps.setAttribute('aria-describedby',rateHelp.id);
    const ticksFor=value=>{
        const target=requestedRate(value,'h264');
        return target.step*90000/target.hz;
    };
    for(const option of fps.options)option.disabled=option.value!=='source';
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
    const selection=software=>{
        return {...(localMOV?{localQuickTimeI420:true}:{}),...(software?{software:true}:{}),bitrate:targetBps(),bitrateMode:mode.value,keySeconds:Number(gop.value),
            ...(level.value==='auto'?{}:{levelMax:Number(level.value)}),
            ...(avc.value==='100'?{}:{profileIdc:Number(avc.value)}),
            ...(outputSize.value==='source'?{}:{outputHeight:Number(outputSize.value)}),
            ...(fps.value==='source'?{}:{targetTicks:ticksFor(fps.value)}),
            audioId:audioMenu.value?Number(audioMenu.value):null};
    };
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
    add('span','load-label','Select the checked TS on B · up to 256 MiB',target);
    let wantsB=Boolean(managed);
    loadB.onchange=()=>{
        wantsB=loadB.checked;
        scope.textContent=loadB.checked ?
            'Select the verified TS on B. Above 96 MiB, allow space for a temporary recovery copy in this browser. Above 256 MiB, save only. TS and HLS ZIP downloads are optional.' : saveOnly;
        recoveryControls();
    };
    function recoveryControls(){
        if(phase!=='review' || !session?.recoveryOnly)return;
        submit.textContent='Check interrupted TS';
        submit.disabled=!loadB.checked || !!session.decision.omit && !consent.checked;
        scope.textContent=loadB.checked?'B changes only after the saved TS passes verification.':'Select B to check an interrupted transfer.';
        space.textContent='Recovery only. A new encode needs more storage. Choose the original files and settings.';
    }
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
    submit.setAttribute('aria-describedby','file-ts-scope file-ts-preset file-ts-details file-ts-notice file-ts-space');
    const stop=button('stop','Stop',()=>void reset('Stopped. No download requested.'));
    const retry=button('retry','Check file again',()=>void inspect());
    let offerSoftware=false;
    const soft=button('software','Recheck with software decoding',()=>{
        if(offerSoftware && !soft.hidden && current())void inspect(true);
    });
    soft.hidden=true;
    soft.setAttribute('aria-describedby','file-ts-status');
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
    // Keep the selected source, controls and file-specific warnings together.
    // The general input reference remains visible below the export actions.
    add('h4','reference','Supported files and limits');
    add('p','picture-limits',(localMOV?'Upright H.264 High MOV · 1080p':'Upright H.264 High MP4 · 720p or 1080p')+' · square pixels · limited BT.709. Reordered pictures require a verified two-frame edit at 1080p. One 48 kHz stereo AAC track. Up to 256 MiB. At 1080p, up to 18,000 input pictures.'+(localMOV?'':' For 1080p30 MP4 without frame reordering, up to 54,000.')+' At 720p, up to 4,096.');
    dialog.append(panel);
    let session=null,closed=false,url=null,requested=false,phase='idle';
    function set(state,text){
        if(closed)return;
        phase=state;
        panel.dataset.phase=state;
        submit.hidden=state!=='review';
        submit.textContent='Encode full file';
        space.hidden=submit.hidden;
        if(space.hidden)space.textContent='';
        const review=session;
        target.hidden=!managed || state!=='review';
        loadB.disabled=target.hidden;
        if(state==='review' || state==='idle'){
            loadB.checked=state==='review' && Boolean(managed) && wantsB;
            scope.textContent=loadB.checked?'Select the verified TS on B. Above 96 MiB, allow space for a temporary recovery copy in this browser. Above 256 MiB, save only. TS and HLS ZIP downloads are optional.':saveOnly;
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
                if(phase==='review' && isLive(review)){
                    submit.disabled=!consent.checked;
                    recoveryControls();
                }
            };
        }
        recoveryControls();
        stop.hidden=!['checking','running'].includes(state);
        retry.hidden=state!=='idle';
        soft.hidden=state!=='idle' || !offerSoftware || !current();
        save.hidden=state!=='ready';
        archive.hidden=state!=='ready';
        archive.disabled=archive.hidden || !session?.profile || !!session?.hlsDisabled;
        stopHLS.hidden=state!=='packaging';
        hlsInfo.hidden=!session?.ready;
        if(hlsInfo.hidden)hlsInfo.textContent='';
        compare.hidden=state!=='ready'||!requested;
        cancelCheck.hidden=state!=='verifying';
        back.disabled=state==='cleaning';
        level.disabled=avc.disabled=outputSize.disabled=rate.disabled=mode.disabled=fps.disabled=gop.disabled=!['idle','review'].includes(state);
        if(state!=='cleaning')custom.disabled=rate.disabled || rate.value!=='custom';
        status.textContent=text;
        status.setAttribute('aria-live',['checking','running','verifying','packaging'].includes(state)?'off':'polite');
    }
    function isLive(s){
        return s===session && !closed && !s.controller.signal.aborted && current();
    }
    function verify(s){
        requireValue(isLive(s),'The source or deck changed. Check the current file again.');
        if(s.decision){
            requireValue(s.args.current() && s.args.decision===s.decision,'The checked source changed. Review it again.');
            const chosen=selection(s.software),saved=s.decision.output;
            requireValue(chosen.localQuickTimeI420===saved.localQuickTimeI420 && chosen.software===saved.software && chosen.levelMax===saved.levelMax && chosen.profileIdc===saved.profileIdc && chosen.outputHeight===saved.outputHeight && chosen.targetTicks===saved.targetTicks && chosen.bitrate===saved.bitrate && chosen.bitrateMode===saved.bitrateMode && chosen.keySeconds===saved.keySeconds && chosen.audioId===saved.audioId,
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
            formatRow.textContent=localMOV?'H.264 High · 1080p':'H.264 High · 720p or 1080p';
            for(const option of gop.options)option.textContent=option.value==='1'?'About 1 second':'About 2 seconds';
            for(const option of fps.options)option.disabled=option.value!=='source' && option.value!==fps.value;
            rateHelp.hidden=modeNote.hidden=true;
            warning.textContent='';
        }
        try{
            releaseZipLink(s);
            const released=await Promise.allSettled([s?.archive?.close(),s?.job?.close()]);
            requireValue(released.every(result=>result.status==='fulfilled'),'Storage release failed.');
        }catch{
            if(!leave)set('error','Temporary storage could not be released. Close the player and check the available space.');
            return;
        }finally{
            s?.releaseDownload?.();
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
        // Verification is reading an existing transfer. FPS and encoder
        // settings cannot repair a missing block or a bad transport packet.
        if(s.restoring && !s.retained && !s.ready && !requested){
            const detail=error?.message || 'The saved TS could not be verified.';
            void reset('TS recovery stopped. '+detail+' No take added. Check the original files and retry with the same settings.');
            return;
        }
        if(!requested && !s.retained && !s.ready && s.decision &&
            /^Unexpected coded time at [0-9]+ [0-9]+$/.test(error?.message)){
            const higher=videoTargets.find(n=>n>s.decision.output.bitrate);
            const retry=higher?'Try a '+higher/1e6+' Mb/s video target or another browser.':'Try another browser.';
            void reset('No file saved. The encoder returned an unexpected picture time. Both decks are unchanged. '+retry);
            return;
        }
        const unconfirmed=/^Encoded AVC (primaries|transfer|matrix|range) mismatch|^Missing encoded color evidence/.test(error?.message);
        const quota=error?.name==='QuotaExceededError' || error?.message==='TS storage exhausted';
        const smaller=s.decision?.output?.bitrate>videoTargets[0]?' Choose a lower video target or a shorter file.':' Choose a shorter file.';
        const reason=quota?'The browser ran out of temporary space. Free up space and check again.'+smaller:
            unconfirmed?'This browser did not confirm limited-range BT.709 on the encoded picture. Try a different browser for this file.':
            error?.name==='NotReadableError'?'The browser could not read this movie. Make sure the file is stored locally, then select it again.':error?.message;
        offerSoftware=!s.software && !requested && isLive(s) && !s.ready &&
            /^Decoded (transfer|primaries|matrix) differs from BT[.]709 at /.test(reason);
        const transferIssue=/^(Another window has this transfer open|The interrupted transfer changed|More than one interrupted transfer matches)/.test(reason);
        const pixelShape=/square[ -]pixel/i.test(reason);
        const displayGeometry=localMOV && /^Only upright unscaled tracks/.test(reason);
        const movieTiming=localMOV && /^(Duplicate reordered PTS|Reordered PTS|Custom fps needs|Rotation or nonstandard|Use an original file with one video|The checked picture timing|unexpected sequence time|Decoded presentation timing|Packet timing)/.test(reason);
        const hint=s.ready || requested || transferIssue || quota || unconfirmed || s.decision || /720p|frame size|output dimensions|profile|level/i.test(reason)?'':pixelShape?
            ' · Keep the original. Use a copy resized to square pixels that preserves the picture shape.':displayGeometry?
            ' · Keep the original. Use an upright copy without rotation or scaling.':movieTiming?
            ' · Keep the original. Try an upright, constant-rate copy with pictures in playback order.':localMOV && /color|primaries|matrix|transfer function|range/i.test(reason)?
            ' · Keep the original. Check the MOV and AVC color tags before trying again.':'';
        void reset((requested?'Further download unavailable. ':'No file saved. ')+(reason||'Try another supported file.')+hint,false,offerSoftware);
    }
    async function inspect(){
        const software=true;
        if(closed || phase!=='idle' || session)return;
        if(!current())return;
        if(!rateHint()){
            set('idle',prompt);
            if(rate.value==='custom')custom.focus();
            return;
        }
        offerSoftware=false;
        const s=session={controller:new AbortController(),software};
        const {signal}=s.controller;
        set('checking','Checking picture timing, color, sound and space…');
        try{
            verify(s);
            checkPlatform(movie);
            const selectionNow=Object.freeze({movie,output:Object.freeze(selection(s.software))});
            const resolver=createResolver({assets:modules(signal),current:()=>isLive(s)?selectionNow:null});
            signal.addEventListener('abort',resolver.invalidate,{once:true});
            const ticket=await resolver.review(selectionNow);
            s.args=resolver.take(ticket);
            s.decision=s.args.decision;
            customOption.disabled=!['hd','rate'].includes(ticket.route);
            s.inputHeight=ticket.route==='hd'?720:1080;
            s.height=s.decision.output.outputHeight??s.inputHeight;
            outputSize.options[1].disabled=s.inputHeight!==1080 || !s.decision.canReduce;
            outputSize.options[0].textContent='Source · '+s.inputHeight+'p';
            sizeNote.textContent=s.inputHeight===720?'Already 720p. This encoder keeps the original size.':
                s.decision.canReduce?'':'720p is unavailable with these settings on this device.';
            sizeNote.hidden=!sizeNote.textContent;
            avc.options[1].disabled=!s.decision.canMain;
            avcNote.textContent=s.inputHeight===720?'This 720p input route currently verifies High only.':
                s.decision.canMain?'':'Main is unavailable with this encoder and these settings.';
            avcNote.hidden=!avcNote.textContent;
            const ticks=s.decision.pictureTicks, cap=s.decision.output.levelMax;
            for(const option of level.options){
                option.disabled=option.value!=='auto' && !s.decision.availableLevels.includes(Number(option.value));
            }
            levelNote.textContent='Minimum '+labelLevel(minLevel(s.height,ticks))+' at this size and rate. '+
                'Maximum '+labelLevel(limit(ticks,cap))+'. The encoder may choose a lower level.';
            outputSize.options[0].disabled=limit(ticks,cap)<minLevel(s.inputHeight,ticks);
            s.hls=ticket.route==='hd'?hdHls:rateHls;
            verify(s);
            const plan=await capacity(s.decision,rate.options,!!managed);
            s.recoveryOnly=!!plan.recoveryOnly;
            verify(s);
            const {frames,seconds,warning:note,language}=s.decision;
            const {sourceFrames=frames,sourceTicks=s.decision.pictureTicks}=s.decision;
            mode.options[1].disabled=!s.decision.constantAvailable;
            modeNote.textContent=s.decision.constantAvailable?
                (mode.value==='constant'?'The encoder may vary the video rate. This does not set a constant TS rate.':''):
                'Constant video bitrate unavailable on this browser with these settings.';
            modeNote.hidden=s.decision.constantAvailable && mode.value!=='constant';
            const available=s.decision.availableTicks;
            let short=false,unsupported=false,tooLow=false;
            for(const option of fps.options){
                const ticks=option.value==='source'?sourceTicks:requestedRate && ticksFor(option.value);
                const fits=deliverySpan(sourceFrames,sourceTicks,ticks,s.decision.audioRate);
                const missing=!!fits && !available.includes(ticks);
                option.disabled=!fits || missing;
                short ||= !fits;
                const blocked=limit(ticks,cap)<minLevel(s.height,ticks);
                tooLow ||= blocked;
                unsupported ||= missing && !blocked;
            }
            rateHelp.textContent=[
                short?'Some rates would leave picture and sound more than one AAC packet apart or exceed the picture limit.':'',
                tooLow?'Choose Auto or raise the H.264 limit to enable higher rates.':'',
                unsupported?'This browser does not support every rate with these settings.':''
            ].filter(Boolean).join(' ');
            rateHelp.hidden=!short && !unsupported && !tooLow;
            audioRow.textContent='Copy '+(s.decision.channels===1?'mono':'stereo')+' AAC · '+(s.decision.audioRate/1000)+' kHz';
            formatRow.textContent='H.264 '+(s.decision.output.profileIdc===77?'Main':'High')+' · '+s.height+'p · '+displayRate(s.decision.pictureTicks)+' fps';
            for(const option of gop.options){
                const pictures=Number(option.value)*groupSize(s.decision.pictureTicks);
                option.textContent=pictures+' frames · '+(pictures*s.decision.pictureTicks/90000)+' s';
            }
            requireValue(typeof note==='string' && note.trim().length,'Missing export review.');
            const span=s.decision.span;
            details.textContent=frames.toLocaleString('en-US')+' pictures · '+seconds.toFixed(3)+' s'+
                (rate.value==='custom'?' · Video target '+s.decision.output.bitrate/1e6+' Mb/s':'')+
                (span.deltaQ?' · Ends '+(Math.abs(span.deltaQ)/360).toFixed(3)+' ms '+(span.deltaQ>0?'after':'before')+' the source edit.':'');
            space.textContent=s.recoveryOnly?'':storageNote(plan);
            warning.textContent=note+' The transport file may omit labels'+(language && language!=='unknown'?' ('+language+')':'')+
                ', captions and other metadata. Scan B loads up to 256 MiB, then offers a packet summary only up to 8 GiB. Verify the download here before leaving.';
            set('review',s.recoveryOnly?'Review the original settings before checking the saved TS.':'Review these changes before encoding. Keep this window open.');
        }catch(error){
            if(isLive(s) && error.rates){
                const {sourceTicks,available}=error.rates;
                const hint=available.length?'Choose an available frame rate.':
                    mode.value==='constant'?'Choose Variable and check again.':'Try another target or browser.';
                await reset(error.message+' '+hint,false,true);
                if(closed || phase!=='idle' || !current())return;
                for(const option of fps.options){
                    const ticks=option.value==='source'?sourceTicks:ticksFor(option.value);
                    option.disabled=!available.includes(ticks);
                }
                rateHelp.hidden=false;
                rateHelp.textContent=hint;
                if(available.length)fps.focus();
                return;
            }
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
        if(s.recoveryOnly && !retain)return;
        if(retain && !managed.valid()){
            status.textContent='The tape or destination changed. Go back and review the current decks.';
            submit.disabled=true;
            return;
        }
        if(retain && !managed.confirm())return;
        set('running','Checking the source again before encoding…');
        try{
            verify(s);
            const context=retain && {source:movie,previous:managed.previous,direction:side,
                output:selection(s.software),height:s.height,choice:s.decision.output,
                frames:s.decision.frames,ticks:s.decision.pictureTicks,
                channels:s.decision.channels,audioRate:s.decision.audioRate};
            const guard=()=>{
                verify(s);
                requireValue(managed.valid(),'The tape or destination changed. Review again.');
            };
            let prior=null;
            if(retain){
                guard();
                try{prior=await pending(context,guard)}
                catch(error){
                    guard();
                    if(!['SecurityError','UnknownError','InvalidStateError','NotSupportedError'].includes(error.name))throw error;
                }
                guard();
            }
            const plan=await capacity(s.decision,rate.options,!!retain);
            verify(s);
            if(retain)guard();
            // A recovery-only click must never start an encoder, even if
            // storage becomes available during the identity check.
            if(!prior && (s.recoveryOnly || plan.recoveryOnly)){
                s.recoveryOnly=true;
                set('review','No matching interrupted transfer. Both decks are unchanged. Check the files and settings or free space for a new encode.');
                return;
            }
            if(prior){
                if(!confirm('A previous transfer was interrupted. Recheck that TS and load it on B without encoding again?')){
                    set('review','Recovery cancelled. Both decks are unchanged.');
                    return;
                }
                guard();
                s.restoring=prior.id;
                status.textContent='Checking the saved TS. No new encode will start.';
            }else{
            s.job=(s.inputHeight===720?hdWriter:rateWriter).startEncode({...s.args,withAudio:true,
                onCheck:(percent,timing)=>{
                    if(isLive(s) && phase==='running')
                        status.textContent=(timing?'Rechecking packet times · ':'Rechecking source · ')+percent+'%';
                },
                onProgress:({bytes})=>{
                    if(isLive(s) && phase==='running')status.textContent='Encoding · '+size(bytes)+' written to temporary storage.';
                }});
            s.ready=await s.job.ready;
            verify(s);
            }
            if(prior || (retain && s.ready.file.size>96*MiB && s.ready.file.size<=256*MiB)){
                if(!prior)status.textContent='Verifying the complete file before changing B…';
                try{
                    await transfer({prior,ready:s.ready,context,guard,
                        prepare:copy=>{
                            const r=copy.receipt, e=r.report?.encoder,c=r.report?.encodedDeclaration;
                            requireValue(s.hls.hlsProfile(copy,s.decision) && c?.levelIdc>0 &&
                                validLevel(c.levelIdc,s.height,s.decision.pictureTicks,s.decision.output.levelMax) &&
                                e?.codec===avcCodec(s.decision.output.profileIdc??100,s.decision.pictureTicks,s.decision.output.levelMax) &&
                                (c.profileIdc??100)===(s.decision.output.profileIdc??100) && e?.height===s.height && e.width===s.height*16/9 && e.bitrateMode===s.decision.output.bitrateMode && e?.bitrate===s.decision.output.bitrate,
                                'The saved file no longer matches this job.');
                            return managed.prepare(copy.file,s.controller.signal,s.height,true);
                        },
                        close:()=>s.job.close(),
                        saveOnly:(copy,release)=>{
                            s.cannotOpenB=true;
                            if(release){
                                s.ready=s.detached=copy;
                                s.releaseDownload=release;
                            }
                        },
                        install:(copy,apply,release)=>{
                            apply(release);
                            s.retained=true;
                            s.ready=s.detached=copy;
                        }
                    });
                }catch(error){
                    if(!s.retained){
                        guard();
                        if(prior || s.job?.state!=='ready')throw error;
                        if(!['QuotaExceededError','UnknownError','InvalidStateError','SecurityError','NotSupportedError','AbortError'].includes(error.name))throw error;
                        s.saveOnly=true;
                    }else s.cleanupFailed=true;
                }
                verify(s);
            }
            const {file,receipt}=s.ready;
            requireValue((receipt.report.encodedDeclaration?.profileIdc??100)===(s.decision.output.profileIdc??100),
                'The output profile differs from your choice.');
            requireValue(receipt.report.encoder?.height===s.height && receipt.report.encoder.width===s.height*16/9,
                'Output dimensions differ from the reviewed size.');
            const measured=receipt.report.encodedDeclaration?.levelIdc;
            requireValue(Number.isInteger(measured) && measured>0,'No verified H.264 output level.');
            requireValue(validLevel(measured,s.height,s.decision.pictureTicks,s.decision.output.levelMax) &&
                receipt.report.encoder.codec===avcCodec(s.decision.output.profileIdc??100,s.decision.pictureTicks,s.decision.output.levelMax),
                'The delivered H.264 level conflicts with the reviewed settings. Keep the earlier take.');
            formatRow.textContent='H.264 '+(s.decision.output.profileIdc===77?'Main':'High')+' · Level '+(measured/10).toFixed(1)+' · '+s.height+'p · '+displayRate(s.decision.pictureTicks)+' fps';
            requireValue(receipt.report.encoder.bitrateMode===s.decision.output.bitrateMode &&
                receipt.report.encoder.bitrate===s.decision.output.bitrate,'The video rate setting changed. Check your settings and try again.');
            details.textContent=receipt.videoPES.toLocaleString('en-US')+' pictures · '+receipt.report.key+' keyframes · '+receipt.report.audioPackets.toLocaleString('en-US')+
                ' AAC packets · '+size(file.size)+' · Video target '+(s.decision.output.bitrate/1e6)+' Mb/s · '+(receipt.report.encoder.bitrateMode==='constant'?'Constant requested':'Variable')+
                ' · '+outputAverages(file,receipt,s.decision);
            s.profile=s.hls.hlsProfile(s.ready,s.decision);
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
            if(s.retained){
                set('ready','B selected · '+(prior?'Recovered the interrupted transfer. ':'')+
                    'Checked the whole TS. Earlier takes remain on this tape. Save is optional.'+
                    (s.cleanupFailed?' Save TS before closing. Recovery status could not be recorded.':''));
            }else if(s.cannotOpenB){
                set('ready','This browser cannot open the TS on B. Both decks are unchanged. Use Save TS before closing.');
            }else if(s.saveOnly){
                set('ready','Browser storage could not keep a recovery copy. Both decks are unchanged. Use Save TS before closing.');
            }else if(retain && file.size<=96*MiB){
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
                const install=await managed.prepare(copy,s.controller.signal,s.height);
                verify(s);
                if(install===null){
                    set('ready','This browser cannot open the TS on B. B is unchanged. Use Save TS before leaving this screen.');
                    return;
                }
                install();
                s.retained=true;
                set('ready','B selected · Kept in this working tape until removed or cleared. Save is optional.');
            }else set('ready',(retain?'Over 256 MiB. B is unchanged. ':'')+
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
            const owned=s.restoring ?
                s.detached===sealed && sealed.id===s.restoring && sealed.file.name==='studio-stage-'+sealed.id+'.ts' :
                s.job.state===expectedState && s.job.id===sealed.id && sealed.file.name===s.job.name;
            requireValue(s.ready===sealed && owned,'The transport export changed.');
        };
        let active=s.archive;
        set('packaging','Checking available space for the HLS ZIP…');
        try{
            validate();
            if(!active){
                active=s.archive=s.hls.startHLS({stage:sealed,decision:s.decision,validate,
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
            a.download='VideoBench-'+side.toUpperCase()+'-H264-'+s.height+'p'+(s.decision.pictureTicks===1501.5?'59.94':s.decision.pictureTicks===3753.75?'23.976':s.decision.pictureTicks===3003?'29.97':String(90000/s.decision.pictureTicks))+'-HLS.zip';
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
            a.download='VideoBench-'+side.toUpperCase()+'-H264-'+s.height+'p'+(s.decision.pictureTicks===1501.5?'59.94':s.decision.pictureTicks===3753.75?'23.976':s.decision.pictureTicks===3003?'29.97':String(90000/s.decision.pictureTicks))+'.ts';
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
